# AgriWatch AI — Intelligent Poultry Monitoring & Sensor-Fusion System

![AgriWatch AI — Watch your flock, even at 2:00 a.m.](./public/og-image.png)

Precision poultry monitoring MVP combining **2-pass AI computer vision**, **environmental telemetry (Temperature, Humidity, NH₃, THI)**, **early-warning sensor-fusion alerts**, and a **context-aware Poultry AI Advisor with voice** — backed by **Supabase Postgres, Auth, and private Storage**.

---

## Problem & Solution

**Problem:** Commercial and smallholder poultry flocks are highly sensitive to rapid shifts in heat stress (Temperature-Humidity Index, THI), poor litter conditions, crowding, and equipment faults. Manual walk-through checks miss subtle early behavioral warnings between inspections, and single-sensor alarms generate false positives without visual context.

**Solution:** AgriWatch AI fuses visual observations from poultry house cameras (uploaded photos/videos or continuous live webcam snapshots) with environmental telemetry streams. It tracks **Left / Center / Right** zone distribution, detects partially occluded and distant background birds honestly with occlusion/reliability flags, correlates flock behavior against THI thresholds, and delivers grounded operational guidance through an AI Advisor.

---

## Architecture & Real-World Stack

| Layer | Technology | Details |
| --- | --- | --- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, Recharts, Lucide React | Responsive desktop + 360px mobile UI, interactive bounding boxes, live telemetry sliders, CSV/JSON import & export, offline queue banner |
| **Backend API** | Express (`server.ts`) + `@google/genai` | Strictly server-side `GEMINI_API_KEY` and `SUPABASE_SECRET_KEY`; Bearer JWT verification via `supabase.auth.getUser(token)` |
| **Vision Pipeline** | `gemini-3.5-flash-lite` (fallback chain) | Pre-flight image quality gate, `1024px / 0.82` still analysis & `800px / 0.75` live snapshots, 2-pass depth & zone sweep (foreground, partially occluded, and distant background birds), 15-box JSON cap with `MAX_TOKENS` guard |
| **AI Advisor** | Streaming SSE `/api/chat` | Concise farm context injection, deterministic biosecurity/safety refusals, KB citations, AbortController timeout with retry, English Web Speech voice |
| **Database & Auth** | Supabase Auth + PostgreSQL | Strict Row-Level Security (RLS) on all 7 tables scoped to `auth.uid()` — zero blanket `USING (true)` policies, zero legacy `anon` / `service_role` keys |
| **Media Storage** | Supabase Storage (`coop-snapshots`) | Private bucket storing relative `image_path` keys served via signed URLs — raw base64 images are explicitly rejected by Postgres `CHECK` constraints |
| **Telemetry Adapter** | Canonical Telemetry Layer (`src/lib/telemetry.ts`) | Normalizes `simulator`, `manual_entry`, `csv_import`, `json_import`, and `hardware_mqtt` payloads with fault detection (`offline`, `out_of_range`, `frozen_flatline`, `nan_invalid`) |

### Database Tables (`supabase/migrations/001_init_agriwatch.sql`)
1. `public.profiles` — Linked 1:1 to `auth.users` via `handle_new_user()` trigger (defaults role to `Farm Manager`)
2. `public.houses` — Poultry houses, flock type/size/age, and thermal thresholds per owner
3. `public.vision_scans` — Structured Gemini Vision results & Storage `image_path` keys (base64 rejected)
4. `public.sensor_readings` — Environmental telemetry, computed `thi` / `thi_category`, and generated `is_simulated` flag
5. `public.alerts` — Correlated sensor-fusion alerts (`info`, `warning`, `critical`) with lifecycle tracking
6. `public.chat_threads` — Per-house AI Advisor conversation threads
7. `public.chat_messages` — Advisor messages, citations, and safety refusal flags

---

## Multi-Device Access & Security Model

- **Cross-Device Sync:** Authenticated users sign in via Supabase Auth (`onAuthStateChange`). Their `profiles`, `houses`, `sensor_readings`, `vision_scans` (with signed image URLs), `alerts`, and `chat_threads` / `chat_messages` automatically hydrate from Supabase across any desktop, laptop, or phone.
- **Bearer JWT Verification (`server.ts`):**
  - `GET /api/telemetry` and `POST /api/telemetry` **require** a valid `Authorization: Bearer <token>` JWT, verify house ownership (`house.user_id === user.id`), and scope every query/write strictly to the authenticated user.
  - `POST /api/analyze-vision` (alias: `POST /api/analyze-frame`) and `POST /api/chat` verify any supplied Bearer JWT (`401` on invalid/expired tokens) while keeping stateless inference available for judges using Local Demo Mode (no database rows read or exposed).
- **Hybrid Fallback:** When signed out or when Supabase env vars are absent, the app runs in **Local Demo Mode** with a clear header badge and banner (`Viewing locally — Sign up or sign in to save across devices.`).
- **Password Reset Redirect URLs:** Add your live deployment URL (and local dev URL) to **Supabase → Authentication → URL Configuration → Redirect URLs** so recovery links return cleanly to `window.location.origin`.
- **Strictly Server-Side Secrets:** `GEMINI_API_KEY` and `SUPABASE_SECRET_KEY` (`sb_secret_...`) stay strictly inside `server.ts`. The browser only ever receives `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`), with runtime guards refusing secret keys in the client bundle.

---

## Demo Day Guide for Judges

1. **Instant One-Click Entry:** Click **`Try Demo Farm (SIMULATED)`** below the minimal Sign In / Create Account forms.
   - Demo mode intentionally starts with **zero pre-loaded bird counts or fake vision scans** (`vision_scans: []`).
   - Simulated environmental telemetry (`SIMULATED` badge), temperature/humidity/THI charts, and environmental alerts are active immediately.
   - KPI cards honestly display **`—`** (*Awaiting media*) until real footage is analyzed.
2. **Run Real AI Vision Detection:**
   - Upload any poultry photo or short video via **`Upload Photo / Video`**, or click **`Enable Camera`** for live continuous CCTV polling.
   - Inspect bounding boxes across **Left / Center / Right** zones, occlusion level, estimated range, and manual chicken count verification.
3. **Trigger Sensor-Fusion Correlation:**
   - Open **Environment / Sensors** and adjust the Temperature / Humidity sliders (or start auto-simulation) to watch THI recalculate and correlate with real vision behavior.
4. **Ask the AI Advisor:**
   - Click **"Explain with AI"** on any alert or ask a flock management question in **AI Advisor** (supports English voice read-aloud and input).
5. **Cross-Device Persistence (Optional):**
   - Create an account with 3 minimal fields (**Full Name**, **Email**, **Password**) to sync houses, scans, alerts, and Advisor chat history across devices.
   - *(Operators deploying a shared read-only judge account can create a Supabase Auth user and optionally set `VITE_SUPABASE_DEMO_EMAIL` / `VITE_SUPABASE_DEMO_PASSWORD` — leave blank to keep Local Demo Mode.)*

---

## Local Setup & Environment Variables

```bash
npm install
cp .env.example .env
npm run dev
```

| Variable | Scope | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | Server only (`server.ts`) | Gemini API key for Vision analysis & AI Advisor |
| `SUPABASE_URL` | Server only (`server.ts`) | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SECRET_KEY` | Server only (`server.ts`) | Modern Supabase secret key (`sb_secret_...`) — never prefix with `VITE_` |
| `VITE_SUPABASE_URL` | Client-safe (`src/`) | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Client-safe (`src/`) | Modern Supabase publishable key (`sb_publishable_...`) |
| `HARDWARE_INGEST_KEY` | Optional server only | Device API key for `POST /api/telemetry/ingest` (ESP32 / MQTT) |
| `WHATSAPP_ACCESS_TOKEN` | Optional server only | Meta WhatsApp Cloud API access token (never prefix with `VITE_`) |
| `WHATSAPP_PHONE_NUMBER_ID` | Optional server only | Meta WhatsApp Business Phone Number ID |
| `WHATSAPP_API_VERSION` | Optional server only | Meta Graph API version (defaults to `v26.0`) |
| `WHATSAPP_TEMPLATE_NAME` | Optional server only | Approved template name for outside-24h window sends |
| `VITE_SUPABASE_DEMO_EMAIL` | Optional client env | Shared demo account email (blank uses Local Demo Mode) |
| `VITE_SUPABASE_DEMO_PASSWORD` | Optional client env | Shared demo account password (blank uses Local Demo Mode) |

### Database Migrations

Apply migrations in order using the Supabase CLI or SQL Editor:

1. `supabase/migrations/001_init_agriwatch.sql` — Creates all 7 tables, indexes, `handle_new_user()` trigger, `is_simulated` generated column, base64 rejection checks, and strict `auth.uid()` RLS policies.
2. `supabase/migrations/002_storage_coop_snapshots.sql` — Provisions private `coop-snapshots` Storage bucket and per-user object path RLS policies.
3. `supabase/migrations/003_whatsapp_notifications.sql` — Adds RLS-protected per-house WhatsApp notification settings (`whatsapp_enabled`, `whatsapp_number`, `whatsapp_min_severity`) to `public.houses`.

### OpenGraph Social Preview Asset

`public/og-image.png` (`1200×630`) is automatically generated before production builds via `npm run build`:

```bash
npm run generate:og
```

---

## Verification & Testing

```bash
# Run pure unit tests (auth bearer parsing, telemetry validation, THI rules, vision cache, advisor safety, image resizing, storage mappers)
npm test

# Type-check & production build
npx tsc --noEmit
npm run build
```

Includes **72+ automated unit tests** (`tsx --test src/lib/*.test.ts`) covering canonical telemetry normalization, THI stress categorization, alert cooldown/deadband rules, vision cache & `MAX_TOKENS` guards, advisor safety refusals, bearer token verification, telemetry payload validation, image resizing budgets, and Supabase row mappers.

---

## License & Disclaimer

AgriWatch AI is an early-warning monitoring and decision-support tool — **not a veterinary diagnostic system**. Always verify critical alerts physically and consult a licensed poultry veterinarian for disease diagnosis or medication decisions. Environmental simulation data is always visibly labeled **`SIMULATED`**.
