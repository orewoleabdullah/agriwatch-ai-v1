# AgriWatch AI

An AI-powered poultry monitoring MVP designed to help farmers detect potential health, behavioural, and environmental anomalies early through computer vision on real uploaded footage, real CSV/JSON and manual environmental logs, a strict threshold alert engine, and a grounded AI assistant.

> **Important Scope & Disclaimer:** AgriWatch AI is an early-warning monitoring and decision-support tool. It highlights observable patterns in footage and environmental readings—it **does not** diagnose poultry diseases or replace veterinary inspection.

---

## Key Features

- **Real Video & Computer Vision Monitoring:** Upload real `.mp4`, `.webm`, or `.mov` poultry footage (or `.jpg`/`.png` images) to automatically extract 4 evenly spaced frames in the browser (resized to max `800px` width, JPEG quality `0.8`), send them to the Gemini Vision API for structured JSON detection, draw normalized bounding boxes and Left / Center / Right zone dividers on canvas, and toggle between analyzed frames.
- **Real Environmental Data Engine:** Tracks temperature (°C) and humidity (%) readings from real `.csv` / `.json` uploads (with row validation, preview counts, and a blank 2-row CSV template) or manual sensor reading entry. Supports deleting individual entries or clearing a farm's dataset.
- **Intelligent Alert Engine:** Evaluates real environmental readings and vision analyses against configurable farm-specific strict greater-than thresholds (`>` warning, `>` critical, `>` humidity, `>65%` single-zone clustering, or `low` activity). Every alert links directly to its triggering reading or analysis record for one-click source inspection.
- **Context-Aware AI Assistant:** Powered by the Gemini API and strictly grounded in the active farm's stored records and poultry management guidelines. Missing data is explicitly flagged rather than invented, and API failures show real error banners with Retry.
- **Multi-Farm & User Support:** Clean account creation and sign-in with isolated per-user, per-farm workspaces persisted in `localStorage`, JSON/CSV farm data export, and confirmed per-farm data reset.

---

## Architecture & Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Lucide Icons, Recharts |
| **Server / API Proxy** | Express (`server.ts`) with server-side `@google/genai` SDK |
| **Computer Vision** | Client-side HTML5 `<video>` + `<canvas>` frame extraction → Gemini Vision API (structured JSON) |
| **AI Assistant** | Gemini API (`ai.interactions.create`) + Poultry Domain Knowledge Base |
| **Storage** | Browser `localStorage` scoped by `user_id` and `farm_id` |

---

## API Endpoints

- `GET /api/health` — Reports server status and whether `GEMINI_API_KEY` is configured.
- `POST /api/analyze-vision` — Accepts 1–5 resized base64 JPEG frames and returns structured chicken detections (`box_2d`, `confidence`, `zone`), per-frame counts, video average count, `activity_level`, and factual `observable_indicators`.
- `POST /api/chat` — Context-aware poultry assistant endpoint grounded with the active farm's live state and poultry management guidelines.

---

## Computer Vision JSON Contract

```json
{
  "total_detected_chickens": 18,
  "average_chicken_count": 18,
  "average_confidence": 0.91,
  "activity_level": "moderate",
  "distribution": { "left": 6, "center": 8, "right": 4 },
  "detections": [
    { "label": "chicken", "confidence": 0.92, "box_2d": [410, 440, 520, 540], "zone": "center" }
  ],
  "observable_indicators": [
    "Most detections occurred in the center region near the drinker line."
  ]
}
```

---

## Getting Started Locally

```bash
npm install
npm run dev
```

### Environment Variables

Set in `.env` (never commit real API keys):

```env
GEMINI_API_KEY=your_gemini_api_key_here
APP_URL=http://localhost:3000 .
```

---

## Engineering & Safety Features

- **Canonical Hardware-Ready Telemetry:** Every reading flows through `CanonicalTelemetryReading` (`schema_version`, `source`, `temp_c`, `rh_pct`, optional `nh3_ppm`, `light_state`, `sensor_health`), enabling drop-in replacement with ESP32 + DHT22 / NH3 MQTT devices without rewriting alert or sensor-fusion logic.
- **Sensor-Fault Quarantine:** Validates payloads before alert evaluation for `NaN` / null, physically out-of-range values, and 5-consecutive-identical `frozen_flatline` hardware stalls. Quarantined readings surface as **Sensor Fault / Offline** and are excluded from chart trends.
- **Broiler Domain Physics & THI:** Supports age-based Week 1–5+ comfort curves (Days 1–56) with `Auto (Flock-Age Curve)` vs `Manual Override Thresholds`, live Temperature-Humidity Index (`THI = 0.8*T + (RH/100)*(T-14.4) + 46.4`), and `Lights On / Lights Off` dark-cycle suppression of false lethargy alerts.
- **Tiered Sensor-Fusion Alerting with Hysteresis:** Enforces configurable cooldown deduplication (default 5 min), recovery deadband hysteresis (default 1.0°C), `Active / Acknowledged / Resolved` lifecycle states, and full traceability (`alert_id`, `reading_id`, `analysis_id`, `flockAgeDays`, `THI`).
- **4-Stage CV Pipeline & Evaluation Harness:** Client-side brightness/Laplacian sharpness gate, server-side 15-box cap + conservative 3-zone tally + adversarial `no_poultry_in_frame` guard, calibrated uncertainty indicators, and live **MAE / MAPE (%)** metrics in Settings from manually verified counts.
- **Deterministic AI Advisor Safety Guardrail:** Intercepts disease diagnosis and medication/dosage queries *before* calling Gemini, returning biosecurity isolation steps and a licensed veterinarian referral citing versioned KB IDs (`[KB-THERM-01]`..`[KB-LIGHT-06]`).
- **Offline Resilience:** Detects connectivity changes, displays an amber offline banner while serving cached alerts/telemetry, and queues readings locally until reconnection.

---

## Testing & Verification

```bash
npm test       # Unit tests: broiler curves, THI, faults, hysteresis, safety refusal, MAE/MAPE
npm run lint   # TypeScript typecheck (tsc --noEmit)
npm run build  # Production Vite build
```

---

## MVP Acceptance Criteria

- [x] User registration, sign-in, and isolated farm workspaces with clean empty states
- [x] Upload real poultry video footage & extract evenly spaced frames client-side with Stage-1 quality checks
- [x] Live Gemini Vision chicken detection with bounding boxes, 3-zone tally, calibrated reliability, and adversarial no-poultry guard
- [x] Real CSV/JSON upload, manual entry, and visibly tagged `SIMULATED` presenter controls (including fault-injection tests)
- [x] Broiler flock-age comfort curves (Day 5 vs Day 35), THI readout, and light-cycle resting suppression
- [x] Source-linked sensor-fusion alerts with cooldown, recovery deadband, and Acknowledge / Resolve workflow
- [x] Grounded AI Advisor with deterministic pre-LLM diagnosis/dosing refusal, versioned KB citations, and English Web Speech API voice
- [x] Live MAE / MAPE evaluation harness, offline queue, CSV/JSON export, and confirmed per-farm reset
