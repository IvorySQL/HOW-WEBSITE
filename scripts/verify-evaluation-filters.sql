-- Run in an isolated test database after all evaluation migrations.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('ebb00000-0000-4000-8000-000000000001','filter-admin@example.test','{}'),
 ('ebb00000-0000-4000-8000-000000000002','filter-speaker@example.test','{}');
UPDATE public.profiles SET role='admin' WHERE id='ebb00000-0000-4000-8000-000000000001';
INSERT INTO public.sessions(id,user_id,title,abstract,type,duration,status)
 SELECT ('ebb00000-0000-4000-8001-'||lpad(i::text,12,'0'))::uuid,
 'ebb00000-0000-4000-8000-000000000002','Filter fixture '||i,'Abstract',
 CASE WHEN i=25 THEN 'workshop' WHEN i=26 THEN 'lightning' ELSE 'talk' END,
 CASE WHEN i=25 THEN 45 WHEN i=26 THEN 5 ELSE 30 END,
 CASE WHEN i=27 THEN 'approved' ELSE 'pending' END FROM generate_series(1,28) i;
UPDATE public.sessions SET withdrawn_at=now() WHERE id='ebb00000-0000-4000-8001-000000000028';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='ebb00000-0000-4000-8000-000000000001';
SELECT public.save_proposal_evaluation('ebb00000-0000-4000-8001-000000000001',NULL,'Comment only counts as reviewed');
SELECT public.save_proposal_evaluation('ebb00000-0000-4000-8001-000000000002',4,'');
DO $$ DECLARE result jsonb; BEGIN
 result := public.list_proposal_evaluations(1);
 ASSERT (result->>'total')::int=26 AND jsonb_array_length(result->'proposals')=20;
 result := public.list_proposal_evaluations(2,'all','all',NULL);
 ASSERT (result->>'total')::int=26 AND jsonb_array_length(result->'proposals')=6;
 result := public.list_proposal_evaluations(1,'unreviewed','all',NULL);
 ASSERT (result->>'total')::int=24, 'Comment-only evaluations must count as reviewed';
 ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'proposals') p WHERE p->>'id' IN ('ebb00000-0000-4000-8001-000000000001','ebb00000-0000-4000-8001-000000000002'));
 result := public.list_proposal_evaluations(99,'unreviewed','talk',30);
 ASSERT (result->>'total')::int=22 AND (result->>'page')::int=2 AND jsonb_array_length(result->'proposals')=2, 'Filter before pagination and clamp page';
 ASSERT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(result->'proposals') p WHERE p->>'type'<>'talk' OR (p->>'duration')::int<>30 OR (p->>'evaluations')::int<>0);
 result := public.list_proposal_evaluations(1,'all','workshop',45);
 ASSERT (result->>'total')::int=1 AND result->'proposals'->0->>'type'='workshop';
 result := public.list_proposal_evaluations(1,'all','all',5);
 ASSERT (result->>'total')::int=1 AND result->'proposals'->0->>'type'='lightning';
 result := public.list_proposal_evaluations(1,'all','lightning',45);
 ASSERT (result->>'total')::int=0 AND jsonb_array_length(result->'proposals')=0;
 BEGIN PERFORM public.list_proposal_evaluations(1,'invalid','all',NULL); RAISE EXCEPTION 'Invalid review status accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.list_proposal_evaluations(1,'all','invalid',NULL); RAISE EXCEPTION 'Invalid type accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.list_proposal_evaluations(1,'all','all',0); RAISE EXCEPTION 'Invalid duration accepted'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_INVALID' THEN RAISE; END IF; END;
END $$;
SET LOCAL request.jwt.claim.sub='ebb00000-0000-4000-8000-000000000002';
DO $$ BEGIN
 BEGIN PERFORM public.list_proposal_evaluations(1,'unreviewed','talk',30); RAISE EXCEPTION 'User read evaluations'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM public.list_proposal_evaluations(1,'all','all',NULL); RAISE EXCEPTION 'Anonymous access'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
