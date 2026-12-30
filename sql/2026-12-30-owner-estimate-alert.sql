-- Sumak Ops — email the office when a client responds to an estimate.
-- Project: nrnnpprcshkgroghhbro
--
-- Paste this WHOLE file into the Supabase SQL editor as postgres and run it once.
-- Safe to run again. It does not change existing estimate or invoice rows.
-- It does not email anyone by itself.
--
-- After it succeeds:
--   1. Deploy the owner-alert function (JWT check off):
--        supabase functions deploy notify-owner --project-ref nrnnpprcshkgroghhbro --no-verify-jwt
--   2. Deploy the hardened push function (JWT check can stay on):
--        supabase functions deploy send-push --project-ref nrnnpprcshkgroghhbro
--   3. Confirm function secrets already used by the other mailers:
--        RESEND_API_KEY, CRON_SECRET (same value as Vault cron_secret)
--      Optional but recommended: store the service role key in Vault so the
--      push trigger can send Authorization: Bearer <key> without putting the
--      key in this file:
--        select vault.create_secret('<service role key from the dashboard>', 'service_role_key');
--      If that secret is missing, the trigger still calls the functions with
--      x-cron-secret from Vault cron_secret.
--   4. Merge / deploy the website so the admin push banner can re-subscribe
--      this device.
--
-- The public quote page still saves the client response and still writes the
-- in-app bell notification. Email is extra. A mail or push failure must not
-- undo the client's answer.

-- ---------------------------------------------------------------------------
-- Shared HTTP helper. Reads Vault. Never prints a secret. Never raises to
-- the caller, so a missing Vault or a down function cannot roll back a quote
-- response or a card payment.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_edge_function(p_path text, p_body jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, extensions, vault, pg_temp
AS $fn$
DECLARE
  v_key text;
  v_cron text;
  v_headers jsonb;
BEGIN
  IF p_path IS NULL OR p_path !~ '^[a-z0-9-]{3,64}$' THEN
    RETURN;
  END IF;
  v_key := NULL;
  v_cron := NULL;
  BEGIN
    SELECT
      max(decrypted_secret) FILTER (WHERE name = 'service_role_key'),
      max(decrypted_secret) FILTER (WHERE name = 'cron_secret')
    INTO v_key, v_cron
    FROM vault.decrypted_secrets
    WHERE name IN ('service_role_key', 'cron_secret');
  EXCEPTION
    WHEN OTHERS THEN
      v_key := NULL;
      v_cron := NULL;
  END;
  v_key := NULLIF(btrim(coalesce(v_key, '')), '');
  v_cron := NULLIF(btrim(coalesce(v_cron, '')), '');
  IF v_key IS NULL AND v_cron IS NULL THEN
    RAISE NOTICE 'edge call skipped: vault has neither service_role_key nor cron_secret';
    RETURN;
  END IF;
  v_headers := jsonb_strip_nulls(jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', CASE WHEN v_key IS NULL THEN NULL ELSE 'Bearer ' || v_key END,
    'x-cron-secret', v_cron
  ));
  BEGIN
    PERFORM net.http_post(
      url := 'https://nrnnpprcshkgroghhbro.supabase.co/functions/v1/' || p_path,
      headers := v_headers,
      body := coalesce(p_body, '{}'::jsonb),
      timeout_milliseconds := 10000
    );
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'edge call was not queued';
  END;
END
$fn$;

REVOKE ALL ON FUNCTION public.notify_edge_function(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notify_edge_function(text, jsonb) TO postgres, service_role;

-- ---------------------------------------------------------------------------
-- Public quote response. Same save + in-app notification as the live
-- function. After that, queue one office email. A second tap still returns
-- already_responded and does not send another email.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.respond_to_quote(
  p_token text,
  p_response text,
  p_note text DEFAULT NULL,
  p_selected jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_est public.estimates%ROWTYPE;
BEGIN
  SELECT * INTO v_est
  FROM public.estimates
  WHERE public_token = p_token
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  IF v_est.client_response IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'already_responded', 'response', v_est.client_response);
  END IF;

  IF p_response NOT IN ('Accepted', 'Declined', 'Changes Requested') THEN
    RETURN jsonb_build_object('error', 'invalid_response');
  END IF;

  UPDATE public.estimates
  SET client_response = p_response,
      client_response_at = now(),
      client_note = p_note,
      client_selected_items = p_selected,
      status = CASE WHEN p_response = 'Accepted' THEN 'Approved' ELSE status END
  WHERE id = v_est.id;

  INSERT INTO public.notifications (recipient_role, message, link_type, link_id)
  VALUES (
    'admin',
    'Client ' || p_response || ': estimate ' || v_est.estimate_number ||
      COALESCE(' — "' || p_note || '"', ''),
    'estimate',
    v_est.id
  );

  BEGIN
    PERFORM public.notify_edge_function(
      'notify-owner',
      jsonb_build_object('kind', 'estimate_response', 'estimate_id', v_est.id)
    );
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'owner estimate email was not queued';
  END;

  RETURN jsonb_build_object('ok', true, 'response', p_response);
END
$fn$;

REVOKE ALL ON FUNCTION public.respond_to_quote(text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_to_quote(text, text, text, jsonb) TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Push trigger. The previous version stored a service role key in the
-- function body. This one reads Vault, same as notify_edge_function.
-- A failed push still leaves the in-app notification in place.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trigger_send_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, extensions, vault, pg_temp
AS $fn$
BEGIN
  BEGIN
    PERFORM public.notify_edge_function(
      'send-push',
      jsonb_build_object('record', to_jsonb(NEW))
    );
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'send-push was not called';
  END;
  RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION public.trigger_send_push() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_send_push() TO postgres, service_role;

DROP TRIGGER IF EXISTS send_push_on_notification ON public.notifications;
CREATE TRIGGER send_push_on_notification
  AFTER INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_send_push();

-- ---------------------------------------------------------------------------
-- Card payment. Same live apply_stripe_invoice_payment rules. After the
-- in-app notification, queue one office email. A repeat of the same payment
-- intent still returns already and does not send another email.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_stripe_invoice_payment(
  p_invoice_id uuid,
  p_payment_intent_id text,
  p_fee numeric,
  p_fee_percent numeric,
  p_session_id text,
  p_paid_on date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_row public.invoices%ROWTYPE;
  v_pi text;
  v_fee numeric;
  v_percent numeric;
  v_session text;
  v_paid_on date;
  v_message text;
BEGIN
  IF p_invoice_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invoice required');
  END IF;
  v_pi := btrim(COALESCE(p_payment_intent_id, ''));
  IF v_pi !~ '^pi_[A-Za-z0-9]+$' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'payment intent required');
  END IF;
  IF p_fee IS NULL OR p_fee < 0 OR p_fee > 100000 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fee required');
  END IF;
  v_fee := round(p_fee, 2);
  IF p_fee_percent IS NOT NULL AND (p_fee_percent < 0 OR p_fee_percent > 25) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'fee percent');
  END IF;
  v_percent := CASE WHEN p_fee_percent IS NULL THEN NULL ELSE round(p_fee_percent, 2) END;
  v_session := NULLIF(btrim(COALESCE(p_session_id, '')), '');
  IF v_session IS NOT NULL AND v_session !~ '^cs_(test|live)_[A-Za-z0-9]+$' THEN
    v_session := NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.invoices
  WHERE id = p_invoice_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_found');
  END IF;

  IF v_row.status = 'Paid' AND v_row.payment_reference IS NOT DISTINCT FROM v_pi THEN
    UPDATE public.invoices
       SET card_fee = COALESCE(card_fee, v_fee),
           card_fee_percent = COALESCE(card_fee_percent, v_percent),
           stripe_checkout_session_id = COALESCE(stripe_checkout_session_id, v_session)
     WHERE id = p_invoice_id;
    RETURN jsonb_build_object('ok', true, 'already', true, 'invoice_id', p_invoice_id);
  END IF;

  IF v_row.status = 'Paid' THEN
    RETURN jsonb_build_object('ok', true, 'ignored', true, 'reason', 'already_paid', 'invoice_id', p_invoice_id);
  END IF;

  IF v_row.status NOT IN ('Unpaid', 'Overdue') THEN
    RETURN jsonb_build_object('ok', true, 'ignored', true, 'reason', 'status', 'invoice_id', p_invoice_id);
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.invoices other
    WHERE other.payment_reference = v_pi
      AND other.payment_method = 'Card (Stripe)'
      AND other.id <> p_invoice_id
  ) THEN
    RETURN jsonb_build_object('ok', true, 'ignored', true, 'reason', 'duplicate_payment');
  END IF;

  v_paid_on := COALESCE(p_paid_on, (timezone('America/Boise', now()))::date);

  UPDATE public.invoices
     SET status = 'Paid',
         payment_method = 'Card (Stripe)',
         payment_reference = v_pi,
         card_fee = v_fee,
         card_fee_percent = COALESCE(v_percent, card_fee_percent),
         paid_on = v_paid_on,
         paid_at = COALESCE(paid_at, now()),
         stripe_checkout_session_id = COALESCE(v_session, stripe_checkout_session_id)
   WHERE id = p_invoice_id
     AND status IN ('Unpaid', 'Overdue');

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'ignored', true, 'reason', 'status', 'invoice_id', p_invoice_id);
  END IF;

  v_message := left(
    'Invoice ' || COALESCE(v_row.invoice_number, 'invoice')
      || ' paid by card'
      || ' · card fee $' || to_char(v_fee, 'FM999990.00'),
    500
  );
  INSERT INTO public.notifications (recipient_role, recipient_sub_id, message, link_type, link_id)
  VALUES ('admin', NULL, v_message, 'invoice', p_invoice_id);

  BEGIN
    PERFORM public.notify_edge_function(
      'notify-owner',
      jsonb_build_object('kind', 'invoice_paid', 'invoice_id', p_invoice_id)
    );
  EXCEPTION
    WHEN OTHERS THEN
      RAISE NOTICE 'owner invoice email was not queued';
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'already', false,
    'ignored', false,
    'invoice_id', p_invoice_id,
    'payment_reference', v_pi,
    'card_fee', v_fee
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', true, 'ignored', true, 'reason', 'duplicate_payment');
END
$fn$;

REVOKE ALL ON FUNCTION public.apply_stripe_invoice_payment(uuid, text, numeric, numeric, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_stripe_invoice_payment(uuid, text, numeric, numeric, text, date) TO service_role;

NOTIFY pgrst, 'reload schema';

-- Read-only check. Expect respond_to_quote, notify_edge_function,
-- trigger_send_push, and apply_stripe_invoice_payment.
SELECT p.proname, p.prosecdef
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'respond_to_quote',
    'notify_edge_function',
    'trigger_send_push',
    'apply_stripe_invoice_payment'
  )
ORDER BY p.proname;
