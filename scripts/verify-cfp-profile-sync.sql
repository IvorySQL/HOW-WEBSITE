\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
  ('9c98746e-6119-4a8c-8c59-b1827ce26301','speaker@profile-check.example.test',now(),'{}'),
  ('9c98746e-6119-4a8c-8c59-b1827ce26302','other@profile-check.example.test',now(),'{}');
UPDATE public.profiles SET full_name='Original', company='Original company', position='Original title', bio='Original English', bio_zh='Original Chinese';
UPDATE public.site_settings_releases SET payload=payload || '{"cfp_enabled":"true","cfp_deadline":""}' WHERE is_current;
ALTER TABLE public.profiles ADD CONSTRAINT profile_sync_test_failure CHECK (full_name <> 'Reject profile');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '9c98746e-6119-4a8c-8c59-b1827ce26301';

DO $$
DECLARE
  details jsonb := '{"language":"en","full_name":"New Name","company":"New company","position":"New job","bio":"New English","outline":"","photo_url":"https://db.example.test/storage/v1/object/public/conference-media/avatars/9c98746e-6119-4a8c-8c59-b1827ce26301/cfp-photo.jpg"}';
BEGIN
  INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,proposal_details) VALUES
    ('9c98746e-6119-4a8c-8c59-b1827ce26311',auth.uid(),'First','Abstract','talk',30,details);
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND full_name='New Name' AND company='New company' AND position='New job' AND bio='New English' AND bio_zh='Original Chinese' AND avatar_url=details->>'photo_url') THEN
    RAISE EXCEPTION 'Profile did not match submitted speaker details';
  END IF;
  INSERT INTO public.sessions(user_id,title,abstract,type,duration,proposal_details) VALUES
    (auth.uid(),'Second','Abstract','talk',30,details || '{"language":"zh","bio":"New Chinese","photo_url":null}');
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND bio='New English' AND bio_zh='New Chinese' AND avatar_url IS NULL) THEN
    RAISE EXCEPTION 'Localized bio or photo removal did not persist';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE id='9c98746e-6119-4a8c-8c59-b1827ce26311' AND proposal_details=details) THEN
    RAISE EXCEPTION 'A later submission changed the previous proposal snapshot';
  END IF;
  BEGIN
    INSERT INTO public.sessions(user_id,title,abstract,type,duration,proposal_details) VALUES
      (auth.uid(),'Must roll back','Abstract','talk',30,details || '{"full_name":"Reject profile"}');
    RAISE EXCEPTION 'A failed profile update accepted the proposal';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF EXISTS (SELECT 1 FROM public.sessions WHERE title='Must roll back')
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND full_name='New Name' AND bio_zh='New Chinese') THEN
    RAISE EXCEPTION 'Profile and submission did not roll back together';
  END IF;
  BEGIN
    INSERT INTO public.sessions(user_id,title,abstract,type,duration,proposal_details) VALUES
      ('9c98746e-6119-4a8c-8c59-b1827ce26302','Wrong owner','Abstract','talk',30,details || '{"photo_url":null}');
    RAISE EXCEPTION 'Another account could be overwritten';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

-- Guest contact email, even if it matches an account, cannot change its profile.
SET LOCAL ROLE anon;
SELECT public.submit_guest_cfp('{"requestId":"9c98746e-6119-4a8c-8c59-b1827ce26312","email":"speaker@profile-check.example.test","privacyAccepted":true,"title":"Guest","abstract":"Abstract","type":"talk","duration":30,"proposalDetails":{"language":"en","full_name":"Guest Name","company":"Guest company","position":"Guest job","bio":"Guest bio","outline":"","photo_url":null}}');
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id='9c98746e-6119-4a8c-8c59-b1827ce26301' AND full_name='New Name')
    OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id='9c98746e-6119-4a8c-8c59-b1827ce26302' AND full_name='Original') THEN
    RAISE EXCEPTION 'Guest intake or another account changed profile data';
  END IF;
END $$;
ROLLBACK;
SELECT 'PASS atomic CFP profile sync, localized bios, photo removal, immutable snapshots and ownership';
