-- Custom migration: better display names for new users, including Google sign-ins.
--
-- Replaces public.handle_new_user() (from 0001_profile_on_signup). The
-- on_auth_user_created trigger on auth.users still calls it; CREATE OR REPLACE
-- keeps that trigger in place, so it isn't recreated here.
--
-- display_name is the first non-empty value of:
--   1. display_name  (our email sign-up form: options.data.display_name)
--   2. full_name     (Google and most OAuth providers)
--   3. name          (Google also sets this)
--   4. the part of the email before "@"
-- trimmed and capped at 50 characters (the sign-up form's limit). NULL only
-- if there's no name and no email.
--
-- Same safety pattern as before: SECURITY DEFINER with search_path = '' and
-- fully qualified names, and not callable through the Data API.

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
    left(
      coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
        nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(trim(split_part(new.email, '@', 1)), '')
      ),
      50
    )
  );
  RETURN new;
END;
$$;
--> statement-breakpoint

-- Re-stated for safety (CREATE OR REPLACE keeps existing privileges anyway).
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
