import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Camera,
  CheckCircle2,
  Droplets,
  Flame,
  Mic,
  Moon,
  Snowflake,
  Sun,
  Thermometer,
  Users,
  Wind,
} from 'lucide-react';
import {
  BAYO_HOUSE,
  compareWeek1VsWeek5,
  interpolateNightReading,
  NIGHT_TIMELINE_STOPS,
  STORY_CHAPTERS,
  type NightSnapshot,
} from '../lib/bayoStory';
import { InteractiveEmeraldSurface, TiltCard } from './InteractiveEmeraldSurface';
import {
  getRevealTransition,
  LANDING_EASE,
  LANDING_EASE_CSS,
  LANDING_INTERACTION_DURATION,
  LANDING_VIEWPORT,
} from '../lib/landingMotion';

interface BayoNightStoryProps {
  onTryDemoFarm: () => void;
  onOpenSignUp: () => void;
}

const NIGHT_BIRDS = [
  { bx: 108, by: 202, sx: 88, sy: 200, scale: 0.94 },
  { bx: 146, by: 204, sx: 132, sy: 206, scale: 0.96 },
  { bx: 184, by: 200, sx: 178, sy: 194, scale: 0.9 },
  { bx: 222, by: 205, sx: 218, sy: 207, scale: 0.98 },
  { bx: 262, by: 201, sx: 268, sy: 194, scale: 0.92 },
  { bx: 300, by: 204, sx: 312, sy: 206, scale: 0.96 },
  { bx: 338, by: 200, sx: 356, sy: 193, scale: 0.94 },
  { bx: 376, by: 205, sx: 398, sy: 207, scale: 0.96 },
  { bx: 414, by: 201, sx: 438, sy: 196, scale: 0.92 },
  { bx: 452, by: 204, sx: 472, sy: 206, scale: 0.96 },
  { bx: 164, by: 188, sx: 112, sy: 176, scale: 0.82 },
  { bx: 280, by: 186, sx: 244, sy: 174, scale: 0.8 },
  { bx: 394, by: 188, sx: 378, sy: 176, scale: 0.82 },
  { bx: 332, by: 187, sx: 456, sy: 174, scale: 0.78 },
] as const;

const NIGHT_STARS = [
  { x: 42, y: 24, r: 1.2 },
  { x: 96, y: 18, r: 1.0 },
  { x: 162, y: 34, r: 1.5 },
  { x: 248, y: 20, r: 1.1 },
  { x: 326, y: 30, r: 1.4 },
  { x: 412, y: 16, r: 1.0 },
  { x: 472, y: 28, r: 1.6 },
  { x: 520, y: 22, r: 1.2 },
] as const;

function getNightTheme(severity: NightSnapshot['severity']) {
  switch (severity) {
    case 'severe':
      return {
        surfaceClass: 'bg-gradient-to-br from-[#450A0A] via-[#991B1B] to-[#B91C1C]',
        pillClass: 'bg-red-50 text-red-800 border-red-200',
        mercuryColor: '#EF4444',
        glowColor: 'rgba(248,113,113,0.44)',
        heatWaveColor: 'rgba(254,202,202,0.78)',
        birdFill: '#FEE2E2',
        birdStroke: '#FCA5A5',
        Icon: Flame,
      };
    case 'watch':
      return {
        surfaceClass: 'bg-gradient-to-br from-[#451A03] via-[#92400E] to-[#B45309]',
        pillClass: 'bg-amber-50 text-amber-900 border-amber-300',
        mercuryColor: '#F59E0B',
        glowColor: 'rgba(251,191,36,0.34)',
        heatWaveColor: 'rgba(254,240,138,0.62)',
        birdFill: '#FEF3C7',
        birdStroke: '#FCD34D',
        Icon: AlertTriangle,
      };
    default:
      return {
        surfaceClass: 'bg-gradient-to-br from-[#072213] via-[#0F4626] to-[#15803D]',
        pillClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        mercuryColor: '#34D399',
        glowColor: 'rgba(253,230,138,0.26)',
        heatWaveColor: 'rgba(167,243,208,0.22)',
        birdFill: '#F4F7EE',
        birdStroke: '#D1FAE5',
        Icon: CheckCircle2,
      };
  }
}

/* -------------------------------------------------------------------------- */
/*  Calm Evening Poultry House SVG (Act 1 — Exposition)                        */
/* -------------------------------------------------------------------------- */
function QuietHouseSvg({ morning = false }: { morning?: boolean }) {
  return (
    <svg
      viewBox="0 0 560 265"
      className="w-full h-auto block"
      role="img"
      aria-label={
        morning
          ? "House A at 6:00 AM with open windows, fresh water, and calm moving birds"
          : "Mr. Bayo's House A at 10:00 PM under calm evening lanterns with resting birds"
      }
    >
      <defs>
        <radialGradient id={morning ? 'bayo-sun-glow' : 'bayo-lamp-glow-1'} cx="50%" cy="15%" r="65%">
          <stop offset="0%" stopColor={morning ? '#FEF08A' : '#FDE68A'} stopOpacity={morning ? '0.55' : '0.45'} />
          <stop offset="55%" stopColor="#FCD34D" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#FCD34D" stopOpacity="0" />
        </radialGradient>
      </defs>

      {morning ? (
        <circle cx="496" cy="44" r="22" fill="#FEF08A" opacity="0.92" />
      ) : (
        <>
          {NIGHT_STARS.map((star, idx) => (
            <circle key={idx} cx={star.x} cy={star.y} r={star.r} fill="#ECFDF5" opacity={0.55} />
          ))}
          <path d="M506,48 a14,14 0 1,1 -11,-22 a11,11 0 1,0 11,22 z" fill="#FEF3C7" opacity="0.88" />
        </>
      )}

      {/* Roof & body */}
      <path d="M42,108 L280,38 L518,108 L504,114 L280,48 L56,114 Z" fill="#D1FAE5" opacity="0.92" />
      <path d="M56,112 L280,48 L504,112 L504,220 L56,220 Z" fill={morning ? 'rgba(15,70,38,0.52)' : 'rgba(7,29,16,0.68)'} />

      {/* Warm glow cones */}
      <polygon points="188,88 112,218 264,218" fill={`url(#${morning ? 'bayo-sun-glow' : 'bayo-lamp-glow-1'})`} />
      <polygon points="372,88 296,218 448,218" fill={`url(#${morning ? 'bayo-sun-glow' : 'bayo-lamp-glow-1'})`} />

      {!morning && (
        <>
          <line x1="188" y1="74" x2="188" y2="90" stroke="#A7F3D0" strokeWidth="1.5" opacity="0.6" />
          <circle cx="188" cy="92" r="5" fill="#FEF08A" />
          <line x1="372" y1="74" x2="372" y2="90" stroke="#A7F3D0" strokeWidth="1.5" opacity="0.6" />
          <circle cx="372" cy="92" r="5" fill="#FEF08A" />
        </>
      )}

      {/* Side airflow arrows in morning resolution */}
      {morning && (
        <g stroke="#A7F3D0" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.85">
          <path d="M22,152 L72,152 M64,144 L72,152 L64,160" />
          <path d="M488,152 L538,152 M530,144 L538,152 L530,160" />
        </g>
      )}

      {/* Drinker line */}
      <line x1="115" y1="212" x2="445" y2="212" stroke="#6EE7B7" strokeWidth="2" opacity="0.4" />
      {[160, 280, 400].map((dx) => (
        <rect key={dx} x={dx - 7} y="208" width="14" height="8" rx="3" fill="#38BDF8" opacity="0.78" />
      ))}

      {/* Litter floor */}
      <rect x="46" y="216" width="468" height="24" rx="6" fill="rgba(9,29,17,0.75)" />

      {/* Birds */}
      {NIGHT_BIRDS.map((b, i) => (
        <g key={i} transform={`translate(${b.bx}, ${b.by - 12}) scale(${b.scale})`}>
          <ellipse cx="0" cy="4" rx="11" ry="7" fill="#F4F7EE" opacity="0.95" />
          <circle cx="8" cy="-1" r="4.5" fill="#F4F7EE" />
          <polygon points="12,-2 16,-0.5 12,1" fill="#F59E0B" />
        </g>
      ))}
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Morphing Night House SVG (Act 3 — Climax Scrubber)                         */
/* -------------------------------------------------------------------------- */
function MorphingNightHouseSvg({
  snapshot,
  reducedMotion,
}: {
  snapshot: NightSnapshot;
  reducedMotion: boolean;
}) {
  const theme = getNightTheme(snapshot.severity);
  const heat = snapshot.heatTrapLevel;
  const mercuryHeight = Math.round(16 + heat * 58);
  const showHeatWaves = heat >= 0.2;
  const showPanting = snapshot.birdState === 'panting' || snapshot.birdState === 'spreading';
  const curtainsOpen = snapshot.pct > 62;

  return (
    <svg
      viewBox="0 0 560 268"
      className="w-full max-h-[285px] h-auto block mx-auto"
      role="img"
      aria-label={`House A at ${snapshot.timeLabel}: ${snapshot.tempC.toFixed(1)}°C, ${snapshot.rhPct}% air moisture, ${snapshot.statusLabel}`}
    >
      <defs>
        <radialGradient id="climax-heat-pocket" cx="50%" cy="35%" r="55%">
          <stop offset="0%" stopColor={theme.glowColor} />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
      </defs>

      {NIGHT_STARS.map((star, idx) => (
        <circle
          key={idx}
          cx={star.x}
          cy={star.y}
          r={star.r}
          fill="#FFFFFF"
          opacity={Math.max(0.1, 0.6 - heat * 0.45)}
        />
      ))}

      <ellipse cx="280" cy="134" rx="215" ry="92" fill="url(#climax-heat-pocket)" />

      {/* Pitched roof */}
      <path d="M42,108 L280,38 L518,108 L504,114 L280,48 L56,114 Z" fill="rgba(255,255,255,0.88)" />
      <path d="M56,112 L280,48 L504,112 L504,220 L56,220 Z" fill="rgba(7,19,12,0.52)" />

      {/* Curtains closed during Quiet Heat peak, open after Early Warning */}
      <rect
        x="58"
        y="114"
        width="10"
        height={104}
        rx="2"
        fill="rgba(255,255,255,0.28)"
        style={{
          transformBox: 'fill-box',
          transformOrigin: 'top center',
          transform: `scaleY(${(curtainsOpen ? 0.23 : 0.5 + heat * 0.5).toFixed(3)})`,
          transition: reducedMotion ? 'none' : `transform 350ms ${LANDING_EASE_CSS}`,
        }}
      />
      <rect
        x="492"
        y="114"
        width="10"
        height={104}
        rx="2"
        fill="rgba(255,255,255,0.28)"
        style={{
          transformBox: 'fill-box',
          transformOrigin: 'top center',
          transform: `scaleY(${(curtainsOpen ? 0.23 : 0.5 + heat * 0.5).toFixed(3)})`,
          transition: reducedMotion ? 'none' : `transform 350ms ${LANDING_EASE_CSS}`,
        }}
      />

      {curtainsOpen && (
        <g stroke="#A7F3D0" strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.88">
          <path d="M22,162 L76,162 M68,154 L76,162 L68,170" />
          <path d="M484,162 L538,162 M530,154 L538,162 L530,170" />
        </g>
      )}

      {showHeatWaves &&
        [150, 225, 300, 375].map((wx, idx) => (
          <path
            key={wx}
            d={`M${wx},168 C${wx - 10},148 ${wx + 10},130 ${wx},108 C${wx - 8},94 ${wx + 8},84 ${wx},74`}
            fill="none"
            stroke={theme.heatWaveColor}
            strokeWidth={2 + heat * 1.4}
            strokeLinecap="round"
            opacity={Math.min(0.95, 0.25 + heat * 0.72)}
            style={{
              transform: `translateY(${-(heat * (idx % 2 === 0 ? 5 : 9))}px)`,
              transition: reducedMotion
                ? 'none'
                : `transform 350ms ${LANDING_EASE_CSS}, opacity 350ms ${LANDING_EASE_CSS}`,
            }}
          />
        ))}

      {/* Wall thermometer */}
      <g transform="translate(514, 110)">
        <rect x="0" y="0" width="14" height="82" rx="7" fill="rgba(255,255,255,0.18)" stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
        <rect
          x="3.5"
          y="0"
          width="7"
          height="74"
          rx="3.5"
          fill={theme.mercuryColor}
          style={{
            transformBox: 'fill-box',
            transformOrigin: 'bottom center',
            transform: `scaleY(${(mercuryHeight / 74).toFixed(3)})`,
            transition: reducedMotion ? 'none' : `transform 350ms ${LANDING_EASE_CSS}`,
          }}
        />
        <circle cx="7" cy="78" r="8" fill={theme.mercuryColor} />
      </g>

      {/* Floor */}
      <rect x="46" y="218" width="468" height="22" rx="6" fill="rgba(0,0,0,0.44)" />

      {/* Birds */}
      {NIGHT_BIRDS.map((b, i) => {
        const cx = b.bx + (b.sx - b.bx) * heat;
        const cy = b.by - 10 + (b.sy - b.by) * heat;
        return (
          <g
            key={i}
            transform={`translate(${cx.toFixed(1)}, ${cy.toFixed(1)}) scale(${b.scale})`}
            style={{
              transition: reducedMotion ? 'none' : `transform 350ms ${LANDING_EASE_CSS}`,
            }}
          >
            {showPanting && (
              <path
                d="M-10,2 Q-16,-5 -8,-4 M6,1 Q12,-6 4,-5"
                fill="none"
                stroke={theme.birdStroke}
                strokeWidth="2"
                strokeLinecap="round"
                opacity={Math.min(0.95, heat * 1.1)}
              />
            )}
            <ellipse cx="0" cy="4" rx={showPanting ? 12 : 11} ry={showPanting ? 6.4 : 7} fill={theme.birdFill} />
            <circle cx="8" cy="-1" r="4.5" fill={theme.birdFill} />
            <polygon points="12,-2 16,-0.5 12,1" fill="#F59E0B" />
          </g>
        );
      })}

      {/* Bottom caption strictly below floor */}
      <text x="56" y="256" fill="rgba(255,255,255,0.82)" fontSize="11" fontFamily="Inter, sans-serif">
        {curtainsOpen ? 'Windows open · Fresh air moving' : 'Curtains closed · Warm air trapped'}
      </text>
      <text x="504" y="256" textAnchor="end" fill="rgba(255,255,255,0.92)" fontSize="11" fontFamily="Inter, sans-serif">
        {snapshot.birdState === 'panting'
          ? 'Birds lifting wings'
          : snapshot.birdState === 'spreading'
          ? 'Cooling down'
          : snapshot.birdState === 'restless'
          ? 'Getting restless'
          : 'Calm and moving'}
      </text>
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Compact Hiding-Birds Preview SVG (Act 2, Beat 3 — Zero Guesswork)          */
/* -------------------------------------------------------------------------- */
function CrowdedBirdsSvg() {
  return (
    <svg
      viewBox="0 0 280 100"
      className="w-full h-auto block rounded-xl bg-[#0F2B1B]"
      role="img"
      aria-label="Crowded birds where some stand behind others"
    >
      {[
        [52, 42], [72, 46], [116, 38], [148, 40], [202, 44], [234, 40], [248, 48],
      ].map(([x, y], i) => (
        <ellipse key={i} cx={x} cy={y} rx="11" ry="7" fill="rgba(244,247,238,0.3)" />
      ))}
      {[
        { x: 26, y: 54, w: 36, h: 24 },
        { x: 102, y: 50, w: 40, h: 26 },
        { x: 134, y: 56, w: 38, h: 24 },
        { x: 196, y: 48, w: 42, h: 28 },
      ].map((box, idx) => (
        <g key={idx}>
          <ellipse cx={box.x + box.w / 2} cy={box.y + box.h / 2 + 2} rx={box.w * 0.36} ry={box.h * 0.32} fill="#F4F7EE" opacity="0.94" />
          <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="4" fill="none" stroke={idx === 2 ? '#FBBF24' : '#34D399'} strokeWidth="1.6" />
        </g>
      ))}
      <rect x="8" y="8" width="152" height="19" rx="9.5" fill="rgba(11,43,24,0.88)" />
      <text x="16" y="21" fill="#A7F3D0" fontSize="9.5" fontFamily="Inter, sans-serif">
        Around 35–42 birds seen
      </text>
      <text x="270" y="90" textAnchor="end" fill="#FDE68A" fontSize="9" fontFamily="Inter, sans-serif">
        Some birds may be hiding
      </text>
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*  Main 5-Act Freytag's Pyramid Story                                         */
/* -------------------------------------------------------------------------- */
export const BayoNightStory: React.FC<BayoNightStoryProps> = ({
  onTryDemoFarm,
  onOpenSignUp,
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [activeAct, setActiveAct] = useState<string>(STORY_CHAPTERS[0].id);
  const [activeBeat, setActiveBeat] = useState<0 | 1 | 2>(1);
  const [selectedAge, setSelectedAge] = useState<'week1' | 'week5'>('week1');
  const [nightPct, setNightPct] = useState<number>(50); // Default to dramatic 2:15 AM climax peak (33.2°C)

  const act1Ref = useRef<HTMLElement | null>(null);
  const act2Ref = useRef<HTMLElement | null>(null);
  const act3Ref = useRef<HTMLElement | null>(null);
  const act4Ref = useRef<HTMLElement | null>(null);
  const act5Ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const sections = [
      { id: 'meet', el: act1Ref.current },
      { id: 'act-2', el: act2Ref.current },
      { id: 'chapter-heat', el: act3Ref.current },
      { id: 'how-it-works', el: act4Ref.current },
      { id: 'act-5', el: act5Ref.current },
    ].filter((item): item is { id: string; el: HTMLElement } => Boolean(item.el));

    if (sections.length === 0 || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target?.id) {
          setActiveAct(visible[0].target.id);
        }
      },
      { rootMargin: '-24% 0px -48% 0px', threshold: [0.1, 0.25, 0.5] }
    );

    sections.forEach((s) => observer.observe(s.el));
    return () => observer.disconnect();
  }, []);

  const night = useMemo(() => interpolateNightReading(nightPct), [nightPct]);
  const nightTheme = getNightTheme(night.severity);
  const [week1Eval, week5Eval] = useMemo(() => compareWeek1VsWeek5(26.0, 58), []);
  const activeAgeEval = selectedAge === 'week1' ? week1Eval : week5Eval;

  const riskPercent = activeBeat === 0 ? 38 : activeBeat === 1 ? 66 : 86;
  const riskLabel =
    activeBeat === 0
      ? 'Low — Air slowing'
      : activeBeat === 1
      ? 'Rising — Wrong heat for age'
      : 'High — Quiet Heat building';

  return (
    <div className="relative bg-white">
      {/* Sticky 5-Act Progress Pill */}
      <div className="sticky top-[68px] z-30 pointer-events-none px-3 sm:px-6 pt-3">
        <div className="w-fit max-w-full mx-auto pointer-events-auto rounded-full bg-white/95 backdrop-blur-md border border-gray-200/90 shadow-[0_6px_24px_-8px_rgba(11,43,24,0.14)] p-1 flex items-center gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {STORY_CHAPTERS.map((ch) => {
            const isActive = activeAct === ch.id;
            return (
              <a
                key={ch.id}
                href={`#${ch.id}`}
                onClick={() => setActiveAct(ch.id)}
                className={`relative inline-flex items-center px-3 py-1.5 rounded-full text-[11px] font-semibold transition-colors duration-300 ease-in-out whitespace-nowrap shrink-0 ${
                  isActive ? 'text-white' : 'text-gray-600 hover:text-[#0B2B18]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="freytag-act-pill"
                    transition={
                      prefersReducedMotion
                        ? { duration: 0 }
                        : { duration: LANDING_INTERACTION_DURATION, ease: LANDING_EASE }
                    }
                    className="absolute inset-0 z-0 rounded-full bg-[#0B2B18] shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center">
                  <span>{ch.label}</span>
                </span>
              </a>
            );
          })}
        </div>
      </div>

      {/* =================================================================== */}
      {/* ACT 1 — Exposition & Problem                                        */}
      {/* =================================================================== */}
      <section
        id="meet"
        ref={act1Ref}
        className="scroll-mt-28 bg-white pt-16 sm:pt-24 pb-16 sm:pb-24"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
              className="lg:col-span-5 space-y-5"
            >
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#15803D]">
                <Moon className="w-4 h-4" />
                <span>Exposition &amp; Problem</span>
              </div>
              <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                Meet {BAYO_HOUSE.farmer}{' '}
                <em className="font-serif-editorial italic font-normal text-[#15803D] text-[1.08em]">
                  and {BAYO_HOUSE.houseName}.
                </em>
              </h2>
              <p className="text-base sm:text-lg text-gray-700 leading-relaxed">
                Evening calm. Lanterns are low, feeders are full, and water is fresh for his{' '}
                {BAYO_HOUSE.flockSize} growing broilers. {BAYO_HOUSE.farmer} checks the door
                thermometer — it reads <strong className="font-semibold text-[#0B2B18]">27°C</strong>{' '}
                — and locks up for the night.
              </p>

              {/* Clean 3-Line Problem Statement Card */}
              <div className="rounded-3xl border border-gray-200 bg-[#F8FAF9] p-5 space-y-3.5">
                <div className="space-y-0.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                    The Problem
                  </p>
                  <p className="text-sm text-[#0B2B18] leading-snug">
                    <strong>Quiet Heat</strong> builds up inside poultry houses at night while everyone sleeps.
                  </p>
                </div>
                <div className="space-y-0.5 pt-2.5 border-t border-gray-200/80">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                    Who It Hurts
                  </p>
                  <p className="text-sm text-gray-700 leading-snug">
                    Small and medium farmers who cannot sit inside the pen 24 hours a day.
                  </p>
                </div>
                <div className="space-y-0.5 pt-2.5 border-t border-gray-200/80">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#15803D]">
                    What We Do
                  </p>
                  <p className="text-sm text-[#0B2B18] leading-snug">
                    AgriWatch AI watches room heat and pen photos together and gives you an{' '}
                    <strong>Early Warning</strong> before morning losses happen.
                  </p>
                </div>
              </div>
            </motion.div>

            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(1, Boolean(prefersReducedMotion))}
              className="lg:col-span-7"
            >
              <InteractiveEmeraldSurface
                variant="card"
                className="rounded-3xl border border-emerald-900/15 shadow-[0_18px_50px_-20px_rgba(11,43,24,0.3)]"
              >
                <div className="p-4 sm:p-6">
                  <div className="relative rounded-2xl overflow-hidden bg-[#072213]/85 border border-white/10">
                    <QuietHouseSvg />
                    <div className="sm:absolute sm:top-3.5 sm:left-3.5 m-3 sm:m-0 rounded-2xl bg-white text-[#0B2B18] border border-gray-100 shadow-xl px-4 py-3 space-y-1 max-w-[260px]">
                      <p className="text-[11px] font-semibold text-gray-500">
                        10:00 PM · House A · 500 Birds
                      </p>
                      <p className="font-mono text-lg font-bold text-[#0B2B18] tabular-nums">
                        27°C · All Calm
                      </p>
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        Birds are okay
                      </span>
                    </div>
                  </div>
                </div>
              </InteractiveEmeraldSurface>
            </motion.div>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* ACT 2 — Rising Action (3 Tension Beats + Live Risk Meter)           */}
      {/* =================================================================== */}
      <section
        id="act-2"
        ref={act2Ref}
        className="scroll-mt-28 bg-[#F8FAF9] border-y border-gray-100 py-16 sm:py-24"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-8">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
            className="flex flex-col md:flex-row md:items-end justify-between gap-6"
          >
            <div className="space-y-2 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-amber-800">
                <Wind className="w-4 h-4 text-amber-600" />
                <span>Rising Action</span>
              </div>
              <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
                Three small shifts build{' '}
                <em className="font-serif-editorial italic font-normal text-amber-700 text-[1.08em]">
                  Quiet Heat.
                </em>
              </h2>
            </div>

            {/* Rising Risk Meter */}
            <div className="w-full md:w-72 rounded-2xl bg-white border border-gray-200 p-4 space-y-2 shrink-0">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="text-gray-600">Risk Meter</span>
                <span
                  className={`transition-colors duration-300 ease-in-out ${
                    activeBeat === 2
                      ? 'text-orange-700'
                      : activeBeat === 1
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  {riskLabel}
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-gray-100 overflow-hidden">
                <div
                  className="h-full w-full rounded-full origin-left transition-transform duration-[350ms] ease-in-out will-change-transform"
                  style={{
                    transform: `scaleX(${riskPercent / 100})`,
                    background:
                      activeBeat === 2
                        ? 'linear-gradient(90deg, #16A34A, #F59E0B, #EA580C)'
                        : activeBeat === 1
                        ? 'linear-gradient(90deg, #16A34A, #F59E0B)'
                        : '#16A34A',
                  }}
                />
              </div>
            </div>
          </motion.div>

          {/* 3 Focused Interactive Beats */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Beat 1 — 11:45 PM Air Stops Moving */}
            <motion.button
              type="button"
              onClick={() => setActiveBeat(0)}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
              className={`rounded-3xl border bg-white p-6 text-left flex flex-col justify-between gap-5 transition-all duration-300 ease-in-out hover:-translate-y-0.5 cursor-pointer ${
                activeBeat === 0
                  ? 'border-amber-300 ring-2 ring-amber-200/60 shadow-md'
                  : 'border-gray-200 hover:border-emerald-300/80'
              }`}
            >
              <div className="space-y-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-mono font-semibold text-amber-800">
                  11:45 PM
                </span>
                <h3 className="font-display text-xl font-bold text-[#0B2B18]">
                  Air Stops Moving
                </h3>
                <p className="text-sm text-gray-600 leading-relaxed">
                  Moisture creeps up while the curtains stay closed. Warm air has nowhere to leave the house.
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8FAF9] border border-gray-200/80 p-4 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 text-sm font-medium text-gray-700">
                  <Droplets className="w-4 h-4 text-amber-600" />
                  Air Moisture
                </span>
                <span className="font-mono text-xl font-bold text-amber-700 tabular-nums">
                  60% → 67%
                </span>
              </div>
            </motion.button>

            {/* Beat 2 — 1:00 AM Age Changes Everything (Week 1 vs Week 5 Toggle) */}
            <motion.div
              onClick={() => setActiveBeat(1)}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(1, Boolean(prefersReducedMotion))}
              className={`rounded-3xl border bg-white p-6 flex flex-col justify-between gap-5 transition-all duration-300 ease-in-out hover:-translate-y-0.5 ${
                activeBeat === 1
                  ? 'border-amber-400 ring-2 ring-amber-200/70 shadow-md'
                  : 'border-gray-200 hover:border-emerald-300/80'
              }`}
            >
              <div className="space-y-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-xs font-mono font-semibold text-amber-800">
                  1:00 AM
                </span>
                <h3 className="font-display text-xl font-bold text-[#0B2B18]">
                  Age Changes Everything
                </h3>
                <p className="text-sm text-gray-600 leading-relaxed">
                  The exact same <strong className="text-[#0B2B18]">26°C room</strong> feels different depending on bird age.
                </p>
              </div>

              <div className="space-y-3">
                <div
                  role="tablist"
                  aria-label="Compare Week 1 Chick and Week 5 Bird at 26 degrees"
                  className="grid grid-cols-2 rounded-full bg-[#F1F5F3] border border-gray-200 p-1 gap-1"
                >
                  {(
                    [
                      { key: 'week1', label: 'Week 1 Chick' },
                      { key: 'week5', label: 'Week 5 Bird' },
                    ] as const
                  ).map((item) => {
                    const active = selectedAge === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveBeat(1);
                          setSelectedAge(item.key);
                        }}
                        className={`relative rounded-full px-2.5 py-2 text-xs font-semibold cursor-pointer transition-colors duration-300 ease-in-out whitespace-nowrap ${
                          active ? 'text-white' : 'text-gray-600 hover:text-[#0B2B18]'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="age-compare-pill"
                            transition={
                              prefersReducedMotion
                                ? { duration: 0 }
                                : { duration: LANDING_INTERACTION_DURATION, ease: LANDING_EASE }
                            }
                            className={`absolute inset-0 z-0 rounded-full shadow-sm ${
                              item.key === 'week1' ? 'bg-sky-700' : 'bg-amber-600'
                            }`}
                          />
                        )}
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <AnimatePresence mode="wait">
                  <motion.div
                    key={selectedAge}
                    initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
                    animate={{
                      opacity: 1,
                      y: 0,
                      transition: {
                        duration: prefersReducedMotion ? 0 : LANDING_INTERACTION_DURATION,
                        ease: LANDING_EASE,
                      },
                    }}
                    exit={
                      prefersReducedMotion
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
                    className={`rounded-2xl border p-3.5 space-y-1 transition-colors duration-300 ease-in-out will-change-[transform,opacity] ${
                      activeAgeEval.feeling === 'too_cold'
                        ? 'bg-sky-50 border-sky-200 text-sky-950'
                        : 'bg-amber-50 border-amber-200 text-amber-950'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-sm font-bold">
                      {activeAgeEval.feeling === 'too_cold' ? (
                        <Snowflake className="w-4 h-4 text-sky-700 shrink-0" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                      )}
                      <span>26°C · {activeAgeEval.plainVerdict}</span>
                    </div>
                    <p className="text-xs leading-snug opacity-90">{activeAgeEval.plainDetail}</p>
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.div>

            {/* Beat 3 — 1:45 AM Birds Crowd & Hide */}
            <motion.button
              type="button"
              onClick={() => setActiveBeat(2)}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(2, Boolean(prefersReducedMotion))}
              className={`rounded-3xl border bg-white p-6 text-left flex flex-col justify-between gap-5 transition-all duration-300 ease-in-out hover:-translate-y-0.5 cursor-pointer ${
                activeBeat === 2
                  ? 'border-orange-300 ring-2 ring-orange-200/70 shadow-md'
                  : 'border-gray-200 hover:border-emerald-300/80'
              }`}
            >
              <div className="space-y-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-50 border border-orange-200 px-3 py-1 text-xs font-mono font-semibold text-orange-800">
                  1:45 AM
                </span>
                <h3 className="font-display text-xl font-bold text-[#0B2B18]">
                  Birds Crowd &amp; Hide
                </h3>
                <p className="text-sm text-gray-600 leading-relaxed">
                  Birds stand behind each other. Guessing one exact count creates fake confidence. We give <strong>Zero Guesswork</strong>.
                </p>
              </div>
              <CrowdedBirdsSvg />
            </motion.button>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* ACT 3 — Climax (2:15 AM Breaking Point — 33.2°C Scrub the Night)    */}
      {/* =================================================================== */}
      <section
        id="chapter-heat"
        ref={act3Ref}
        className="scroll-mt-28 bg-white py-16 sm:py-24"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-8">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
            className="max-w-2xl space-y-2.5"
          >
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-red-700">
              <Flame className="w-4 h-4" />
              <span>The Breaking Point</span>
            </div>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
              At 2:15 AM, the heat{' '}
              <em className="font-serif-editorial italic font-normal text-red-700 text-[1.08em]">
                peaks inside.
              </em>
            </h2>
            <p className="text-base text-gray-600">
              Drag the bar below to watch House A move from calm night, to the 2:15 AM breaking point, to morning.
            </p>
          </motion.div>

          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(1, Boolean(prefersReducedMotion))}
            className="rounded-3xl border border-gray-200 bg-white shadow-[0_14px_45px_-20px_rgba(11,43,24,0.18)] overflow-hidden"
          >
            {/* Ambient shifting house surface */}
            <div className={`relative p-4 sm:p-6 transition-all duration-[350ms] ease-in-out ${nightTheme.surfaceClass}`}>
              <div aria-hidden="true" className="absolute inset-0 agri-dither-footer opacity-25 pointer-events-none" />

              <div className="relative z-10 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-4 text-white">
                    <span className="font-mono text-xl sm:text-2xl font-bold tabular-nums">
                      {night.timeLabel}
                    </span>
                    <span className="text-white/40" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-base sm:text-lg font-bold tabular-nums">
                      <Thermometer className="w-4 h-4" />
                      {night.tempC.toFixed(1)}°C
                    </span>
                    <span className="text-white/40" aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-sm sm:text-base tabular-nums text-white/95">
                      <Droplets className="w-4 h-4 opacity-85" />
                      {night.rhPct}% Air Moisture
                    </span>
                  </div>

                  <span
                    data-testid="night-status-pill"
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-bold whitespace-nowrap ${nightTheme.pillClass}`}
                  >
                    <nightTheme.Icon className="w-3.5 h-3.5 shrink-0" />
                    {night.statusLabel}
                  </span>
                </div>

                <div className="relative rounded-2xl border border-white/15 bg-black/15 overflow-hidden">
                  <MorphingNightHouseSvg snapshot={night} reducedMotion={Boolean(prefersReducedMotion)} />

                  <AnimatePresence>
                    {night.alertFired && (
                      <motion.div
                        key="early-warning-toast"
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 10 }}
                        animate={{
                          opacity: 1,
                          y: 0,
                          transition: {
                            duration: prefersReducedMotion ? 0 : LANDING_INTERACTION_DURATION,
                            ease: LANDING_EASE,
                          },
                        }}
                        exit={
                          prefersReducedMotion
                            ? undefined
                            : {
                                opacity: 0,
                                y: 8,
                                transition: {
                                  duration: LANDING_INTERACTION_DURATION,
                                  ease: LANDING_EASE,
                                },
                              }
                        }
                        data-testid="night-alert-toast"
                        className="sm:absolute sm:top-3.5 sm:right-3.5 m-3 sm:m-0 max-w-[320px] rounded-2xl bg-white text-[#0B2B18] border border-red-200 shadow-2xl px-4 py-3 flex items-start gap-2.5 will-change-[transform,opacity]"
                      >
                        <span className="w-8 h-8 rounded-full bg-red-100 text-red-700 flex items-center justify-center shrink-0 mt-0.5">
                          <BellRing className="w-4 h-4" />
                        </span>
                        <div className="text-xs leading-snug space-y-0.5">
                          <p className="font-bold text-red-800">
                            Early Warning fired at {night.timeLabel}
                          </p>
                          <p className="text-gray-700">
                            &ldquo;{night.agriWatchText}&rdquo;
                          </p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Scrubber & Split Reveal */}
            <div className="p-5 sm:p-7 space-y-5 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="bayo-night-scrubber"
                  className="text-sm font-bold text-[#0B2B18]"
                >
                  Scrub the Night
                </label>
                <span className="text-xs text-gray-500 font-mono">
                  10:00 PM → 2:15 AM → 6:00 AM
                </span>
              </div>

              <div className="space-y-3">
                <input
                  id="bayo-night-scrubber"
                  data-testid="bayo-night-scrubber"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={nightPct}
                  onChange={(e) => setNightPct(Number(e.target.value))}
                  aria-label="Scrub the Night from 10:00 PM to 6:00 AM"
                  className="w-full h-2.5 rounded-full appearance-none bg-gradient-to-r from-emerald-300 via-red-400 to-emerald-300 accent-[#0B2B18] cursor-pointer"
                />

                <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                  {NIGHT_TIMELINE_STOPS.map((stop) => {
                    const isCurrent = Math.abs(nightPct - stop.pct) <= 8;
                    return (
                      <button
                        key={stop.timeLabel}
                        type="button"
                        onClick={() => setNightPct(stop.pct)}
                        className={`py-2 px-1 sm:px-2 rounded-xl text-[10px] sm:text-xs font-mono font-semibold transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap ${
                          isCurrent
                            ? stop.timeLabel === '2:15 AM'
                              ? 'bg-red-700 text-white shadow-sm'
                              : 'bg-[#0B2B18] text-white shadow-sm'
                            : 'bg-[#F3F7F4] text-gray-600 hover:text-[#0B2B18] hover:bg-[#E7F2EB]'
                        }`}
                      >
                        <span className="hidden sm:inline">{stop.timeLabel}</span>
                        <span className="sm:hidden">
                          {stop.timeLabel.replace(':00 ', '').replace(':45 ', ':45').replace(':15 ', ':15')}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dramatic Split Reveal */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
                <div className="rounded-2xl bg-[#F8FAF9] border border-gray-200 p-4 space-y-1">
                  <p className="text-xs font-bold text-gray-500">Without AgriWatch</p>
                  <p className="text-sm font-semibold text-[#0B2B18]">
                    {night.severity === 'severe' ? 'Silent night.' : night.staticAlarmText}
                  </p>
                  {night.severity === 'severe' && (
                    <p className="text-xs sm:text-sm text-gray-600">
                      Mr. Bayo wakes up at 6:00 AM to weak birds and lost feed.
                    </p>
                  )}
                </div>

                <div
                  className={`rounded-2xl border p-4 space-y-1 transition-all duration-[350ms] ease-in-out ${
                    night.severity === 'severe'
                      ? 'bg-red-50 border-red-200 text-red-950'
                      : night.severity === 'watch'
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-[#EDF7F0] border-emerald-200 text-[#0B2B18]'
                  }`}
                >
                  <p className="text-xs font-bold text-[#14532D]">With AgriWatch</p>
                  <p className="text-sm font-semibold">
                    {night.severity === 'severe'
                      ? 'Early Warning fired at 2:15 AM'
                      : night.statusLabel}
                  </p>
                  <p className="text-xs sm:text-sm opacity-90">{night.agriWatchText}</p>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* ACT 4 — Falling Action (01 · 02 · 03 — One-Glance Check)            */}
      {/* =================================================================== */}
      <section
        id="how-it-works"
        ref={act4Ref}
        className="scroll-mt-28 bg-[#F8FAF9] border-y border-gray-100 py-20 sm:py-24"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
            className="text-center max-w-2xl mx-auto space-y-2.5"
          >
            <p className="text-xs font-semibold text-[#15803D]">
              How It Works — One-Glance Check
            </p>
            <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-[#0B2B18]">
              Three simple taps.{' '}
              <em className="font-serif-editorial italic font-normal text-[#15803D] text-[1.08em]">
                Zero Guesswork.
              </em>
            </h2>
            <p className="text-sm sm:text-base text-gray-600">
              Here are the exact buttons Mr. Bayo uses inside the app every day.
            </p>
          </motion.div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* 01 — Add Heat */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
            >
              <TiltCard className="space-y-4">
                <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-56">
                  <div className="h-56 px-6 flex flex-col items-center justify-center gap-3">
                    <div className="w-full max-w-[230px] rounded-2xl bg-white shadow-2xl p-4 flex items-center gap-3.5 text-left">
                      <span className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                        <Thermometer className="w-6 h-6 text-amber-700" />
                      </span>
                      <div>
                        <p className="font-display text-base font-bold text-[#0B2B18]">Add Heat</p>
                        <p className="text-xs text-gray-500">Heat &amp; Air Moisture</p>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-emerald-100">
                      Takes 5 seconds
                    </span>
                  </div>
                </InteractiveEmeraldSurface>
                <div className="space-y-1 px-1">
                  <p className="font-mono text-xs font-bold text-[#15803D]">01</p>
                  <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                    Log or watch room heat
                  </h3>
                  <p className="text-sm text-gray-600 leading-relaxed">
                    Enter temperature in 5 seconds (or connect a sensor later).
                  </p>
                </div>
              </TiltCard>
            </motion.div>

            {/* 02 — Check Birds */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(1, Boolean(prefersReducedMotion))}
            >
              <TiltCard className="space-y-4">
                <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-56">
                  <div className="h-56 px-6 flex flex-col items-center justify-center gap-3">
                    <div className="w-full max-w-[230px] rounded-2xl bg-[#14532D] border border-emerald-300/25 shadow-2xl p-4 flex items-center gap-3.5 text-left text-white">
                      <span className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                        <Camera className="w-6 h-6 text-white" />
                      </span>
                      <div>
                        <p className="font-display text-base font-bold">Check Birds</p>
                        <p className="text-xs text-emerald-100">Take or upload photo</p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-100">
                      <Users className="w-3.5 h-3.5" />
                      Around 35–42 birds seen
                    </span>
                  </div>
                </InteractiveEmeraldSurface>
                <div className="space-y-1 px-1">
                  <p className="font-mono text-xs font-bold text-[#15803D]">02</p>
                  <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                    Snap one pen photo
                  </h3>
                  <p className="text-sm text-gray-600 leading-relaxed">
                    See around how many birds are visible, honestly noting when some are hiding behind others.
                  </p>
                </div>
              </TiltCard>
            </motion.div>

            {/* 03 — Tap & Speak */}
            <motion.div
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={LANDING_VIEWPORT}
              transition={getRevealTransition(2, Boolean(prefersReducedMotion))}
            >
              <TiltCard className="space-y-4">
                <InteractiveEmeraldSurface variant="card" className="rounded-3xl h-56">
                  <div className="h-56 px-6 flex flex-col items-center justify-center gap-3">
                    <div className="w-full max-w-[230px] rounded-2xl bg-white shadow-2xl p-4 flex items-center gap-3.5 text-left">
                      <span className="w-12 h-12 rounded-full bg-[#EDF7F0] border border-emerald-200 flex items-center justify-center shrink-0">
                        <Mic className="w-6 h-6 text-[#15803D]" />
                      </span>
                      <div>
                        <p className="font-display text-base font-bold text-[#0B2B18]">Tap &amp; Speak</p>
                        <p className="text-xs text-gray-500">Hear clear next steps</p>
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-100">
                      Reads out loud in English
                    </span>
                  </div>
                </InteractiveEmeraldSurface>
                <div className="space-y-1 px-1">
                  <p className="font-mono text-xs font-bold text-[#15803D]">03</p>
                  <h3 className="font-display text-lg font-bold text-[#0B2B18]">
                    Hear clear next steps
                  </h3>
                  <p className="text-sm text-gray-600 leading-relaxed">
                    Tap the big microphone to ask in plain words and listen out loud.
                  </p>
                </div>
              </TiltCard>
            </motion.div>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* ACT 5 — Resolution / Conclusion + Catchy Closing Question           */}
      {/* =================================================================== */}
      <section id="act-5" ref={act5Ref} className="scroll-mt-28 bg-white py-20 sm:py-28">
        <div className="max-w-5xl mx-auto px-5 sm:px-8 space-y-14">
          {/* Calm 6:00 AM outcome card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(0, Boolean(prefersReducedMotion))}
            className="rounded-3xl border border-emerald-200/80 bg-[#EDF7F0]/60 p-5 sm:p-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-center"
          >
            <div className="md:col-span-5 space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#15803D]">
                <Sun className="w-4 h-4" />
                <span>Peace of Mind — 6:00 AM</span>
              </div>
              <p className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-[#0B2B18] leading-tight">
                6:00 AM on Mr. Bayo&apos;s farm.
              </p>
              <p className="text-sm sm:text-base text-gray-700 leading-relaxed">
                Windows opened early, water topped up, flock calm and moving. No panic. No lost birds.
              </p>
            </div>
            <div className="md:col-span-7 rounded-2xl overflow-hidden bg-[#14532D] border border-emerald-900/15 shadow-lg">
              <QuietHouseSvg morning />
            </div>
          </motion.div>

          {/* Catchy Closing Question & CTA */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={LANDING_VIEWPORT}
            transition={getRevealTransition(1, Boolean(prefersReducedMotion))}
            className="max-w-2xl mx-auto text-center space-y-5"
          >
            <h2 className="font-display text-4xl sm:text-6xl font-bold tracking-[-0.03em] leading-[1.05] text-[#0B2B18]">
              Ready to stop guessing{' '}
              <span className="block font-serif-editorial italic font-normal text-[#15803D] text-[1.06em]">
                in the dark?
              </span>
            </h2>
            <p className="text-base sm:text-lg text-gray-600">
              Give your flock an <strong className="text-[#0B2B18]">Early Warning</strong> in ten
              seconds—no tech skills needed.
            </p>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={onTryDemoFarm}
                className="group w-full sm:w-auto inline-flex items-center justify-center gap-2 pl-6 pr-3 py-3 rounded-full bg-[#0B2B18] hover:bg-[#14532D] hover:-translate-y-0.5 active:scale-[0.98] text-white text-sm font-semibold shadow-lg transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap"
              >
                <span>Try Demo Farm (SIMULATED)</span>
                <span className="w-7 h-7 rounded-full bg-white text-[#0B2B18] flex items-center justify-center transition-transform duration-300 ease-in-out group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                  <ArrowUpRight className="w-4 h-4" />
                </span>
              </button>
              <button
                type="button"
                onClick={onOpenSignUp}
                className="w-full sm:w-auto px-6 py-3.5 rounded-full border border-gray-300 bg-white hover:bg-gray-50 hover:border-emerald-300 hover:-translate-y-0.5 active:scale-[0.98] text-[#0B2B18] text-sm font-semibold transition-all duration-300 ease-in-out cursor-pointer whitespace-nowrap"
              >
                Create Free Account
              </button>
            </div>
          </motion.div>
        </div>
      </section>
    </div>
  );
};
