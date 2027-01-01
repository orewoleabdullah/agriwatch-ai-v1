-- =============================================================================
-- AgriWatch AI — Phase 3: Private Supabase Storage Bucket (`coop-snapshots`)
-- Migration: supabase/migrations/002_storage_coop_snapshots.sql
--
-- Security model:
--   - Bucket `coop-snapshots` is PRIVATE (`public = false`).
--   - Strict MIME allowlist: image/jpeg, image/png, image/webp only.
--   - Max object size: 2 MB (client resizes snapshots to max 720px / JPEG 0.7).
--   - User-prefix RLS: every object key MUST start with `<auth.uid()>/`
--     (e.g. `<user_id>/<house_id>/<scan_id>.jpg`).
--   - ZERO public/anon access; ZERO blanket USING (true) policies.
--   - Read access uses short-lived signed URLs via `createSignedUrl()`.
-- =============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'coop-snapshots',
  'coop-snapshots',
  FALSE,
  2097152, -- 2 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Ensure idempotent re-runs on policies
DROP POLICY IF EXISTS coop_snapshots_select_own ON storage.objects;
DROP POLICY IF EXISTS coop_snapshots_insert_own ON storage.objects;
DROP POLICY IF EXISTS coop_snapshots_update_own ON storage.objects;
DROP POLICY IF EXISTS coop_snapshots_delete_own ON storage.objects;

-- SELECT: authenticated users may read/sign ONLY objects under their own `<uid>/` prefix
CREATE POLICY coop_snapshots_select_own ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'coop-snapshots'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- INSERT: authenticated users may upload ONLY under `<uid>/<house_id>/<filename>`
-- and only into a house they own.
CREATE POLICY coop_snapshots_insert_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'coop-snapshots'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND array_length(storage.foldername(name), 1) >= 2
    AND (
      EXISTS (
        SELECT 1 FROM public.houses h
        WHERE h.id::text = (storage.foldername(name))[2]
          AND h.user_id = (SELECT auth.uid())
      )
    )
  );

-- UPDATE: authenticated users may overwrite ONLY objects inside their own prefix/house
CREATE POLICY coop_snapshots_update_own ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'coop-snapshots'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'coop-snapshots'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND array_length(storage.foldername(name), 1) >= 2
    AND (
      EXISTS (
        SELECT 1 FROM public.houses h
        WHERE h.id::text = (storage.foldername(name))[2]
          AND h.user_id = (SELECT auth.uid())
      )
    )
  );

-- DELETE: authenticated users may delete ONLY objects inside their own prefix
CREATE POLICY coop_snapshots_delete_own ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'coop-snapshots'
    AND name NOT LIKE '%..%'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
