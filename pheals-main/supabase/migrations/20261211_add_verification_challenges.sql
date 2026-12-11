CREATE TABLE IF NOT EXISTS public.verification_challenges (
    challenge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    steps JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'consumed', 'expired', 'failed')),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_challenges_user_active
    ON public.verification_challenges (user_id, created_at DESC);

ALTER TABLE public.verification_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.verification_challenges FROM PUBLIC, anon, authenticated;