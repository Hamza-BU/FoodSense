-- Custom migration: keep households consistent when a member is removed,
-- however that happens. The main case is account deletion: deleting an
-- auth.users row cascades to public.profiles and then to household_members,
-- and no app code runs. After each removed member row:
--
--   1. If no members are left, delete the household.
--   2. Otherwise, if the removed member was an owner and no owner is left,
--      make the longest-standing member (earliest joined_at) the owner.
--
-- leaveHousehold does the same two things itself; this trigger runs first,
-- so the app's versions become no-ops.
--
-- The household row is locked FOR UPDATE first, so members removed at the
-- same time can't each see the other and skip a step. Same lock order as
-- leaveHousehold, so no deadlock. If the household itself is being deleted
-- (cascading to its members), the lock finds no row and nothing happens.
--
-- SECURITY DEFINER with search_path = '' and fully qualified names, like
-- handle_new_user: it runs during Supabase's auth cascade, as whatever role
-- Supabase uses for that.

CREATE OR REPLACE FUNCTION public.handle_household_member_deleted()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM 1 FROM public.households WHERE id = old.household_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.household_members m
    WHERE m.household_id = old.household_id
  ) THEN
    DELETE FROM public.households WHERE id = old.household_id;
    RETURN NULL;
  END IF;

  IF old.role = 'owner' AND NOT EXISTS (
    SELECT 1 FROM public.household_members m
    WHERE m.household_id = old.household_id AND m.role = 'owner'
  ) THEN
    UPDATE public.household_members
    SET role = 'owner'
    WHERE household_id = old.household_id
      AND user_id = (
        SELECT m.user_id FROM public.household_members m
        WHERE m.household_id = old.household_id
        ORDER BY m.joined_at, m.user_id
        LIMIT 1
      );
  END IF;

  RETURN NULL;
END;
$$;
--> statement-breakpoint

-- Only the trigger should call this; don't expose it via the Data API.
REVOKE EXECUTE ON FUNCTION public.handle_household_member_deleted() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

DROP TRIGGER IF EXISTS on_household_member_deleted ON public.household_members;
--> statement-breakpoint

CREATE TRIGGER on_household_member_deleted
  AFTER DELETE ON public.household_members
  FOR EACH ROW EXECUTE FUNCTION public.handle_household_member_deleted();
