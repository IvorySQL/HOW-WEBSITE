\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('fc98746e-6119-4a8c-8c59-b1827ce26301','owner@auto-primary.example.test',now(),'{}'),
 ('fc98746e-6119-4a8c-8c59-b1827ce26302','admin@auto-primary.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26302';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,status,co_speakers) VALUES
 ('fc98746e-6119-4a8c-8c59-b1827ce26311','fc98746e-6119-4a8c-8c59-b1827ce26301','Accepted','Abstract','talk',30,'approved','[{"name":"Co","email":"co@auto-primary.example.test","bio":"Bio","company":"Company","photo":null}]'),
 ('fc98746e-6119-4a8c-8c59-b1827ce26312','fc98746e-6119-4a8c-8c59-b1827ce26301','Pending','Abstract','talk',30,'pending','[]');
INSERT INTO public.sessions(id,guest_email,title,abstract,type,duration,status,proposal_details) VALUES
 ('fc98746e-6119-4a8c-8c59-b1827ce26313','guest@auto-primary.example.test','Guest confirmed','Abstract','talk',30,'confirmed','{"full_name":"Guest speaker","bio":"Bio"}');
INSERT INTO public.speakers(id,name) VALUES ('fc98746e-6119-4a8c-8c59-b1827ce26321','Wrong manual selection');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='fc98746e-6119-4a8c-8c59-b1827ce26302';
SELECT public.publish_speaker('fc98746e-6119-4a8c-8c59-b1827ce26321');
UPDATE public.sessions SET speaker_id='fc98746e-6119-4a8c-8c59-b1827ce26321' WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26311';
DO $$ DECLARE primary_id uuid; co_id uuid; guest_id uuid; BEGIN
 SELECT speaker_id INTO primary_id FROM public.cfp_session_speakers WHERE session_id='fc98746e-6119-4a8c-8c59-b1827ce26311' AND position=0;
 SELECT speaker_id INTO co_id FROM public.cfp_session_speakers WHERE session_id='fc98746e-6119-4a8c-8c59-b1827ce26311' AND position=1;
 IF primary_id='fc98746e-6119-4a8c-8c59-b1827ce26321' THEN RAISE EXCEPTION 'Manual assignment changed primary identity'; END IF;
 PERFORM public.publish_speaker(co_id);
 BEGIN
  PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26311');
  RAISE EXCEPTION 'Published with an unpublished primary';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM public.published_sessions WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26311') THEN RAISE EXCEPTION 'Failed publication left public content'; END IF;
 PERFORM public.publish_speaker(primary_id);
 PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26311');
 IF NOT EXISTS(SELECT 1 FROM public.published_sessions WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26311' AND speaker_id=primary_id)
   OR NOT EXISTS(SELECT 1 FROM public.sessions WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26311' AND speaker_id=primary_id AND publication_status='published') THEN RAISE EXCEPTION 'Publication did not resolve the actual submitter'; END IF;
 BEGIN
  PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26312');
  RAISE EXCEPTION 'Pending proposal was published';
 EXCEPTION WHEN check_violation THEN NULL; END;
 SELECT speaker_id INTO guest_id FROM public.cfp_session_speakers WHERE session_id='fc98746e-6119-4a8c-8c59-b1827ce26313' AND position=0;
 PERFORM public.publish_speaker(guest_id);
 PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26313');
 IF NOT EXISTS(SELECT 1 FROM public.published_sessions WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26313' AND speaker_id=guest_id) THEN RAISE EXCEPTION 'Guest primary was not used'; END IF;
END $$;
SET LOCAL request.jwt.claim.sub='fc98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
 BEGIN
  PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26311');
  RAISE EXCEPTION 'Owner published without admin';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
UPDATE public.sessions SET withdrawn_at=now() WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26312';
SET LOCAL request.jwt.claim.sub='fc98746e-6119-4a8c-8c59-b1827ce26302';
DO $$ BEGIN
 BEGIN
  PERFORM public.publish_session('fc98746e-6119-4a8c-8c59-b1827ce26312');
  RAISE EXCEPTION 'Withdrawn proposal published';
 EXCEPTION WHEN check_violation THEN NULL; END;
 PERFORM public.unpublish_session('fc98746e-6119-4a8c-8c59-b1827ce26311');
 IF EXISTS(SELECT 1 FROM public.published_sessions WHERE id='fc98746e-6119-4a8c-8c59-b1827ce26311') THEN RAISE EXCEPTION 'Unpublish failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS automatic primary resolution, visibility checks, account/guest sessions, admin authorization and unpublishing';
