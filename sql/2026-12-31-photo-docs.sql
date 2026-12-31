-- Sumak Ops — photo categories, captions, share links, and a bucket size limit.
-- Project: nrnnpprcshkgroghhbro
--
-- Paste this whole file into the Supabase SQL Editor as role postgres.
-- Safe to run again. It does not email anyone, does not deploy functions,
-- and does not delete photo files or rewrite existing photo kinds.
--
-- Existing before / after / other photos keep those kinds.
-- Existing captions stay as they are. Two live rows already have a caption.
-- New kinds during and problem are allowed. other stays valid.
--
-- Later video, voice notes, and location can use media_type, taken_at,
-- preview_path, and extra. Those columns are added now so existing rows
-- do not need another rewrite later. This file does not record location.
--
-- After this file, deploy photo-share and publish the site.
-- Steps are in docs/photo-docs-phase1.md.
-- Do not deploy stripe-webhook for this change.

DO $need_photos$
BEGIN
  IF to_regclass('public.job_photos') IS NULL THEN
    RAISE EXCEPTION 'job_photos is missing.';
  END IF;
  IF to_regprocedure('public.is_admin()') IS NULL THEN
    RAISE EXCEPTION 'Run sql/2026-10-23-sub-access.sql first.';
  END IF;
END
$need_photos$;

-- =============================================================================
-- job_photos: keep caption, widen kind, add future media columns
-- =============================================================================

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS caption text;

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS media_type text;

UPDATE public.job_photos
SET media_type = 'photo'
WHERE media_type IS NULL
   OR media_type NOT IN ('photo', 'video', 'audio');

ALTER TABLE public.job_photos ALTER COLUMN media_type SET DEFAULT 'photo';
ALTER TABLE public.job_photos ALTER COLUMN media_type SET NOT NULL;

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS taken_at timestamptz;

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS preview_path text;

ALTER TABLE public.job_photos
  ADD COLUMN IF NOT EXISTS extra jsonb;

UPDATE public.job_photos
SET extra = '{}'::jsonb
WHERE extra IS NULL;

ALTER TABLE public.job_photos ALTER COLUMN extra SET DEFAULT '{}'::jsonb;
ALTER TABLE public.job_photos ALTER COLUMN extra SET NOT NULL;

DO $job_photos_kind$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_photos_kind_check'
      AND conrelid = 'public.job_photos'::regclass
  ) THEN
    ALTER TABLE public.job_photos DROP CONSTRAINT job_photos_kind_check;
  END IF;
  ALTER TABLE public.job_photos
    ADD CONSTRAINT job_photos_kind_check
    CHECK (kind IN ('before', 'during', 'after', 'problem', 'other'));
END
$job_photos_kind$;

DO $job_photos_media$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_photos_media_type_check'
      AND conrelid = 'public.job_photos'::regclass
  ) THEN
    ALTER TABLE public.job_photos
      ADD CONSTRAINT job_photos_media_type_check
      CHECK (media_type IN ('photo', 'video', 'audio'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_photos_caption_len'
      AND conrelid = 'public.job_photos'::regclass
  ) THEN
    ALTER TABLE public.job_photos
      ADD CONSTRAINT job_photos_caption_len
      CHECK (caption IS NULL OR char_length(caption) <= 500);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'job_photos_preview_path_len'
      AND conrelid = 'public.job_photos'::regclass
  ) THEN
    ALTER TABLE public.job_photos
      ADD CONSTRAINT job_photos_preview_path_len
      CHECK (preview_path IS NULL OR char_length(preview_path) <= 300);
  END IF;
END
$job_photos_media$;

COMMENT ON COLUMN public.job_photos.kind IS
  'before, during, after, problem, or other. Existing before/after/other rows keep that meaning.';
COMMENT ON COLUMN public.job_photos.caption IS
  'Optional note shown with the photo. Existing captions are left unchanged.';
COMMENT ON COLUMN public.job_photos.media_type IS
  'photo today. video and audio are reserved so later media does not rewrite existing rows.';
COMMENT ON COLUMN public.job_photos.taken_at IS
  'Optional capture time. Unused until a later phase writes it.';
COMMENT ON COLUMN public.job_photos.preview_path IS
  'Optional smaller preview object for later video. Unused for current photos.';
COMMENT ON COLUMN public.job_photos.extra IS
  'Reserved JSON for later fields such as location, after the owner approves that. Empty object on existing rows.';

-- =============================================================================
-- pending queue: same kinds, so a later bot upload can stage during/problem
-- =============================================================================

DO $pending_kind$
BEGIN
  IF to_regclass('public.pending_job_photos') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'pending_job_photos_kind_check'
      AND conrelid = 'public.pending_job_photos'::regclass
  ) THEN
    ALTER TABLE public.pending_job_photos DROP CONSTRAINT pending_job_photos_kind_check;
  END IF;
  ALTER TABLE public.pending_job_photos
    ADD CONSTRAINT pending_job_photos_kind_check
    CHECK (kind IN ('before', 'during', 'after', 'problem', 'other'));
END
$pending_kind$;

-- =============================================================================
-- Share links. The raw token is never stored. Only the SHA-256 hash is kept.
-- Anon cannot read this table. The photo-share function looks up the hash.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.photo_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid,
  job_id uuid NOT NULL,
  photo_id uuid,
  scope text NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  revoked_at timestamptz
);

ALTER TABLE public.photo_shares
  ALTER COLUMN expires_at SET DEFAULT (now() + interval '30 days');

DO $share_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_scope_check'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_scope_check
      CHECK (scope IN ('photo', 'job'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_scope_photo'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_scope_photo
      CHECK (
        (scope = 'job' AND photo_id IS NULL)
        OR (scope = 'photo' AND photo_id IS NOT NULL)
      );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_token_hash_key'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_token_hash_key UNIQUE (token_hash);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_token_hash_format'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_token_hash_format
      CHECK (token_hash ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_expiry_check'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_expiry_check
      CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 days');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_job_id_fkey'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_job_id_fkey
      FOREIGN KEY (job_id) REFERENCES public.jobs (id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'photo_shares_photo_id_fkey'
      AND conrelid = 'public.photo_shares'::regclass
  ) THEN
    ALTER TABLE public.photo_shares
      ADD CONSTRAINT photo_shares_photo_id_fkey
      FOREIGN KEY (photo_id) REFERENCES public.job_photos (id) ON DELETE CASCADE;
  END IF;
END
$share_constraints$;

CREATE INDEX IF NOT EXISTS photo_shares_job_id_idx
  ON public.photo_shares (job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS photo_shares_expires_at_idx
  ON public.photo_shares (expires_at)
  WHERE revoked_at IS NULL;

COMMENT ON TABLE public.photo_shares IS
  'Office-only photo share links. Default expiry is 30 days. token_hash is SHA-256 of the public token. No prices, sub names, or pay are stored here.';

CREATE OR REPLACE FUNCTION public.photo_shares_admin_only()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $fn$
DECLARE
  actor text := current_user;
  active_role text := nullif(current_setting('role', true), 'none');
BEGIN
  IF public.is_admin()
     OR actor IN ('postgres', 'service_role')
     OR active_role IN ('postgres', 'service_role')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Only the office can create photo share links';
END
$fn$;

DROP TRIGGER IF EXISTS photo_shares_admin_only_trigger ON public.photo_shares;
CREATE TRIGGER photo_shares_admin_only_trigger
  BEFORE INSERT OR UPDATE ON public.photo_shares
  FOR EACH ROW
  EXECUTE FUNCTION public.photo_shares_admin_only();

REVOKE ALL ON TABLE public.photo_shares FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.photo_shares TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.photo_shares TO service_role;
ALTER TABLE public.photo_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS photo_shares_admin_all ON public.photo_shares;
CREATE POLICY photo_shares_admin_all
  ON public.photo_shares
  FOR ALL
  TO authenticated
  USING ((SELECT public.is_admin()))
  WITH CHECK ((SELECT public.is_admin()));

CREATE TABLE IF NOT EXISTS public.photo_share_lookups (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS photo_share_lookups_created_at_idx
  ON public.photo_share_lookups (created_at);

COMMENT ON TABLE public.photo_share_lookups IS
  'Counts public photo-share opens so the function can rate-limit. Rows hold a timestamp only.';

REVOKE ALL ON TABLE public.photo_share_lookups FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.photo_share_lookups TO service_role;
ALTER TABLE public.photo_share_lookups ENABLE ROW LEVEL SECURITY;

DO $share_seq$
DECLARE
  seq text;
BEGIN
  SELECT pg_get_serial_sequence('public.photo_share_lookups', 'id') INTO seq;
  IF seq IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO service_role', seq);
  END IF;
END
$share_seq$;

-- Lookup used by photo-share. Returns only SUMAK-safe fields.
CREATE OR REPLACE FUNCTION public.photo_share_payload(p_token_hash text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  share public.photo_shares%ROWTYPE;
  job_address text;
  job_number text;
  job_date date;
  photos jsonb;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO share
  FROM public.photo_shares
  WHERE token_hash = p_token_hash
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF share.revoked_at IS NOT NULL OR share.expires_at <= now() THEN
    RETURN jsonb_build_object('expired', true);
  END IF;

  SELECT j.address, j.job_number, COALESCE(j.completed_at::date, j.scheduled_date)
    INTO job_address, job_number, job_date
  FROM public.jobs j
  WHERE j.id = share.job_id
    AND j.deleted_at IS NULL;

  IF job_number IS NULL AND job_address IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(item ORDER BY item->>'created_at'), '[]'::jsonb)
    INTO photos
  FROM (
    SELECT jsonb_build_object(
      'id', p.id,
      'kind', p.kind,
      'caption', p.caption,
      'created_at', p.created_at,
      'path', CASE
        WHEN position('/job-photos/' IN COALESCE(p.url, '')) > 0
          THEN split_part(substr(p.url, position('/job-photos/' IN p.url) + 12), '?', 1)
        ELSE NULL
      END
    ) AS item
    FROM public.job_photos p
    WHERE p.job_id = share.job_id
      AND COALESCE(p.media_type, 'photo') = 'photo'
      AND (share.scope = 'job' OR p.id = share.photo_id)
  ) q
  WHERE item->>'path' IS NOT NULL
    AND item->>'path' <> ''
    AND item->>'path' NOT LIKE 'pending/%';

  RETURN jsonb_build_object(
    'expired', false,
    'scope', share.scope,
    'expires_at', share.expires_at,
    'address', job_address,
    'job_number', job_number,
    'job_date', job_date,
    'photos', photos
  );
END
$fn$;

REVOKE ALL ON FUNCTION public.photo_share_payload(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.photo_share_payload(text) TO service_role;

-- =============================================================================
-- Bucket size limit. Existing files stay. New uploads over 20 MB are refused.
-- No MIME allow-list: message photos still upload the original image type.
-- 20 MB leaves room for those originals and the 12 MB bot cap.
-- =============================================================================

DO $bucket_limit$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'storage'
      AND table_name = 'buckets'
      AND column_name = 'file_size_limit'
  ) THEN
    UPDATE storage.buckets
    SET file_size_limit = 20971520
    WHERE id = 'job-photos';
  END IF;
END
$bucket_limit$;

SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'job_photos'
  AND column_name IN ('kind', 'caption', 'media_type', 'taken_at', 'preview_path', 'extra')
ORDER BY column_name;
