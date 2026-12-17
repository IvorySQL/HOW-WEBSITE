\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
  ('ac98746e-6119-4a8c-8c59-b1827ce26301','owner@confirmation-check.example.test',now(),'{}'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26302','other@confirmation-check.example.test',now(),'{}'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26303','admin@confirmation-check.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26303';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,status) VALUES
  ('ac98746e-6119-4a8c-8c59-b1827ce26311','ac98746e-6119-4a8c-8c59-b1827ce26301','Accepted','Abstract','talk',30,'approved'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26312','ac98746e-6119-4a8c-8c59-b1827ce26302','Other owner','Abstract','talk',30,'approved'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26313','ac98746e-6119-4a8c-8c59-b1827ce26301','Pending','Abstract','talk',30,'pending'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26314','ac98746e-6119-4a8c-8c59-b1827ce26301','Waitlisted','Abstract','talk',30,'waitlisted'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26315','ac98746e-6119-4a8c-8c59-b1827ce26301','Rejected','Abstract','talk',30,'rejected'),
  ('ac98746e-6119-4a8c-8c59-b1827ce26316','ac98746e-6119-4a8c-8c59-b1827ce26301','Tampering','Abstract','talk',30,'approved');
INSERT INTO public.sessions(id,guest_email,title,abstract,type,duration,status) VALUES
  ('ac98746e-6119-4a8c-8c59-b1827ce26317','guest@confirmation-check.example.test','Guest','Abstract','talk',30,'approved');
INSERT INTO public.speakers(id,name) VALUES ('ac98746e-6119-4a8c-8c59-b1827ce26331','Speaker');
INSERT INTO public.published_speakers(id,name,published_at) VALUES ('ac98746e-6119-4a8c-8c59-b1827ce26331','Speaker',now());

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = 'ac98746e-6119-4a8c-8c59-b1827ce26303';
UPDATE public.sessions SET speaker_id='ac98746e-6119-4a8c-8c59-b1827ce26331' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
SELECT public.publish_session('ac98746e-6119-4a8c-8c59-b1827ce26311');

SET LOCAL request.jwt.claim.sub = 'ac98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE public.sessions SET status='confirmed' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
DO $$ DECLARE item uuid; n int; BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND status='confirmed' AND publication_status='published' AND speaker_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Owner confirmation changed publication or speaker assignment';
  END IF;
  UPDATE public.sessions SET status='confirmed' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26312';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Another owner confirmed a proposal'; END IF;
  FOREACH item IN ARRAY ARRAY['ac98746e-6119-4a8c-8c59-b1827ce26313','ac98746e-6119-4a8c-8c59-b1827ce26314','ac98746e-6119-4a8c-8c59-b1827ce26315']::uuid[] LOOP
    BEGIN
      UPDATE public.sessions SET status='confirmed' WHERE id=item;
      RAISE EXCEPTION 'Unaccepted proposal confirmed';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  BEGIN
    UPDATE public.sessions SET status='confirmed',admin_feedback='Forged feedback' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26316';
    RAISE EXCEPTION 'Confirmation permitted workflow tampering';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.sessions SET status='approved' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26313';
    RAISE EXCEPTION 'Owner self-approved a proposal';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.sessions SET status='approved' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
    RAISE EXCEPTION 'Owner changed a confirmed proposal back to accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

SET LOCAL request.jwt.claim.sub = 'ac98746e-6119-4a8c-8c59-b1827ce26303';
UPDATE public.sessions SET status='confirmed' WHERE id IN ('ac98746e-6119-4a8c-8c59-b1827ce26312','ac98746e-6119-4a8c-8c59-b1827ce26317');
-- Confirmed proposals can still be published or republished.
SELECT public.publish_session('ac98746e-6119-4a8c-8c59-b1827ce26311');
DO $$ DECLARE preview jsonb; BEGIN
  IF (SELECT count(*) FROM public.sessions WHERE id IN ('ac98746e-6119-4a8c-8c59-b1827ce26312','ac98746e-6119-4a8c-8c59-b1827ce26317') AND status='confirmed')<>2 THEN
    RAISE EXCEPTION 'Admin could not confirm account and guest sessions';
  END IF;
  preview := public.notification_preview('{"audience":"confirmed","mode":"result"}');
  IF (preview->>'count')::int<>2 OR preview->'rows'->0->>'proposal_status'<>'confirmed' THEN
    RAISE EXCEPTION 'Confirmed notification audience is incorrect';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS owner/admin confirmation, review restrictions, RLS, publication and notification audience';
