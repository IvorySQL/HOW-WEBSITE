\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '15s';
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('ac98746e-6119-4a8c-8c59-b1827ce26301','owner@pending-check.example.test',now(),'{}'),
 ('ac98746e-6119-4a8c-8c59-b1827ce26302','other@pending-check.example.test',now(),'{}'),
 ('ac98746e-6119-4a8c-8c59-b1827ce26303','admin@pending-check.example.test',now(),'{}');
UPDATE public.profiles SET role='admin' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26303';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,status,proposal_details) VALUES
 ('ac98746e-6119-4a8c-8c59-b1827ce26311','ac98746e-6119-4a8c-8c59-b1827ce26301','Pending','Abstract','talk',30,'pending','{"full_name":"Speaker","outline":"Old"}'),
 ('ac98746e-6119-4a8c-8c59-b1827ce26312','ac98746e-6119-4a8c-8c59-b1827ce26302','Other owner','Abstract','talk',30,'pending',NULL),
 ('ac98746e-6119-4a8c-8c59-b1827ce26313','ac98746e-6119-4a8c-8c59-b1827ce26301','Accepted','Abstract','talk',30,'approved',NULL),
 ('ac98746e-6119-4a8c-8c59-b1827ce26314','ac98746e-6119-4a8c-8c59-b1827ce26301','Waitlisted','Abstract','talk',30,'waitlisted',NULL),
 ('ac98746e-6119-4a8c-8c59-b1827ce26315','ac98746e-6119-4a8c-8c59-b1827ce26301','Rejected','Abstract','talk',30,'rejected',NULL),
 ('ac98746e-6119-4a8c-8c59-b1827ce26316','ac98746e-6119-4a8c-8c59-b1827ce26301','Confirmed','Abstract','talk',30,'confirmed',NULL),
 ('ac98746e-6119-4a8c-8c59-b1827ce26317','ac98746e-6119-4a8c-8c59-b1827ce26303','Admin owned','Abstract','talk',30,'pending',NULL);
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='ac98746e-6119-4a8c-8c59-b1827ce26301';
UPDATE public.sessions SET title='Edited', abstract='Edited abstract', duration=45,
 proposal_details=jsonb_set(proposal_details,'{outline}','"New"') WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
DO $$ DECLARE item uuid; n int; BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND title='Edited' AND status='pending' AND proposal_details->>'outline'='New') THEN RAISE EXCEPTION 'Pending edit failed'; END IF;
 UPDATE public.sessions SET title='Stolen' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26312';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'Edited another owner'; END IF;
 UPDATE public.sessions SET title='Stale' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND updated_at='2000-01-01';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'Stale edit succeeded'; END IF;
 FOREACH item IN ARRAY ARRAY['ac98746e-6119-4a8c-8c59-b1827ce26313','ac98746e-6119-4a8c-8c59-b1827ce26314','ac98746e-6119-4a8c-8c59-b1827ce26315','ac98746e-6119-4a8c-8c59-b1827ce26316']::uuid[] LOOP
  BEGIN
   UPDATE public.sessions SET title='Too late' WHERE id=item;
   RAISE EXCEPTION 'Reviewed proposal edited';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
   UPDATE public.sessions SET withdrawn_at=now() WHERE id=item;
   RAISE EXCEPTION 'Reviewed proposal withdrawn';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END LOOP;
 BEGIN
  UPDATE public.sessions SET proposal_details='{"full_name":"Forged"}' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
  RAISE EXCEPTION 'Speaker snapshot changed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE public.sessions SET duration=60 WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
  RAISE EXCEPTION 'Unsupported duration accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
UPDATE public.sessions SET withdrawn_at=now() WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311' AND withdrawn_at IS NOT NULL) THEN RAISE EXCEPTION 'Owner lost withdrawn history'; END IF;
 BEGIN
  UPDATE public.sessions SET withdrawn_at=NULL WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
  RAISE EXCEPTION 'Withdrawal reversed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SET LOCAL request.jwt.claim.sub='ac98746e-6119-4a8c-8c59-b1827ce26303';
DO $$ DECLARE n int; BEGIN
 IF EXISTS(SELECT 1 FROM public.sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311') THEN RAISE EXCEPTION 'Admin sees withdrawn proposal'; END IF;
 UPDATE public.sessions SET status='approved' WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26311';
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'Admin accepted withdrawn proposal'; END IF;
END $$;
UPDATE public.sessions SET withdrawn_at=now() WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26317';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.sessions WHERE id='ac98746e-6119-4a8c-8c59-b1827ce26317' AND withdrawn_at IS NULL) THEN RAISE EXCEPTION 'Admin list includes own withdrawal'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'PASS pending edit, withdrawal, ownership, review locks and admin visibility';
