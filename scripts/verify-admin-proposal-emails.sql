\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES
  ('8c98746e-6119-4a8c-8c59-b1827ce26301', 'admin@contact-check.example.test', '{}'),
  ('8c98746e-6119-4a8c-8c59-b1827ce26302', 'speaker@contact-check.example.test', '{}'),
  ('8c98746e-6119-4a8c-8c59-b1827ce26303', 'unrelated@contact-check.example.test', '{}');
UPDATE public.profiles SET role = 'admin' WHERE id = '8c98746e-6119-4a8c-8c59-b1827ce26301';
INSERT INTO public.sessions(user_id, title, abstract, type, duration) VALUES
  ('8c98746e-6119-4a8c-8c59-b1827ce26302', 'Contact lookup test', 'Abstract', 'talk', 30);

SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.admin_proposal_account_emails(ARRAY['8c98746e-6119-4a8c-8c59-b1827ce26302']::uuid[]);
    RAISE EXCEPTION 'Anonymous caller obtained account emails';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '8c98746e-6119-4a8c-8c59-b1827ce26302';
DO $$ BEGIN
  BEGIN
    PERFORM * FROM public.admin_proposal_account_emails(ARRAY['8c98746e-6119-4a8c-8c59-b1827ce26302']::uuid[]);
    RAISE EXCEPTION 'Ordinary account obtained admin contact data';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
SET LOCAL request.jwt.claim.sub = '8c98746e-6119-4a8c-8c59-b1827ce26301';
DO $$ DECLARE result jsonb; BEGIN
  SELECT jsonb_agg(to_jsonb(r)) INTO result FROM public.admin_proposal_account_emails(
    ARRAY['8c98746e-6119-4a8c-8c59-b1827ce26302', '8c98746e-6119-4a8c-8c59-b1827ce26303']::uuid[]
  ) r;
  IF result IS DISTINCT FROM '[{"user_id":"8c98746e-6119-4a8c-8c59-b1827ce26302","email":"speaker@contact-check.example.test"}]'::jsonb THEN
    RAISE EXCEPTION 'Admin did not receive exactly the proposal owner contact';
  END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS admin-only account contact lookup';
