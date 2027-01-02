import type { AppPage } from '../types';

export const APP_ROUTES = {
  landing: '/',
  login: '/login',
  signup: '/signup',
  forgotPassword: '/forgot-password',
  resetPassword: '/reset-password',
  dashboard: '/dashboard',
  monitoring: '/check-birds',
  environment: '/room-heat',
  alerts: '/alerts',
  assistant: '/advisor',
  settings: '/settings',
} as const;

export const APP_PAGE_TO_PATH: Record<AppPage, string> = {
  dashboard: APP_ROUTES.dashboard,
  monitoring: APP_ROUTES.monitoring,
  environment: APP_ROUTES.environment,
  alerts: APP_ROUTES.alerts,
  assistant: APP_ROUTES.assistant,
  settings: APP_ROUTES.settings,
};

export type AuthScreenMode = 'login' | 'signup' | 'forgot_password' | 'reset_password';

export function normalizePathname(pathname: string): string {
  if (!pathname) return '/';
  const cleaned = pathname.split(/[?#]/)[0] || '/';
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    return cleaned.slice(0, -1);
  }
  return cleaned;
}

export function appPageFromPath(pathname: string): AppPage | null {
  const norm = normalizePathname(pathname);
  if (norm === APP_ROUTES.dashboard || norm.startsWith(`${APP_ROUTES.dashboard}/`)) {
    return 'dashboard';
  }
  if (norm === APP_ROUTES.monitoring) return 'monitoring';
  if (norm === APP_ROUTES.environment) return 'environment';
  if (norm === APP_ROUTES.alerts) return 'alerts';
  if (norm === APP_ROUTES.assistant) return 'assistant';
  if (norm === APP_ROUTES.settings) return 'settings';
  return null;
}

export function isDashboardPath(pathname: string): boolean {
  return appPageFromPath(pathname) !== null;
}

export function isProtectedAppPath(pathname: string): boolean {
  return appPageFromPath(pathname) !== null;
}

export function isKnownRoutePath(pathname: string): boolean {
  const norm = normalizePathname(pathname);
  return (
    norm === APP_ROUTES.landing ||
    norm === APP_ROUTES.login ||
    norm === APP_ROUTES.signup ||
    norm === APP_ROUTES.forgotPassword ||
    norm === APP_ROUTES.resetPassword ||
    isProtectedAppPath(norm)
  );
}

export function authModeFromPath(pathname: string): AuthScreenMode | null {
  const norm = normalizePathname(pathname);
  if (norm === APP_ROUTES.login) return 'login';
  if (norm === APP_ROUTES.signup) return 'signup';
  if (norm === APP_ROUTES.forgotPassword) return 'forgot_password';
  if (norm === APP_ROUTES.resetPassword) return 'reset_password';
  return null;
}

export function pathFromAuthMode(mode: AuthScreenMode): string {
  if (mode === 'signup') return APP_ROUTES.signup;
  if (mode === 'forgot_password') return APP_ROUTES.forgotPassword;
  if (mode === 'reset_password') return APP_ROUTES.resetPassword;
  return APP_ROUTES.login;
}

export interface RouteGuardInput {
  pathname: string;
  hasAccess: boolean;
  passwordRecoveryActive: boolean;
}

/**
 * Computes the redirect target for a given path and auth state, or `null` when
 * the user is allowed to stay on the current route.
 */
export function resolveRouteRedirect({
  pathname,
  hasAccess,
  passwordRecoveryActive,
}: RouteGuardInput): string | null {
  const norm = normalizePathname(pathname);

  // Never auto-redirect away while a user is completing password recovery.
  if (passwordRecoveryActive) {
    return norm === APP_ROUTES.resetPassword ? null : APP_ROUTES.resetPassword;
  }

  if (norm === APP_ROUTES.resetPassword) {
    return null;
  }

  if (norm === APP_ROUTES.forgotPassword) {
    return null;
  }

  if (norm === APP_ROUTES.landing) {
    return hasAccess ? APP_ROUTES.dashboard : null;
  }

  if (norm === APP_ROUTES.login || norm === APP_ROUTES.signup) {
    return hasAccess ? APP_ROUTES.dashboard : null;
  }

  if (isProtectedAppPath(norm)) {
    return hasAccess ? null : APP_ROUTES.login;
  }

  // Unknown path fallback
  return hasAccess ? APP_ROUTES.dashboard : APP_ROUTES.landing;
}
