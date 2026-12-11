-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

CREATE TABLE public.spatial_ref_sys (
  srid integer NOT NULL CHECK (srid > 0 AND srid <= 998999),
  auth_name character varying,
  auth_srid integer,
  srtext character varying,
  proj4text character varying,
  CONSTRAINT spatial_ref_sys_pkey PRIMARY KEY (srid)
);
CREATE TABLE public.users (
  user_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  email character varying NOT NULL UNIQUE,
  full_name character varying NOT NULL,
  role character varying NOT NULL DEFAULT 'attendee'::character varying CHECK (role::text = ANY (ARRAY['attendee'::character varying, 'host'::character varying, 'admin'::character varying]::text[])),
  avatar_url text,
  is_liveness_verified boolean NOT NULL DEFAULT false,
  attendance_streak integer NOT NULL DEFAULT 0,
  trust_score numeric NOT NULL DEFAULT 0,
  interest_vector USER-DEFINED,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  is_verified boolean DEFAULT false,
  verification_photo_url text,
  verified_at timestamp with time zone,
  community_score numeric DEFAULT 0,
  interests ARRAY DEFAULT '{}'::text[],
  matching_unlocked boolean NOT NULL DEFAULT false,
  privacy_mode boolean NOT NULL DEFAULT false,
  bio text,
  gender text,
  ethnicity ARRAY NOT NULL DEFAULT '{}'::text[],
  show_gender boolean NOT NULL DEFAULT true,
  show_ethnicity boolean NOT NULL DEFAULT true,
  CONSTRAINT users_pkey PRIMARY KEY (user_id)
);
CREATE TABLE public.hosts (
  host_id uuid NOT NULL,
  organization_name character varying NOT NULL,
  stripe_account_id character varying UNIQUE,
  is_pro_subscriber boolean NOT NULL DEFAULT false,
  verified_venue_badge boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  stripe_onboarding_complete boolean NOT NULL DEFAULT false,
  bio text,
  avatar_url text,
  website_url text,
  instagram_handle text,
  CONSTRAINT hosts_pkey PRIMARY KEY (host_id),
  CONSTRAINT hosts_host_id_fkey FOREIGN KEY (host_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.user_interests (
  user_id uuid NOT NULL,
  interest_tag character varying NOT NULL,
  CONSTRAINT user_interests_pkey PRIMARY KEY (user_id, interest_tag),
  CONSTRAINT user_interests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.events (
  event_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  host_id uuid NOT NULL,
  title character varying NOT NULL,
  description text,
  venue_name character varying NOT NULL,
  venue_address text NOT NULL,
  location USER-DEFINED NOT NULL,
  starts_at timestamp with time zone NOT NULL,
  ends_at timestamp with time zone NOT NULL,
  capacity integer NOT NULL CHECK (capacity > 0),
  ticket_price_cents integer NOT NULL DEFAULT 0 CHECK (ticket_price_cents >= 0),
  is_promoted_pin boolean NOT NULL DEFAULT false,
  category_tag character varying NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  promoted_until timestamp with time zone,
  listing_type text NOT NULL DEFAULT 'verified_host'::text CHECK (listing_type = ANY (ARRAY['verified_host'::text, 'community_curated'::text])),
  external_url text,
  flyer_url text,
  CONSTRAINT events_pkey PRIMARY KEY (event_id),
  CONSTRAINT events_host_id_fkey FOREIGN KEY (host_id) REFERENCES public.hosts(host_id)
);
CREATE TABLE public.tickets (
  ticket_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  stripe_payment_intent_id character varying UNIQUE,
  qr_hmac_signature character varying NOT NULL UNIQUE,
  status character varying NOT NULL DEFAULT 'issued'::character varying CHECK (status::text = ANY (ARRAY['issued'::character varying, 'checked_in'::character varying, 'no_show'::character varying, 'refunded'::character varying]::text[])),
  checked_in_at timestamp with time zone,
  promo_media_consent boolean NOT NULL DEFAULT false,
  purchased_at timestamp with time zone NOT NULL DEFAULT now(),
  qr_signature text,
  CONSTRAINT tickets_pkey PRIMARY KEY (ticket_id),
  CONSTRAINT tickets_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id),
  CONSTRAINT tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.group_chats (
  chat_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  event_id uuid NOT NULL UNIQUE,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT group_chats_pkey PRIMARY KEY (chat_id),
  CONSTRAINT group_chats_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id)
);
CREATE TABLE public.chat_messages (
  message_id bigint NOT NULL DEFAULT nextval('chat_messages_message_id_seq'::regclass),
  chat_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  body text NOT NULL,
  is_pinned boolean NOT NULL DEFAULT false,
  sent_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_messages_pkey PRIMARY KEY (message_id),
  CONSTRAINT chat_messages_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES public.group_chats(chat_id),
  CONSTRAINT chat_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.safety_shares (
  share_id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  event_id uuid NOT NULL,
  share_token character varying NOT NULL UNIQUE,
  trusted_contact_name character varying NOT NULL,
  status character varying NOT NULL DEFAULT 'active'::character varying CHECK (status::text = ANY (ARRAY['active'::character varying, 'checked_in_safe'::character varying, 'expired'::character varying]::text[])),
  expires_at timestamp with time zone NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  check_in_deadline timestamp with time zone,
  checked_in_safe_at timestamp with time zone,
  sos_triggered boolean NOT NULL DEFAULT false,
  sos_triggered_at timestamp with time zone,
  sos_note text,
  revoked boolean NOT NULL DEFAULT false,
  heading_home_at timestamp with time zone,
  checked_in_safe boolean NOT NULL DEFAULT false,
  trusted_contact_email text,
  trusted_contact_phone text,
  overdue_notified_at timestamp with time zone,
  CONSTRAINT safety_shares_pkey PRIMARY KEY (share_id),
  CONSTRAINT safety_shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id),
  CONSTRAINT safety_shares_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id)
);
CREATE TABLE public.event_buddy_matches (
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  matched_buddy_id uuid NOT NULL,
  similarity_score numeric NOT NULL CHECK (similarity_score >= 0.7500),
  shared_tags ARRAY NOT NULL DEFAULT '{}'::text[],
  computed_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT event_buddy_matches_pkey PRIMARY KEY (event_id, user_id, matched_buddy_id),
  CONSTRAINT event_buddy_matches_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id),
  CONSTRAINT event_buddy_matches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id),
  CONSTRAINT event_buddy_matches_matched_buddy_id_fkey FOREIGN KEY (matched_buddy_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.stripe_webhook_events (
  stripe_event_id text NOT NULL,
  event_type text NOT NULL,
  processed_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT stripe_webhook_events_pkey PRIMARY KEY (stripe_event_id)
);
CREATE TABLE public.chat_moderation (
  chat_id uuid NOT NULL,
  user_id uuid NOT NULL,
  action text NOT NULL CHECK (action = ANY (ARRAY['muted'::text, 'kicked'::text])),
  reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_moderation_pkey PRIMARY KEY (chat_id, user_id),
  CONSTRAINT chat_moderation_chat_id_fkey FOREIGN KEY (chat_id) REFERENCES public.group_chats(chat_id),
  CONSTRAINT chat_moderation_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.profile_questions (
  question_id uuid NOT NULL DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  category text NOT NULL,
  prompt text NOT NULL,
  input_type text NOT NULL CHECK (input_type = ANY (ARRAY['scale'::text, 'single'::text, 'multi'::text])),
  options jsonb NOT NULL,
  weight numeric DEFAULT 1.0,
  is_core boolean DEFAULT false,
  display_order integer DEFAULT 100,
  CONSTRAINT profile_questions_pkey PRIMARY KEY (question_id)
);
CREATE TABLE public.user_answers (
  user_id uuid NOT NULL,
  question_id uuid NOT NULL,
  answer_value jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT user_answers_pkey PRIMARY KEY (user_id, question_id),
  CONSTRAINT user_answers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id),
  CONSTRAINT user_answers_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.profile_questions(question_id)
);
CREATE TABLE public.user_photos (
  photo_id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  photo_url text NOT NULL,
  is_verified_photo boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  storage_path text,
  CONSTRAINT user_photos_pkey PRIMARY KEY (photo_id),
  CONSTRAINT user_photos_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.event_memories (
  memory_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL,
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  photo_url text,
  caption text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT event_memories_pkey PRIMARY KEY (memory_id),
  CONSTRAINT event_memories_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.tickets(ticket_id),
  CONSTRAINT event_memories_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id),
  CONSTRAINT event_memories_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.direct_threads (
  thread_id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_a uuid NOT NULL,
  user_b uuid NOT NULL,
  origin_event_id uuid,
  blocked_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  last_message_at timestamp with time zone NOT NULL DEFAULT now(),
  initiated_by uuid,
  accepted_at timestamp with time zone,
  reported_by uuid,
  report_reason text,
  profile_shared_by_a boolean NOT NULL DEFAULT false,
  profile_shared_by_b boolean NOT NULL DEFAULT false,
  CONSTRAINT direct_threads_pkey PRIMARY KEY (thread_id),
  CONSTRAINT direct_threads_user_a_fkey FOREIGN KEY (user_a) REFERENCES public.users(user_id),
  CONSTRAINT direct_threads_user_b_fkey FOREIGN KEY (user_b) REFERENCES public.users(user_id),
  CONSTRAINT direct_threads_origin_event_id_fkey FOREIGN KEY (origin_event_id) REFERENCES public.events(event_id),
  CONSTRAINT direct_threads_blocked_by_fkey FOREIGN KEY (blocked_by) REFERENCES public.users(user_id),
  CONSTRAINT direct_threads_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES public.users(user_id),
  CONSTRAINT direct_threads_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(user_id)
);
CREATE TABLE public.direct_messages (
  message_id uuid NOT NULL DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  content text NOT NULL CHECK (char_length(TRIM(BOTH FROM content)) > 0 AND char_length(content) <= 2000),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT direct_messages_pkey PRIMARY KEY (message_id),
  CONSTRAINT direct_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.direct_threads(thread_id),
  CONSTRAINT direct_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.host_reviews (
  review_id uuid NOT NULL DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL,
  event_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  rating smallint NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT host_reviews_pkey PRIMARY KEY (review_id),
  CONSTRAINT host_reviews_host_id_fkey FOREIGN KEY (host_id) REFERENCES public.hosts(host_id),
  CONSTRAINT host_reviews_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.events(event_id),
  CONSTRAINT host_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.chat_message_reactions (
  message_id bigint NOT NULL,
  user_id uuid NOT NULL,
  emoji text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_message_reactions_pkey PRIMARY KEY (message_id, user_id, emoji),
  CONSTRAINT chat_message_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.chat_messages(message_id),
  CONSTRAINT chat_message_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.direct_message_reactions (
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  emoji text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT direct_message_reactions_pkey PRIMARY KEY (message_id, user_id, emoji),
  CONSTRAINT direct_message_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.direct_messages(message_id),
  CONSTRAINT direct_message_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);
CREATE TABLE public.trusted_contacts (
  contact_id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  contact_name text NOT NULL,
  contact_email text,
  contact_phone text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trusted_contacts_pkey PRIMARY KEY (contact_id),
  CONSTRAINT trusted_contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(user_id)
);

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