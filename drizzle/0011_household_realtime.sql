-- Custom migration: real-time shared inventory (Supabase Realtime, Broadcast
-- from the database).
--
-- Every insert, update and delete on inventory_items is broadcast by a trigger
-- to the private channel "household:<household_id>". Only members of that
-- household can join it: a SELECT policy on realtime.messages checks
-- membership with public.is_household_member() when a client subscribes.
--
-- No policies are added to inventory_items or household_members: clients still
-- can't read or write them through the Data API. All writes stay in server
-- actions (Drizzle, as the database owner).
--
-- Dashboard setting (not SQL): Realtime → Settings → turn OFF "Allow public
-- access", so only private (authorized) channels can be joined.

-- 1. Membership check for RLS policies, using the caller's JWT (auth.uid()).
--    SECURITY DEFINER so it can read household_members (which has RLS on and
--    no policies); search_path = '' with fully qualified names.
CREATE OR REPLACE FUNCTION public.is_household_member(household_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.household_members m
    WHERE m.household_id = is_household_member.household_id
      AND m.user_id = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

-- Only logged-in users' policies need it. (It only ever answers "am I a member
-- of this household?" for the caller, so it reveals nothing about others.)
REVOKE EXECUTE ON FUNCTION public.is_household_member(uuid) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.is_household_member(uuid) TO authenticated;
--> statement-breakpoint

-- 2. Who may receive broadcasts: logged-in members of the household named in
--    the topic. Topics that aren't exactly "household:<uuid>" are refused
--    (the CASE checks the format before the ::uuid cast, so a bad topic can't
--    raise an error). Receive only: there's no INSERT policy, so clients
--    can't send messages on these channels.
DROP POLICY IF EXISTS "household members can receive household broadcasts" ON realtime.messages;
--> statement-breakpoint
CREATE POLICY "household members can receive household broadcasts"
ON realtime.messages
FOR SELECT
TO authenticated
USING (
  realtime.messages.extension = 'broadcast'
  AND CASE
    WHEN (SELECT realtime.topic()) ~ '^household:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN public.is_household_member(substr((SELECT realtime.topic()), 11)::uuid)
    ELSE false
  END
);
--> statement-breakpoint

-- 3. Broadcast item changes to the household's channel. The payload is
--    { operation, table, schema, record, old_record } (the rows as JSON).
--    The message is only sent if the transaction commits.
--
--    - Updates that don't bump `version` aren't broadcast (e.g. a product row
--      deleted → product_barcode set null). Every app write bumps it.
--    - A delete has no new row, so old_record.updated_by is replaced with the
--      user who deleted it: deleteItemVersioned() sets the transaction-local
--      setting foodsense.actor_id first. Unset (e.g. a household cascade) → null.
CREATE OR REPLACE FUNCTION public.broadcast_inventory_item_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.version = OLD.version THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    OLD.updated_by := nullif(current_setting('foodsense.actor_id', true), '')::uuid;
  END IF;

  PERFORM realtime.broadcast_changes(
    'household:' || coalesce(NEW.household_id, OLD.household_id)::text,  -- topic
    TG_OP,            -- event: INSERT / UPDATE / DELETE
    TG_OP,            -- operation
    TG_TABLE_NAME,
    TG_TABLE_SCHEMA,
    NEW,
    OLD
  );
  RETURN NULL;
END;
$$;
--> statement-breakpoint

-- Only the trigger should call this; don't expose it via the Data API.
REVOKE EXECUTE ON FUNCTION public.broadcast_inventory_item_change() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

DROP TRIGGER IF EXISTS broadcast_inventory_item_changes ON public.inventory_items;
--> statement-breakpoint

CREATE TRIGGER broadcast_inventory_item_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.broadcast_inventory_item_change();
