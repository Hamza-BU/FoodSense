-- Custom migration: create a public.profiles row whenever a Supabase Auth user
-- is created. display_name comes from the sign-up metadata
-- (options.data.display_name in supabase.auth.signUp).
--
-- SECURITY DEFINER so it can write to public.profiles regardless of who
-- triggers the insert; search_path = '' plus fully qualified names so it
-- can't be hijacked by objects in another schema (Supabase's recommended pattern).

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (
    new.id,
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), '')
  );
  RETURN new;
END;
$$;
--> statement-breakpoint

-- Only the trigger should call this; don't expose it via the Data API.
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
--> statement-breakpoint

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
--> statement-breakpoint

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
