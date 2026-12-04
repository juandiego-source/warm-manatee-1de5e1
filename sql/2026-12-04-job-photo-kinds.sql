-- Sumak Ops — before/after job photos, and a queue for photos to file.
-- Project: nrnnpprcshkgroghhbro
--
-- Paste this whole file into the Supabase SQL Editor as role postgres.
-- Safe to run again. It does not email anyone, does not deploy functions,
-- and does not delete or rewrite existing photo files.
--
-- Existing job_photos rows become kind 'other'. They still show, and they
-- can still be linked or attached. Change the kind in the app after this.
--
-- Then set the upload secret and deploy. Steps are in docs/photo-attachments.md.
--   supabase secrets set OFFICE_PHOTO_UPLOAD_SECRET=<openssl rand -base64 32> --project-ref nrnnpprcshkgroghhbro
--   supabase functions deploy office-upload-job-photo --project-ref nrnnpprcshkgroghhbro
--   supabase functions deploy send-email --project-ref nrnnpprcshkgroghhbro
-- Leave send-email's JWT check on. office-upload-job-photo must deploy with
-- the JWT check off (supabase/config.toml). It checks OFFICE_PHOTO_UPLOAD_SECRET
-- itself. Do not put that secret in this file or in the app.

DO $need_access$
BEGIN
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'Run sql/2026-10-23-sub-access.sql first.';
  END IF;
END
$need_access$;

-- =============================================================================
-- Photos: before, after, or other
-- =============================================================================

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS kind text;

UPDATE public.job_photos
SET kind = 'other'
WHERE kind IS NULL
   OR kind NOT IN ('before', 'after', 'other');

ALTER TABLE public.job_photos ALTER COLUMN kind SET DEFAULT 'other';
ALTER TABLE public.job_photos ALTER COLUMN kind SET NOT NULL;

DO $job_photos_kind$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_photos_kind_check'
      AND conrelid = 'public.job_photos'::regclass
  ) THEN
    ALTER TABLE public.job_photos
      ADD CONSTRAINT job_photos_kind_check
      CHECK (kind IN ('before', 'after', 'other'));
  END IF;
END
$job_photos_kind$;

COMMENT ON COLUMN public.job_photos.kind IS
  'before, after, or other. Existing rows default to other and stay on the job.';

-- =============================================================================
-- Invoice: attach photo files, separate from the existing link checkbox
-- =============================================================================

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS attach_job_photos boolean;

UPDATE public.invoices
SET attach_job_photos = false
WHERE attach_job_photos IS NULL;

ALTER TABLE public.invoices ALTER COLUMN attach_job_photos SET DEFAULT false;
ALTER TABLE public.invoices ALTER COLUMN attach_job_photos SET NOT NULL;

COMMENT ON COLUMN public.invoices.attach_job_photos IS
  'When true, the office send dialog starts with photo files attached. Links stay on include_job_photos. Default off, so existing invoices keep link-only mail until someone opts in.';

-- =============================================================================
-- Photos waiting for an admin to file them
-- The bot inserts with the service role. The office updates. Subs have no access.
-- A row here is not on the job until status becomes filed.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.pending_job_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  storage_path text NOT NULL,
  kind text NOT NULL DEFAULT 'other',
  suggested_job_id uuid,
  match_via text,
  match_label text,
  source_note text,
  byte_size integer,
  status text NOT NULL DEFAULT 'pending',
  filed_job_id uuid,
  filed_photo_id uuid,
  reviewed_at timestamptz,
  reviewed_by uuid
);

DO $pending_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_kind_check'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_kind_check
      CHECK (kind IN ('before', 'after', 'other'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_status_check'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_status_check
      CHECK (status IN ('pending', 'filed', 'dismissed'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_match_via_check'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_match_via_check
      CHECK (match_via IS NULL OR match_via IN ('work_order', 'address'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_storage_path_check'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_storage_path_check
      CHECK (storage_path ~ '^pending/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jpg$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_label_len'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_label_len
      CHECK (match_label IS NULL OR char_length(match_label) <= 160);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_note_len'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_note_len
      CHECK (source_note IS NULL OR char_length(source_note) <= 160);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_suggested_job_id_fkey'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_suggested_job_id_fkey
      FOREIGN KEY (suggested_job_id) REFERENCES public.jobs (id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_filed_job_id_fkey'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_filed_job_id_fkey
      FOREIGN KEY (filed_job_id) REFERENCES public.jobs (id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_filed_photo_id_fkey'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos
      ADD CONSTRAINT pending_job_photos_filed_photo_id_fkey
      FOREIGN KEY (filed_photo_id) REFERENCES public.job_photos (id) ON DELETE SET NULL;
  END IF;
END
$pending_constraints$;

CREATE INDEX IF NOT EXISTS pending_job_photos_pending_idx
  ON public.pending_job_photos (created_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS pending_job_photos_suggested_job_id_idx
  ON public.pending_job_photos (suggested_job_id);

CREATE INDEX IF NOT EXISTS pending_job_photos_filed_job_id_idx
  ON public.pending_job_photos (filed_job_id);

CREATE INDEX IF NOT EXISTS pending_job_photos_filed_photo_id_idx
  ON public.pending_job_photos (filed_photo_id);

COMMENT ON TABLE public.pending_job_photos IS
  'Photos pulled from a sub email, or otherwise not yet filed. An admin confirms the job and the before/after kind. Until then there is no job_photos row.';

REVOKE ALL ON TABLE public.pending_job_photos FROM PUBLIC, anon;
GRANT SELECT, UPDATE ON TABLE public.pending_job_photos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pending_job_photos TO service_role;
ALTER TABLE public.pending_job_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pending_job_photos_admin_select ON public.pending_job_photos;
CREATE POLICY pending_job_photos_admin_select
  ON public.pending_job_photos
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_admin()));

DROP POLICY IF EXISTS pending_job_photos_admin_update ON public.pending_job_photos;
CREATE POLICY pending_job_photos_admin_update
  ON public.pending_job_photos
  FOR UPDATE
  TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

-- =============================================================================
-- Rate-limit counter for office-upload-job-photo. No image bytes and no secret.
-- The browser cannot read or write it.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.photo_upload_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS photo_upload_attempts_created_at_idx
  ON public.photo_upload_attempts (created_at);

COMMENT ON TABLE public.photo_upload_attempts IS
  'Counts office-upload-job-photo calls so the function can rate-limit. Rows hold a timestamp only.';

REVOKE ALL ON TABLE public.photo_upload_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.photo_upload_attempts TO service_role;
ALTER TABLE public.photo_upload_attempts ENABLE ROW LEVEL SECURITY;

DO $attempt_seq$
DECLARE
  seq text;
BEGIN
  SELECT pg_get_serial_sequence('public.photo_upload_attempts', 'id') INTO seq;
  IF seq IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO service_role', seq);
  END IF;
END
$attempt_seq$;
