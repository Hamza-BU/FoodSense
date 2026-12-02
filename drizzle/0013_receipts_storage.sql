-- Custom migration: the PRIVATE "receipts" Storage bucket and the one policy
-- that lets a user upload a receipt photo.
--
-- RULE: this bucket is never public, and we never create public URLs for it.
-- Photos are at `{household_id}/{receipt_id}.jpg`.
--
-- Who can do what:
--   - Upload: only through a signed upload URL that a server action creates
--     with the USER's client (createSignedUploadUrl needs INSERT permission).
--     The policy below allows exactly one object: the storage_path of a
--     receipts row that this user created, that is still `uploading`, in a
--     household they belong to. Nothing else can be written.
--   - Read / update / delete: no policies, so no user can. The background job
--     downloads photos with the admin (secret key) client, which bypasses RLS.

-- 1. The bucket: private, JPEG only (the browser converts photos to JPEG),
--    5 MB max (a resized receipt is usually well under 1 MB).
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('receipts', 'receipts', false, 5242880, ARRAY['image/jpeg'])
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;
--> statement-breakpoint

-- 2. Whether the caller may upload to this object path. SECURITY DEFINER so it
--    can read receipts/household_members (RLS on, no policies);
--    search_path = '' with fully qualified names.
CREATE OR REPLACE FUNCTION public.can_upload_receipt(object_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.receipts r
    JOIN public.household_members m
      ON m.household_id = r.household_id
     AND m.user_id = (SELECT auth.uid())
    WHERE r.storage_path = object_name
      AND r.status = 'uploading'
      AND r.uploaded_by = (SELECT auth.uid())
  );
$$;
--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION public.can_upload_receipt(text) FROM PUBLIC, anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.can_upload_receipt(text) TO authenticated;
--> statement-breakpoint

-- 3. INSERT only (no upsert/overwrite: that would need UPDATE + SELECT).
DROP POLICY IF EXISTS "members can upload their pending receipt photo" ON storage.objects;
--> statement-breakpoint
CREATE POLICY "members can upload their pending receipt photo"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'receipts'
  AND public.can_upload_receipt(name)
);
