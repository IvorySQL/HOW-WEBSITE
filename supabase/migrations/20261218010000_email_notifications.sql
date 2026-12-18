BEGIN;

CREATE TABLE private.email_notifications (
  id uuid PRIMARY KEY,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending','sent','retryable')),
  provider_ids jsonb NOT NULL DEFAULT '[]',
  error text,
  claim_token uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_notifications_history_idx ON private.email_notifications(created_at DESC);
ALTER TABLE private.email_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.email_notifications FROM PUBLIC, anon, authenticated;

-- Durable reservation before contacting Resend. Only the current lease may checkpoint.
CREATE FUNCTION public.email_notification_claim(p_id uuid, p_payload jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row private.email_notifications%ROWTYPE;
BEGIN
  PERFORM private.notification_check_admin();
  IF p_payload IS NOT NULL THEN
    IF jsonb_typeof(p_payload->'rows') IS DISTINCT FROM 'array'
      OR jsonb_array_length(p_payload->'rows') NOT BETWEEN 1 AND 1000
      OR octet_length(p_payload::text) > 20000000 THEN
      RAISE EXCEPTION 'EMAIL_INVALID_PAYLOAD';
    END IF;
    INSERT INTO private.email_notifications(id,created_by,payload)
      VALUES(p_id,auth.uid(),p_payload) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      SELECT * INTO v_row FROM private.email_notifications WHERE id=p_id;
      RETURN to_jsonb(v_row);
    END IF;
  END IF;
  SELECT * INTO v_row FROM private.email_notifications WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'EMAIL_NOT_FOUND'; END IF;
  IF p_payload IS NOT NULL AND v_row.payload IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'EMAIL_REQUEST_CHANGED'; END IF;
  IF v_row.status='sent' THEN RETURN to_jsonb(v_row); END IF;
  -- Resend retains keys for 24h. Never replay an ambiguous send beyond that window.
  IF v_row.created_at < now()-interval '23 hours' THEN RAISE EXCEPTION 'EMAIL_RETRY_EXPIRED'; END IF;
  IF v_row.status='sending' AND v_row.updated_at > now()-interval '2 minutes' THEN RAISE EXCEPTION 'EMAIL_BUSY'; END IF;
  UPDATE private.email_notifications SET status='sending',error=NULL,claim_token=gen_random_uuid(),updated_at=now()
    WHERE id=p_id RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

CREATE FUNCTION public.email_notification_checkpoint(p_id uuid,p_claim uuid,p_ids jsonb,p_status text,p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_row private.email_notifications%ROWTYPE;
BEGIN
  PERFORM private.notification_check_admin();
  SELECT * INTO v_row FROM private.email_notifications WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR v_row.claim_token<>p_claim OR v_row.status<>'sending' THEN RAISE EXCEPTION 'EMAIL_BUSY'; END IF;
  IF p_status NOT IN ('sending','sent','retryable') OR jsonb_typeof(p_ids) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_ids)<jsonb_array_length(v_row.provider_ids)
    OR jsonb_array_length(p_ids)>jsonb_array_length(v_row.payload->'rows')
    OR (p_status='sent' AND jsonb_array_length(p_ids)<>jsonb_array_length(v_row.payload->'rows')) THEN
    RAISE EXCEPTION 'EMAIL_INVALID_CHECKPOINT';
  END IF;
  UPDATE private.email_notifications SET provider_ids=p_ids,status=p_status,error=left(p_error,500),updated_at=now()
    WHERE id=p_id RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END;
$$;

CREATE FUNCTION public.email_notification_history(p_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM private.notification_check_admin();
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(n)-'claim_token' ORDER BY n.created_at DESC) FROM (
    SELECT * FROM private.email_notifications WHERE p_id IS NULL OR id=p_id ORDER BY created_at DESC LIMIT 50
  ) n),'[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.email_notification_claim(uuid,jsonb), public.email_notification_checkpoint(uuid,uuid,jsonb,text,text), public.email_notification_history(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.email_notification_claim(uuid,jsonb), public.email_notification_checkpoint(uuid,uuid,jsonb,text,text), public.email_notification_history(uuid) TO authenticated;
COMMIT;
