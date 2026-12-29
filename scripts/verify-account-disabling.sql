-- Isolated migrated database only. Set how.isolated_test=true in this session.
DO $$ BEGIN
  IF current_setting('how.isolated_test', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'An explicitly isolated test database is required';
  END IF;
END $$;
BEGIN;
INSERT INTO auth.users(id,email,email_confirmed_at,raw_user_meta_data) VALUES
 ('da000000-0000-4000-8000-000000000001','disable-admin@example.test',now(),'{"full_name":"Active administrator"}'),
 ('da000000-0000-4000-8000-000000000002','disable-user@example.test',now(),'{"full_name":"Ordinary account"}'),
 ('da000000-0000-4000-8000-000000000003','disable-reviewer@example.test',now(),'{"full_name":"Reviewer"}'),
 ('da000000-0000-4000-8000-000000000004','disable-admin2@example.test',now(),'{"full_name":"Other administrator"}');
UPDATE public.profiles SET role='admin' WHERE id IN ('da000000-0000-4000-8000-000000000001','da000000-0000-4000-8000-000000000004');
UPDATE public.profiles SET role='reviewer' WHERE id='da000000-0000-4000-8000-000000000003';
INSERT INTO public.sessions(id,user_id,title,abstract,duration,type)
 VALUES('da000000-0000-4000-8000-000000000011','da000000-0000-4000-8000-000000000002','Private proposal','Private abstract',30,'talk');
INSERT INTO storage.objects(bucket_id,name,owner_id)
 VALUES('conference-media','avatars/da000000-0000-4000-8000-000000000002/avatar.jpg','da000000-0000-4000-8000-000000000002');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  ASSERT private.account_is_active();
  ASSERT (SELECT count(*) FROM public.profiles WHERE id=auth.uid())=1;
  ASSERT (SELECT count(*) FROM public.sessions WHERE user_id=auth.uid())=1;
  ASSERT (SELECT count(*) FROM storage.objects WHERE owner_id=auth.uid()::text)=1;
  UPDATE public.profiles SET full_name='Edited' WHERE id=auth.uid();
  ASSERT FOUND;
  BEGIN PERFORM public.disable_managed_account('da000000-0000-4000-8000-000000000001','admin','Forged action');
    RAISE EXCEPTION 'Ordinary user disabled admin';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_FORBIDDEN' THEN RAISE; END IF; END;
  BEGIN PERFORM public.confirm_managed_account_disabled(auth.uid()); RAISE EXCEPTION 'Forged ban confirmation';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000001';
DO $$ DECLARE result jsonb; BEGIN
  BEGIN PERFORM public.disable_managed_account(auth.uid(),'admin','Self disable'); RAISE EXCEPTION 'Self disable accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_SELF_DISABLE' THEN RAISE; END IF; END;
  BEGIN PERFORM public.disable_managed_account('da000000-0000-4000-8000-000000000002','reviewer','Stale role'); RAISE EXCEPTION 'Stale role accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_ROLE_CONFLICT' THEN RAISE; END IF; END;
  BEGIN PERFORM public.disable_managed_account('da000000-0000-4000-8000-000000000002','user',' '); RAISE EXCEPTION 'Blank reason accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_INVALID' THEN RAISE; END IF; END;
  result := public.disable_managed_account('da000000-0000-4000-8000-000000000002','user','Suspicious registration');
  ASSERT (result->>'changed')::boolean AND result->>'disabledAt' IS NOT NULL AND result->>'authBanConfirmedAt' IS NULL;
  result := public.disable_managed_account('da000000-0000-4000-8000-000000000002','user','Retry request');
  ASSERT NOT (result->>'changed')::boolean;
  ASSERT (SELECT count(*) FROM jsonb_array_elements(public.list_managed_accounts('disable-user@','all',1)->'disabledHistory') h WHERE h->>'account_id'='da000000-0000-4000-8000-000000000002')=1;
  ASSERT public.list_managed_accounts('disable-user@','all',1)->'accounts'->0->>'disabledAt' IS NOT NULL;
  BEGIN PERFORM public.change_managed_account_role('da000000-0000-4000-8000-000000000002','admin','user'); RAISE EXCEPTION 'Disabled account promoted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_DISABLED' THEN RAISE; END IF; END;
END $$;

-- Same JWT identity as before the disable: neither RLS nor privileged RPCs
-- may continue serving account data while the Auth ban is still pending.
SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  ASSERT NOT private.account_is_active();
  ASSERT NOT private.is_admin();
  ASSERT (SELECT count(*) FROM public.profiles)=0;
  ASSERT (SELECT count(*) FROM public.sessions)=0;
  ASSERT (SELECT count(*) FROM storage.objects)=0;
  UPDATE public.profiles SET full_name='Unauthorized' WHERE id=auth.uid(); ASSERT NOT FOUND;
  BEGIN INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES('conference-media','avatars/'||auth.uid()::text||'/new.jpg',auth.uid()::text);
    RAISE EXCEPTION 'Disabled avatar upload accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.notification_inbox(0); RAISE EXCEPTION 'Disabled inbox read';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.notification_read(NULL); RAISE EXCEPTION 'Disabled inbox write';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.group_ticket_workspace(false,0,''); RAISE EXCEPTION 'Disabled group access';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'login_required' THEN RAISE; END IF; END;
  BEGIN PERFORM public.registration_channel_ticket('anything'); RAISE EXCEPTION 'Disabled channel access';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM private.disabled_accounts WHERE account_id=auth.uid(); RAISE EXCEPTION 'Self enable accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000001';
SELECT public.disable_managed_account('da000000-0000-4000-8000-000000000003','reviewer','Disable reviewer');
SELECT public.disable_managed_account('da000000-0000-4000-8000-000000000004','admin','Disable administrator');
SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000003';
DO $$ BEGIN
  BEGIN PERFORM public.list_proposal_evaluations(1,'all','all',NULL); RAISE EXCEPTION 'Disabled reviewer read';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
  BEGIN PERFORM public.save_proposal_evaluation('da000000-0000-4000-8000-000000000011',5,'Unauthorized'); RAISE EXCEPTION 'Disabled reviewer wrote';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'EVALUATION_FORBIDDEN' THEN RAISE; END IF; END;
END $$;
SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000004';
DO $$ BEGIN
  ASSERT NOT private.is_admin();
  BEGIN PERFORM public.disable_managed_account('da000000-0000-4000-8000-000000000001','admin','Disabled actor'); RAISE EXCEPTION 'Disabled admin acted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_FORBIDDEN' THEN RAISE; END IF; END;
END $$;
SET LOCAL request.jwt.claim.sub='da000000-0000-4000-8000-000000000001';
DO $$ BEGIN
  ASSERT (public.list_managed_accounts('','all',1)->>'adminCount')::int >= 1;
  -- Run only in an isolated fixture with this account as the last active admin.
  BEGIN PERFORM public.change_managed_account_role(auth.uid(),'user','admin'); RAISE EXCEPTION 'Last active admin removed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_LAST_ADMIN' THEN RAISE; END IF; END;
END $$;

RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
  BEGIN PERFORM public.confirm_managed_account_disabled('da000000-0000-4000-8000-000000000002'); RAISE EXCEPTION 'Unapplied ban confirmed';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'ACCOUNT_BAN_PENDING' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE auth.users SET banned_until=now()+interval '100 years' WHERE id='da000000-0000-4000-8000-000000000002';
SET LOCAL ROLE service_role;
DO $$ DECLARE result jsonb; BEGIN
  result := public.confirm_managed_account_disabled('da000000-0000-4000-8000-000000000002');
  ASSERT result->>'authBanConfirmedAt' IS NOT NULL;
END $$;
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM private.disabled_accounts WHERE account_id='da000000-0000-4000-8000-000000000002')=1;
  ASSERT (SELECT reason FROM private.disabled_accounts WHERE account_id='da000000-0000-4000-8000-000000000002')='Suspicious registration';
  ASSERT (SELECT full_name FROM public.profiles WHERE id='da000000-0000-4000-8000-000000000002')='Edited';
END $$;
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN PERFORM public.disable_managed_account('da000000-0000-4000-8000-000000000001','admin','Anonymous attempt'); RAISE EXCEPTION 'Anonymous disable accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (SELECT count(*) FROM public.site_settings_releases WHERE is_current)=1, 'Public content remains accessible';
END $$;
ROLLBACK;
