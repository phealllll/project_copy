ALTER TABLE public.safety_alert_outbox
    ADD COLUMN IF NOT EXISTS pii_purged_at TIMESTAMPTZ;

DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    SELECT c.conname INTO constraint_name
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.safety_alert_outbox'::regclass
      AND c.contype = 'c'
      AND a.attname = 'alert_type'
    LIMIT 1;

    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.safety_alert_outbox DROP CONSTRAINT %I', constraint_name);
    END IF;
END $$;

ALTER TABLE public.safety_alert_outbox
    ADD CONSTRAINT safety_alert_outbox_alert_type_check
    CHECK (alert_type IN ('sos', 'overdue', 'sos_cleared'));

CREATE INDEX IF NOT EXISTS idx_safety_alert_outbox_unpurged
    ON public.safety_alert_outbox (share_id)
    WHERE pii_purged_at IS NULL;