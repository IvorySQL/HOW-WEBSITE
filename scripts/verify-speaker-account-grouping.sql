\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('ab98746e-6119-4a8c-8c59-b1827ce26301',' Owner@grouping.example.test ',now(),'{}'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26302','later@grouping.example.test',NULL,'{}'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26303','admin@grouping.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='ab98746e-6119-4a8c-8c59-b1827ce26303';
INSERT INTO public.speakers(id,profile_id,name,bio) VALUES
 ('ab98746e-6119-4a8c-8c59-b1827ce26311','ab98746e-6119-4a8c-8c59-b1827ce26301','Account name','Curated bio'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26312',NULL,'Guest name','Guest bio'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26313',NULL,'Later registration','Bio'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26314',NULL,'Account name','Same name alone'),
 ('ab98746e-6119-4a8c-8c59-b1827ce26315','ab98746e-6119-4a8c-8c59-b1827ce26302','Different account','Bio');
INSERT INTO private.cfp_speaker_identities(identity_key,speaker_id) VALUES
 ('contact:owner@grouping.example.test','ab98746e-6119-4a8c-8c59-b1827ce26312'),
 ('contact:later@grouping.example.test','ab98746e-6119-4a8c-8c59-b1827ce26313'),
 ('account:ab98746e-6119-4a8c-8c59-b1827ce26302','ab98746e-6119-4a8c-8c59-b1827ce26315');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='ab98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ DECLARE ids uuid[]:=ARRAY[
 'ab98746e-6119-4a8c-8c59-b1827ce26311','ab98746e-6119-4a8c-8c59-b1827ce26312',
 'ab98746e-6119-4a8c-8c59-b1827ce26313','ab98746e-6119-4a8c-8c59-b1827ce26314','ab98746e-6119-4a8c-8c59-b1827ce26315']::uuid[];
BEGIN
 IF (SELECT count(*) FROM public.admin_speaker_accounts(ids) WHERE registered_profile_id='ab98746e-6119-4a8c-8c59-b1827ce26301')<>2 THEN
  RAISE EXCEPTION 'Verified account and normalized guest email did not group'; END IF;
 IF (SELECT count(*) FROM public.admin_speaker_accounts(ids) WHERE registered_profile_id IS NULL)<>3 THEN
  RAISE EXCEPTION 'Unverified accounts or name-only matches were grouped'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.speakers WHERE id=ids[1] AND bio='Curated bio') OR
    NOT EXISTS(SELECT 1 FROM public.speakers WHERE id=ids[2] AND profile_id IS NULL AND bio='Guest bio') THEN
  RAISE EXCEPTION 'Grouping mutated profile data or account ownership'; END IF;
END $$;
RESET ROLE;
UPDATE auth.users SET email_confirmed_at=now() WHERE id='ab98746e-6119-4a8c-8c59-b1827ce26302';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.admin_speaker_accounts(ARRAY['ab98746e-6119-4a8c-8c59-b1827ce26313','ab98746e-6119-4a8c-8c59-b1827ce26315']::uuid[])
   WHERE registered_profile_id='ab98746e-6119-4a8c-8c59-b1827ce26302')<>2 THEN
  RAISE EXCEPTION 'Later verification did not group existing records'; END IF;
END $$;
SET LOCAL request.jwt.claim.sub='ab98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ BEGIN
 BEGIN
  PERFORM public.admin_speaker_accounts(ARRAY['ab98746e-6119-4a8c-8c59-b1827ce26312']::uuid[]);
  RAISE EXCEPTION 'Non-admin accessed account matches';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN
  PERFORM public.admin_speaker_accounts(ARRAY['ab98746e-6119-4a8c-8c59-b1827ce26312']::uuid[]);
  RAISE EXCEPTION 'Anonymous caller accessed account matches';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
