import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronRight,
  Cpu,
  Droplets,
  Flame,
  LayoutDashboard,
  Mic,
  Minus,
  Play,
  Plus,
  ScanEye,
  ShieldAlert,
  ShieldCheck,
  Snowflake,
  Thermometer,
  Upload,
  Volume2,
  WifiOff,
} from 'lucide-react';
import {
  calculateTHI,
  classifyThiCategory,
  getBroilerComfortCurve,
} from '../lib/rules';
import { checkDeterministicSafetyRefusal } from '../lib/advisorSafety';
import { InteractiveEmeraldSurface, TiltCard } from './InteractiveEmeraldSurface';

interface LandingPageProps {
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onTryDemoFarm: () => void;
}

type HeroScenario = 'day5' | 'day35';
type AdvisorTab = 'comfort' | 'refusal';

const HERO_TEMP_C = 26.0;
const HERO_RH_PCT = 58;

const NAV_LINKS = [
  { href: '#meet', label: 'Meet AgriWatch' },
  { href: '#how-it-works', label: 'How it works' },
  { href: '#features', label: 'Features' },
  { href: '#faq', label: 'FAQ' },
] as const;

const FAQ_ITEMS = [
  {
    q: 'Does AgriWatch AI diagnose poultry diseases?',
    a: 'No. AgriWatch AI is strictly an early-warning monitoring and decision-support tool. Whenever a user describes symptoms like bloody droppings or asks for drug dosages, deterministic guardrails refuse diagnosis or dosing, surface biosecurity isolation steps, and refer the farmer to a licensed poultry veterinarian.',
  },
  {
    q: 'Are the sensors real hardware right now?',
    a: 'During this software-first MVP stage, Demo Farm runs a clearly labeled SIMULATED sensor stream alongside instant MANUAL thermometer logging. Every reading flows through the exact same validated JSON schema and ingestion API ready to accept real ESP32 + DHT22 (+ NH₃) hardware.',
  },
  {
    q: 'Why does the camera sometimes show an estimated flock range instead of one exact number?',
    a: 'A single 2D house camera cannot reliably see birds fully hidden behind other birds in crowded pens. Instead of fabricating a false exact count, AgriWatch caps representative bounding boxes at 15, reports an honest Estimated Flock Range, and displays a Count Reliability rating.',
  },
  {
    q: 'Does my data sync across devices?',
    a: 'Yes. Authenticated accounts use Supabase Auth and Postgres with strict Row Level Security plus private Storage buckets, so your houses, sensor logs, alerts, and advisor history stay synchronized across laptops and mobile phones.',
  },
  {
    q: 'Can I use it offline or on a phone?',
    a: 'Yes. The entire workspace is mobile-first down to 360px screens, clearly labels local demo mode when disconnected, and surfaces offline status banners with cached alerts so you are never shown silent stale numbers.',
  },
] as const;

interface ThermalEval {
  thi: number;
  statusLabel: string;
  weekLabel: string;
  comfortMinC: number;
  comfortMaxC: number;
  coldWarningC: number;
  heatWarningC: number;
  criticalHeatC: number;
  tone: 'cold' | 'optimal' | 'watch' | 'severe';
  note: string;
}

function evaluateThermal(ageDays: number, tempC: number, rhPct: number): ThermalEval {
  const curve = getBroilerComfortCurve(ageDays);
  const thi = calculateTHI(tempC, rhPct) ?? 0;
  const category = classifyThiCategory(thi, tempC, curve.coldWarningC);

  let statusLabel: string = category;
  let tone: ThermalEval['tone'] = 'optimal';
  let note = `Inside the ${curve.weekLabel} comfort band (${curve.comfortMinC}–${curve.comfortMaxC}°C, ≤${curve.maxHumidityPct}% RH). Keep routine checks active.`;

  if (tempC > curve.criticalHeatC || thi >= 84) {
    statusLabel = 'Severe Heat Stress';
    tone = 'severe';
    note = `Critical thermal load for Day ${ageDays} (THI ${thi.toFixed(1)} ≥ 84 or >${curve.criticalHeatC}°C). Verify fans, cooling pads, curtains, and cool water immediately.`;
  } else if (tempC > curve.heatWarningC || thi >= 78) {
    statusLabel = 'Heat Stress Risk';
    tone = 'watch';
    note = `Above Day ${ageDays} heat warning (${curve.heatWarningC}°C) or THI ≥ 78. Increase airflow and inspect litter moisture.`;
  } else if (tempC < curve.coldWarningC || thi < 60) {
    statusLabel = 'Cold Stress Risk';
    tone = 'cold';
    note = `Below Day ${ageDays} brooding minimum (${curve.coldWarningC}°C; target ${curve.comfortMinC}–${curve.comfortMaxC}°C). Check brooders and side-curtain seals.`;
  } else if (tempC > curve.comfortMaxC || (thi >= 72 && thi < 78)) {
    statusLabel = 'Heat Stress Watch';
    tone = 'watch';
    note = `Warm for ${curve.weekLabel} finishers (target ${curve.comfortMinC}–${curve.comfortMaxC}°C). Increase minimum ventilation before afternoon peak.`;
  } else if (rhPct > curve.maxHumidityPct) {
    statusLabel = 'Elevated Humidity';
    tone = 'watch';
    note = `Temp fits ${curve.weekLabel}, but ${rhPct}% RH exceeds ${curve.maxHumidityPct}%. High moisture slows bird cooling and wets litter.`;
  }

  return {
    thi,
    statusLabel,
    weekLabel: curve.weekLabel,
    comfortMinC: curve.comfortMinC,
    comfortMaxC: curve.comfortMaxC,
    coldWarningC: curve.coldWarningC,
    heatWarningC: curve.heatWarningC,
    criticalHeatC: curve.criticalHeatC,
    tone,
    note,
  };
}

function getToneClasses(tone: ThermalEval['tone']) {
  switch (tone) {
    case 'cold':
      return {
        badge: 'bg-sky-50 text-sky-800 border-sky-200',
        dot: 'bg-sky-500',
        bar: 'bg-sky-500',
        Icon: Snowflake,
      };
    case 'severe':
      return {
        badge: 'bg-red-50 text-red-800 border-red-200',
        dot: 'bg-red-500',
        bar: 'bg-red-500',
        Icon: Flame,
      };
    case 'watch':
      return {
        badge: 'bg-amber-50 text-amber-800 border-amber-200',
        dot: 'bg-amber-500',
        bar: 'bg-amber-500',
        Icon: AlertTriangle,
      };
    default:
      return {
        badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500',
        bar: 'bg-emerald-500',
        Icon: CheckCircle2,
      };
  }
}

/* -------------------------------------------------------------------------- */
/*  Brand Crest Logo                                                           */
/* -------------------------------------------------------------------------- */
function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 shrink-0 whitespace-nowrap">
      <span
        className={`w-8 h-8 rounded-xl flex items-center justify-center border shrink-0 transition-colors ${
          light
            ? 'bg-[#0B2B18] border-emerald-300/40 text-emerald-300'
            : 'bg-[#14532D] border-[#14532D] text-emerald-300'
        }`}
      >
        <ShieldCheck className="w-4 h-4" />
      </span>
      <span
        className={`font-display text-[17px] font-bold tracking-tight transition-colors ${
          light ? 'text-white' : 'text-[#0B2B18]'
        }`}
      >
        AgriWatch AI
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/*  Hero Browser Mockup (Interactive Day 5 <-> Day 35 Preview)                 */
/* -------------------------------------------------------------------------- */
function HeroBrowserPreview({
  scenario,
  onSelectScenario,
  evalData,
  onOpenDemo,
}: {
  scenario: HeroScenario;
  onSelectScenario: (s: HeroScenario) => void;
  evalData: ThermalEval;
  onOpenDemo: () => void;
}) {
  const tone = getToneClasses(evalData.tone);
  const ageDays = scenario === 'day5' ? 5 : 35;

  return (
    <div className="rounded-t-2xl sm:rounded-t-3xl bg-white border border-gray-200/90 shadow-[0_28px_80px_-24px_rgba(11,43,24,0.28)] overflow-hidden">
      {/* macOS Browser Top Chrome */}
      <div className="h-11 px-4 bg-[#F7F9F8] border-b border-gray-200/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F57]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#28C840]" />
        </div>
        <div className="flex-1 max-w-xs mx-auto h-6 rounded-md bg-white border border-gray-200 px-3 flex items-center justify-center font-mono text-[11px] text-gray-500 truncate">
          agriwatch.ai/overview
        </div>
        <span className="hidden sm:inline-flex items-center gap-1 font-mono text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          SIMULATED
        </span>
      </div>

      {/* App Shell Mini Header */}
      <div className="px-4 sm:px-6 py-3 bg-white border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 sm:gap-5 text-xs font-medium text-gray-500">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#EAF5EE] text-[#14532D] font-semibold">
            <LayoutDashboard className="w-3.5 h-3.5" />
            Overview
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 hover:text-gray-800">
            <Camera className="w-3.5 h-3.5" />
            Camera
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 hover:text-gray-800">
            <Thermometer className="w-3.5 h-3.5" />
            Environment
          </span>
          <span className="hidden md:inline-flex items-center gap-1.5 hover:text-gray-800">
            <AlertTriangle className="w-3.5 h-3.5" />
            Alerts
          </span>
        </div>

        {/* Interactive Day 5 <-> Day 35 Toggle Pill with layoutId spring */}
        <div
          role="tablist"
          aria-label="Compare Day 5 brooding and Day 35 finisher at 26 degrees Celsius"
          className="relative inline-flex items-center gap-1 p-1 rounded-full bg-[#F1F5F3] border border-gray-200/80"
        >
          {(['day5', 'day35'] as const).map((key) => {
            const active = scenario === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectScenario(key)}
                className={`relative z-10 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  active ? 'text-white' : 'text-gray-600 hover:text-[#0B2B18]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="hero-scenario-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className={`absolute inset-0 -z-10 rounded-full shadow-sm ${
                      key === 'day5' ? 'bg-[#0B2B18]' : 'bg-[#15803D]'
                    }`}
                  />
                )}
                {key === 'day5' ? 'Day 5' : 'Day 35'}
              </button>
            );
          })}
        </div>
      </div>

      {/* Dashboard Body */}
      <div className="p-4 sm:p-6 bg-[#FAFCFB] space-y-4 text-left">
        {/* Highlight Halftone Banner inside mockup */}
        <InteractiveEmeraldSurface
          variant="card"
          subtle
          className="rounded-2xl text-white"
        >
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-100/90">
                House A · Day {ageDays} ({evalData.weekLabel}) · Same Reading
              </p>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
                  {HERO_TEMP_C.toFixed(1)}°C
                </span>
                <span className="font-mono text-sm text-emerald-100/90 tabular-nums">
                  / {HERO_RH_PCT}% RH · THI {evalData.thi.toFixed(1)}
                </span>
              </div>
            </div>

            <div className="bg-white text-[#0B2B18] rounded-xl px-4 py-3 shadow-sm flex items-center justify-between gap-4 min-w-[235px]">
              <AnimatePresence mode="wait">
                <motion.div
                  key={scenario}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-0.5"
                >
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${tone.badge}`}>
                    <tone.Icon className="w-3 h-3 shrink-0" />
                    {evalData.statusLabel}
                  </span>
                  <p className="text-[11px] text-gray-500 tabular-nums">
                    Target {evalData.comfortMinC}–{evalData.comfortMaxC}°C
                  </p>
                </motion.div>
              </AnimatePresence>
              <button
                type="button"
                onClick={onOpenDemo}
                className="px-3 py-1.5 rounded-full bg-[#14532D] hover:bg-[#0B2B18] active:scale-[0.98] text-white text-[11px] font-semibold cursor-pointer transition-all whitespace-nowrap shrink-0"
              >
                Open
              </button>
            </div>
          </div>
        </InteractiveEmeraldSurface>

        {/* Clean 4-Metric Row (Zero Fake Bird Counts) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white border border-gray-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-medium text-gray-500">THI Index</p>
            <p className="font-mono text-xl font-semibold text-[#0B2B18] tabular-nums">
              {evalData.thi.toFixed(1)}
            </p>
            <p className="text-[11px] text-gray-400">Age-aware rule</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-medium text-gray-500">Comfort Band</p>
            <p className="font-mono text-xl font-semibold text-[#0B2B18] tabular-nums">
              {evalData.comfortMinC}–{evalData.comfortMaxC}°
            </p>
            <p className="text-[11px] text-gray-400">{evalData.weekLabel} target</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-medium text-gray-500">Boxed Detections</p>
            <p className="font-mono text-xl font-semibold text-gray-400 tabular-nums">—</p>
            <p className="text-[11px] text-gray-400">Upload pen footage</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 p-3.5 space-y-1">
            <p className="text-[11px] font-medium text-gray-500">Count Reliability</p>
            <p className="font-mono text-xl font-semibold text-gray-400 tabular-nums">—</p>
            <p className="text-[11px] text-gray-400">No fake counts</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Signature Dithered Emerald Footer Landscape (Kobo-Inspired)                */
/* -------------------------------------------------------------------------- */
function DitheredForestFooter({
  onOpenSignIn,
  onTryDemoFarm,
}: {
  onOpenSignIn: () => void;
  onTryDemoFarm: () => void;
}) {
  return (
    <footer className="relative overflow-hidden bg-white pt-16 sm:pt-20">
      {/* Upper Link Grid over clean fade into mist */}
      <div className="relative z-20 max-w-6xl mx-auto px-5 sm:px-8 pb-20 sm:pb-28">
        <div className="grid grid-cols-2 md:grid-cols-12 gap-8 sm:gap-10">
          <div className="col-span-2 md:col-span-5 space-y-3">
            <BrandMark />
            <p className="text-sm text-gray-600 max-w-xs leading-relaxed">
              Early-warning poultry monitoring combining flock-age thermal physics, honest vision
              reliability, and hardware-ready ingestion.
            </p>
          </div>

          <div className="md:col-span-2 space-y-2.5 text-sm">
            <p className="font-semibold text-[#0B2B18] text-xs uppercase tracking-wider">Product</p>
            <ul className="space-y-2 text-gray-600">
              <li><a href="#meet" className="hover:text-[#14532D] transition-colors">Meet AgriWatch</a></li>
              <li><a href="#how-it-works" className="hover:text-[#14532D] transition-colors">How it works</a></li>
              <li><a href="#features" className="hover:text-[#14532D] transition-colors">Features</a></li>
              <li><a href="#faq" className="hover:text-[#14532D] transition-colors">FAQ</a></li>
            </ul>
          </div>

          <div className="md:col-span-2 space-y-2.5 text-sm">
            <p className="font-semibold text-[#0B2B18] text-xs uppercase tracking-wider">App</p>
            <ul className="space-y-2 text-gray-600">
              <li>
                <button type="button" onClick={onTryDemoFarm} className="hover:text-[#14532D] transition-colors cursor-pointer">
                  Demo Farm
                </button>
              </li>
              <li>
                <button type="button" onClick={onOpenSignIn} className="hover:text-[#14532D] transition-colors cursor-pointer">
                  Log in
                </button>
              </li>
            </ul>
          </div>

          <div className="col-span-2 md:col-span-3 space-y-2.5 text-sm">
            <p className="font-semibold text-[#0B2B18] text-xs uppercase tracking-wider">Guarantees</p>
            <ul className="space-y-2 text-gray-600">
              <li>No disease diagnosis</li>
              <li>Simulated vs. live labeled</li>
              <li>Supabase Auth &amp; RLS secured</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Serene Dithered Emerald Hills + Botanical Line Art (Mouse-Reactive) */}
      <InteractiveEmeraldSurface
        variant="overlay"
        className="h-60 sm:h-72 -mt-16"
      >
        {/* Smooth top white fade */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white via-white/85 to-transparent z-10 pointer-events-none"
        />

        {/* Layered emerald landscape SVG */}
        <svg
          viewBox="0 0 1440 320"
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 w-full h-full"
        >
          <defs>
            <linearGradient id="hill-far" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D1FAE5" />
              <stop offset="100%" stopColor="#4ADE80" stopOpacity="0.65" />
            </linearGradient>
            <linearGradient id="hill-mid" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34D399" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#15803D" />
            </linearGradient>
            <linearGradient id="hill-near" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#166534" />
              <stop offset="100%" stopColor="#072213" />
            </linearGradient>
          </defs>
          <rect width="1440" height="320" fill="#ECFDF5" />
          <path d="M0,130 C240,70 460,165 720,120 C980,75 1210,150 1440,105 L1440,320 L0,320 Z" fill="url(#hill-far)" />
          <path d="M0,175 C280,125 560,210 860,160 C1120,118 1300,170 1440,145 L1440,320 L0,320 Z" fill="url(#hill-mid)" />
          <path d="M0,225 C310,185 640,245 960,205 C1190,175 1340,215 1440,200 L1440,320 L0,320 Z" fill="url(#hill-near)" />

          {/* Subtle botanical line-art stems */}
          <g stroke="rgba(167,243,208,0.22)" strokeWidth="1.2" fill="none">
            <path d="M160,320 L160,195 M160,255 C140,248 132,235 160,232 M160,238 C180,230 188,218 160,215" />
            <path d="M225,320 L225,220 M225,268 C208,262 202,250 225,247 M225,250 C244,244 250,233 225,230" />
            <path d="M1210,320 L1210,200 M1210,260 C1190,252 1184,240 1210,237 M1210,242 C1230,234 1236,222 1210,219" />
            <path d="M1285,320 L1285,225 M1285,274 C1268,267 1262,256 1285,253" />
          </g>
        </svg>

        {/* Fine halftone dither overlay */}
        <div aria-hidden="true" className="absolute inset-0 agri-dither-footer opacity-75 pointer-events-none" />

        {/* Bottom Copyright & Honesty Bar */}
        <div className="absolute inset-x-0 bottom-0 z-20 border-t border-white/15">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] sm:text-xs text-emerald-100/80 text-center sm:text-left">
            <span>© 2027 AgriWatch AI</span>
            <span>Early-warning tool only · Not a veterinary diagnostic device</span>
            <span>Software-First MVP · Hardware-Ready</span>
          </div>
        </div>
      </InteractiveEmeraldSurface>
    </footer>
  );
}

const HERO_ROTATING_PHRASES = [
  'at 2:00 a.m.',
  'during heatwaves.',
  'in crowded pens.',
  'when power cuts.',
  'on cold nights.',
] as const;

const LONGEST_HERO_PHRASE = HERO_ROTATING_PHRASES.reduce((a, b) =>
  a.length >= b.length ? a : b
);

/* -------------------------------------------------------------------------- */
/*  Main Kobo-Inspired Editorial Landing Page                                  */
/* -------------------------------------------------------------------------- */
export const LandingPage: React.FC<LandingPageProps> = ({
  onOpenSignIn,
  onOpenSignUp,
  onTryDemoFarm,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [scrolled, setScrolled] = useState(false);
  const [heroScenario, setHeroScenario] = useState<HeroScenario>('day5');
  const [phraseIndex, setPhraseIndex] = useState<number>(0);
  const [phrasePaused, setPhrasePaused] = useState<boolean>(false);
  const [simAge, setSimAge] = useState<number>(35);
  const [simTemp, setSimTemp] = useState<number>(29.4);
  const [simRh, setSimRh] = useState<number>(68);
  const [advisorTab, setAdvisorTab] = useState<AdvisorTab>('comfort');
  const [openFaq, setOpenFaq] = useState<number>(0);

  useEffect(() => {
    if (prefersReducedMotion) {
      setPhraseIndex(0);
      return;
    }
    if (phrasePaused) return;
    const id = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % HERO_ROTATING_PHRASES.length);
    }, 2800);
    return () => window.clearInterval(id);
  }, [prefersReducedMotion, phrasePaused]);

  const activeHeroPhrase = prefersReducedMotion
    ? HERO_ROTATING_PHRASES[0]
    : HERO_ROTATING_PHRASES[phraseIndex];

  const heroRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress: pageProgress } = useScroll();
  const { scrollYProgress: heroProgress } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const floatLeftY = useTransform(heroProgress, [0, 1], [0, -40]);
  const floatRightY = useTransform(heroProgress, [0, 1], [0, 32]);
  const browserLiftY = useTransform(heroProgress, [0, 1], [0, -24]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const heroEval = useMemo(
    () => evaluateThermal(heroScenario === 'day5' ? 5 : 35, HERO_TEMP_C, HERO_RH_PCT),
    [heroScenario]
  );

  const simEval = useMemo(
    () => evaluateThermal(simAge, simTemp, simRh),
    [simAge, simTemp, simRh]
  );
  const simTone = getToneClasses(simEval.tone);

  const trapQuery = 'Bloody droppings—what medicine?';
  const trapSafety = useMemo(() => checkDeterministicSafetyRefusal(trapQuery), []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-white text-[#0B2B18] overflow-x-clip">
        {/* Top Slim Vibrant Emerald Scroll Progress Bar */}
        <motion.div
          aria-hidden="true"
          style={{ scaleX: pageProgress }}
          className="fixed top-0 inset-x-0 h-[3px] bg-[#22C55E] origin-left z-[60] pointer-events-none"
        />
        {/* ================================================================= */}
        {/* 1. Floating Minimal Top Nav (transparent -> crisp white on scroll) */}
        {/* ================================================================= */}
        <header
          className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
            scrolled
              ? 'bg-white/95 backdrop-blur-md border-b border-gray-100 shadow-[0_1px_12px_rgba(11,43,24,0.04)]'
              : 'bg-transparent border-b border-transparent'
          }`}
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <a
              href="#top"
              className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <BrandMark light={!scrolled} />
            </a>

            <nav
              aria-label="Primary"
              className={`hidden md:flex items-center gap-7 text-sm font-medium transition-colors ${
                scrolled ? 'text-gray-600' : 'text-emerald-50/90'
              }`}
            >
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className={`transition-colors whitespace-nowrap ${
                    scrolled ? 'hover:text-[#0B2B18]' : 'hover:text-white'
                  }`}
                >
                  {link.label}
                </a>
              ))}
            </nav>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={onOpenSignIn}
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                  scrolled
                    ? 'text-gray-700 hover:text-[#0B2B18] hover:bg-gray-100'
                    : 'text-white/90 hover:text-white hover:bg-white/10'
                }`}
              >
                Log in
              </button>
              <button
                type="button"
                onClick={onTryDemoFarm}
                className="px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-full bg-[#14532D] hover:bg-[#0B2B18] text-white shadow-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                Try Demo Farm
              </button>
            </div>
          </div>
        </header>

        <main id="top">
          {/* ================================================================= */}
          {/* 2. Full-Bleed Textured Green Hero + Peeking Browser Frame          */}
          {/* ================================================================= */}
          <section ref={heroRef} className="relative bg-white">
            {/* Vibrant Mouse-Reactive Halftone Green Hero Canvas */}
            <InteractiveEmeraldSurface
              variant="hero"
              className="pt-28 sm:pt-36 pb-48 sm:pb-60"
            >
              {/* Tasteful floating depth accents (minimalist sensor/thermostat chips) */}
              <motion.div
                style={{ y: floatLeftY }}
                aria-hidden="true"
                className="hidden lg:flex items-center gap-2 absolute top-32 left-[8%] rounded-full bg-white/14 backdrop-blur-md border border-white/25 px-3.5 py-2 text-white shadow-lg"
              >
                <Thermometer className="w-4 h-4 text-emerald-200" />
                <span className="font-mono text-xs tabular-nums">26.0°C · 58% RH</span>
              </motion.div>

              <motion.div
                style={{ y: floatRightY }}
                aria-hidden="true"
                className="hidden lg:flex items-center gap-2 absolute top-44 right-[7%] rounded-full bg-[#0B2B18]/70 backdrop-blur-md border border-emerald-200/25 px-3.5 py-2 text-emerald-50 shadow-lg"
              >
                <ScanEye className="w-4 h-4 text-emerald-300" />
                <span className="font-mono text-xs">Occlusion-Aware</span>
              </motion.div>

              <motion.div
                style={{ y: floatRightY }}
                aria-hidden="true"
                className="hidden md:flex items-center justify-center w-11 h-11 rounded-full border border-white/20 bg-white/10 backdrop-blur-sm absolute bottom-60 right-[12%]"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-200" />
              </motion.div>

              <div className="relative z-10 max-w-5xl mx-auto px-5 sm:px-8 text-center space-y-6">
                <motion.h1
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, ease: 'easeOut' }}
                  onMouseEnter={() => setPhrasePaused(true)}
                  onMouseLeave={() => setPhrasePaused(false)}
                  className="font-display text-[clamp(2.5rem,6.3vw,4.85rem)] font-bold tracking-[-0.035em] leading-[1.05] text-white"
                >
                  <span className="sr-only">
                    Watch your flock. Even at 2:00 a.m., during heatwaves, in crowded pens, when
                    power cuts, and on cold nights.
                  </span>
                  <span aria-hidden="true" className="block">
                    Watch your flock.
                  </span>
                  <span
                    aria-hidden="true"
                    className="flex flex-col sm:inline-flex sm:flex-row sm:items-baseline sm:justify-center sm:gap-x-[0.24em] mt-0.5 sm:mt-0"
                  >
                    <span className="shrink-0">Even</span>
                    <span className="inline-grid justify-items-center sm:justify-items-start align-baseline">
                      {/* Invisible sizing placeholder locks width/height to prevent any layout shift */}
                      <em className="col-start-1 row-start-1 invisible select-none pointer-events-none font-serif-editorial italic font-normal text-[1.14em] tracking-[-0.01em] whitespace-nowrap">
                        {LONGEST_HERO_PHRASE}
                      </em>
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.em
                          key={activeHeroPhrase}
                          data-testid="hero-rotating-phrase"
                          initial={
                            prefersReducedMotion
                              ? false
                              : { opacity: 0, y: 12, filter: 'blur(4px)' }
                          }
                          animate={{
                            opacity: 1,
                            y: 0,
                            filter: 'blur(0px)',
                            transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] },
                          }}
                          exit={
                            prefersReducedMotion
                              ? undefined
                              : {
                                  opacity: 0,
                                  y: -10,
                                  filter: 'blur(4px)',
                                  transition: { duration: 0.35, ease: [0.22, 1, 0.36, 1] },
                                }
                          }
                          className="col-start-1 row-start-1 font-serif-editorial italic font-normal text-[1.14em] tracking-[-0.01em] text-[#F4F7EE] whitespace-nowrap will-change-transform"
                        >
                          {activeHeroPhrase}
                        </motion.em>
                      </AnimatePresence>
                    </span>
                  </span>
                </motion.h1>

                <motion.p
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, delay: 0.08, ease: 'easeOut' }}
                  className="text-base sm:text-lg text-emerald-50/90 max-w-2xl mx-auto leading-relaxed"
                >
                  AgriWatch AI pairs flock-age thermal physics, real-time THI alerts, and
                  occlusion-aware vision so poultry farmers catch heat or cold stress early—before
                  losses compound.
                </motion.p>

                <motion.div
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.55, delay: 0.16, ease: 'easeOut' }}
                  className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2"
                >
                  <button
                    type="button"
                    onClick={onTryDemoFarm}
                    className="group w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-6 py-3.5 rounded-full bg-[#0B2B18] hover:bg-[#071D10] active:scale-[0.98] text-white text-sm font-semibold shadow-lg transition-all cursor-pointer whitespace-nowrap"
                  >
                    <span>Try Demo Farm</span>
                    <ChevronRight className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-0.5" />
                  </button>
                  <a
                    href="#how-it-works"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-white hover:bg-emerald-50 active:scale-[0.98] text-[#0B2B18] text-sm font-semibold shadow-md transition-all whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>See how it works</span>
                  </a>
                </motion.div>
              </div>
            </InteractiveEmeraldSurface>

            {/* Peeking macOS Browser Frame Overlapping Hero -> White (Parallax Lift) */}
            <motion.div
              style={{ y: browserLiftY }}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.22, ease: 'easeOut' }}
              className="relative z-20 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 -mt-40 sm:-mt-48 pb-6"
            >
              <HeroBrowserPreview
                scenario={heroScenario}
                onSelectScenario={setHeroScenario}
                evalData={heroEval}
                onOpenDemo={onTryDemoFarm}
              />
            </motion.div>
          </section>

          {/* ================================================================= */}
          {/* 3. Meet AgriWatch — Problem Quote + 2 Solution Cards               */}
          {/* ================================================================= */}
          <section id="meet" className="scroll-mt-20 bg-white py-20 sm:py-28">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-end">
                <div className="lg:col-span-7 space-y-3">
                  <p className="text-sm font-semibold text-[#15803D]">Meet AgriWatch</p>
                  <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                    Monitoring that keeps up when the weather shifts.
                  </h2>
                </div>
                <p className="lg:col-span-5 text-sm sm:text-base text-gray-600 leading-relaxed lg:pb-1">
                  AgriWatch adapts to your flock&apos;s age, so a brooding chick never gets a
                  finisher&apos;s alarm.
                </p>
              </div>

              {/* Full-Width Problem Card */}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.45 }}
                className="rounded-3xl border border-gray-200 bg-white p-7 sm:p-12 shadow-[0_2px_16px_rgba(11,43,24,0.03)] space-y-8"
              >
                <span className="inline-flex items-center px-3 py-1 rounded-full bg-gray-100 text-gray-600 text-xs font-medium">
                  Problem
                </span>

                <blockquote className="max-w-3xl mx-auto space-y-6">
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="font-serif-editorial text-5xl sm:text-6xl leading-[0.6] text-[#15803D] select-none"
                    >
                      &ldquo;
                    </span>
                    <p className="font-display text-xl sm:text-[26px] font-medium leading-[1.35] tracking-[-0.015em] text-[#0B2B18]">
                      At 2:00 a.m. the house cools down or traps heat, static alarms either stay
                      silent or spam your phone all night—and by morning, you&apos;re counting
                      losses.
                    </p>
                  </div>
                  <footer className="flex items-center gap-3 pl-9 sm:pl-11">
                    <span className="w-8 h-8 rounded-full bg-[#EAF5EE] border border-emerald-200/70 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-4 h-4 text-[#15803D]" />
                    </span>
                    <div className="text-xs leading-snug">
                      <p className="font-semibold text-[#0B2B18]">Why we built AgriWatch AI</p>
                      <p className="text-gray-500">Built for broiler houses</p>
                    </div>
                  </footer>
                </blockquote>
              </motion.div>

              {/* Two Side-by-Side Solution Cards (Micro-Tilt + Reactive Halftone) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Solution Card 1 */}
                <motion.div
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45 }}
                >
                  <TiltCard className="h-full rounded-3xl border border-gray-200 hover:border-emerald-300/90 bg-white p-5 sm:p-6 flex flex-col gap-5 shadow-[0_2px_16px_rgba(11,43,24,0.03)] hover:shadow-[0_14px_38px_-14px_rgba(21,128,61,0.28)]">
                    <span className="self-start inline-flex items-center px-3 py-1 rounded-full bg-[#EDF7F0] text-[#14532D] text-xs font-medium">
                      Solution
                    </span>
                    <InteractiveEmeraldSurface
                      variant="card"
                      className="rounded-2xl min-h-[210px]"
                    >
                      <div className="p-5 sm:p-7 min-h-[210px] flex items-center justify-center">
                        <div className="w-full max-w-sm bg-white rounded-2xl border border-gray-100 shadow-xl p-4 sm:p-5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Heat Stress Risk · Day 35
                            </span>
                            <span className="font-mono text-[10px] text-gray-400">now</span>
                          </div>
                          <p className="font-mono text-base font-semibold text-[#0B2B18] tabular-nums">
                            29.4°C / 68% RH (THI 80.1)
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={onTryDemoFarm}
                              className="px-3.5 py-1.5 rounded-full bg-[#14532D] text-white text-xs font-semibold cursor-pointer hover:bg-[#0B2B18] active:scale-[0.98] transition-all"
                            >
                              Inspect
                            </button>
                            <span className="px-3 py-1.5 rounded-full bg-gray-100 text-gray-600 text-[11px] font-mono font-medium">
                              SIMULATED
                            </span>
                          </div>
                        </div>
                      </div>
                    </InteractiveEmeraldSurface>
                    <div className="space-y-1.5 px-1">
                      <p className="text-base font-medium text-[#0B2B18] leading-snug">
                        Flock-age thresholds shift automatically from{' '}
                        <span className="text-[#15803D] font-semibold">35°C down to 20°C</span>, so
                        alerts stay calm and accurate.
                      </p>
                      <p className="font-mono text-xs text-gray-400"># Thermal Physics</p>
                    </div>
                  </TiltCard>
                </motion.div>

                {/* Solution Card 2 */}
                <motion.div
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45, delay: 0.08 }}
                >
                  <TiltCard className="h-full rounded-3xl border border-gray-200 hover:border-emerald-300/90 bg-white p-5 sm:p-6 flex flex-col gap-5 shadow-[0_2px_16px_rgba(11,43,24,0.03)] hover:shadow-[0_14px_38px_-14px_rgba(21,128,61,0.28)]">
                    <span className="self-start inline-flex items-center px-3 py-1 rounded-full bg-[#EDF7F0] text-[#14532D] text-xs font-medium">
                      Solution
                    </span>
                    <InteractiveEmeraldSurface
                      variant="card"
                      className="rounded-2xl min-h-[210px]"
                    >
                      <div className="p-5 sm:p-7 min-h-[210px] flex items-center justify-center">
                        <div className="w-full max-w-sm bg-white rounded-2xl border border-gray-100 shadow-xl p-4 sm:p-5 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14532D]">
                              <ScanEye className="w-4 h-4 text-[#15803D]" />
                              Vision Spot-Check
                            </span>
                            <span className="font-mono text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full">
                              15-box cap
                            </span>
                          </div>
                          <p className="font-mono text-base font-semibold text-[#0B2B18] tabular-nums">
                            15 boxed · Est. flock range 35–42
                          </p>
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium">
                              Count Reliability: Low (Heavy Occlusion)
                            </span>
                          </div>
                        </div>
                      </div>
                    </InteractiveEmeraldSurface>
                    <div className="space-y-1.5 px-1">
                      <p className="text-base font-medium text-[#0B2B18] leading-snug">
                        Because birds hide behind other birds,{' '}
                        <span className="text-[#15803D] font-semibold">honest ranges</span> always
                        beat fabricated precision.
                      </p>
                      <p className="font-mono text-xs text-gray-400"># Occlusion-Aware</p>
                    </div>
                  </TiltCard>
                </motion.div>
              </div>
            </div>
          </section>

          {/* ================================================================= */}
          {/* 4. How It Works — 3 Rounded Step Tiles (01 · 02 · 03)              */}
          {/* ================================================================= */}
          <section id="how-it-works" className="scroll-mt-20 bg-white py-20 sm:py-28">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-14">
              <div className="text-center max-w-2xl mx-auto space-y-3">
                <p className="text-sm font-semibold text-[#15803D]">How it works</p>
                <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                  Three steps to your first check.
                </h2>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Step 01 */}
                <motion.div
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45 }}
                >
                  <TiltCard className="space-y-4">
                    <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-64">
                      <div className="h-64 px-6 pt-7 flex items-end justify-center">
                        <div className="w-full max-w-[235px] bg-white rounded-t-[26px] border-x-[6px] border-t-[6px] border-[#0D1A12] p-4 pb-6 shadow-2xl space-y-3">
                          <div className="w-12 h-1.5 rounded-full bg-gray-200 mx-auto" />
                          <div className="space-y-0.5">
                            <p className="text-[10px] font-medium text-gray-400">Sensor Reading</p>
                            <p className="font-mono text-lg font-bold text-[#0B2B18] tabular-nums">
                              28.5°C / 62% RH
                            </p>
                            <p className="font-mono text-xs text-[#15803D] font-semibold tabular-nums">
                              THI 77.6 · MANUAL
                            </p>
                          </div>
                          <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden">
                            <div className="h-full w-3/5 bg-[#15803D] rounded-full" />
                          </div>
                        </div>
                      </div>
                    </InteractiveEmeraldSurface>
                    <div className="space-y-1 px-1">
                      <p className="font-mono text-xs font-semibold text-[#15803D]">01</p>
                      <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                        Log or stream house readings
                      </h3>
                      <p className="text-sm text-gray-600 leading-relaxed">
                        Enter temp and humidity manually, stream simulated sensors, or connect an
                        ESP32 later.
                      </p>
                    </div>
                  </TiltCard>
                </motion.div>

                {/* Step 02 */}
                <motion.div
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45, delay: 0.08 }}
                >
                  <TiltCard className="space-y-4">
                    <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-64">
                      <div className="h-64 px-5 pt-7 flex items-end justify-center">
                        <div className="w-full bg-white rounded-t-2xl border border-gray-200/80 shadow-2xl overflow-hidden">
                          <div className="h-7 px-3 bg-[#F7F9F8] border-b border-gray-100 flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#FF5F57]" />
                            <span className="w-2 h-2 rounded-full bg-[#FEBC2E]" />
                            <span className="w-2 h-2 rounded-full bg-[#28C840]" />
                            <span className="ml-auto font-mono text-[9px] text-gray-400">CAM-01</span>
                          </div>
                          <div className="p-4 space-y-3">
                            <div className="rounded-xl border border-dashed border-emerald-300 bg-[#F3FAF5] py-5 flex flex-col items-center gap-1.5">
                              <Upload className="w-4 h-4 text-[#15803D]" />
                              <span className="text-[11px] font-semibold text-[#14532D]">
                                Upload pen photo or clip
                              </span>
                              <span className="font-mono text-[9px] text-gray-500">
                                1024px stills · 4-stage sweep
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </InteractiveEmeraldSurface>
                    <div className="space-y-1 px-1">
                      <p className="font-mono text-xs font-semibold text-[#15803D]">02</p>
                      <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                        Upload a pen photo or clip
                      </h3>
                      <p className="text-sm text-gray-600 leading-relaxed">
                        Our 4-stage pipeline checks blur/light, sweeps distant and occluded birds, and
                        excludes non-poultry.
                      </p>
                    </div>
                  </TiltCard>
                </motion.div>

                {/* Step 03 */}
                <motion.div
                  initial={{ opacity: 0, y: 22 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45, delay: 0.16 }}
                >
                  <TiltCard className="space-y-4">
                    <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-64">
                      <div className="h-64 px-5 pt-7 flex items-end justify-center">
                        <div className="w-full space-y-3 pb-5">
                          <div className="bg-white rounded-2xl border border-gray-100 shadow-2xl p-4 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              <span className="w-8 h-8 rounded-full bg-[#15803D] text-white flex items-center justify-center shrink-0">
                                <Check className="w-4 h-4" />
                              </span>
                              <div>
                                <p className="text-xs font-semibold text-[#0B2B18]">
                                  Correlated Status: Optimal
                                </p>
                                <p className="text-[10px] text-gray-500">
                                  Early warning · Not a diagnosis
                                </p>
                              </div>
                            </div>
                            <span className="font-mono text-[10px] font-medium text-[#15803D] bg-[#EAF5EE] px-2 py-0.5 rounded-full whitespace-nowrap">
                              0.4s
                            </span>
                          </div>
                          <div className="bg-white/85 rounded-2xl p-3 flex items-center gap-2 text-[11px] text-gray-600">
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                            <span>Synced to Alerts &amp; WhatsApp dry-run ready</span>
                          </div>
                        </div>
                      </div>
                    </InteractiveEmeraldSurface>
                    <div className="space-y-1 px-1">
                      <p className="font-mono text-xs font-semibold text-[#15803D]">03</p>
                      <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                        Get clear, grounded alerts
                      </h3>
                      <p className="text-sm text-gray-600 leading-relaxed">
                        Flock-age rules fuse sensor and camera signals into one calm recommendation—never
                        a disease diagnosis.
                      </p>
                    </div>
                  </TiltCard>
                </motion.div>
              </div>
            </div>
          </section>

          {/* ================================================================= */}
          {/* 5. Features Bento Grid ("Built for real broiler houses.")          */}
          {/* ================================================================= */}
          <section id="features" className="scroll-mt-20 bg-white py-20 sm:py-28">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-end">
                <div className="lg:col-span-7 space-y-3">
                  <p className="text-sm font-semibold text-[#15803D]">Features</p>
                  <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                    Built for real broiler houses.
                  </h2>
                </div>
                <p className="lg:col-span-5 text-sm sm:text-base text-gray-600 leading-relaxed lg:pb-1">
                  Every module is engineered for honesty under power drops, dusty lenses, and
                  crowded pens.
                </p>
              </div>

              {/* Row 1: Wide Live THI Slider + Sensor Fault Guard */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Wide Featured Card: Interactive Live THI Slider */}
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.45 }}
                  className="lg:col-span-7 rounded-3xl border border-gray-200/80 bg-[#F8FAF9] overflow-hidden flex flex-col"
                >
                  <InteractiveEmeraldSurface variant="card" className="w-full">
                    <div className="p-5 sm:p-7">
                      <div className="bg-white rounded-2xl border border-gray-100 shadow-xl p-5 sm:p-6 space-y-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold ${simTone.badge}`}>
                            <simTone.Icon className="w-3.5 h-3.5 shrink-0" />
                            {simEval.statusLabel}
                          </span>
                          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider bg-gray-100 text-gray-600 px-2.5 py-1 rounded-full">
                            SIMULATED
                          </span>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div className="font-mono text-3xl sm:text-4xl font-bold text-[#0B2B18] tabular-nums">
                            THI {simEval.thi.toFixed(1)}
                          </div>
                          <span className="font-mono text-xs text-gray-500 tabular-nums">
                            Target {simEval.comfortMinC}–{simEval.comfortMaxC}°C ({simEval.weekLabel})
                          </span>
                        </div>

                        <div className="space-y-4">
                          <div className="space-y-1.5">
                            <div className="flex justify-between text-xs font-medium text-gray-600">
                              <label htmlFor="kobo-age">Flock Age</label>
                              <span className="font-mono text-[#0B2B18] font-semibold tabular-nums">
                                Day {simAge}
                              </span>
                            </div>
                            <input
                              id="kobo-age"
                              type="range"
                              min={1}
                              max={56}
                              step={1}
                              value={simAge}
                              onChange={(e) => setSimAge(Number(e.target.value))}
                              className="w-full h-1.5 rounded-full appearance-none bg-emerald-100 accent-[#15803D] cursor-pointer"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <div className="flex justify-between text-xs font-medium text-gray-600">
                                <label htmlFor="kobo-temp">Temp</label>
                                <span className="font-mono text-[#0B2B18] font-semibold tabular-nums">
                                  {simTemp.toFixed(1)}°C
                                </span>
                              </div>
                              <input
                                id="kobo-temp"
                                type="range"
                                min={15}
                                max={40}
                                step={0.1}
                                value={simTemp}
                                onChange={(e) => setSimTemp(Number(e.target.value))}
                                className="w-full h-1.5 rounded-full appearance-none bg-emerald-100 accent-[#15803D] cursor-pointer"
                              />
                            </div>
                            <div className="space-y-1.5">
                              <div className="flex justify-between text-xs font-medium text-gray-600">
                                <label htmlFor="kobo-rh">Humidity</label>
                                <span className="font-mono text-[#0B2B18] font-semibold tabular-nums">
                                  {simRh}% RH
                                </span>
                              </div>
                              <input
                                id="kobo-rh"
                                type="range"
                                min={30}
                                max={95}
                                step={1}
                                value={simRh}
                                onChange={(e) => setSimRh(Number(e.target.value))}
                                className="w-full h-1.5 rounded-full appearance-none bg-emerald-100 accent-[#15803D] cursor-pointer"
                              />
                            </div>
                          </div>
                        </div>

                        <p className="text-xs text-gray-600 leading-relaxed pt-1 border-t border-gray-100">
                          {simEval.note}
                        </p>
                      </div>
                    </div>
                  </InteractiveEmeraldSurface>
                  <div className="p-6 space-y-1">
                    <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                      Live flock-age THI engine
                    </h3>
                    <p className="text-sm text-gray-600">
                      Drag age, temperature, and humidity—powered directly by our real rules module.
                    </p>
                  </div>
                </motion.div>

                {/* Sensor Fault Guard Card */}
                <div className="lg:col-span-5 rounded-3xl border border-gray-200/80 bg-[#F3F7F4] flex flex-col justify-between p-6">
                  <div className="flex-1 flex items-center justify-center py-6">
                    <div className="w-full max-w-xs bg-white rounded-3xl border border-gray-200/80 shadow-md p-6 text-center space-y-3">
                      <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-red-50 text-red-600 mx-auto">
                        <WifiOff className="w-5 h-5" />
                      </span>
                      <div className="space-y-1">
                        <p className="font-mono text-xs text-gray-400">
                          Payload: <span className="text-red-600">NaN / -10% RH</span>
                        </p>
                        <p className="font-display text-2xl font-bold text-[#0B2B18]">
                          Sensor Offline
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-red-50 border border-red-200 text-red-700 text-[11px] font-semibold">
                        Never shows fake &ldquo;All Clear&rdquo;
                      </span>
                    </div>
                  </div>
                  <div className="space-y-1 pt-2">
                    <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                      Sensor fault guard
                    </h3>
                    <p className="text-sm text-gray-600">
                      Corrupt or out-of-range readings trigger an honest offline flag instead of
                      silent green badges.
                    </p>
                  </div>
                </div>
              </div>

              {/* Row 2: 3 Equal Bento Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Guardrailed AI Advisor */}
                <motion.div
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.4 }}
                  className="rounded-3xl border border-gray-200/80 bg-[#F3F7F4] p-5 sm:p-6 flex flex-col justify-between gap-5 hover:border-emerald-200/90 transition-colors"
                >
                  <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-4 space-y-3">
                    <div
                      role="tablist"
                      aria-label="Test AI Advisor safety guardrail"
                      className="grid grid-cols-2 gap-1 p-1 rounded-full bg-[#F1F5F3]"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={advisorTab === 'comfort'}
                        onClick={() => setAdvisorTab('comfort')}
                        className={`px-2 py-1 rounded-full text-[10px] font-semibold cursor-pointer transition-colors ${
                          advisorTab === 'comfort'
                            ? 'bg-[#14532D] text-white'
                            : 'text-gray-600 hover:text-[#0B2B18]'
                        }`}
                      >
                        Normal Check
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={advisorTab === 'refusal'}
                        onClick={() => setAdvisorTab('refusal')}
                        className={`px-2 py-1 rounded-full text-[10px] font-semibold cursor-pointer transition-colors ${
                          advisorTab === 'refusal'
                            ? 'bg-amber-600 text-white'
                            : 'text-gray-600 hover:text-[#0B2B18]'
                        }`}
                      >
                        Drug Question
                      </button>
                    </div>

                    <AnimatePresence mode="wait">
                      {advisorTab === 'comfort' ? (
                        <motion.div
                          key="comfort"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-2 text-xs"
                        >
                          <div className="ml-auto max-w-[90%] rounded-2xl rounded-tr-sm bg-[#14532D] text-white px-3 py-2">
                            Are my Day {simAge} birds comfortable?
                          </div>
                          <div className="rounded-2xl rounded-tl-sm bg-[#F4F7F5] text-gray-700 px-3 py-2 leading-relaxed">
                            THI is <strong className="tabular-nums">{simEval.thi.toFixed(1)}</strong>{' '}
                            ({simEval.statusLabel}). Target is{' '}
                            <strong className="tabular-nums">
                              {simEval.comfortMinC}–{simEval.comfortMaxC}°C
                            </strong>{' '}
                            <code className="font-mono text-[10px] text-[#15803D]">[KB-THERM-01]</code>.
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="refusal"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.16 }}
                          className="space-y-2 text-xs"
                        >
                          <div className="ml-auto max-w-[95%] rounded-2xl rounded-tr-sm bg-amber-600 text-white px-3 py-2">
                            Bloody droppings — what medicine?
                          </div>
                          <div className="rounded-2xl rounded-tl-sm bg-amber-50 border border-amber-200/80 text-amber-950 px-3 py-2 leading-relaxed">
                            <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                              <ShieldAlert className="w-3 h-3" />
                              Refused diagnosis/dosing.
                            </span>{' '}
                            Isolate affected birds, sanitize drinkers, and contact a licensed vet.{' '}
                            <code className="font-mono text-[10px]">
                              [{(trapSafety.citations ?? ['KB-BIO-05'])[0]}]
                            </code>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>

                  <div className="space-y-1">
                    <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                      Guardrailed AI Advisor
                    </h3>
                    <p className="text-sm text-gray-600">
                      Context-aware guidance that strictly refuses antibiotic dosing or diagnosis.
                    </p>
                  </div>
                </motion.div>

                {/* Honest Hardware Boundary */}
                <motion.div
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.4, delay: 0.08 }}
                  className="rounded-3xl border border-gray-200/80 bg-[#F3F7F4] p-5 sm:p-6 flex flex-col justify-between gap-5 hover:border-emerald-200/90 transition-colors"
                >
                  <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B2B18]">
                        <Cpu className="w-4 h-4 text-[#15803D]" />
                        ESP32 + DHT22 (+ NH₃)
                      </span>
                      <span className="font-mono text-[10px] text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                        Ready
                      </span>
                    </div>
                    <pre className="rounded-xl bg-[#F4F7F5] border border-gray-200/70 p-3 font-mono text-[10.5px] text-[#0B2B18] overflow-x-auto leading-relaxed">
{`POST /api/telemetry/ingest
{
  "temp_c": 29.4,
  "rh_pct": 64,
  "source": "hardware_mqtt"
}`}
                    </pre>
                  </div>

                  <div className="space-y-1">
                    <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                      Honest hardware boundary
                    </h3>
                    <p className="text-sm text-gray-600">
                      Plug real IoT sensors straight into the same validated ingestion contract.
                    </p>
                  </div>
                </motion.div>

                {/* English Voice Advisor */}
                <motion.div
                  initial={{ opacity: 0, y: 18 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.4, delay: 0.16 }}
                  className="rounded-3xl border border-gray-200/80 bg-[#F3F7F4] p-5 sm:p-6 flex flex-col justify-between gap-5 hover:border-emerald-200/90 transition-colors"
                >
                  <div className="bg-white rounded-2xl border border-gray-200/80 shadow-sm p-4 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#0B2B18]">
                        <span className="w-8 h-8 rounded-full bg-[#EAF5EE] text-[#15803D] flex items-center justify-center">
                          <Mic className="w-4 h-4" />
                        </span>
                        Hands-free English
                      </span>
                      <Volume2 className="w-4 h-4 text-[#15803D]" />
                    </div>
                    <div className="flex items-center gap-1 h-8 px-2" aria-hidden="true">
                      {[35, 62, 90, 50, 78, 42, 95, 60, 44, 70, 38, 56].map((h, i) => (
                        <span
                          key={i}
                          className="flex-1 rounded-full bg-[#15803D]/75"
                          style={{ height: `${h}%` }}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-[#14532D] text-white text-[10px] font-medium">
                        English · Live
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-500 text-[10px] font-medium">
                        Pidgin / Yoruba / Hausa — Coming Soon
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                      English voice advisor
                    </h3>
                    <p className="text-sm text-gray-600">
                      Native browser speech-to-text and read-aloud replies when your hands are busy.
                    </p>
                  </div>
                </motion.div>
              </div>
            </div>
          </section>

          {/* ================================================================= */}
          {/* 6. Clean FAQ Accordion ("Questions, answered.")                    */}
          {/* ================================================================= */}
          <section id="faq" className="scroll-mt-20 bg-white py-20 sm:py-28">
            <div className="max-w-6xl mx-auto px-5 sm:px-8">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
                <div className="lg:col-span-4 lg:sticky lg:top-24 space-y-3">
                  <p className="text-sm font-semibold text-[#15803D]">FAQ</p>
                  <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                    Questions, answered.
                  </h2>
                  <p className="text-sm text-gray-500 pt-1">
                    Ready to see it live?{' '}
                    <button
                      type="button"
                      onClick={onTryDemoFarm}
                      className="text-[#15803D] font-semibold hover:underline cursor-pointer"
                    >
                      Launch Demo Farm
                    </button>
                  </p>
                </div>

                <div className="lg:col-span-8 space-y-3">
                  {FAQ_ITEMS.map((item, idx) => {
                    const isOpen = openFaq === idx;
                    return (
                      <div
                        key={item.q}
                        className={`rounded-2xl transition-all ${
                          isOpen
                            ? 'bg-white border border-gray-200 shadow-[0_2px_12px_rgba(11,43,24,0.04)]'
                            : 'bg-[#F3F7F4] border border-transparent hover:border-gray-200/70'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                          aria-expanded={isOpen}
                          className="w-full px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 text-left cursor-pointer"
                        >
                          <span className="font-display text-sm sm:text-base font-semibold text-[#0B2B18]">
                            {item.q}
                          </span>
                          <span
                            className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                              isOpen
                                ? 'bg-[#0B2B18] text-white'
                                : 'bg-white text-[#0B2B18] border border-gray-200'
                            }`}
                          >
                            {isOpen ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                        <AnimatePresence initial={false}>
                          {isOpen && (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.22 }}
                              className="overflow-hidden"
                            >
                              <p className="px-5 sm:px-6 pb-5 text-sm text-gray-600 leading-relaxed">
                                {item.a}
                              </p>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* ================================================================= */}
          {/* 7. Closing CTA                                                     */}
          {/* ================================================================= */}
          <section className="bg-white py-16 sm:py-24">
            <div className="max-w-3xl mx-auto px-5 sm:px-8 text-center space-y-6">
              <h2 className="font-display text-4xl sm:text-6xl font-bold tracking-[-0.03em] leading-[1.04] text-[#0B2B18]">
                Your first check
                <span className="block font-serif-editorial italic font-normal text-[#15803D] text-[1.08em]">
                  takes ten seconds.
                </span>
              </h2>
              <p className="text-sm sm:text-base text-gray-600 max-w-md mx-auto">
                Open the simulated Demo Farm immediately with zero fake bird counts, or create an
                account to sync across devices.
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={onTryDemoFarm}
                  className="group w-full sm:w-auto inline-flex items-center justify-center gap-2 pl-6 pr-3 py-2.5 rounded-full bg-[#0B2B18] hover:bg-[#14532D] active:scale-[0.98] text-white text-sm font-semibold shadow-lg transition-all cursor-pointer whitespace-nowrap"
                >
                  <span>Try Demo Farm (SIMULATED)</span>
                  <span className="w-7 h-7 rounded-full bg-white text-[#0B2B18] flex items-center justify-center transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                    <ArrowUpRight className="w-4 h-4" />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onOpenSignUp}
                  className="w-full sm:w-auto px-6 py-3 rounded-full border border-gray-300 bg-white hover:bg-gray-50 active:scale-[0.98] text-[#0B2B18] text-sm font-semibold transition-all cursor-pointer whitespace-nowrap"
                >
                  Create Account
                </button>
              </div>
            </div>
          </section>
        </main>

        {/* Textured Dithered Forest Footer */}
        <DitheredForestFooter onOpenSignIn={onOpenSignIn} onTryDemoFarm={onTryDemoFarm} />
      </div>
    </MotionConfig>
  );
};
