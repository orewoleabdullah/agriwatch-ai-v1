import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronRight,
  Flame,
  LayoutDashboard,
  Minus,
  Play,
  Plus,
  ScanEye,
  ShieldCheck,
  Snowflake,
  Thermometer,
} from 'lucide-react';
import {
  calculateTHI,
  classifyThiCategory,
  getBroilerComfortCurve,
} from '../lib/rules';
import { InteractiveEmeraldSurface } from './InteractiveEmeraldSurface';
import { BayoNightStory } from './BayoNightStory';
import {
  getRevealTransition,
  HERO_PHRASE_ANIMATE,
  HERO_PHRASE_EXIT,
  HERO_PHRASE_INITIAL,
  HERO_ROTATE_INTERVAL_MS,
  HERO_ROTATING_PHRASES,
  LANDING_EASE,
  LANDING_INTERACTION_DURATION,
  LANDING_REVEAL_DURATION,
  LANDING_SCROLL_SPRING,
  LANDING_STAGGER_DELAY,
  LANDING_VIEWPORT,
} from '../lib/landingMotion';

interface LandingPageProps {
  onOpenSignIn: () => void;
  onOpenSignUp: () => void;
  onTryDemoFarm: () => void;
}

type HeroScenario = 'day5' | 'day35';

const HERO_TEMP_C = 26.0;
const HERO_RH_PCT = 58;

const NAV_LINKS = [
  { href: '#meet', label: 'Exposition' },
  { href: '#act-2', label: 'Rising Action' },
  { href: '#chapter-heat', label: '2:15 AM' },
  { href: '#how-it-works', label: 'How it works' },
  { href: '#faq', label: 'FAQ' },
] as const;

const FAQ_ITEMS = [
  {
    q: 'Does AgriWatch AI tell me if my bird has a disease?',
    a: 'No. AgriWatch AI helps you spot heat, air, and crowding trouble early. If a bird looks sick, it reminds you to keep that bird apart and call a vet.',
  },
  {
    q: 'Do I need to buy sensors right now?',
    a: 'No. You can type your thermometer reading in 5 seconds inside Add Heat. If you buy sensors later, they plug straight in.',
  },
  {
    q: 'Why does it show a bird range instead of one exact number?',
    a: 'Birds stand behind each other in crowded pens. Showing around 35–42 birds is more honest than guessing a fake exact number.',
  },
  {
    q: 'Can I use it on my phone without strong internet?',
    a: 'Yes. It is built for small phones first and shows your saved farm information even when the network drops.',
  },
] as const;

interface ThermalEval {
  thi: number;
  statusLabel: string;
  weekLabel: string;
  comfortMinC: number;
  comfortMaxC: number;
  tone: 'cold' | 'optimal' | 'watch' | 'severe';
}

function evaluateThermal(ageDays: number, tempC: number, rhPct: number): ThermalEval {
  const curve = getBroilerComfortCurve(ageDays);
  const thi = calculateTHI(tempC, rhPct) ?? 0;
  const category = classifyThiCategory(thi, tempC, curve.coldWarningC);

  let statusLabel: string = category;
  let tone: ThermalEval['tone'] = 'optimal';

  if (tempC > curve.criticalHeatC || thi >= 84) {
    statusLabel = 'Too Hot Inside';
    tone = 'severe';
  } else if (tempC > curve.heatWarningC || thi >= 78 || tempC > curve.comfortMaxC) {
    statusLabel = 'Getting Too Hot';
    tone = 'watch';
  } else if (tempC < curve.coldWarningC || thi < 60) {
    statusLabel = 'Too Cold';
    tone = 'cold';
  } else {
    statusLabel = 'Birds are okay';
  }

  return {
    thi,
    statusLabel,
    weekLabel: curve.weekLabel,
    comfortMinC: curve.comfortMinC,
    comfortMaxC: curve.comfortMaxC,
    tone,
  };
}

function getToneClasses(tone: ThermalEval['tone']) {
  switch (tone) {
    case 'cold':
      return { badge: 'bg-sky-50 text-sky-800 border-sky-200', Icon: Snowflake };
    case 'severe':
      return { badge: 'bg-red-50 text-red-800 border-red-200', Icon: Flame };
    case 'watch':
      return { badge: 'bg-amber-50 text-amber-800 border-amber-200', Icon: AlertTriangle };
    default:
      return { badge: 'bg-emerald-50 text-emerald-800 border-emerald-200', Icon: CheckCircle2 };
  }
}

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

function HeroBrowserPreview({
  scenario,
  onSelectScenario,
  evalData,
  onOpenDemo,
  reducedMotion,
}: {
  scenario: HeroScenario;
  onSelectScenario: (s: HeroScenario) => void;
  evalData: ThermalEval;
  onOpenDemo: () => void;
  reducedMotion: boolean;
}) {
  const tone = getToneClasses(evalData.tone);
  const ageLabel = scenario === 'day5' ? 'Week 1 Chick' : 'Week 5 Bird';

  return (
    <div className="rounded-t-2xl sm:rounded-t-3xl bg-white border border-gray-200/90 shadow-[0_28px_80px_-24px_rgba(11,43,24,0.28)] overflow-hidden">
      <div className="h-11 px-4 bg-[#F7F9F8] border-b border-gray-200/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF5F57]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="w-2.5 h-2.5 rounded-full bg-[#28C840]" />
        </div>
        <div className="flex-1 max-w-xs mx-auto h-6 rounded-md bg-white border border-gray-200 px-3 flex items-center justify-center font-mono text-[11px] text-gray-500 truncate">
          agriwatch.ai/home
        </div>
        <span className="hidden sm:inline-flex items-center gap-1 font-mono text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 rounded-full whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          One-Glance Check
        </span>
      </div>

      <div className="px-4 sm:px-6 py-3 bg-white border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 sm:gap-5 text-xs font-medium text-gray-500">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#EAF5EE] text-[#14532D] font-semibold">
            <LayoutDashboard className="w-3.5 h-3.5" />
            Home
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5" />
            Check Birds
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5">
            <Thermometer className="w-3.5 h-3.5" />
            Add Heat
          </span>
        </div>

        <div
          role="tablist"
          aria-label="Compare Week 1 Chick and Week 5 Bird at 26 degrees"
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
                className={`relative z-10 px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-all duration-300 ease-in-out whitespace-nowrap ${
                  active ? 'text-white' : 'text-gray-600 hover:text-[#0B2B18]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="hero-scenario-pill"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: LANDING_INTERACTION_DURATION, ease: LANDING_EASE }
                    }
                    className={`absolute inset-0 -z-10 rounded-full shadow-sm ${
                      key === 'day5' ? 'bg-[#0B2B18]' : 'bg-[#15803D]'
                    }`}
                  />
                )}
                {key === 'day5' ? 'Week 1' : 'Week 5'}
              </button>
            );
          })}
        </div>
      </div>

      <div className="p-4 sm:p-6 bg-[#FAFCFB] space-y-4 text-left">
        <InteractiveEmeraldSurface variant="card" subtle className="rounded-2xl text-white">
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-emerald-100/90">
                House A · {ageLabel} · Same 26°C Room
              </p>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="font-display text-3xl sm:text-4xl font-bold tracking-tight tabular-nums">
                  {HERO_TEMP_C.toFixed(0)}°C
                </span>
                <span className="font-mono text-sm text-emerald-100/90 tabular-nums">
                  · {HERO_RH_PCT}% Air Moisture
                </span>
              </div>
            </div>

            <div className="bg-white text-[#0B2B18] rounded-xl px-4 py-3 shadow-sm flex items-center justify-between gap-4 min-w-[235px]">
              <AnimatePresence mode="wait">
                <motion.div
                  key={scenario}
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{
                    opacity: 1,
                    y: 0,
                    transition: {
                      duration: reducedMotion ? 0 : LANDING_INTERACTION_DURATION,
                      ease: LANDING_EASE,
                    },
                  }}
                  exit={
                    reducedMotion
                      ? undefined
                      : {
                          opacity: 0,
                          y: -6,
                          transition: {
                            duration: LANDING_INTERACTION_DURATION,
                            ease: LANDING_EASE,
                          },
                        }
                  }
                  className="space-y-0.5 will-change-[transform,opacity]"
                >
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-semibold transition-colors duration-300 ease-in-out ${tone.badge}`}>
                    <tone.Icon className="w-3 h-3 shrink-0" />
                    {evalData.statusLabel}
                  </span>
                  <p className="text-[11px] text-gray-500 tabular-nums">
                    Best range: {evalData.comfortMinC}–{evalData.comfortMaxC}°C
                  </p>
                </motion.div>
              </AnimatePresence>
              <button
                type="button"
                onClick={onOpenDemo}
                className="px-3 py-1.5 rounded-full bg-[#14532D] hover:bg-[#0B2B18] hover:-translate-y-0.5 active:scale-[0.98] text-white text-[11px] font-semibold cursor-pointer transition-all duration-300 ease-in-out whitespace-nowrap shrink-0"
              >
                Open
              </button>
            </div>
          </div>
        </InteractiveEmeraldSurface>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white border border-gray-200/80 hover:border-emerald-300/80 hover:-translate-y-0.5 transition-all duration-300 ease-in-out p-3.5 space-y-0.5">
            <p className="text-[11px] font-medium text-gray-500">Heat</p>
            <p className="font-mono text-xl font-semibold text-[#0B2B18] tabular-nums">26°C</p>
            <p className="text-[11px] text-gray-400">Same room</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 hover:border-emerald-300/80 hover:-translate-y-0.5 transition-all duration-300 ease-in-out p-3.5 space-y-0.5">
            <p className="text-[11px] font-medium text-gray-500">Air Moisture</p>
            <p className="font-mono text-xl font-semibold text-[#0B2B18] tabular-nums">58%</p>
            <p className="text-[11px] text-gray-400">Easy to read</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 hover:border-emerald-300/80 hover:-translate-y-0.5 transition-all duration-300 ease-in-out p-3.5 space-y-0.5">
            <p className="text-[11px] font-medium text-gray-500">Best Range</p>
            <p className="font-mono text-xl font-semibold text-[#0B2B18] tabular-nums">
              {evalData.comfortMinC}–{evalData.comfortMaxC}°
            </p>
            <p className="text-[11px] text-gray-400">{ageLabel}</p>
          </div>
          <div className="rounded-2xl bg-white border border-gray-200/80 hover:border-emerald-300/80 hover:-translate-y-0.5 transition-all duration-300 ease-in-out p-3.5 space-y-0.5">
            <p className="text-[11px] font-medium text-gray-500">Birds Seen</p>
            <p className="font-mono text-base font-semibold text-gray-400 pt-1">No photo yet</p>
            <p className="text-[11px] text-gray-400">Zero guesswork</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function DitheredForestFooter({
  onOpenSignIn,
  onTryDemoFarm,
}: {
  onOpenSignIn: () => void;
  onTryDemoFarm: () => void;
}) {
  return (
    <footer className="relative overflow-hidden bg-white pt-16 sm:pt-20">
      <div className="relative z-20 max-w-6xl mx-auto px-5 sm:px-8 pb-20 sm:pb-28">
        <div className="grid grid-cols-2 md:grid-cols-12 gap-8 sm:gap-10">
          <div className="col-span-2 md:col-span-5 space-y-3">
            <BrandMark />
            <p className="text-sm text-gray-600 max-w-xs leading-relaxed">
              Early-warning help for poultry farmers. Spot <strong>Quiet Heat</strong> early with a calm <strong>One-Glance Check</strong>.
            </p>
          </div>

          <div className="md:col-span-3 space-y-2.5 text-sm">
            <p className="font-semibold text-[#0B2B18] text-xs uppercase tracking-wider">The Story</p>
            <ul className="space-y-2 text-gray-600">
              <li><a href="#meet" className="hover:text-[#14532D] transition-colors">Exposition &amp; Problem</a></li>
              <li><a href="#act-2" className="hover:text-[#14532D] transition-colors">Rising Action</a></li>
              <li><a href="#chapter-heat" className="hover:text-[#14532D] transition-colors">The Breaking Point</a></li>
              <li><a href="#how-it-works" className="hover:text-[#14532D] transition-colors">How It Works</a></li>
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

          <div className="col-span-2 md:col-span-2 space-y-2.5 text-sm">
            <p className="font-semibold text-[#0B2B18] text-xs uppercase tracking-wider">Promise</p>
            <ul className="space-y-2 text-gray-600">
              <li>No tech skills needed</li>
              <li>Zero Guesswork</li>
              <li>Always call a vet</li>
            </ul>
          </div>
        </div>
      </div>

      <InteractiveEmeraldSurface variant="overlay" className="h-60 sm:h-72 -mt-16">
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white via-white/85 to-transparent z-10 pointer-events-none"
        />
        <svg viewBox="0 0 1440 320" preserveAspectRatio="none" aria-hidden="true" className="absolute inset-0 w-full h-full">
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
        </svg>

        <div aria-hidden="true" className="absolute inset-0 agri-dither-footer opacity-75 pointer-events-none" />

        <div className="absolute inset-x-0 bottom-0 z-20 border-t border-white/15">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] sm:text-xs text-emerald-100/95 text-center sm:text-left">
            <span>© 2027 AgriWatch AI</span>
            <span>AgriWatch AI helps you spot trouble early. It does not diagnose disease or replace a vet.</span>
            <span>Early Warning</span>
          </div>
        </div>
      </InteractiveEmeraldSurface>
    </footer>
  );
}

const LONGEST_HERO_PHRASE = HERO_ROTATING_PHRASES.reduce((a, b) =>
  a.length >= b.length ? a : b
);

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
  const [openFaq, setOpenFaq] = useState<number>(0);

  useEffect(() => {
    if (prefersReducedMotion) {
      setPhraseIndex(0);
      return;
    }
    if (phrasePaused) return;
    const id = window.setInterval(() => {
      setPhraseIndex((prev) => (prev + 1) % HERO_ROTATING_PHRASES.length);
    }, HERO_ROTATE_INTERVAL_MS);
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
  const smoothPageProgress = useSpring(pageProgress, LANDING_SCROLL_SPRING);
  const smoothHeroProgress = useSpring(heroProgress, LANDING_SCROLL_SPRING);
  const floatLeftY = useTransform(smoothHeroProgress, [0, 1], [0, -40]);
  const floatRightY = useTransform(smoothHeroProgress, [0, 1], [0, 32]);
  const browserLiftY = useTransform(smoothHeroProgress, [0, 1], [0, -24]);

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

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-white text-[#0B2B18] overflow-x-clip">
        <motion.div
          aria-hidden="true"
          style={{ scaleX: prefersReducedMotion ? 0 : smoothPageProgress }}
          className="fixed top-0 inset-x-0 h-[3px] bg-[#22C55E] origin-left z-[60] pointer-events-none will-change-transform"
        />

        <header
          className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ease-in-out ${
            scrolled
              ? 'bg-white/95 backdrop-blur-md border-b border-gray-100 shadow-[0_1px_12px_rgba(11,43,24,0.04)]'
              : 'bg-transparent border-b border-transparent'
          }`}
        >
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <a href="#top" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
              <BrandMark light={!scrolled} />
            </a>

            <nav
              aria-label="Primary"
              className={`hidden md:flex items-center gap-6 text-sm font-medium transition-colors ${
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
                className={`px-3 py-2 text-xs sm:text-sm font-medium rounded-full transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap ${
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
                className="px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold rounded-full bg-[#14532D] hover:bg-[#0B2B18] hover:-translate-y-0.5 text-white shadow-sm transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap"
              >
                Try Demo Farm
              </button>
            </div>
          </div>
        </header>

        <main id="top">
          {/* Textured Emerald Hero + Peeking Browser Preview */}
          <section ref={heroRef} className="relative bg-white">
            <InteractiveEmeraldSurface variant="hero" className="pt-28 sm:pt-36 pb-48 sm:pb-60">
              <motion.div
                style={{ y: prefersReducedMotion ? 0 : floatLeftY }}
                aria-hidden="true"
                className="hidden lg:flex items-center gap-2 absolute top-32 left-[8%] rounded-full bg-white/14 backdrop-blur-md border border-white/25 px-3.5 py-2 text-white shadow-lg will-change-transform"
              >
                <Thermometer className="w-4 h-4 text-emerald-200" />
                <span className="font-mono text-xs tabular-nums">26°C · 58%</span>
              </motion.div>

              <motion.div
                style={{ y: prefersReducedMotion ? 0 : floatRightY }}
                aria-hidden="true"
                className="hidden lg:flex items-center gap-2 absolute top-44 right-[7%] rounded-full bg-[#0B2B18]/70 backdrop-blur-md border border-emerald-200/25 px-3.5 py-2 text-emerald-50 shadow-lg will-change-transform"
              >
                <ScanEye className="w-4 h-4 text-emerald-300" />
                <span className="font-mono text-xs">Zero Guesswork</span>
              </motion.div>

              <div className="relative z-10 max-w-5xl mx-auto px-5 sm:px-8 text-center space-y-6">
                <motion.h1
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: prefersReducedMotion ? 0 : LANDING_REVEAL_DURATION, ease: LANDING_EASE }}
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
                      <em className="col-start-1 row-start-1 invisible select-none pointer-events-none font-serif-editorial italic font-normal text-[1.14em] tracking-[-0.01em] whitespace-nowrap">
                        {LONGEST_HERO_PHRASE}
                      </em>
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.em
                          key={activeHeroPhrase}
                          data-testid="hero-rotating-phrase"
                          initial={prefersReducedMotion ? false : HERO_PHRASE_INITIAL}
                          animate={
                            prefersReducedMotion
                              ? { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0 } }
                              : HERO_PHRASE_ANIMATE
                          }
                          exit={prefersReducedMotion ? undefined : HERO_PHRASE_EXIT}
                          className="col-start-1 row-start-1 font-serif-editorial italic font-normal text-[1.14em] tracking-[-0.01em] text-[#F4F7EE] whitespace-nowrap will-change-[transform,opacity,filter]"
                        >
                          {activeHeroPhrase}
                        </motion.em>
                      </AnimatePresence>
                    </span>
                  </span>
                </motion.h1>

                <motion.p
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: prefersReducedMotion ? 0 : LANDING_REVEAL_DURATION,
                    delay: prefersReducedMotion ? 0 : LANDING_STAGGER_DELAY,
                    ease: LANDING_EASE,
                  }}
                  className="text-base sm:text-lg text-emerald-50/90 max-w-2xl mx-auto leading-relaxed"
                >
                  Stop <strong>Quiet Heat</strong> before morning losses happen. AgriWatch AI gives
                  local farmers a calm <strong>One-Glance Check</strong> and an{' '}
                  <strong>Early Warning</strong>—with <strong>Zero Guesswork</strong>.
                </motion.p>

                <motion.div
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: prefersReducedMotion ? 0 : LANDING_REVEAL_DURATION,
                    delay: prefersReducedMotion ? 0 : LANDING_STAGGER_DELAY * 2,
                    ease: LANDING_EASE,
                  }}
                  className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2"
                >
                  <button
                    type="button"
                    onClick={onTryDemoFarm}
                    className="group w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-6 py-3.5 rounded-full bg-[#0B2B18] hover:bg-[#071D10] hover:-translate-y-0.5 active:scale-[0.98] text-white text-sm font-semibold shadow-lg transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap"
                  >
                    <span>Try Demo Farm</span>
                    <ChevronRight className="w-4 h-4 transition-transform duration-300 ease-in-out group-hover:translate-x-0.5" />
                  </button>
                  <a
                    href="#meet"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full bg-white hover:bg-emerald-50 hover:-translate-y-0.5 active:scale-[0.98] text-[#0B2B18] text-sm font-semibold shadow-md transition-all duration-300 ease-in-out whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Read Mr. Bayo&apos;s Story</span>
                  </a>
                </motion.div>
              </div>
            </InteractiveEmeraldSurface>

            <motion.div
              style={{ y: prefersReducedMotion ? 0 : browserLiftY }}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: prefersReducedMotion ? 0 : LANDING_REVEAL_DURATION,
                delay: prefersReducedMotion ? 0 : LANDING_STAGGER_DELAY * 3,
                ease: LANDING_EASE,
              }}
              className="relative z-20 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 -mt-40 sm:-mt-48 pb-6 will-change-transform"
            >
              <HeroBrowserPreview
                scenario={heroScenario}
                onSelectScenario={setHeroScenario}
                evalData={heroEval}
                onOpenDemo={onTryDemoFarm}
                reducedMotion={Boolean(prefersReducedMotion)}
              />
            </motion.div>
          </section>

          {/* Freytag's Pyramid — Acts 1 through 5 */}
          <BayoNightStory onTryDemoFarm={onTryDemoFarm} onOpenSignUp={onOpenSignUp} />

          {/* Short Plain FAQ */}
          <section id="faq" className="scroll-mt-20 bg-[#F8FAF9] border-t border-gray-100 py-14 sm:py-16">
            <div className="max-w-4xl mx-auto px-5 sm:px-8 space-y-6">
              <motion.div
                initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={LANDING_VIEWPORT}
                transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
                className="text-center space-y-1.5"
              >
                <p className="text-xs font-semibold text-[#15803D]">Quick Answers</p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-[#0B2B18]">
                  Common Questions
                </h2>
              </motion.div>
              <div className="space-y-2.5">
                {FAQ_ITEMS.map((item, idx) => {
                  const isOpen = openFaq === idx;
                  return (
                    <motion.div
                      key={item.q}
                      initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={LANDING_VIEWPORT}
                      transition={getRevealTransition(idx, Boolean(prefersReducedMotion))}
                      className={`rounded-2xl transition-all duration-300 ease-in-out ${
                        isOpen
                          ? 'bg-white border border-emerald-200/90 shadow-[0_2px_12px_rgba(11,43,24,0.04)]'
                          : 'bg-white/70 border border-gray-200/70 hover:border-emerald-300/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                        aria-expanded={isOpen}
                        className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left cursor-pointer"
                      >
                        <span className="font-display text-sm sm:text-base font-semibold text-[#0B2B18]">
                          {item.q}
                        </span>
                        <span
                          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-all duration-300 ease-in-out ${
                            isOpen ? 'bg-[#0B2B18] text-white' : 'bg-[#F3F7F4] text-[#0B2B18]'
                          }`}
                        >
                          {isOpen ? <Minus className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                      <AnimatePresence initial={false}>
                        {isOpen && (
                          <motion.div
                            initial={prefersReducedMotion ? { opacity: 1, height: 'auto' } : { opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={prefersReducedMotion ? { opacity: 0, height: 0 } : { opacity: 0, height: 0 }}
                            transition={{
                              duration: prefersReducedMotion ? 0 : LANDING_INTERACTION_DURATION,
                              ease: LANDING_EASE,
                            }}
                            className="overflow-hidden"
                          >
                            <p className="px-5 pb-4 text-sm text-gray-600 leading-relaxed">
                              {item.a}
                            </p>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          </section>
        </main>

        <DitheredForestFooter onOpenSignIn={onOpenSignIn} onTryDemoFarm={onTryDemoFarm} />
      </div>
    </MotionConfig>
  );
};
