-- Batch 7: Host Follows, In-App Notifications, and Per-Chat Notification Mutes
-- All tables use default-deny RLS (no public/authenticated policies; backend connects via service credentials).

CREATE TABLE IF NOT EXISTS public.host_follows (
    follower_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    host_id UUID NOT NULL REFERENCES public.hosts(host_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (follower_id, host_id),
    CONSTRAINT host_follows_no_self CHECK (follower_id <> host_id)
);

CREATE INDEX IF NOT EXISTS idx_host_follows_host_id
    ON public.host_follows (host_id, created_at DESC);

ALTER TABLE public.host_follows ENABLE ROW LEVEL SECURITY;


CREATE TABLE IF NOT EXISTS public.chat_mutes (
    user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    chat_type TEXT NOT NULL CHECK (chat_type IN ('dm', 'group')),
    target_id UUID NOT NULL,
    muted_until TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, chat_type, target_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_mutes_lookup
    ON public.chat_mutes (chat_type, target_id, user_id);

ALTER TABLE public.chat_mutes ENABLE ROW LEVEL SECURITY;


CREATE TABLE IF NOT EXISTS public.notifications (
    notification_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'host_new_event',
        'event_cancelled',
        'dm_message',
        'group_chat_message'
    )),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    link_path TEXT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    dedup_key TEXT NULL,
    unread_count INTEGER NOT NULL DEFAULT 1 CHECK (unread_count >= 1),
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    read_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_feed
    ON public.notifications (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON public.notifications (user_id)
    WHERE is_read = FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_unread_dedup
    ON public.notifications (user_id, dedup_key)
    WHERE is_read = FALSE AND dedup_key IS NOT NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;