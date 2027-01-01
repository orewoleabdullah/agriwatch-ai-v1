-- =============================================================================
-- AgriWatch AI — Phase 2: Initial Supabase Postgres Schema, Indexes & Strict RLS
-- Migration: supabase/migrations/001_init_agriwatch.sql
--
-- Tables (7):
--   1. public.profiles         (user profile linked 1:1 to auth.users)
--   2. public.houses           (poultry houses / farms owned by a user)
--   3. public.vision_scans     (structured Gemini Vision metadata; NO base64 images)
--   4. public.sensor_readings  (canonical telemetry + fault health + simulated flag)
--   5. public.alerts           (sensor-fusion alerts: info | warning | critical)
--   6. public.chat_threads     (AI Advisor conversation threads per house)
--   7. public.chat_messages    (AI Advisor messages & KB citations per thread)
--
-- Security model:
--   - Strict Row-Level Security (RLS) on every table.
--   - ZERO blanket USING (true) policies.
--   - All table privileges revoked from `anon`; scoped to `authenticated` + auth.uid().
--   - Cross-tenant foreign-key ownership enforced in WITH CHECK clauses.
--   - SECURITY DEFINER triggers use `SET search_path = ''` and fully-qualified names.
--   - Raw base64 images are explicitly rejected in `vision_scans.image_path`.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- Utility Trigger Function: maintain `updated_at` timestamps
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. public.profiles
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name   TEXT NOT NULL DEFAULT 'Farm Manager'
                CHECK (char_length(trim(full_name)) BETWEEN 1 AND 120),
  email       TEXT NOT NULL
                CHECK (char_length(trim(email)) BETWEEN 3 AND 254),
  role        TEXT NOT NULL DEFAULT 'Farm Manager'
                CHECK (char_length(trim(role)) BETWEEN 1 AND 60),
  is_demo     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.profiles IS
  'Per-user profile linked 1:1 to auth.users. Credentials remain exclusively in Supabase Auth.';

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 2. public.houses
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.houses (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name            TEXT NOT NULL
                    CHECK (char_length(trim(name)) BETWEEN 1 AND 140),
  location        TEXT NOT NULL DEFAULT ''
                    CHECK (char_length(location) <= 200),
  flock_type      TEXT NOT NULL DEFAULT 'Broiler'
                    CHECK (flock_type IN ('Broiler', 'Layer', 'Pullet')),
  flock_size      INTEGER NOT NULL DEFAULT 1000
                    CHECK (flock_size > 0 AND flock_size <= 1000000),
  flock_age_days  INTEGER NOT NULL DEFAULT 14
                    CHECK (flock_age_days >= 0 AND flock_age_days <= 1000),
  threshold_mode  TEXT NOT NULL DEFAULT 'auto_age_curve'
                    CHECK (threshold_mode IN ('auto_age_curve', 'manual_override')),
  light_state     TEXT NOT NULL DEFAULT 'lights_on'
                    CHECK (light_state IN ('lights_on', 'lights_off', 'unknown')),
  thresholds      JSONB NOT NULL DEFAULT '{
    "minTempWarningC": 22,
    "maxTempWarningC": 29,
    "criticalTempC": 32.5,
    "maxHumidityWarningPct": 70,
    "lowActivitySensitivity": "medium",
    "alertCooldownMinutes": 15,
    "recoveryDeadbandC": 1.0
  }'::jsonb
                    CHECK (jsonb_typeof(thresholds) = 'object'),
  is_active       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_houses_user_id
  ON public.houses (user_id, created_at DESC);

CREATE TRIGGER trg_houses_updated_at
  BEFORE UPDATE ON public.houses
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 3. public.vision_scans
-- Stores structured Gemini Vision results + Storage `image_path` ONLY.
-- Raw base64 data URLs are forbidden by CHECK constraint.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vision_scans (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  house_id                 UUID NOT NULL REFERENCES public.houses(id) ON DELETE CASCADE,
  user_id                  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  camera_id                TEXT NOT NULL DEFAULT 'CAM-01'
                             CHECK (char_length(trim(camera_id)) BETWEEN 1 AND 40),
  capture_mode             TEXT
                             CHECK (capture_mode IS NULL OR capture_mode IN ('live_cctv_snapshot', 'manual_inspect', 'uploaded_media')),
  label                    TEXT NOT NULL DEFAULT 'CAM-01 Snapshot'
                             CHECK (char_length(label) <= 160),
  image_path               TEXT
                             CHECK (
                               image_path IS NULL OR (
                                 char_length(image_path) BETWEEN 1 AND 512
                                 AND image_path NOT ILIKE 'data:%'
                                 AND image_path NOT LIKE '%..%'
                               )
                             ),
  media_type               TEXT NOT NULL DEFAULT 'image'
                             CHECK (media_type IN ('image', 'video_frame')),
  total_detected_chickens  INTEGER NOT NULL DEFAULT 0
                             CHECK (total_detected_chickens >= 0),
  average_chicken_count    NUMERIC(8,2)
                             CHECK (average_chicken_count IS NULL OR average_chicken_count >= 0),
  frame_count              INTEGER
                             CHECK (frame_count IS NULL OR frame_count >= 1),
  activity_level           TEXT NOT NULL DEFAULT 'moderate'
                             CHECK (activity_level IN ('low', 'moderate', 'high')),
  behavior_pattern         TEXT
                             CHECK (behavior_pattern IS NULL OR behavior_pattern IN (
                               'normal_dispersed',
                               'huddling_cluster',
                               'corner_crowding',
                               'heat_spread_panting',
                               'reduced_activity',
                               'mixed_unclear'
                             )),
  huddling_detected        BOOLEAN NOT NULL DEFAULT FALSE,
  behavior_signals         TEXT[] NOT NULL DEFAULT ARRAY['normal_active']::TEXT[],
  dropping_check           JSONB NOT NULL DEFAULT '{
    "visibility": "insufficient",
    "anomaly_detected": false,
    "visual_note": "Floor/litter visibility insufficient to assess droppings."
  }'::jsonb
                             CHECK (jsonb_typeof(dropping_check) = 'object'),
  distribution             JSONB NOT NULL DEFAULT '{
    "counts": {"left": 0, "center": 0, "right": 0},
    "percentages": {"left": 0, "center": 0, "right": 0},
    "dominantZone": "balanced",
    "maxZonePct": 0
  }'::jsonb
                             CHECK (jsonb_typeof(distribution) = 'object'),
  zone_counts              JSONB
                             CHECK (zone_counts IS NULL OR jsonb_typeof(zone_counts) = 'object'),
  average_confidence       NUMERIC(4,3) NOT NULL DEFAULT 0
                             CHECK (average_confidence >= 0 AND average_confidence <= 1),
  observable_indicators    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  detections               JSONB NOT NULL DEFAULT '[]'::jsonb
                             CHECK (jsonb_typeof(detections) = 'array'),
  frames_metadata          JSONB
                             CHECK (frames_metadata IS NULL OR jsonb_typeof(frames_metadata) = 'array'),
  source                   TEXT NOT NULL DEFAULT 'gemini_vision'
                             CHECK (source IN ('gemini_vision', 'gemini_live')),
  analysis_status          TEXT NOT NULL DEFAULT 'success'
                             CHECK (analysis_status IN ('success', 'unknown', 'error')),
  flock_density            TEXT
                             CHECK (flock_density IS NULL OR flock_density IN ('low', 'moderate', 'high', 'very_dense')),
  occlusion_level          TEXT
                             CHECK (occlusion_level IS NULL OR occlusion_level IN ('minimal', 'moderate', 'heavy')),
  count_reliability        TEXT
                             CHECK (count_reliability IS NULL OR count_reliability IN ('high', 'medium', 'low')),
  estimated_total_range    TEXT
                             CHECK (estimated_total_range IS NULL OR char_length(estimated_total_range) <= 40),
  count_uncertainty_note   TEXT
                             CHECK (count_uncertainty_note IS NULL OR char_length(count_uncertainty_note) <= 500),
  non_poultry_detected     BOOLEAN NOT NULL DEFAULT FALSE,
  no_poultry_in_frame      BOOLEAN NOT NULL DEFAULT FALSE,
  image_quality            JSONB
                             CHECK (image_quality IS NULL OR jsonb_typeof(image_quality) = 'object'),
  manual_verified_count    INTEGER
                             CHECK (manual_verified_count IS NULL OR manual_verified_count >= 0),
  manual_verification_note TEXT
                             CHECK (manual_verification_note IS NULL OR char_length(manual_verification_note) <= 500),
  manual_verified_at       TIMESTAMPTZ,
  manual_flagged           BOOLEAN NOT NULL DEFAULT FALSE,
  recorded_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN public.vision_scans.image_path IS
  'Relative object key inside private Supabase Storage bucket coop-snapshots (never raw base64).';

CREATE INDEX IF NOT EXISTS idx_vision_scans_house_recorded
  ON public.vision_scans (house_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_vision_scans_user_id
  ON public.vision_scans (user_id, recorded_at DESC);

-- -----------------------------------------------------------------------------
-- 4. public.sensor_readings
-- Canonical telemetry table; nullable temp/humidity support hardware faults.
-- `is_simulated` is a stored generated column so simulated readings are always
-- unambiguously tagged at the database layer.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sensor_readings (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  house_id          UUID NOT NULL REFERENCES public.houses(id) ON DELETE CASCADE,
  user_id           UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  temperature_c     NUMERIC(5,2)
                      CHECK (temperature_c IS NULL OR (temperature_c >= -20 AND temperature_c <= 80)),
  humidity_pct      NUMERIC(5,2)
                      CHECK (humidity_pct IS NULL OR (humidity_pct >= 0 AND humidity_pct <= 100)),
  nh3_ppm           NUMERIC(6,2)
                      CHECK (nh3_ppm IS NULL OR (nh3_ppm >= 0 AND nh3_ppm <= 1000)),
  thi               NUMERIC(5,2),
  thi_category      TEXT
                      CHECK (thi_category IS NULL OR thi_category IN (
                        'Cold Stress Risk',
                        'Comfortable',
                        'Mild Heat Stress',
                        'Moderate Heat Stress',
                        'Severe Heat Stress'
                      )),
  light_state       TEXT DEFAULT 'lights_on'
                      CHECK (light_state IS NULL OR light_state IN ('lights_on', 'lights_off', 'unknown')),
  sensor_health     TEXT NOT NULL DEFAULT 'ok'
                      CHECK (sensor_health IN ('ok', 'offline', 'out_of_range', 'frozen_flatline', 'nan_invalid')),
  fault_reason      TEXT
                      CHECK (fault_reason IS NULL OR char_length(fault_reason) <= 300),
  flock_age_days    INTEGER
                      CHECK (flock_age_days IS NULL OR (flock_age_days >= 0 AND flock_age_days <= 1000)),
  telemetry_source  TEXT
                      CHECK (telemetry_source IS NULL OR telemetry_source IN ('simulator', 'manual', 'csv_import', 'hardware_mqtt')),
  source            TEXT NOT NULL
                      CHECK (source IN (
                        'csv_import',
                        'json_import',
                        'manual_entry',
                        'replay_stream',
                        'live_adjustment',
                        'simulation',
                        'hardware_mqtt'
                      )),
  is_simulated      BOOLEAN GENERATED ALWAYS AS (
                      source IN ('simulation', 'replay_stream', 'live_adjustment')
                    ) STORED,
  status            TEXT NOT NULL DEFAULT 'normal'
                      CHECK (status IN ('normal', 'warning', 'critical', 'fault')),
  note              TEXT
                      CHECK (note IS NULL OR char_length(note) <= 500),
  recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensor_readings_house_recorded
  ON public.sensor_readings (house_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_sensor_readings_user_id
  ON public.sensor_readings (user_id, recorded_at DESC);

-- -----------------------------------------------------------------------------
-- 5. public.alerts
-- Supports Phase 1 aligned severities: info | warning | critical.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.alerts (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  house_id                 UUID NOT NULL REFERENCES public.houses(id) ON DELETE CASCADE,
  user_id                  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  severity                 TEXT NOT NULL
                             CHECK (severity IN ('info', 'warning', 'critical')),
  category                 TEXT NOT NULL
                             CHECK (category IN ('environmental', 'behavioural', 'correlated', 'hygiene', 'sensor_fault')),
  status                   TEXT NOT NULL DEFAULT 'active'
                             CHECK (status IN ('active', 'acknowledged', 'resolved')),
  confidence_level         TEXT
                             CHECK (confidence_level IS NULL OR confidence_level IN ('high', 'medium', 'low')),
  title                    TEXT NOT NULL
                             CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  message                  TEXT NOT NULL
                             CHECK (char_length(message) <= 1500),
  trigger_value            TEXT NOT NULL DEFAULT ''
                             CHECK (char_length(trigger_value) <= 160),
  threshold_value          TEXT NOT NULL DEFAULT ''
                             CHECK (char_length(threshold_value) <= 240),
  camera_saw               TEXT
                             CHECK (camera_saw IS NULL OR char_length(camera_saw) <= 1000),
  sensors_read             TEXT
                             CHECK (sensors_read IS NULL OR char_length(sensors_read) <= 1000),
  combined_recommendation  TEXT
                             CHECK (combined_recommendation IS NULL OR char_length(combined_recommendation) <= 1500),
  source_reading_id        UUID REFERENCES public.sensor_readings(id) ON DELETE SET NULL,
  source_analysis_id       UUID REFERENCES public.vision_scans(id) ON DELETE SET NULL,
  flock_age_days           INTEGER
                             CHECK (flock_age_days IS NULL OR flock_age_days >= 0),
  thi                      NUMERIC(5,2),
  thi_category             TEXT
                             CHECK (thi_category IS NULL OR thi_category IN (
                               'Cold Stress Risk',
                               'Comfortable',
                               'Mild Heat Stress',
                               'Moderate Heat Stress',
                               'Severe Heat Stress'
                             )),
  sensor_health            TEXT
                             CHECK (sensor_health IS NULL OR sensor_health IN ('ok', 'offline', 'out_of_range', 'frozen_flatline', 'nan_invalid')),
  reading_source           TEXT
                             CHECK (reading_source IS NULL OR reading_source IN (
                               'csv_import',
                               'json_import',
                               'manual_entry',
                               'replay_stream',
                               'live_adjustment',
                               'simulation',
                               'hardware_mqtt'
                             )),
  resolution_note          TEXT
                             CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 500),
  acknowledged_at          TIMESTAMPTZ,
  resolved_at              TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_alerts_house_status_created
  ON public.alerts (house_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_user_id
  ON public.alerts (user_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 6. public.chat_threads
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_threads (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  house_id    UUID NOT NULL REFERENCES public.houses(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT 'AI Advisor Session'
                CHECK (char_length(trim(title)) BETWEEN 1 AND 160),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_threads_house_updated
  ON public.chat_threads (house_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_threads_user_id
  ON public.chat_threads (user_id, updated_at DESC);

CREATE TRIGGER trg_chat_threads_updated_at
  BEFORE UPDATE ON public.chat_threads
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. public.chat_messages
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id       UUID NOT NULL REFERENCES public.chat_threads(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role            TEXT NOT NULL
                    CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL
                    CHECK (char_length(content) <= 20000),
  source          TEXT
                    CHECK (source IS NULL OR source IN ('gemini_vision', 'gemini_live')),
  safety_refusal  BOOLEAN NOT NULL DEFAULT FALSE,
  citations       TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  error_message   TEXT
                    CHECK (error_message IS NULL OR char_length(error_message) <= 1000),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_thread_created
  ON public.chat_messages (thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_user_id
  ON public.chat_messages (user_id, created_at DESC);

-- Keep parent chat_threads.updated_at fresh when new messages arrive
CREATE OR REPLACE FUNCTION public.touch_chat_thread_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.chat_threads
  SET updated_at = NOW()
  WHERE id = NEW.thread_id
    AND user_id = NEW.user_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_chat_messages_touch_thread
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_chat_thread_updated_at();

-- -----------------------------------------------------------------------------
-- Auth Trigger: handle_new_user()
-- Automatically creates a profile row when a new Supabase Auth user signs up.
-- Optionally creates the user's first poultry house if house_name metadata is
-- provided at signup time. Never trusts client metadata for privileged roles.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_full_name   TEXT;
  v_email       TEXT;
  v_is_demo     BOOLEAN;
  v_house_name  TEXT;
  v_location    TEXT;
  v_flock_type  TEXT;
  v_flock_size  INTEGER;
  v_flock_age   INTEGER;
BEGIN
  v_email := COALESCE(NULLIF(trim(NEW.email), ''), 'demo@agriwatch-example.test');
  v_full_name := LEFT(
    COALESCE(
      NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
      NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
      'Farm Manager'
    ),
    120
  );
  v_is_demo := COALESCE((NEW.raw_user_meta_data->>'is_demo')::BOOLEAN, FALSE);

  INSERT INTO public.profiles (id, full_name, email, role, is_demo)
  VALUES (NEW.id, v_full_name, v_email, 'Farm Manager', v_is_demo)
  ON CONFLICT (id) DO NOTHING;

  v_house_name := NULLIF(trim(NEW.raw_user_meta_data->>'house_name'), '');
  IF v_house_name IS NOT NULL THEN
    v_location := LEFT(COALESCE(trim(NEW.raw_user_meta_data->>'house_location'), ''), 200);
    v_flock_type := CASE
      WHEN NEW.raw_user_meta_data->>'flock_type' IN ('Broiler', 'Layer', 'Pullet')
        THEN NEW.raw_user_meta_data->>'flock_type'
      ELSE 'Broiler'
    END;
    v_flock_size := CASE
      WHEN (NEW.raw_user_meta_data->>'flock_size') ~ '^\d+$'
        THEN LEAST(GREATEST((NEW.raw_user_meta_data->>'flock_size')::INTEGER, 1), 1000000)
      ELSE 1000
    END;
    v_flock_age := CASE
      WHEN (NEW.raw_user_meta_data->>'flock_age_days') ~ '^\d+$'
        THEN LEAST(GREATEST((NEW.raw_user_meta_data->>'flock_age_days')::INTEGER, 0), 1000)
      ELSE 14
    END;

    INSERT INTO public.houses (
      user_id,
      name,
      location,
      flock_type,
      flock_size,
      flock_age_days,
      is_active
    )
    VALUES (
      NEW.id,
      LEFT(v_house_name, 140),
      v_location,
      v_flock_type,
      v_flock_size,
      v_flock_age,
      TRUE
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Privilege Hardening: deny `anon`, grant minimal CRUD to `authenticated`
-- -----------------------------------------------------------------------------
REVOKE ALL ON TABLE
  public.profiles,
  public.houses,
  public.vision_scans,
  public.sensor_readings,
  public.alerts,
  public.chat_threads,
  public.chat_messages
FROM anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles,
  public.houses,
  public.vision_scans,
  public.sensor_readings,
  public.alerts,
  public.chat_threads,
  public.chat_messages
TO authenticated;

-- -----------------------------------------------------------------------------
-- Strict Row-Level Security (RLS) — ZERO USING (true) policies
-- Using (SELECT auth.uid()) enables per-statement InitPlan caching in Postgres.
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.houses           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vision_scans     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sensor_readings  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.alerts           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_threads     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages    ENABLE ROW LEVEL SECURITY;

-- profiles (users can view/insert/update/delete ONLY their own row)
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));

CREATE POLICY profiles_insert_own ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

CREATE POLICY profiles_delete_own ON public.profiles
  FOR DELETE TO authenticated
  USING (id = (SELECT auth.uid()));

-- houses
CREATE POLICY houses_select_own ON public.houses
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY houses_insert_own ON public.houses
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY houses_update_own ON public.houses
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY houses_delete_own ON public.houses
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- vision_scans (enforces owner match on both user_id and parent house_id)
CREATE POLICY vision_scans_select_own ON public.vision_scans
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY vision_scans_insert_own ON public.vision_scans
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY vision_scans_update_own ON public.vision_scans
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY vision_scans_delete_own ON public.vision_scans
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- sensor_readings
CREATE POLICY sensor_readings_select_own ON public.sensor_readings
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY sensor_readings_insert_own ON public.sensor_readings
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY sensor_readings_update_own ON public.sensor_readings
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY sensor_readings_delete_own ON public.sensor_readings
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- alerts (validates owner match on house_id + optional linked reading/scan)
CREATE POLICY alerts_select_own ON public.alerts
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY alerts_insert_own ON public.alerts
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
    AND (
      source_reading_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.sensor_readings sr
        WHERE sr.id = source_reading_id
          AND sr.user_id = (SELECT auth.uid())
      )
    )
    AND (
      source_analysis_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.vision_scans vs
        WHERE vs.id = source_analysis_id
          AND vs.user_id = (SELECT auth.uid())
      )
    )
  );

CREATE POLICY alerts_update_own ON public.alerts
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
    AND (
      source_reading_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.sensor_readings sr
        WHERE sr.id = source_reading_id
          AND sr.user_id = (SELECT auth.uid())
      )
    )
    AND (
      source_analysis_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.vision_scans vs
        WHERE vs.id = source_analysis_id
          AND vs.user_id = (SELECT auth.uid())
      )
    )
  );

CREATE POLICY alerts_delete_own ON public.alerts
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- chat_threads
CREATE POLICY chat_threads_select_own ON public.chat_threads
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY chat_threads_insert_own ON public.chat_threads
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY chat_threads_update_own ON public.chat_threads
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.houses h
      WHERE h.id = house_id
        AND h.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY chat_threads_delete_own ON public.chat_threads
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- chat_messages (enforces owner match on both user_id and parent thread_id)
CREATE POLICY chat_messages_select_own ON public.chat_messages
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE POLICY chat_messages_insert_own ON public.chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id = thread_id
        AND t.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY chat_messages_update_own ON public.chat_messages
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.chat_threads t
      WHERE t.id = thread_id
        AND t.user_id = (SELECT auth.uid())
    )
  );

CREATE POLICY chat_messages_delete_own ON public.chat_messages
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()));
