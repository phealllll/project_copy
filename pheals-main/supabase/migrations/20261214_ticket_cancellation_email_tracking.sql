-- Track host-initiated cancellation email delivery so interrupted batches can be retried
-- without emailing attendees who self-cancelled free RSVPs earlier.

ALTER TABLE public.tickets
    ADD COLUMN IF NOT EXISTS cancellation_email_status TEXT NULL
        CHECK (cancellation_email_status IN ('pending', 'sent', 'failed')),
    ADD COLUMN IF NOT EXISTS cancellation_email_sent_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_tickets_pending_cancel_email
    ON public.tickets (event_id)
    WHERE cancellation_email_status = 'pending';