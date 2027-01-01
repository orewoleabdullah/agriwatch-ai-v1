import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outPath = path.join(rootDir, 'public', 'og-image.png');

const WIDTH = 1200;
const HEIGHT = 630;

// Build an editorial, Kobo-inspired emerald halftone SVG canvas (1200x630).
// Values on the preview card reflect AgriWatch AI's real thermal engine math:
// calculateTHI(26.0, 58) === 73.9; Day 35 (Week 5+) comfort band is 20–24°C.
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- Primary emerald -> deep forest backdrop gradient -->
    <linearGradient id="bg-grad" x1="0" y1="0" x2="1200" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#15803D"/>
      <stop offset="48%" stop-color="#14532D"/>
      <stop offset="100%" stop-color="#0B2B18"/>
    </linearGradient>

    <!-- Upper-right luminous emerald spotlight glow -->
    <radialGradient id="emerald-glow" cx="0.80" cy="0.22" r="0.58">
      <stop offset="0%" stop-color="#4ADE80" stop-opacity="0.34"/>
      <stop offset="40%" stop-color="#22C55E" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#0B2B18" stop-opacity="0"/>
    </radialGradient>

    <!-- Secondary subtle left rim glow behind headline -->
    <radialGradient id="left-glow" cx="0.16" cy="0.50" r="0.45">
      <stop offset="0%" stop-color="#34D399" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#14532D" stop-opacity="0"/>
    </radialGradient>

    <!-- Subtle dithered halftone dot-grid pattern -->
    <pattern id="halftone-dots" x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">
      <circle cx="3" cy="3" r="1.45" fill="#D1FAE5" fill-opacity="0.11"/>
      <circle cx="11" cy="11" r="1.15" fill="#86EFAC" fill-opacity="0.08"/>
    </pattern>

    <!-- Brighter dot cluster mask in upper-right for depth -->
    <radialGradient id="dot-fade" cx="0.78" cy="0.25" r="0.52">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.95"/>
      <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <mask id="dot-highlight-mask">
      <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#dot-fade)"/>
    </mask>
    <pattern id="halftone-bright" x="0" y="0" width="16" height="16" patternUnits="userSpaceOnUse">
      <circle cx="3" cy="3" r="1.95" fill="#BBF7D0" fill-opacity="0.28"/>
    </pattern>

    <!-- Soft card drop shadow -->
    <filter id="card-shadow" x="-15%" y="-15%" width="140%" height="145%">
      <feDropShadow dx="0" dy="22" stdDeviation="24" flood-color="#05170D" flood-opacity="0.48"/>
      <feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#05170D" flood-opacity="0.25"/>
    </filter>

    <!-- Subtle inner border gradient on UI card -->
    <linearGradient id="accent-bar-l" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#15803D"/>
      <stop offset="100%" stop-color="#16A34A"/>
    </linearGradient>
    <linearGradient id="accent-bar-c" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#22C55E"/>
      <stop offset="100%" stop-color="#4ADE80"/>
    </linearGradient>
  </defs>

  <!-- Layer 1: Base emerald-forest gradient -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bg-grad)"/>

  <!-- Layer 2: Soft ambient & luminous upper-right emerald spotlight -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#emerald-glow)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#left-glow)"/>

  <!-- Layer 3: Halftone dot-grid overlay + highlighted upper-right cluster -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#halftone-dots)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#halftone-bright)" mask="url(#dot-highlight-mask)"/>

  <!-- Decorative subtle orbit ring in background -->
  <circle cx="1010" cy="145" r="245" stroke="#86EFAC" stroke-opacity="0.10" stroke-width="1.25"/>
  <circle cx="1010" cy="145" r="325" stroke="#86EFAC" stroke-opacity="0.06" stroke-width="1"/>

  <!-- Subtle outer frame hairline -->
  <rect x="0.75" y="0.75" width="${WIDTH - 1.5}" height="${HEIGHT - 1.5}" stroke="#BBF7D0" stroke-opacity="0.14" stroke-width="1.5"/>

  <!-- ===================================================================== -->
  <!-- LEFT TYPOGRAPHY BLOCK                                                  -->
  <!-- ===================================================================== -->

  <!-- Top eyebrow pill: SOFTWARE-FIRST MVP · HARDWARE-READY -->
  <g transform="translate(68, 66)">
    <rect x="0" y="0" width="320" height="32" rx="16" fill="#0B2B18" fill-opacity="0.52" stroke="#86EFAC" stroke-opacity="0.34" stroke-width="1"/>
    <circle cx="18" cy="16" r="4" fill="#4ADE80"/>
    <text x="31" y="20.5" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="600" letter-spacing="0.9" fill="#DCFCE7">SOFTWARE-FIRST MVP · HARDWARE-READY</text>
  </g>

  <!-- AgriWatch AI brand crest + bold wordmark -->
  <g transform="translate(68, 128)">
    <rect x="0" y="0" width="46" height="46" rx="13" fill="#0B2B18" fill-opacity="0.88" stroke="#4ADE80" stroke-opacity="0.45" stroke-width="1.5"/>
    <!-- Shield outline -->
    <path d="M23 9.5L34.5 14.4V23.2C34.5 30.1 29.5 35.4 23 37.5C16.5 35.4 11.5 30.1 11.5 23.2V14.4L23 9.5Z" fill="#14532D" stroke="#4ADE80" stroke-width="1.75" stroke-linejoin="round"/>
    <!-- Pulse / telemetry sparkline inside shield -->
    <path d="M16 24.5L19.5 22.3L22.5 26.2L26 20.8L30 23.6" stroke="#ECFDF5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="60" y="31" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="27" font-weight="700" letter-spacing="-0.6" fill="#FFFFFF">AgriWatch <tspan fill="#86EFAC">AI</tspan></text>
  </g>

  <!-- Main Display Headline -->
  <g transform="translate(68, 260)">
    <text x="0" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="64" font-weight="700" letter-spacing="-2.2" fill="#FFFFFF">Watch your flock.</text>
    <text x="0" y="74" font-family="Liberation Serif, DejaVu Serif, Georgia, serif" font-size="72" font-style="italic" font-weight="400" letter-spacing="-0.8" fill="#F4F7EE">Even at 2:00 a.m.</text>
  </g>

  <!-- Concise subtitle -->
  <g transform="translate(68, 384)">
    <text x="0" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="20" font-weight="400" fill="#D1FAE5" fill-opacity="0.92">Flock-age thermal physics, THI alerts, and</text>
    <text x="0" y="30" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="20" font-weight="400" fill="#D1FAE5" fill-opacity="0.92">occlusion-aware vision for poultry farms.</text>
  </g>

  <!-- Subtle trust micro-pills -->
  <g transform="translate(68, 456)">
    <rect x="0" y="0" width="150" height="30" rx="15" fill="#FFFFFF" fill-opacity="0.11" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1"/>
    <text x="75" y="19.5" text-anchor="middle" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="500" fill="#ECFDF5">Day 1 → 56 Curves</text>

    <rect x="162" y="0" width="158" height="30" rx="15" fill="#FFFFFF" fill-opacity="0.11" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1"/>
    <text x="241" y="19.5" text-anchor="middle" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="500" fill="#ECFDF5">Occlusion-Aware</text>
  </g>

  <!-- ===================================================================== -->
  <!-- RIGHT MINI UI PREVIEW CARD                                             -->
  <!-- ===================================================================== -->
  <g transform="translate(744, 134)" filter="url(#card-shadow)">
    <!-- Soft layered card behind for tactile depth -->
    <rect x="18" y="-16" width="372" height="332" rx="26" fill="#0B2B18" fill-opacity="0.34" stroke="#86EFAC" stroke-opacity="0.18" stroke-width="1" transform="rotate(2.2 204 150)"/>

    <!-- Primary crisp white UI card -->
    <rect x="0" y="0" width="388" height="352" rx="26" fill="#FFFFFF" stroke="#E5E7EB" stroke-width="1"/>

    <!-- Header bar with window dots & CAM-01 · SIMULATED pill -->
    <rect x="0" y="0" width="388" height="52" rx="26" fill="#F8FAF9"/>
    <rect x="0" y="28" width="388" height="24" fill="#F8FAF9"/>
    <line x1="0" y1="52" x2="388" y2="52" stroke="#E5E7EB" stroke-width="1"/>
    <circle cx="24" cy="26" r="5" fill="#FF5F57"/>
    <circle cx="40" cy="26" r="5" fill="#FEBC2E"/>
    <circle cx="56" cy="26" r="5" fill="#28C840"/>

    <rect x="206" y="13" width="160" height="26" rx="13" fill="#FEF3C7" stroke="#FCD34D" stroke-width="1"/>
    <circle cx="222" cy="26" r="3.5" fill="#D97706"/>
    <text x="233" y="30" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11" font-weight="600" letter-spacing="0.4" fill="#92400E">CAM-01 · SIMULATED</text>

    <!-- Status Pill: Heat Stress Watch · Day 35 -->
    <g transform="translate(24, 72)">
      <rect x="0" y="0" width="218" height="30" rx="15" fill="#FFFBEB" stroke="#FDE68A" stroke-width="1.2"/>
      <!-- Small amber triangle alert icon -->
      <path d="M19 10L25 20.5H13L19 10Z" fill="none" stroke="#D97706" stroke-width="1.6" stroke-linejoin="round"/>
      <line x1="19" y1="14" x2="19" y2="17" stroke="#D97706" stroke-width="1.6" stroke-linecap="round"/>
      <circle cx="19" cy="18.8" r="0.8" fill="#D97706"/>
      <text x="33" y="19.5" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="12.5" font-weight="700" fill="#92400E">Heat Stress Watch · Day 35</text>
    </g>

    <!-- Oversized Monospace Metric Readout -->
    <g transform="translate(24, 126)">
      <text x="0" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="11.5" font-weight="600" letter-spacing="0.6" fill="#6B7280">LIVE HOUSE TELEMETRY</text>
      <text x="0" y="34" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="25" font-weight="700" fill="#0B2B18">26.0°C · 58% RH</text>
      <rect x="0" y="48" width="114" height="28" rx="14" fill="#EDF7F0" stroke="#BBF7D0" stroke-width="1"/>
      <text x="57" y="66.5" text-anchor="middle" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="13" font-weight="700" fill="#14532D">THI 73.9</text>
      <text x="128" y="66.5" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="12.5" font-weight="500" fill="#6B7280">Target 20–24°C</text>
    </g>

    <!-- Divider -->
    <line x1="24" y1="222" x2="364" y2="222" stroke="#E5E7EB" stroke-width="1"/>

    <!-- L / C / R Zone Balance Bar -->
    <g transform="translate(24, 244)">
      <text x="0" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="12" font-weight="700" fill="#0B2B18">Pen Zone Balance</text>
      <text x="340" y="0" text-anchor="end" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="500" fill="#6B7280">L / C / R</text>

      <!-- Track -->
      <rect x="0" y="14" width="340" height="16" rx="8" fill="#F3F7F4"/>
      <!-- Left zone (32%) -->
      <rect x="0" y="14" width="108" height="16" rx="8" fill="url(#accent-bar-l)"/>
      <rect x="100" y="14" width="8" height="16" fill="#16A34A"/>
      <!-- Center zone (42%) -->
      <rect x="111" y="14" width="142" height="16" fill="url(#accent-bar-c)"/>
      <!-- Right zone (26%) -->
      <rect x="256" y="14" width="84" height="16" rx="8" fill="#0B2B18"/>
      <rect x="256" y="14" width="10" height="16" fill="#0B2B18"/>

      <!-- Zone Labels -->
      <g transform="translate(0, 50)">
        <circle cx="5" cy="-4" r="4" fill="#15803D"/>
        <text x="15" y="0" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="600" fill="#374151">L · 32%</text>

        <circle cx="136" cy="-4" r="4" fill="#22C55E"/>
        <text x="146" y="0" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="600" fill="#374151">C · 42%</text>

        <circle cx="268" cy="-4" r="4" fill="#0B2B18"/>
        <text x="278" y="0" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="11.5" font-weight="600" fill="#374151">R · 26%</text>
      </g>
    </g>

    <!-- Bottom honest note inside card -->
    <g transform="translate(24, 326)">
      <text x="0" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="11" fill="#6B7280">Early warning only · Honest ranges, never fake counts</text>
    </g>
  </g>

  <!-- ===================================================================== -->
  <!-- BOTTOM FOOTER BAR (Subtle hairline divider)                            -->
  <!-- ===================================================================== -->
  <line x1="68" y1="548" x2="1132" y2="548" stroke="#D1FAE5" stroke-opacity="0.22" stroke-width="1"/>
  <g transform="translate(68, 584)">
    <circle cx="6" cy="-4" r="4" fill="#4ADE80"/>
    <text x="19" y="0" font-family="Noto Sans, Liberation Sans, sans-serif" font-size="15" font-weight="500" fill="#ECFDF5" fill-opacity="0.88">No-Diagnosis Safety Guardrails · Real-Time Alerts</text>
    <text x="1064" y="0" text-anchor="end" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="16" font-weight="600" fill="#BBF7D0">agriwatch.ai</text>
  </g>
</svg>
`;

async function main() {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  await sharp(Buffer.from(svg))
    .resize(WIDTH, HEIGHT)
    .png({ compressionLevel: 9, palette: false })
    .toFile(outPath);

  const meta = await sharp(outPath).metadata();
  const stat = fs.statSync(outPath);
  console.log(
    `Generated ${path.relative(rootDir, outPath)} (${meta.width}x${meta.height}, ${meta.format}, ${(
      stat.size / 1024
    ).toFixed(1)} KB)`
  );
}

main().catch((err) => {
  console.error('Failed to generate OG image:', err);
  process.exit(1);
});
