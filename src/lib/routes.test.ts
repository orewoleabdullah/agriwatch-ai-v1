import assert from 'node:assert/strict';
import test from 'node:test';
import {
  APP_PAGE_TO_PATH,
  APP_ROUTES,
  appPageFromPath,
  authModeFromPath,
  isDashboardPath,
  isKnownRoutePath,
  isProtectedAppPath,
  normalizePathname,
  pathFromAuthMode,
  resolveRouteRedirect,
} from './routes.ts';

test('normalizePathname strips trailing slashes, query strings, and hashes', () => {
  assert.equal(normalizePathname('/'), '/');
  assert.equal(normalizePathname('/login/'), '/login');
  assert.equal(normalizePathname('/advisor/?voice=1#top'), '/advisor');
  assert.equal(normalizePathname(''), '/');
});

test('all protected app pages round-trip cleanly between AppPage and URL path', () => {
  assert.equal(APP_PAGE_TO_PATH.dashboard, '/dashboard');
  assert.equal(APP_PAGE_TO_PATH.monitoring, '/check-birds');
  assert.equal(APP_PAGE_TO_PATH.environment, '/room-heat');
  assert.equal(APP_PAGE_TO_PATH.alerts, '/alerts');
  assert.equal(APP_PAGE_TO_PATH.assistant, '/advisor');
  assert.equal(APP_PAGE_TO_PATH.settings, '/settings');

  assert.equal(appPageFromPath('/dashboard'), 'dashboard');
  assert.equal(appPageFromPath('/check-birds'), 'monitoring');
  assert.equal(appPageFromPath('/room-heat'), 'environment');
  assert.equal(appPageFromPath('/alerts'), 'alerts');
  assert.equal(appPageFromPath('/advisor'), 'assistant');
  assert.equal(appPageFromPath('/settings'), 'settings');
  assert.equal(appPageFromPath('/login'), null);
});

test('authModeFromPath and pathFromAuthMode round-trip cleanly for all auth routes', () => {
  assert.equal(authModeFromPath('/login'), 'login');
  assert.equal(authModeFromPath('/signup'), 'signup');
  assert.equal(authModeFromPath('/forgot-password'), 'forgot_password');
  assert.equal(authModeFromPath('/reset-password'), 'reset_password');
  assert.equal(authModeFromPath('/'), null);
  assert.equal(authModeFromPath('/dashboard'), null);

  assert.equal(pathFromAuthMode('login'), APP_ROUTES.login);
  assert.equal(pathFromAuthMode('signup'), APP_ROUTES.signup);
  assert.equal(pathFromAuthMode('forgot_password'), APP_ROUTES.forgotPassword);
  assert.equal(pathFromAuthMode('reset_password'), APP_ROUTES.resetPassword);
});

test('resolveRouteRedirect protects every app route and redirects unauthenticated visitors to /login', () => {
  for (const path of ['/dashboard', '/check-birds', '/room-heat', '/alerts', '/advisor', '/settings']) {
    assert.equal(isProtectedAppPath(path), true);
    assert.equal(
      resolveRouteRedirect({ pathname: path, hasAccess: false, passwordRecoveryActive: false }),
      '/login'
    );
    assert.equal(
      resolveRouteRedirect({ pathname: path, hasAccess: true, passwordRecoveryActive: false }),
      null
    );
  }
  assert.equal(isDashboardPath('/dashboard/settings'), true);
});

test('resolveRouteRedirect handles public pages, logged-in redirects, and unknown fallback paths', () => {
  assert.equal(
    resolveRouteRedirect({ pathname: '/', hasAccess: false, passwordRecoveryActive: false }),
    null
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/', hasAccess: true, passwordRecoveryActive: false }),
    '/dashboard'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/login', hasAccess: true, passwordRecoveryActive: false }),
    '/dashboard'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/signup', hasAccess: true, passwordRecoveryActive: false }),
    '/dashboard'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/forgot-password', hasAccess: false, passwordRecoveryActive: false }),
    null
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/missing-page', hasAccess: false, passwordRecoveryActive: false }),
    '/'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/missing-page', hasAccess: true, passwordRecoveryActive: false }),
    '/dashboard'
  );
  assert.equal(isKnownRoutePath('/missing-page'), false);
  assert.equal(isKnownRoutePath('/advisor'), true);
  assert.equal(isKnownRoutePath('/reset-password'), true);
});

test('resolveRouteRedirect keeps PASSWORD_RECOVERY users locked on /reset-password until finished', () => {
  assert.equal(
    resolveRouteRedirect({ pathname: '/advisor', hasAccess: true, passwordRecoveryActive: true }),
    '/reset-password'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/dashboard', hasAccess: true, passwordRecoveryActive: true }),
    '/reset-password'
  );
  assert.equal(
    resolveRouteRedirect({ pathname: '/reset-password', hasAccess: true, passwordRecoveryActive: true }),
    null
  );
});
