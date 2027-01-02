import React, { useEffect, useRef } from 'react';

interface InteractiveEmeraldSurfaceProps {
  children: React.ReactNode;
  className?: string;
  /** 'hero' uses deeper forest-edge gradient; 'card' uses brighter emerald card gradient; 'overlay' only renders spotlight & shimmering dots on top of an existing background */
  variant?: 'hero' | 'card' | 'overlay';
  /** Subtle spotlight intensity (used for internal dashboard / auth surfaces) */
  subtle?: boolean;
  /** Optional inline style merged onto container */
  style?: React.CSSProperties;
}

/**
 * Reusable 60fps mouse-reactive emerald halftone surface.
 * Updates CSS custom properties (--mx, --my) directly on the DOM ref so moving
 * the cursor triggers zero React re-renders. Respects prefers-reduced-motion.
 */
export const InteractiveEmeraldSurface: React.FC<InteractiveEmeraldSurfaceProps> = ({
  children,
  className = '',
  variant = 'card',
  subtle = false,
  style,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      el.style.setProperty('--mx', '50%');
      el.style.setProperty('--my', '38%');
      return;
    }

    // Seed gentle initial ambient center
    el.style.setProperty('--mx', '50%');
    el.style.setProperty('--my', '38%');

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = containerRef.current;
    if (!el) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const rect = el.getBoundingClientRect();
    const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      el.style.setProperty('--mx', `${xPct.toFixed(1)}%`);
      el.style.setProperty('--my', `${yPct.toFixed(1)}%`);
      el.dataset.active = 'true';
    });
  };

  const handlePointerLeave = () => {
    const el = containerRef.current;
    if (!el) return;
    el.dataset.active = 'false';
  };

  const baseClass =
    variant === 'hero'
      ? 'agri-halftone-hero'
      : variant === 'card'
      ? 'agri-halftone-card'
      : '';

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={style}
      data-active="false"
      className={`group/emerald relative overflow-hidden emerald-ambient-surface ${baseClass} ${className}`}
    >
      {/* Layer 3a: Luminous radial emerald-lime glow following cursor */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-[1] ${
          subtle ? 'emerald-reactive-glow-subtle opacity-60 group-hover/emerald:opacity-100' : 'emerald-reactive-glow opacity-70 group-hover/emerald:opacity-100'
        }`}
      />
      {/* Layer 3b: Second halftone dot-grid mask lit vibrantly under cursor */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-[1] emerald-reactive-dots ${
          subtle
            ? 'opacity-35 group-hover/emerald:opacity-75'
            : 'opacity-45 group-hover/emerald:opacity-95'
        }`}
      />
      <div className="relative z-[2] h-full w-full">{children}</div>
    </div>
  );
};

interface TiltCardProps {
  children: React.ReactNode;
  className?: string;
  maxDeg?: number;
}

/**
 * Tactile 3D micro-tilt card (±2.5deg max) driven purely via DOM transform
 * so pointer movement never triggers React re-renders. Respects prefers-reduced-motion.
 */
export const TiltCard: React.FC<TiltCardProps> = ({
  children,
  className = '',
  maxDeg = 2.5,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const rx = (-ny * maxDeg * 2).toFixed(2);
    const ry = (nx * maxDeg * 2).toFixed(2);
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      el.style.transform = `perspective(1000px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-2px)`;
    });
  };

  const handleLeave = () => {
    const el = ref.current;
    if (!el) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    el.style.transform = '';
  };

  return (
    <div
      ref={ref}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`transition-[transform,border-color,box-shadow] duration-300 ease-in-out will-change-transform ${className}`}
    >
      {children}
    </div>
  );
};

