import type {
  AlertItem,
  Farm,
  ReadingSource,
  SensorReading,
  VisionAnalysis,
} from '../types';
import { resolveEffectiveThresholds } from './rules';

export type ViewMode = 'simple' | 'technical';

export const VIEW_MODE_STORAGE_KEY = 'agriwatch_view_mode';

export function loadSavedViewMode(): ViewMode {
  if (typeof window === 'undefined') return 'simple';
  try {
    const raw = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return raw === 'technical' ? 'technical' : 'simple';
  } catch {
    return 'simple';
  }
}

export function saveViewMode(mode: ViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export type FarmerStatusTone = 'ok' | 'warning' | 'critical' | 'cold' | 'fault' | 'empty';

export interface FarmerStatusSummary {
  tone: FarmerStatusTone;
  headline: string;
  badgeLabel: string;
  subtitle: string;
  heatText: string;
  humidityText: string;
  hasValidReading: boolean;
}

export function isReadingInvalidOrFault(reading?: SensorReading): boolean {
  if (!reading) return false;
  return (
    reading.temperature === null ||
    reading.humidity === null ||
    !Number.isFinite(reading.temperature) ||
    !Number.isFinite(reading.humidity) ||
    (reading.sensorHealth !== undefined && reading.sensorHealth !== 'ok')
  );
}

export function plainSourceLabel(source?: ReadingSource): string {
  if (!source) return 'NO DATA';
  if (source === 'hardware_mqtt') return 'HARDWARE';
  if (source === 'manual_entry') return 'MANUAL';
  if (source === 'csv_import' || source === 'json_import') return 'UPLOADED';
  return 'SIMULATED';
}

export function getFarmerStatusSummary(
  latestReading: SensorReading | undefined,
  farm: Farm,
  activeAlerts: AlertItem[] = []
): FarmerStatusSummary {
  if (!latestReading) {
    return {
      tone: 'empty',
      headline: 'Birds are okay',
      badgeLabel: 'All Good',
      subtitle: 'Add today\'s heat reading to check your house.',
      heatText: '—',
      humidityText: '—',
      hasValidReading: false,
    };
  }

  if (isReadingInvalidOrFault(latestReading)) {
    return {
      tone: 'fault',
      headline: 'Check thermometer',
      badgeLabel: 'Check Thermometer',
      subtitle: 'The last reading did not work. Try saving it again.',
      heatText: '—',
      humidityText: '—',
      hasValidReading: false,
    };
  }

  const temp = latestReading.temperature!;
  const hum = latestReading.humidity!;
  const thresholds = resolveEffectiveThresholds(farm);
  const heatText = `${Math.round(temp * 10) % 10 === 0 ? temp.toFixed(0) : temp.toFixed(1)}°C`;
  const humidityText = `${Math.round(hum)}%`;

  if (temp > thresholds.criticalTempC || (latestReading.thi != null && latestReading.thi >= 84)) {
    return {
      tone: 'critical',
      headline: 'Check birds now',
      badgeLabel: 'Too Hot — Act Now',
      subtitle: 'Too hot inside. Open curtains and give cool water.',
      heatText,
      humidityText,
      hasValidReading: true,
    };
  }

  if (temp < thresholds.minTempWarningC) {
    return {
      tone: 'cold',
      headline: 'Too cold',
      badgeLabel: 'Too Cold',
      subtitle: 'Close side curtains or check the heater right away.',
      heatText,
      humidityText,
      hasValidReading: true,
    };
  }

  if (
    temp > thresholds.maxTempWarningC ||
    hum > thresholds.maxHumidityWarningPct ||
    (latestReading.thi != null && latestReading.thi >= 78)
  ) {
    return {
      tone: 'warning',
      headline: 'Getting too hot',
      badgeLabel: 'Getting Too Hot',
      subtitle: 'Open curtains or fan',
      heatText,
      humidityText,
      hasValidReading: true,
    };
  }

  const hasCriticalAlert = activeAlerts.some((a) => a.severity === 'critical' && a.status === 'active');
  if (hasCriticalAlert) {
    return {
      tone: 'critical',
      headline: 'Check birds now',
      badgeLabel: 'Too Hot — Act Now',
      subtitle: 'Open Alerts to see what needs checking inside the house.',
      heatText,
      humidityText,
      hasValidReading: true,
    };
  }

  return {
    tone: 'ok',
    headline: 'Birds are okay',
    badgeLabel: 'All Good',
    subtitle: 'Heat and air look comfortable inside the house.',
    heatText,
    humidityText,
    hasValidReading: true,
  };
}

export interface FarmerBirdsSummary {
  hasScan: boolean;
  headline: string;
  detail: string;
  showHidingNote: boolean;
  hidingNote: string | null;
}

export interface FarmerVisionSummary {
  hasScan: boolean;
  headline: string;
  detail: string;
  showHidingNote: boolean;
  hidingNote: string | null;
  droppingNote: string | null;
  estimatedMin: number;
  estimatedMax: number;
}

/**
 * Pure read-only formatter for Simple View.
 * Never mutates the raw VisionAnalysis object and never multiplies boxed counts.
 */
export function formatVisionForFarmer(result?: VisionAnalysis): FarmerVisionSummary {
  if (!result) {
    return {
      hasScan: false,
      headline: 'No photo yet — snap a photo to count',
      detail: 'Your bird count will show here after you add a photo.',
      showHidingNote: false,
      hidingNote: null,
      droppingNote: null,
      estimatedMin: 0,
      estimatedMax: 0,
    };
  }

  if (result.no_poultry_in_frame) {
    return {
      hasScan: true,
      headline: 'No birds seen',
      detail: 'Make sure the camera faces your birds and try again.',
      showHidingNote: false,
      hidingNote: null,
      droppingNote: null,
      estimatedMin: 0,
      estimatedMax: 0,
    };
  }

  const baseCount = Math.max(
    0,
    Math.round(result.raw_boxed_count ?? result.average_chicken_count ?? result.total_detected_chickens)
  );
  const rawRange = result.estimated_total_range?.trim();
  const isHeavyOcclusion =
    result.occlusion_level === 'heavy' || result.count_reliability === 'low';
  const isClusteredScene =
    Boolean(result.cluster_pass_active) || Boolean(result.huddling_detected);

  let estimatedMin = baseCount;
  let estimatedMax = baseCount;
  let useRange = false;

  if ((isHeavyOcclusion || isClusteredScene) && rawRange) {
    const nums = rawRange.match(/\d+/g)?.map(Number).filter((n) => Number.isFinite(n) && n >= 0) ?? [];
    if (nums.length >= 2) {
      let minVal = Math.max(baseCount, Math.round(Math.min(nums[0], nums[1])));
      let maxVal = Math.max(minVal, Math.round(Math.max(nums[0], nums[1])));
      // Guard against wildly inflated ranges on non-capped counts (e.g., 6 -> 22-26)
      if (baseCount < 15 && baseCount > 0) {
        const factor = result.cluster_pass_active ? 0.35 : 0.6;
        const maxAllowed = baseCount + Math.max(3, Math.ceil(baseCount * factor));
        minVal = Math.min(minVal, maxAllowed);
        maxVal = Math.min(maxVal, maxAllowed);
      }
      estimatedMin = minVal;
      estimatedMax = maxVal;
      useRange = maxVal > minVal;
    } else if (nums.length === 1) {
      const single = Math.round(nums[0]);
      if (baseCount < 15 && baseCount > 0) {
        const factor = result.cluster_pass_active ? 0.35 : 0.6;
        const maxAllowed = baseCount + Math.max(3, Math.ceil(baseCount * factor));
        estimatedMin = Math.min(Math.max(baseCount, single), maxAllowed);
        estimatedMax = estimatedMin;
      } else {
        estimatedMin = Math.max(baseCount, single);
        estimatedMax = estimatedMin;
      }
      useRange = estimatedMax > baseCount;
    }
  } else if (
    (isHeavyOcclusion || isClusteredScene) &&
    typeof result.estimated_min === 'number' &&
    typeof result.estimated_max === 'number' &&
    result.estimated_max > result.estimated_min
  ) {
    estimatedMin = Math.max(baseCount, Math.round(result.estimated_min));
    estimatedMax = Math.max(estimatedMin, Math.round(result.estimated_max));
    if (baseCount < 15 && baseCount > 0) {
      const factor = result.cluster_pass_active ? 0.35 : 0.6;
      const maxAllowed = baseCount + Math.max(3, Math.ceil(baseCount * factor));
      estimatedMin = Math.min(estimatedMin, maxAllowed);
      estimatedMax = Math.min(estimatedMax, maxAllowed);
    }
    useRange = estimatedMax > estimatedMin;
  }

  const displayCount = isHeavyOcclusion ? estimatedMax : baseCount;
  const headline = useRange
    ? isClusteredScene && !isHeavyOcclusion
      ? `${estimatedMin}–${estimatedMax} birds seen`
      : `Around ${estimatedMin}–${estimatedMax} birds seen`
    : `${displayCount} ${displayCount === 1 ? 'bird' : 'birds'} seen`;

  const showHidingNote = isHeavyOcclusion;
  const detail = showHidingNote
    ? 'Some birds may be hiding.'
    : isClusteredScene
    ? 'A few birds are clustered together.'
    : 'Most birds in this photo are clearly visible.';

  const droppingDetected = Boolean(
    result.dropping_check?.anomaly_detected || result.dropping_anomaly_check?.detected
  );
  const droppingNote = droppingDetected
    ? 'Unusual droppings spotted. Check the floor and call a vet if needed.'
    : 'No unusual droppings clearly seen.';

  return {
    hasScan: true,
    headline,
    detail,
    showHidingNote,
    hidingNote: showHidingNote ? 'Some birds may be hiding.' : null,
    droppingNote,
    estimatedMin,
    estimatedMax,
  };
}

export function formatFarmerBirdsSummary(analysis?: VisionAnalysis): FarmerBirdsSummary {
  const formatted = formatVisionForFarmer(analysis);
  return {
    hasScan: formatted.hasScan,
    headline: formatted.headline,
    detail: formatted.detail,
    showHidingNote: formatted.showHidingNote,
    hidingNote: formatted.hidingNote,
  };
}

export interface FarmerAlertCardData {
  badgeLabel: string;
  tone: FarmerStatusTone;
  headline: string;
  actionLine: string;
  shortReason: string;
}

export function simplifyAlertForFarmer(alert: AlertItem): FarmerAlertCardData {
  const titleLower = alert.title.toLowerCase();
  const msgLower = (alert.combinedRecommendation ?? alert.message).toLowerCase();

  if (alert.category === 'sensor_fault') {
    return {
      badgeLabel: 'Check Thermometer',
      tone: 'fault',
      headline: 'Check thermometer',
      actionLine: 'Save a fresh heat reading or check if the thermometer moved.',
      shortReason: 'The last number looked wrong or stopped changing.',
    };
  }

  if (titleLower.includes('cold') || msgLower.includes('heater') || msgLower.includes('brooder')) {
    return {
      badgeLabel: 'Too Cold',
      tone: 'cold',
      headline: 'Warm up the house',
      actionLine: 'Close curtains and check your heater right away.',
      shortReason: 'The room is too cool for your birds right now.',
    };
  }

  if (alert.category === 'hygiene' || titleLower.includes('dropping')) {
    return {
      badgeLabel: 'Check Floor',
      tone: 'warning',
      headline: 'Check droppings & call vet if needed',
      actionLine: 'Look at the floor closely and keep sick birds separate.',
      shortReason: 'Something unusual was spotted in the photo.',
    };
  }

  if (titleLower.includes('huddl') || titleLower.includes('crowd') || titleLower.includes('cluster')) {
    return {
      badgeLabel: 'Check Birds',
      tone: 'warning',
      headline: 'Birds are crowding together',
      actionLine: 'Check for cold drafts, water problems, or loud noise.',
      shortReason: 'Birds bunched up in one corner instead of spreading out.',
    };
  }

  if (alert.severity === 'critical' || titleLower.includes('severe') || titleLower.includes('critical')) {
    return {
      badgeLabel: 'Too Hot — Act Now',
      tone: 'critical',
      headline: 'Open curtains & check water',
      actionLine: 'Open side curtains, run fans, and give cool clean water.',
      shortReason: 'It is dangerously hot inside the house.',
    };
  }

  if (titleLower.includes('humid') || titleLower.includes('ammonia') || titleLower.includes('nh3')) {
    return {
      badgeLabel: 'Getting Too Hot',
      tone: 'warning',
      headline: 'Open windows for fresh air',
      actionLine: 'Let fresh air blow through and check wet bedding near drinkers.',
      shortReason: 'Air inside feels heavy or damp.',
    };
  }

  if (alert.severity === 'warning' || titleLower.includes('heat') || titleLower.includes('warm')) {
    return {
      badgeLabel: 'Getting Too Hot',
      tone: 'warning',
      headline: 'Open curtains or turn on fan',
      actionLine: 'Give birds fresh air and check that drinkers are full.',
      shortReason: 'The house is getting warmer than your birds like.',
    };
  }

  return {
    badgeLabel: alert.severity === 'info' ? 'Quick Check' : 'Check House',
    tone: 'ok',
    headline: 'Take a quick look inside',
    actionLine: 'Walk through the house and check water, air, and bird movement.',
    shortReason: 'A quick check helps catch small issues early.',
  };
}

export interface FarmerQuickPrompt {
  id: 'hot' | 'action' | 'sick';
  label: string;
  prompt: string;
}

export const FARMER_QUICK_PROMPTS: FarmerQuickPrompt[] = [
  {
    id: 'hot',
    label: 'Is the room too hot?',
    prompt: 'Is the room too hot for my birds right now? Answer simply.',
  },
  {
    id: 'action',
    label: 'What should I do now?',
    prompt: 'What should I do right now inside my poultry house? Give 2 or 3 short steps.',
  },
  {
    id: 'sick',
    label: 'Sick bird — what next?',
    prompt: 'I see a sick bird with unusual droppings. What should I do next?',
  },
];
