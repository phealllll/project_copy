CREATE TABLE IF NOT EXISTS public.safety_alert_outbox (
    alert_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    share_id UUID NOT NULL REFERENCES public.safety_shares(share_id) ON DELETE CASCADE,
    alert_type TEXT NOT NULL CHECK (alert_type IN ('sos', 'overdue')),
    channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
    recipient TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    last_error TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_safety_alert_outbox_due
    ON public.safety_alert_outbox (next_attempt_at)
    WHERE status IN ('pending', 'processing');

ALTER TABLE public.safety_alert_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.safety_alert_outbox FROM PUBLIC, anon, authenticated;