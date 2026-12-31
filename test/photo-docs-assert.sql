-- Local check only. Do not run this against the Sumak Ops project.
-- Proves new photo kinds, captions, share rows, and that a sub cannot open shares.

\set ON_ERROR_STOP on
RESET ROLE;

DO $docs$
DECLARE
  got text;
  cap text;
  media text;
  extra jsonb;
  n bigint;
BEGIN
  SELECT kind, caption INTO got, cap
  FROM public.job_photos
  WHERE id = 'e9e9e9e9-e9e9-49e9-89e9-e9e9e9e9e9e9';
  IF got IS DISTINCT FROM 'other' THEN
    RAISE EXCEPTION 'existing photo kind changed to %', got;
  END IF;

  UPDATE public.job_photos
  SET caption = 'Keep this note'
  WHERE id = 'e9e9e9e9-e9e9-49e9-89e9-e9e9e9e9e9e9';

  INSERT INTO public.job_photos (id, job_id, url, kind, caption, media_type)
  VALUES (
    'd1d1d1d1-d1d1-41d1-81d1-d1d1d1d1d1d1',
    '11111111-1111-4111-8111-111111111111',
    'https://example.test/job-photos/11111111-1111-4111-8111-111111111111/during.jpg',
    'during',
    'Gate was open',
    'photo'
  );
  INSERT INTO public.job_photos (id, job_id, url, kind)
  VALUES (
    'd2d2d2d2-d2d2-42d2-82d2-d2d2d2d2d2d2',
    '11111111-1111-4111-8111-111111111111',
    'https://example.test/job-photos/11111111-1111-4111-8111-111111111111/problem.jpg',
    'problem'
  );

  BEGIN
    INSERT INTO public.job_photos (job_id, url, kind)
    VALUES ('11111111-1111-4111-8111-111111111111', 'https://example.test/bad.jpg', 'price');
    RAISE EXCEPTION 'bad photo kind was accepted';
  EXCEPTION
    WHEN check_violation THEN
      NULL;
  END;

  SELECT p.media_type, p.extra INTO media, extra
  FROM public.job_photos p
  WHERE p.id = 'd1d1d1d1-d1d1-41d1-81d1-d1d1d1d1d1d1';
  IF media IS DISTINCT FROM 'photo' THEN
    RAISE EXCEPTION 'media_type defaulted to %', media;
  END IF;
  IF extra IS DISTINCT FROM '{}'::jsonb THEN
    RAISE EXCEPTION 'extra defaulted to %', extra;
  END IF;

  SELECT caption INTO cap
  FROM public.job_photos
  WHERE id = 'e9e9e9e9-e9e9-49e9-89e9-e9e9e9e9e9e9';
  IF cap IS DISTINCT FROM 'Keep this note' THEN
    RAISE EXCEPTION 'caption was not stored';
  END IF;

  INSERT INTO public.photo_shares (job_id, scope, token_hash, expires_at)
  VALUES (
    '11111111-1111-4111-8111-111111111111',
    'job',
    repeat('a', 64),
    now() + interval '30 days'
  );

  IF public.photo_share_payload(repeat('a', 64)) ->> 'job_number' IS DISTINCT FROM 'SMK-A' THEN
    RAISE EXCEPTION 'share payload missed the job';
  END IF;
  IF public.photo_share_payload(repeat('a', 64))::text ~* 'client_price|sub_pay|margin' THEN
    RAISE EXCEPTION 'share payload leaked money fields';
  END IF;

  SELECT file_size_limit INTO n FROM storage.buckets WHERE id = 'job-photos';
  IF n IS DISTINCT FROM 20971520 THEN
    RAISE EXCEPTION 'job-photos size limit is %', n;
  END IF;
END
$docs$;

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
  SELECT count(*) INTO n FROM public.photo_shares;
  IF n <> 0 THEN
    RAISE EXCEPTION 'sub saw % photo shares', n;
  END IF;

  BEGIN
    INSERT INTO public.photo_shares (job_id, scope, token_hash, expires_at)
    VALUES ('11111111-1111-4111-8111-111111111111', 'job', repeat('b', 64), now() + interval '1 day');
    RAISE EXCEPTION 'sub created a photo share';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
    WHEN raise_exception THEN
      IF SQLERRM <> 'Only the office can create photo share links' THEN
        RAISE;
      END IF;
  END;

  BEGIN
    PERFORM public.photo_share_payload(repeat('a', 64));
    RAISE EXCEPTION 'sub executed photo_share_payload';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL;
  END;

  SELECT count(*) INTO n FROM public.job_photos WHERE kind IN ('during', 'problem');
  IF n <> 2 THEN
    RAISE EXCEPTION 'sub saw % during/problem photos on the assigned job', n;
  END IF;

  SELECT count(*) INTO n
  FROM public.job_photos
  WHERE job_id = '22222222-2222-4222-8222-222222222222';
  IF n <> 0 THEN
    RAISE EXCEPTION 'sub saw another job photo';
  END IF;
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
  SELECT count(*) INTO n FROM public.photo_shares;
  IF n <> 1 THEN
    RAISE EXCEPTION 'admin saw % photo shares', n;
  END IF;
END
$admin$;

RESET ROLE;
SELECT 'PHOTO_DOCS_OK' AS result;
