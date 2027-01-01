-- =============================================================================
-- AgriWatch AI — Migration 003: Per-House WhatsApp Alert Notification Settings
-- Migration: supabase/migrations/003_whatsapp_notifications.sql
--
-- Security model:
--   - Extends public.houses which already enforces strict RLS scoped to
--     `user_id = auth.uid()` (no blanket USING (true) policies; anon revoked).
--   - Stores E.164 recipient phone number strictly per owner's house.
-- =============================================================================

ALTER TABLE public.houses
  ADD COLUMN IF NOT EXISTS whatsapp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT
    CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN IF NOT EXISTS whatsapp_min_severity TEXT NOT NULL DEFAULT 'Critical'
    CHECK (whatsapp_min_severity IN ('Warning', 'Critical'));

COMMENT ON COLUMN public.houses.whatsapp_enabled IS
  'Whether automated WhatsApp early-warning alerts are enabled for this house.';
COMMENT ON COLUMN public.houses.whatsapp_number IS
  'Recipient WhatsApp number in strict E.164 format (e.g., +2348012345678).';
COMMENT ON COLUMN public.houses.whatsapp_min_severity IS
  'Minimum alert severity that triggers outbound WhatsApp dispatch (Warning or Critical).';
