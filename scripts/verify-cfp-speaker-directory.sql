\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('ec98746e-6119-4a8c-8c59-b1827ce26301','owner@directory-check.example.test',now(),'{}'),
 ('ec98746e-6119-4a8c-8c59-b1827ce26302','manual@directory-check.example.test',now(),'{}'),
 ('ec98746e-6119-4a8c-8c59-b1827ce26303','admin@directory-check.example.test',now(),'{}'),
 ('ec98746e-6119-4a8c-8c59-b1827ce26304','claim@directory-check.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26303';
INSERT INTO public.speakers(id,profile_id,name,bio) VALUES('ec98746e-6119-4a8c-8c59-b1827ce26321','ec98746e-6119-4a8c-8c59-b1827ce26302','Manual name','Manual bio');
UPDATE public.site_settings_releases SET payload=payload || '{"cfp_enabled":"true","cfp_deadline":""}' WHERE is_current;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ DECLARE details jsonb:='{"language":"en","full_name":"Primary","company":"Company","position":"Engineer","bio":"Primary bio","outline":"","photo_url":null}';
 co jsonb:='[{"name":"Co speaker","email":"co@directory-check.example.test","company":"Co company","bio":"Co bio","photo":"/9j/AQL/2Q=="}]';
BEGIN
 INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,proposal_details,co_speakers) VALUES
 ('ec98746e-6119-4a8c-8c59-b1827ce26311',auth.uid(),'First','Abstract','talk',30,details,co),
 ('ec98746e-6119-4a8c-8c59-b1827ce26312',auth.uid(),'Second','Abstract','talk',30,details,co);
 IF EXISTS(SELECT 1 FROM public.cfp_session_speakers) THEN RAISE EXCEPTION 'Non-admin can read speaker associations'; END IF;
 IF EXISTS(SELECT 1 FROM public.speakers) THEN RAISE EXCEPTION 'Non-admin can read draft speakers'; END IF;
 BEGIN
  INSERT INTO public.cfp_session_speakers(session_id,speaker_id,position,role) VALUES('ec98746e-6119-4a8c-8c59-b1827ce26311','ec98746e-6119-4a8c-8c59-b1827ce26321',0,'primary');
  RAISE EXCEPTION 'Owner can forge speaker associations';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.sessions SET co_speakers=jsonb_set(co_speakers,'{0,bio}','"Updated bio"') WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26312';
END $$;
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ DECLARE n int; v_co uuid; BEGIN
 SELECT count(DISTINCT speaker_id) INTO n FROM public.cfp_session_speakers WHERE session_id IN ('ec98746e-6119-4a8c-8c59-b1827ce26311','ec98746e-6119-4a8c-8c59-b1827ce26312');
 IF n<>2 THEN RAISE EXCEPTION 'Repeat submissions duplicated speakers'; END IF;
 SELECT speaker_id INTO v_co FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26311' AND role='co';
 IF NOT EXISTS(SELECT 1 FROM public.speakers WHERE id=v_co AND bio='Updated bio' AND avatar_url='data:image/jpeg;base64,/9j/AQL/2Q==' AND publication_status='draft') THEN RAISE EXCEPTION 'Draft co-speaker sync or photo failed'; END IF;
 IF EXISTS(SELECT 1 FROM public.published_speakers WHERE id=v_co) THEN RAISE EXCEPTION 'CFP published a speaker automatically'; END IF;
 UPDATE public.speakers SET bio='Admin curated bio' WHERE id=v_co;
END $$;
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE public.sessions SET co_speakers=jsonb_set(co_speakers,'{0,bio}','"Must not overwrite admin"') WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26312';
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ DECLARE v_co uuid; BEGIN
 SELECT speaker_id INTO v_co FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26311' AND role='co';
 IF (SELECT bio FROM public.speakers WHERE id=v_co)<>'Admin curated bio' THEN RAISE EXCEPTION 'CFP overwrote admin edit'; END IF;
 PERFORM public.publish_speaker(v_co);
END $$;
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE public.sessions SET co_speakers=jsonb_set(co_speakers,'{0,name}','"Must not overwrite published"') WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26312';
UPDATE public.sessions SET co_speakers='[]' WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26311';
UPDATE public.sessions SET withdrawn_at=now() WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26312';
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26302';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,proposal_details) VALUES
 ('ec98746e-6119-4a8c-8c59-b1827ce26313',auth.uid(),'Manual reuse','Abstract','talk',30,'{"language":"en","full_name":"New submitted name","company":"Company","position":"Engineer","bio":"New bio","outline":"","photo_url":null}');
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26312') THEN RAISE EXCEPTION 'Withdrawn associations remain visible'; END IF;
 IF EXISTS(SELECT 1 FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26311' AND role='co') THEN RAISE EXCEPTION 'Removed co-speaker association remains'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26313' AND speaker_id='ec98746e-6119-4a8c-8c59-b1827ce26321') THEN RAISE EXCEPTION 'Manual account speaker not reused'; END IF;
 IF (SELECT name FROM public.speakers WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26321')<>'Manual name' THEN RAISE EXCEPTION 'Manual speaker overwritten'; END IF;
 IF EXISTS(SELECT 1 FROM public.published_speakers WHERE name='Must not overwrite published') THEN RAISE EXCEPTION 'Public profile overwritten'; END IF;
END $$;
RESET ROLE;
SET LOCAL request.jwt.claim.sub='';
SET LOCAL ROLE anon;
SELECT public.submit_guest_cfp('{"requestId":"ec98746e-6119-4a8c-8c59-b1827ce26314","email":"manual@directory-check.example.test","privacyAccepted":true,"title":"Guest","abstract":"Abstract","type":"talk","duration":30,"guestPhoto":"/9j/AQL/2Q==","proposalDetails":{"language":"en","full_name":"Guest speaker","company":"Company","position":"Engineer","bio":"Guest bio","outline":"","photo_url":null},"coSpeakers":[{"name":"Co speaker","email":"co@directory-check.example.test","company":"Company","bio":"Untrusted bio","photo":null}]}');
RESET ROLE;
DO $$ DECLARE v_id uuid; BEGIN
 SELECT speaker_id INTO v_id FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26314' AND role='primary';
 IF v_id='ec98746e-6119-4a8c-8c59-b1827ce26321' THEN RAISE EXCEPTION 'Unverified email linked to a verified account speaker'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.speakers WHERE id=v_id AND profile_id IS NULL AND avatar_url='data:image/jpeg;base64,/9j/AQL/2Q==') THEN RAISE EXCEPTION 'Guest photo or guest speaker creation failed'; END IF;
 UPDATE auth.users SET last_sign_in_at=clock_timestamp() WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26302';
 IF NOT EXISTS(SELECT 1 FROM public.cfp_session_speakers l JOIN public.sessions s ON s.id=l.session_id WHERE l.session_id='ec98746e-6119-4a8c-8c59-b1827ce26314' AND l.role='primary' AND l.speaker_id='ec98746e-6119-4a8c-8c59-b1827ce26321' AND s.user_id='ec98746e-6119-4a8c-8c59-b1827ce26302' AND s.guest_email IS NULL) THEN RAISE EXCEPTION 'Sign-in failed to relink speaker association'; END IF;
END $$;
-- A first sign-in adopts the same automatic speaker row, even after publication.
SET LOCAL ROLE anon;
SELECT public.submit_guest_cfp('{"requestId":"ec98746e-6119-4a8c-8c59-b1827ce26315","email":"claim@directory-check.example.test","privacyAccepted":true,"title":"Claim me","abstract":"Abstract","type":"talk","duration":30,"proposalDetails":{"language":"en","full_name":"Claimed speaker","company":"Company","position":"Engineer","bio":"Bio","outline":"","photo_url":null}}');
RESET ROLE;
SET LOCAL request.jwt.claim.sub='ec98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ DECLARE before_id uuid; after_id uuid; original_id uuid; BEGIN
 SELECT speaker_id INTO before_id FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26315' AND position=0;
 PERFORM public.publish_speaker(before_id);
 UPDATE auth.users SET last_sign_in_at=clock_timestamp() WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26304';
 SELECT speaker_id INTO after_id FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26315' AND position=0;
 IF before_id<>after_id OR NOT EXISTS(SELECT 1 FROM public.speakers WHERE id=before_id AND profile_id='ec98746e-6119-4a8c-8c59-b1827ce26304' AND publication_status='published') THEN RAISE EXCEPTION 'Guest claim duplicated or unpublished the speaker'; END IF;
 IF EXISTS(SELECT 1 FROM private.cfp_speaker_identities WHERE identity_key='contact:claim@directory-check.example.test') THEN RAISE EXCEPTION 'Unverified contact identity retained access to account speaker'; END IF;
 -- If an admin unlinks a profile, later CFP updates must not undo that decision.
 SELECT speaker_id INTO original_id FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26311' AND position=0;
 UPDATE public.speakers SET profile_id=NULL WHERE id=original_id;
 UPDATE public.sessions SET proposal_details=jsonb_set(proposal_details,'{outline}','"New outline"') WHERE id='ec98746e-6119-4a8c-8c59-b1827ce26311';
 IF (SELECT speaker_id FROM public.cfp_session_speakers WHERE session_id='ec98746e-6119-4a8c-8c59-b1827ce26311' AND position=0)=original_id THEN RAISE EXCEPTION 'CFP reused an account link removed by an admin'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS directory sync, deduplication, roles, photos, manual/profile preservation, withdrawal, RLS and sign-in linking';
