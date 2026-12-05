-- Custom migration: the PRIVATE "fridge-scans" Storage bucket and the one
-- policy that lets a user upload a fridge photo. Same pattern as receipts
-- (drizzle/0013_receipts_storage.sql), in its own bucket so the two policies
-- and cleanups stay independent.
--
-- RULE: this bucket is never public, and we never create public URLs for it.
-- Photos are at `{household_id}/{scan_id}.jpg`.
--
-- Who can do what:
--   - Upload: only through a signed upload URL that a server action creates
--     with the USER's client. The policy allows exactly one object: the
--     storage_path of a fridge_scans row this user created, still
--     `uploading`, in a household they belong to.
--   - Read / update / delete: no policies, so no user can. The background job
--     downloads and deletes photos with the admin (secret key) client.

-- 1. The bucket: private, JPEG only (the browser converts photos to JPEG), 5 MB max.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('fridge-scans', 'fridge-scans', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
--> statement-breakpoint

-- 2. Whether the caller may upload to this object path. SECURITY DEFINER so it
--    can read fridge_scans/household_members (RLS on, no policies);
--    search_path = '' with fully qualified names.
CREATE OR REPLACE FUNCTION public.can_upload_fridge_scan(object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.fridge_scans s
    JOIN public.household_members m
      ON m.household_id = s.household_id
     AND m.user_id = (SELECT auth.uid())
    WHERE s.storage_path = object_name
      AND s.status = 'uploading'
      AND s.uploaded_by = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION public.can_upload_fridge_scan(text) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.can_upload_fridge_scan(text) TO authenticated;
--> statement-breakpoint

-- 3. INSERT only (no upsert/overwrite: that would need UPDATE + SELECT).
DROP POLICY IF EXISTS "members can upload their pending fridge photo" ON storage.objects;
--> statement-breakpoint
CREATE POLICY "members can upload their pending fridge photo"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'fridge-scans'
  AND public.can_upload_fridge_scan(name)
);
