\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '15s';
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
 ('eaa00000-0000-4000-8000-000000000001','evaluation-admin@example.test','{}'),
 ('eaa00000-0000-4000-8000-000000000002','evaluation-reviewer@example.test','{}'),
 ('eaa00000-0000-4000-8000-000000000003','evaluation-user@example.test','{}'),
 ('eaa00000-0000-4000-8000-000000000004','evaluation-commenter@example.test','{}');
UPDATE public.profiles SET role='admin' WHERE id='eaa00000-0000-4000-8000-000000000001';
INSERT INTO public.sessions(id,user_id,title,abstract,duration,type,status) VALUES
 ('eaa00000-0000-4000-8000-000000000011','eaa00000-0000-4000-8000-000000000003','Evaluation fixture pending','Abstract',30,'talk','pending'),
 ('eaa00000-0000-4000-8000-000000000012','eaa00000-0000-4000-8000-000000000003','Evaluation fixture accepted','Abstract',30,'talk','approved'),
 ('eaa00000-0000-4000-8000-000000000013','eaa00000-0000-4000-8000-000000000003','Evaluation fixture withdrawn','Abstract',30,'talk','pending');
UPDATE public.sessions SET withdrawn_at=now() WHERE id='eaa00000-0000-4000-8000-000000000013';
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='eaa00000-0000-4000-8000-000000000001';
SELECT public.change_managed_account_role('eaa00000-0000-4000-8000-000000000002','reviewer','user');
SELECT public.change_managed_account_role('eaa00000-0000-4000-8000-000000000004','reviewer','user');
DO $$ DECLARE data jsonb; BEGIN
 data := public.list_managed_accounts('evaluation-reviewer@example.test','reviewer',1);
 ASSERT data->'accounts'->0->>'role'='reviewer';
 BEGIN
  PERFORM public.change_managed_account_role('eaa00000-0000-4000-8000-000000000001','reviewer','admin');
  RAISE EXCEPTION 'self demotion accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT IN ('ACCOUNT_SELF_REVOKE','ACCOUNT_LAST_ADMIN') THEN RAISE; END IF; END;
END $$;
SELECT public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',5,'Admin review');
SET LOCAL request.jwt.claim.sub='eaa00000-0000-4000-8000-000000000002';
DO $$ DECLARE data jsonb; n int; BEGIN
 data := public.list_proposal_evaluations(1);
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(data->'proposals') p WHERE p->>'id'='eaa00000-0000-4000-8000-000000000011');
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(data->'proposals') p WHERE p->>'id' IN ('eaa00000-0000-4000-8000-000000000012','eaa00000-0000-4000-8000-000000000013'));
 BEGIN PERFORM public.list_managed_accounts('', 'all', 1); RAISE EXCEPTION 'reviewer read accounts'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.change_managed_account_role('eaa00000-0000-4000-8000-000000000003','admin','user'); RAISE EXCEPTION 'reviewer granted admin'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN UPDATE public.profiles SET role='admin' WHERE id=auth.uid(); RAISE EXCEPTION 'self escalation'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.sessions SET status='approved' WHERE id='eaa00000-0000-4000-8000-000000000011';
 GET DIAGNOSTICS n=ROW_COUNT; ASSERT n=0, 'reviewer changed proposal decision';
 BEGIN SELECT count(*) INTO n FROM private.proposal_evaluations; RAISE EXCEPTION 'direct table read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN INSERT INTO private.proposal_evaluations VALUES ('eaa00000-0000-4000-8000-000000000011','eaa00000-0000-4000-8000-000000000001',1,'forged',now()); RAISE EXCEPTION 'forged author'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',6,'bad'); RAISE EXCEPTION 'invalid rating'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',NULL,' '); RAISE EXCEPTION 'empty review'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_INVALID' THEN RAISE; END IF; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000012',3,'late'); RAISE EXCEPTION 'accepted review'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_NOT_PENDING' THEN RAISE; END IF; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000013',3,'late'); RAISE EXCEPTION 'withdrawn review'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_NOT_PENDING' THEN RAISE; END IF; END;
END $$;
SELECT public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',1,'Initial');
SELECT public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',4,'Revised');
SET LOCAL request.jwt.claim.sub='eaa00000-0000-4000-8000-000000000004';
SELECT public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',NULL,'Comment only');
DO $$ DECLARE item jsonb; BEGIN
 SELECT value INTO item FROM jsonb_array_elements(public.list_proposal_evaluations(1)->'proposals') WHERE value->>'id'='eaa00000-0000-4000-8000-000000000011';
 ASSERT (item->>'average')::float=4.5 AND (item->>'ratings')::int=2 AND (item->>'evaluations')::int=3;
 ASSERT jsonb_array_length(item->'reviews')=3, 'edit duplicated rating';
END $$;
SET LOCAL request.jwt.claim.sub='eaa00000-0000-4000-8000-000000000001';
DO $$ DECLARE score record; BEGIN
 SELECT * INTO score FROM public.proposal_evaluation_scores(ARRAY['eaa00000-0000-4000-8000-000000000011']::uuid[]);
 ASSERT score.average=4.5 AND score.ratings=2 AND score.evaluations=3, 'Sessions average differs from Evaluation';
END $$;
UPDATE public.sessions SET status='approved' WHERE id='eaa00000-0000-4000-8000-000000000011';
DO $$ BEGIN
 ASSERT (SELECT average=4.5 FROM public.proposal_evaluation_scores(ARRAY['eaa00000-0000-4000-8000-000000000011']::uuid[])), 'decision lost scores';
END $$;
SELECT public.change_managed_account_role('eaa00000-0000-4000-8000-000000000002','user','reviewer');
SET LOCAL request.jwt.claim.sub='eaa00000-0000-4000-8000-000000000002';
DO $$ BEGIN
 BEGIN PERFORM public.list_proposal_evaluations(1); RAISE EXCEPTION 'revoked reviewer read'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',3,'revoked'); RAISE EXCEPTION 'revoked reviewer wrote'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
 BEGIN PERFORM public.proposal_evaluation_scores(ARRAY['eaa00000-0000-4000-8000-000000000011']::uuid[]); RAISE EXCEPTION 'user read scores'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
 BEGIN PERFORM public.list_proposal_evaluations(1); RAISE EXCEPTION 'anon read'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM public.save_proposal_evaluation('eaa00000-0000-4000-8000-000000000011',3,'anon'); RAISE EXCEPTION 'anon wrote'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
