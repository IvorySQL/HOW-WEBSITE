\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('ac98746e-6119-4a8c-8c59-b1827ce26301','session-page@example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26301';
SET LOCAL request.jwt.claim.sub='ac98746e-6119-4a8c-8c59-b1827ce26301';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,status,proposal_details,co_speakers) VALUES
 ('ac98746e-6119-4a8c-8c59-b1827ce26311','ac98746e-6119-4a8c-8c59-b1827ce26301','Public title','Public abstract','talk',30,'approved',
 '{"language":"en","full_name":"Primary","company":"Company","position":"Engineer","bio":"Primary bio","outline":"Private outline","photo_url":null}',
 '[{"name":"Co speaker","email":"private-co@example.test","company":"Co company","bio":"Co bio","photo":null}]');
DO $$ DECLARE sp uuid; result jsonb; BEGIN
 IF EXISTS (SELECT 1 FROM public.published_sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311') THEN RAISE EXCEPTION 'Acceptance automatically published the session'; END IF;
 SELECT speaker_id INTO sp FROM public.cfp_session_speakers WHERE session_id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND position=0;
 PERFORM public.publish_speaker(sp);
 PERFORM public.publish_session('ac98746e-6119-4a8c-8c59-b1827ce26311');
 SELECT to_jsonb(p) INTO result FROM public.published_sessions p WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
 IF result->>'language'<>'en' OR result#>>'{co_speakers,0,name}'<>'Co speaker' OR result#>>'{co_speakers,0,bio}'<>'Co bio' THEN RAISE EXCEPTION 'Public session details incomplete'; END IF;
 IF result::text LIKE '%private-co%' OR result::text LIKE '%Private outline%' OR result::text LIKE '%profile_id%' THEN RAISE EXCEPTION 'Private data leaked'; END IF;
END $$;
UPDATE public.sessions SET title='Unpublished edit',slides_url='https://example.test/slides.pdf' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
SET LOCAL ROLE anon;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.published_sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND slides_url='https://example.test/slides.pdf' AND title='Public title') THEN RAISE EXCEPTION 'Media refresh failed or published unrelated draft changes'; END IF;
 BEGIN
  PERFORM private.session_public_co_speakers('ac98746e-6119-4a8c-8c59-b1827ce26311');
  RAISE EXCEPTION 'Anonymous access to private speaker lookup';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT public.unpublish_session('ac98746e-6119-4a8c-8c59-b1827ce26311');
UPDATE public.sessions SET video_url='https://example.test/recording.mp4' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.published_sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311') THEN RAISE EXCEPTION 'Media upload republished hidden session'; END IF;
END $$;
UPDATE public.sessions SET status='confirmed' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
SELECT public.publish_session('ac98746e-6119-4a8c-8c59-b1827ce26311');
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.published_sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND video_url='https://example.test/recording.mp4') THEN RAISE EXCEPTION 'Confirmed session failed to publish'; END IF;
END $$;
ROLLBACK;
