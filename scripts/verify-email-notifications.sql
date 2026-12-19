\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('dc98746e-6119-4a8c-8c59-b1827ce26301','owner@email-notify.example.test',now(),'{}'),
 ('dc98746e-6119-4a8c-8c59-b1827ce26302','admin@email-notify.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='dc98746e-6119-4a8c-8c59-b1827ce26302';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='dc98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
 BEGIN
  PERFORM public.email_notification_history();
  RAISE EXCEPTION 'Non-admin read email history';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.email_notification_claim('dc98746e-6119-4a8c-8c59-b1827ce26311','{"rows":[{}]}');
  RAISE EXCEPTION 'Non-admin claimed a send';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL request.jwt.claim.sub='dc98746e-6119-4a8c-8c59-b1827ce26302';
DO $$ DECLARE job jsonb; retried jsonb; BEGIN
 job:=public.email_notification_claim('dc98746e-6119-4a8c-8c59-b1827ce26311','{"rows":[{},{}]}');
 BEGIN
  PERFORM public.email_notification_claim('dc98746e-6119-4a8c-8c59-b1827ce26311','{"rows":[{},{}]}');
  RAISE EXCEPTION 'Concurrent send claimed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EMAIL_BUSY' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.email_notification_claim('dc98746e-6119-4a8c-8c59-b1827ce26311','{"rows":[{}]}');
  RAISE EXCEPTION 'Changed payload accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EMAIL_REQUEST_CHANGED' THEN RAISE; END IF; END;
 PERFORM public.email_notification_checkpoint((job->>'id')::uuid,(job->>'claim_token')::uuid,'["provider-1"]','retryable','EMAIL_PROVIDER_ERROR');
 retried:=public.email_notification_claim((job->>'id')::uuid);
 IF retried->'provider_ids'<>'["provider-1"]'::jsonb THEN RAISE EXCEPTION 'Lost completed batches'; END IF;
 BEGIN
  PERFORM public.email_notification_checkpoint((job->>'id')::uuid,(job->>'claim_token')::uuid,'["provider-1","provider-2"]','sent');
  RAISE EXCEPTION 'Expired lease changed history';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EMAIL_BUSY' THEN RAISE; END IF; END;
 PERFORM public.email_notification_checkpoint((retried->>'id')::uuid,(retried->>'claim_token')::uuid,'["provider-1","provider-2"]','sent');
 job:=public.email_notification_claim((job->>'id')::uuid);
 IF job->>'status'<>'sent' THEN RAISE EXCEPTION 'Completed send reopened'; END IF;
 IF (public.email_notification_history((job->>'id')::uuid)->0) ? 'claim_token' THEN RAISE EXCEPTION 'History leaked lease'; END IF;
END $$;
SELECT 'PASS email admin authorization, durable claims, immutable payloads, retry progress and completed-send idempotency';
ROLLBACK;
