\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout='15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('bc98746e-6119-4a8c-8c59-b1827ce26301','owner@cospeaker-check.example.test',now(),'{}'),
 ('bc98746e-6119-4a8c-8c59-b1827ce26302','other@cospeaker-check.example.test',now(),'{}'),
 ('bc98746e-6119-4a8c-8c59-b1827ce26303','admin@cospeaker-check.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26303';
UPDATE public.site_settings_releases SET payload=payload || '{"cfp_enabled":"true","cfp_deadline":""}' WHERE is_current;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='bc98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ DECLARE
 details jsonb := '{"language":"en","full_name":"Primary","company":"Primary company","position":"Engineer","bio":"Bio","outline":"","photo_url":null}';
 co jsonb := '{"name":"Co speaker","email":"co@example.test","company":"Co company","bio":"Co bio","photo":"/9j/AQL/2Q=="}';
 bad jsonb;
BEGIN
 INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,proposal_details,co_speakers)
 VALUES ('bc98746e-6119-4a8c-8c59-b1827ce26311',auth.uid(),'Talk','Abstract','talk',30,details,jsonb_build_array(co,co || '{"photo":null}'));
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND full_name='Primary' AND company='Primary company') THEN RAISE EXCEPTION 'Co-speaker changed primary profile'; END IF;
 UPDATE public.sessions SET co_speakers=jsonb_build_array(co || '{"name":"Edited"}') WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
 IF NOT EXISTS(SELECT 1 FROM public.sessions WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311' AND co_speakers->0->>'name'='Edited') THEN RAISE EXCEPTION 'Pending edit failed'; END IF;
 FOREACH bad IN ARRAY ARRAY[jsonb_build_array(co,co,co), 'null'::jsonb, '{}'::jsonb, jsonb_build_array(co || '{"email":"invalid"}'), jsonb_build_array(co || '{"name":""}'), jsonb_build_array(co || '{"photo":"https://example.test/photo"}'), jsonb_build_array(co - 'bio'), jsonb_build_array(co || jsonb_build_object('photo',repeat('A',174765)))] LOOP
  BEGIN
   UPDATE public.sessions SET co_speakers=bad WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
   RAISE EXCEPTION 'Invalid co-speakers accepted: %',left(bad::text,100);
  EXCEPTION WHEN check_violation THEN NULL; END;
 END LOOP;
 UPDATE public.sessions SET co_speakers='[]' WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
END $$;
SET LOCAL request.jwt.claim.sub='bc98746e-6119-4a8c-8c59-b1827ce26302';
DO $$ DECLARE n int; BEGIN
 UPDATE public.sessions SET co_speakers='[]' WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'Other owner edited co-speakers'; END IF;
END $$;
SET LOCAL request.jwt.claim.sub='bc98746e-6119-4a8c-8c59-b1827ce26303';
UPDATE public.sessions SET status='approved' WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
SET LOCAL request.jwt.claim.sub='bc98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
 BEGIN
  UPDATE public.sessions SET co_speakers='[{"name":"Too late","email":"co@example.test","company":"Company","bio":"Bio","photo":null}]' WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26311';
  RAISE EXCEPTION 'Reviewed co-speakers changed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL request.jwt.claim.sub='';
SET LOCAL ROLE anon;
DO $$ DECLARE
 proposal jsonb := '{"requestId":"bc98746e-6119-4a8c-8c59-b1827ce26312","email":"guest@cospeaker-check.example.test","privacyAccepted":true,"title":"Guest","abstract":"Abstract","type":"talk","duration":30,"proposalDetails":{"language":"en","full_name":"Guest","company":"Company","position":"Engineer","bio":"Bio","outline":"","photo_url":null},"coSpeakers":[{"name":"Co speaker","email":"co@example.test","company":"Company","bio":"Bio","photo":"/9j/AQL/2Q=="}]}';
 id uuid;
BEGIN
 id:=public.submit_guest_cfp(proposal);
 IF public.submit_guest_cfp(proposal)<>id THEN RAISE EXCEPTION 'Guest retry failed'; END IF;
 BEGIN
  PERFORM public.submit_guest_cfp(proposal || '{"coSpeakers":[]}');
  RAISE EXCEPTION 'Guest retry changed co-speakers';
 EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM<>'cfp_guest_conflict' THEN RAISE; END IF;
 END;
 BEGIN
  PERFORM public.submit_guest_cfp(jsonb_set(proposal,'{coSpeakers,0,email}','"invalid"'));
  RAISE EXCEPTION 'Invalid guest co-speaker accepted';
 EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM<>'cfp_guest_invalid' THEN RAISE; END IF;
 END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.sessions WHERE id='bc98746e-6119-4a8c-8c59-b1827ce26312' AND co_speakers->0->>'photo'='/9j/AQL/2Q==') THEN RAISE EXCEPTION 'Guest co-speaker photo lost'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS co-speaker validation, guest retries, photos, pending edits, ownership and review locks';
