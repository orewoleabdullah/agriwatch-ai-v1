export const LANDING_EASE = [0.4, 0, 0.2, 1] as const;
export const LANDING_EASE_CSS = 'cubic-bezier(0.4, 0, 0.2, 1)';

export const LANDING_REVEAL_DURATION = 0.65;
export const LANDING_STAGGER_DELAY = 0.08;
export const LANDING_INTERACTION_DURATION = 0.35;

export const LANDING_SCROLL_SPRING = {
  stiffness: 100,
  damping: 24,
  mass: 0.5,
} as const;

export const LANDING_VIEWPORT = {
  once: true,
  amount: 0.2,
} as const;

export const HERO_ROTATING_PHRASES = [
  'at 2:00 a.m.',
  'during heatwaves.',
  'in crowded pens.',
  'when power cuts.',
  'on cold nights.',
] as const;

export const HERO_ROTATE_INTERVAL_MS = 1350;
export const HERO_PHRASE_ENTER_DURATION = 0.24;
export const HERO_PHRASE_EXIT_DURATION = 0.18;

export const HERO_PHRASE_INITIAL = {
  opacity: 0,
  y: 10,
  filter: 'blur(3px)',
} as const;

export const HERO_PHRASE_ANIMATE = {
  opacity: 1,
  y: 0,
  filter: 'blur(0px)',
  transition: {
    duration: HERO_PHRASE_ENTER_DURATION,
    ease: LANDING_EASE,
  },
} as const;

export const HERO_PHRASE_EXIT = {
  opacity: 0,
  y: -8,
  filter: 'blur(3px)',
  transition: {
    duration: HERO_PHRASE_EXIT_DURATION,
    ease: LANDING_EASE,
  },
} as const;

export function getRevealTransition(index = 0, reducedMotion = false) {
  if (reducedMotion) {
    return { duration: 0, delay: 0 };
  }
  return {
    duration: LANDING_REVEAL_DURATION,
    delay: index * LANDING_STAGGER_DELAY,
    ease: LANDING_EASE,
  };
}
