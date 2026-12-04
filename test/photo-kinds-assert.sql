-- Local check only. Do not run this against the Sumak Ops project.
-- Proves photo kinds, the review queue, and that a sub cannot see either.

\set ON_ERROR_STOP on
RESET ROLE;

DO $kinds$
DECLARE
  got text;
  attached boolean;
BEGIN
  SELECT kind INTO got FROM public.job_photos WHERE id = 'e9e9e9e9-e9e9-49e9-89e9-e9e9e9e9e9e9';
  IF got IS DISTINCT FROM 'other' THEN
    RAISE EXCEPTION 'existing photo kind is %', got;
  END IF;

  BEGIN
    INSERT INTO public.job_photos (job_id, url, kind)
    VALUES ('11111111-1111-4111-8111-111111111111', 'https://example.test/bad.jpg', 'price');
    RAISE EXCEPTION 'bad photo kind was accepted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  INSERT INTO public.invoices (id, invoice_number, total, status)
  VALUES ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', 'INV-PHOTO', 12.00, 'Unpaid');
  SELECT attach_job_photos INTO attached
  FROM public.invoices WHERE id = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  IF attached IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'attach_job_photos defaulted to %', attached;
  END IF;

  INSERT INTO public.pending_job_photos (
    id, storage_path, kind, suggested_job_id, match_via, match_label, status
  ) VALUES (
    'abababab-abab-4bab-8bab-abababababab',
    'pending/abababab-abab-4bab-8bab-abababababab.jpg',
    'before',
    '11111111-1111-4111-8111-111111111111',
    'work_order',
    'SMK-TEST',
    'pending'
  );
  INSERT INTO storage.objects (id, bucket_id, name) VALUES (
    'f7f7f7f7-f7f7-47f7-87f7-f7f7f7f7f7f7',
    'job-photos',
    'pending/abababab-abab-4bab-8bab-abababababab.jpg'
  );
  INSERT INTO public.photo_upload_attempts (created_at) VALUES (now());
END
$kinds$;

SELECT set_config('request.jwt.claim.sub', 'aaaa2222-2222-4222-8222-222222222222', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"aaaa2222-2222-4222-8222-222222222222","role":"authenticated"}',
  false
);
SET ROLE authenticated;

DO $sub$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM public.pending_job_photos;
  IF n <> 0 THEN
    RAISE EXCEPTION 'sub saw % pending photos', n;
  END IF;

  SELECT count(*) INTO n FROM public.job_photos WHERE kind = 'before' OR kind = 'after' OR kind = 'other';
  IF n <> 1 THEN
    RAISE EXCEPTION 'sub saw % job photos after the kind column', n;
  END IF;

  SELECT count(*) INTO n FROM storage.objects WHERE name LIKE 'pending/%';
  IF n <> 0 THEN
    RAISE EXCEPTION 'sub saw a staged photo file';
  END IF;

  UPDATE public.pending_job_photos SET status = 'filed' WHERE id = 'abababab-abab-4bab-8bab-abababababab';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN
    RAISE EXCEPTION 'sub filed a pending photo';
  END IF;

  BEGIN
    INSERT INTO public.pending_job_photos (storage_path, kind)
    VALUES ('pending/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg', 'after');
    RAISE EXCEPTION 'sub inserted a pending photo';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    PERFORM 1 FROM public.photo_upload_attempts;
    RAISE EXCEPTION 'sub read the upload counter';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;
END
$sub$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub', 'aaaa1111-1111-4111-8111-111111111111', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SELECT set_config(
  'request.jwt.claims',
  '{"sub":"aaaa1111-1111-4111-8111-111111111111","role":"authenticated"}',
  false
);
SET ROLE authenticated;

DO $admin$
DECLARE
  n int;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'admin JWT was not an admin';
  END IF;
  SELECT count(*) INTO n FROM public.pending_job_photos WHERE status = 'pending';
  IF n <> 1 THEN
    RAISE EXCEPTION 'admin saw % pending photos', n;
  END IF;
  SELECT count(*) INTO n
  FROM public.pending_job_photos
  WHERE suggested_job_id = '11111111-1111-4111-8111-111111111111';
  IF n <> 1 THEN
    RAISE EXCEPTION 'admin could not see the suggested job';
  END IF;
END
$admin$;

RESET ROLE;
SELECT 'PHOTO_KINDS_OK' AS result;
