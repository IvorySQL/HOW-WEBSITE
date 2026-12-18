\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '15s';

INSERT INTO auth.users(id, email, email_confirmed_at, raw_user_meta_data) VALUES
  ('7c98746e-6119-4a8c-8c59-b1827ce26301', 'Link-Me@cfp-check.example.test', now(), '{}'),
  ('7c98746e-6119-4a8c-8c59-b1827ce26302', 'unconfirmed@cfp-check.example.test', NULL, '{}'),
  ('7c98746e-6119-4a8c-8c59-b1827ce26303', 'other@cfp-check.example.test', now(), '{}');

INSERT INTO public.sessions(id, guest_email, title, abstract, type, duration, status, admin_feedback, proposal_details) VALUES
  ('7c98746e-6119-4a8c-8c59-b1827ce26311', 'link-me@cfp-check.example.test', 'First guest proposal', 'Abstract', 'talk', 30, 'approved', 'Keep this feedback', '{"has_guest_photo":true}'),
  ('7c98746e-6119-4a8c-8c59-b1827ce26312', 'link-me@cfp-check.example.test', 'Second guest proposal', 'Abstract', 'talk', 30, 'pending', NULL, NULL),
  ('7c98746e-6119-4a8c-8c59-b1827ce26313', 'unconfirmed@cfp-check.example.test', 'Unconfirmed proposal', 'Abstract', 'talk', 30, 'pending', NULL, NULL),
  ('7c98746e-6119-4a8c-8c59-b1827ce26314', 'unrelated@cfp-check.example.test', 'Unrelated proposal', 'Abstract', 'talk', 30, 'pending', NULL, NULL),
  ('7c98746e-6119-4a8c-8c59-b1827ce26315', 'first-login@cfp-check.example.test', 'First login proposal', 'Abstract', 'talk', 30, 'pending', NULL, NULL);
INSERT INTO cfp_intake.guest_proposal_photos(proposal_id, jpeg)
  VALUES ('7c98746e-6119-4a8c-8c59-b1827ce26311', decode('ffd8ff0102ffd9', 'hex'));
INSERT INTO public.sessions(id, user_id, title, abstract, type, duration)
  VALUES ('7c98746e-6119-4a8c-8c59-b1827ce26316', '7c98746e-6119-4a8c-8c59-b1827ce26303', 'Already owned', 'Abstract', 'talk', 30);

-- Newest nonblank details fill gaps, without replacing existing profile edits.
UPDATE public.profiles SET company = 'Saved company', position = ' ', phone = '12345'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE public.sessions SET created_at = now() - interval '1 day',
  proposal_details = '{"has_guest_photo":true,"language":"en","full_name":"Earlier name","company":"Earlier company","position":"Engineer","bio":"English biography"}'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26311';
UPDATE public.sessions SET proposal_details = '{"language":"zh","full_name":"Latest name","company":"New company","bio":"中文简介"}'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26312';
UPDATE public.sessions SET proposal_details = '{"language":"en","full_name":"Unverified name","company":"Unverified company"}'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26313';
UPDATE public.sessions SET proposal_details = '{"language":"en","full_name":"First login name","company":"First company"}'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26315';

-- Unconfirmed sign-in cannot claim anything; metadata updates are not sign-ins.
UPDATE auth.users SET last_sign_in_at = now() WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26302';
UPDATE auth.users SET raw_user_meta_data = '{"full_name":"Updated"}' WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.sessions WHERE id IN ('7c98746e-6119-4a8c-8c59-b1827ce26311', '7c98746e-6119-4a8c-8c59-b1827ce26313') AND user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Proposals claimed without a verified sign-in';
  END IF;
END $$;

UPDATE auth.users SET last_sign_in_at = now() WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
-- Repeated sign-ins must be harmless.
UPDATE auth.users SET last_sign_in_at = now() + interval '1 second' WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
-- Also cover Auth inserting an already confirmed, signed-in user.
INSERT INTO auth.users(id, email, email_confirmed_at, last_sign_in_at, raw_user_meta_data)
  VALUES ('7c98746e-6119-4a8c-8c59-b1827ce26304', 'first-login@cfp-check.example.test', now(), now(), '{}');

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301'
      AND full_name = 'Latest name' AND company = 'Saved company' AND position = 'Engineer'
      AND bio = 'English biography' AND bio_zh = '中文简介' AND phone = '12345'
      AND avatar_url = 'data:image/jpeg;base64,' || encode(decode('ffd8ff0102ffd9', 'hex'), 'base64')) THEN
    RAISE EXCEPTION 'Guest details did not fill profile gaps or replaced existing values';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles
    WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26304'
      AND full_name = 'First login name' AND company = 'First company') THEN
    RAISE EXCEPTION 'Account insertion did not seed the new profile';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles
    WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26302'
      AND (full_name = 'Unverified name' OR company IS NOT NULL)) THEN
    RAISE EXCEPTION 'Unverified sign-in changed profile details';
  END IF;
  IF (SELECT count(*) FROM public.sessions WHERE user_id = '7c98746e-6119-4a8c-8c59-b1827ce26301' AND guest_email IS NULL) <> 2 THEN
    RAISE EXCEPTION 'Both matching proposals must be linked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26311' AND status = 'approved' AND admin_feedback = 'Keep this feedback' AND proposal_details->>'has_guest_photo' = 'true')
    OR NOT EXISTS (SELECT 1 FROM cfp_intake.guest_proposal_photos WHERE proposal_id = '7c98746e-6119-4a8c-8c59-b1827ce26311') THEN
    RAISE EXCEPTION 'Linking changed review details or lost a photo';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26315' AND user_id = '7c98746e-6119-4a8c-8c59-b1827ce26304') THEN
    RAISE EXCEPTION 'First sign-in failed to link the proposal';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26316' AND user_id = '7c98746e-6119-4a8c-8c59-b1827ce26303')
    OR NOT EXISTS (SELECT 1 FROM public.sessions WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26314' AND user_id IS NULL) THEN
    RAISE EXCEPTION 'Unrelated ownership changed';
  END IF;
  IF has_function_privilege('authenticated', 'private.link_guest_cfp_on_signin()', 'EXECUTE')
    OR has_function_privilege('anon', 'private.link_guest_cfp_on_signin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Clients must not invoke linking directly';
  END IF;
END $$;

-- Clearing a field after linking must survive subsequent sign-ins.
UPDATE public.profiles SET bio = NULL, avatar_url = 'https://example.test/saved.jpg', full_name = 'Saved name'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE auth.users SET last_sign_in_at = now() + interval '2 seconds'
  WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = '7c98746e-6119-4a8c-8c59-b1827ce26301'
    AND bio IS NULL AND full_name = 'Saved name' AND avatar_url = 'https://example.test/saved.jpg') THEN
    RAISE EXCEPTION 'Repeated sign-in overwrote profile edits';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '7c98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.sessions WHERE id IN ('7c98746e-6119-4a8c-8c59-b1827ce26311', '7c98746e-6119-4a8c-8c59-b1827ce26312')) <> 2 THEN
    RAISE EXCEPTION 'Linked proposals are not visible to their owner';
  END IF;
END $$;
SET LOCAL request.jwt.claim.sub = '7c98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.sessions WHERE id IN ('7c98746e-6119-4a8c-8c59-b1827ce26311', '7c98746e-6119-4a8c-8c59-b1827ce26312')) THEN
    RAISE EXCEPTION 'Another account can see the linked proposals';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS verified sign-in linking, profile seeding, multiple proposals, first sign-in, idempotency, photos and private ownership';
