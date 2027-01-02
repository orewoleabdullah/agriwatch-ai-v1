import { calculateTHI, getBroilerComfortCurve } from './rules';

export interface NightKeyframe {
  pct: number;
  timeLabel: string;
  tempC: number;
  rhPct: number;
  shortNote: string;
}

export interface NightSnapshot {
  pct: number;
  timeLabel: string;
  tempC: number;
  rhPct: number;
  thi: number;
  comfortMinC: number;
  comfortMaxC: number;
  heatWarningC: number;
  criticalHeatC: number;
  severity: 'calm' | 'watch' | 'alert' | 'severe';
  statusLabel: string;
  birdState: 'resting' | 'restless' | 'spreading' | 'panting';
  staticAlarmText: string;
  agriWatchText: string;
  alertFired: boolean;
  heatTrapLevel: number; // 0 (cool night) -> 1 (peak 2:15 AM trapped heat)
}

export const BAYO_HOUSE = {
  farmer: 'Mr. Bayo',
  houseName: 'House A',
  flockSize: 500,
  flockAgeDays: 32,
  flockType: 'Broiler',
  region: 'Oyo State, Nigeria',
} as const;

/**
 * Freytag's Pyramid night curve for Mr. Bayo's House A:
 * 10:00 PM calm (27°C) -> 11:45 PM quiet heat builds -> 2:15 AM climax peak (33.2°C)
 * -> 4:00 AM curtains opened early -> 6:00 AM flock calm & moving (26.8°C).
 */
export const NIGHT_TIMELINE_STOPS: readonly NightKeyframe[] = [
  {
    pct: 0,
    timeLabel: '10:00 PM',
    tempC: 27.0,
    rhPct: 60,
    shortNote: 'Lanterns low, feeders full, water fresh. House A is quiet.',
  },
  {
    pct: 25,
    timeLabel: '11:45 PM',
    tempC: 29.2,
    rhPct: 67,
    shortNote: 'Air stops moving. Humidity creeps up behind closed curtains.',
  },
  {
    pct: 50,
    timeLabel: '2:15 AM',
    tempC: 33.2,
    rhPct: 76,
    shortNote: 'Peak Quiet Heat trapped inside. Early Warning fires right now.',
  },
  {
    pct: 75,
    timeLabel: '4:00 AM',
    tempC: 29.5,
    rhPct: 68,
    shortNote: 'Curtains opened after the warning. Fresh air cools the room.',
  },
  {
    pct: 100,
    timeLabel: '6:00 AM',
    tempC: 26.8,
    rhPct: 61,
    shortNote: 'Windows open, water topped up, flock calm and moving.',
  },
] as const;

export const STORY_CHAPTERS = [
  { id: 'meet', label: 'Exposition & Problem' },
  { id: 'act-2', label: 'Rising Action' },
  { id: 'chapter-heat', label: 'The Breaking Point' },
  { id: 'how-it-works', label: 'How It Works' },
  { id: 'act-5', label: 'Peace of Mind' },
] as const;

export interface AgeComparisonResult {
  key: 'week1' | 'week5';
  label: string;
  ageDays: number;
  tempC: number;
  rhPct: number;
  thi: number;
  comfortRange: string;
  feeling: 'too_cold' | 'too_warm' | 'okay';
  plainVerdict: string;
  plainDetail: string;
}

/**
 * Pure comparison proving why the exact same 26°C room feels chilly to a baby
 * chick (Week 1) yet too warm for a full-grown bird (Week 5).
 */
export function compareWeek1VsWeek5(tempC = 26.0, rhPct = 58): [AgeComparisonResult, AgeComparisonResult] {
  const w1Curve = getBroilerComfortCurve(5);
  const w5Curve = getBroilerComfortCurve(35);
  const thi = calculateTHI(tempC, rhPct) ?? 0;

  return [
    {
      key: 'week1',
      label: 'Week 1 Chick',
      ageDays: 5,
      tempC,
      rhPct,
      thi,
      comfortRange: `${w1Curve.comfortMinC}–${w1Curve.comfortMaxC}°C`,
      feeling: tempC < w1Curve.coldWarningC ? 'too_cold' : 'okay',
      plainVerdict: 'Too cold for baby chicks',
      plainDetail: `Needs ${w1Curve.comfortMinC}–${w1Curve.comfortMaxC}°C to stay warm. Close drafts and check the heater.`,
    },
    {
      key: 'week5',
      label: 'Week 5 Bird',
      ageDays: 35,
      tempC,
      rhPct,
      thi,
      comfortRange: `${w5Curve.comfortMinC}–${w5Curve.comfortMaxC}°C`,
      feeling: tempC > w5Curve.comfortMaxC ? 'too_warm' : 'okay',
      plainVerdict: 'Too hot for grown birds',
      plainDetail: `Likes ${w5Curve.comfortMinC}–${w5Curve.comfortMaxC}°C. Open curtains for fresh moving air.`,
    },
  ];
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function formatNightTimeFromPct(pct: number): string {
  const snapped = NIGHT_TIMELINE_STOPS.find((s) => Math.abs(s.pct - pct) <= 1.5);
  if (snapped) return snapped.timeLabel;

  const totalMinutes = Math.round(22 * 60 + (clamp(pct, 0, 100) / 100) * (8 * 60));
  const wrapped = totalMinutes % (24 * 60);
  const hour24 = Math.floor(wrapped / 60);
  const mins = wrapped % 60;
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(mins).padStart(2, '0')} ${suffix}`;
}

/**
 * Pure interpolation of Mr. Bayo's House A (Day 32, 500 birds) across 10:00 PM -> 2:15 AM peak (33.2°C) -> 6:00 AM calm,
 * powered by the app's real calculateTHI and getBroilerComfortCurve formulas.
 */
export function interpolateNightReading(rawPct: number): NightSnapshot {
  const pct = clamp(Number.isFinite(rawPct) ? rawPct : 0, 0, 100);
  const curve = getBroilerComfortCurve(BAYO_HOUSE.flockAgeDays);

  let lower = NIGHT_TIMELINE_STOPS[0];
  let upper = NIGHT_TIMELINE_STOPS[NIGHT_TIMELINE_STOPS.length - 1];
  for (let i = 0; i < NIGHT_TIMELINE_STOPS.length - 1; i += 1) {
    const a = NIGHT_TIMELINE_STOPS[i];
    const b = NIGHT_TIMELINE_STOPS[i + 1];
    if (pct >= a.pct && pct <= b.pct) {
      lower = a;
      upper = b;
      break;
    }
  }

  const span = upper.pct - lower.pct || 1;
  const t = clamp((pct - lower.pct) / span, 0, 1);
  const tempC = Number((lower.tempC + (upper.tempC - lower.tempC) * t).toFixed(1));
  const rhPct = Math.round(lower.rhPct + (upper.rhPct - lower.rhPct) * t);
  const thi = calculateTHI(tempC, rhPct) ?? 0;

  // Normalized heat trap level peaks at 1.0 around 2:15 AM (33.2°C)
  const heatTrapLevel = Number(clamp((tempC - 26.8) / (33.2 - 26.8), 0, 1).toFixed(2));

  let severity: NightSnapshot['severity'] = 'calm';
  let statusLabel = 'All Calm';
  let birdState: NightSnapshot['birdState'] = 'resting';
  let staticAlarmText = 'Silent night. Door thermometer looks fine.';
  let agriWatchText =
    pct >= 85
      ? 'Morning calm. Windows opened early and flock is moving normally.'
      : 'Watching House A quietly. All calm right now.';
  let alertFired = false;

  if (tempC >= 31.5 || thi >= 84) {
    severity = 'severe';
    statusLabel = 'Check Birds Now';
    birdState = 'panting';
    staticAlarmText = 'Silent night. Mr. Bayo wakes at 6:00 AM to weak birds and lost feed.';
    agriWatchText = 'Too hot inside House A. Open curtains & check water now.';
    alertFired = true;
  } else if (tempC >= 29.0 || thi >= 79.5) {
    severity = 'watch';
    statusLabel = pct > 55 ? 'Cooling Down' : 'Getting Too Hot';
    birdState = pct > 55 ? 'spreading' : 'restless';
    staticAlarmText =
      pct > 55
        ? 'Still silent — heat damage already started.'
        : 'Silent night. No alarm rings.';
    agriWatchText =
      pct > 55
        ? 'Fresh air moving again. Heat dropping safely.'
        : 'Warm air is building up. Ready to send an Early Warning.';
    alertFired = pct >= 42 && pct <= 65;
  }

  return {
    pct,
    timeLabel: formatNightTimeFromPct(pct),
    tempC,
    rhPct,
    thi,
    comfortMinC: curve.comfortMinC,
    comfortMaxC: curve.comfortMaxC,
    heatWarningC: curve.heatWarningC,
    criticalHeatC: curve.criticalHeatC,
    severity,
    statusLabel,
    birdState,
    staticAlarmText,
    agriWatchText,
    alertFired,
    heatTrapLevel,
  };
}
