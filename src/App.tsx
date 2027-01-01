import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  Bot,
  Camera,
  Eye,
  EyeOff,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  UserPlus,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AlertItem,
  AnalysisStatus,
  AppDatabase,
  AppPage,
  ChatMessage,
  Farm,
  FarmThresholds,
  ImageQualityMetrics,
  LightState,
  ParsedReadingRow,
  SensorReading,
  StreamSourceKind,
  ThresholdMode,
  UploadedMediaMeta,
  VisionAnalysis,
} from './types';
import { analyzeRealMediaFrames, fetchApiHealth, sendAssistantMessage, sendWhatsAppNotification } from './lib/api';
import { normalizeWhatsAppPhone, shouldDispatchWhatsAppAlert, WhatsAppCooldownTracker } from './lib/whatsapp';
import {
  autoResolveClearedAlerts,
  calculateTHI,
  classifyReadingStatus,
  classifyThiCategory,
  correlateVisionAndSensors,
  evaluateCorrelatedAlerts,
  evaluateEnvironmentalAlerts,
  evaluateVisionAlerts,
  resolveEffectiveThresholds,
  sensorHealthLabel,
} from './lib/rules';
import { buildCanonicalSensorReading } from './lib/domainPhysics';
import { buildSampleDemoBundle, DEMO_FARM_DEFAULTS } from './lib/simulation';
import {
  ANALYSIS_IMAGE_MAX_WIDTH,
  ANALYSIS_IMAGE_QUALITY,
  captureFrameFromVideoElement,
  createCompressedThumbnail,
  DEFAULT_FRAME_MAX_WIDTH,
  formatFileSize,
  formatWebcamError,
  loadAndResizeImageUrl,
  THUMBNAIL_JPEG_QUALITY,
  THUMBNAIL_MAX_WIDTH,
  validateMediaFile,
  waitForVideoReady,
} from './lib/videoFrames';
import {
  createStorageRepository,
  hashPassword,
  loadDatabase,
  resolveStorageBackendMode,
  saveDatabase,
  storageModeLabel,
} from './lib/storage';
import {
  classifySupabaseAuthError,
  getSupabaseClient,
  hasSharedDemoCredentials,
  isSupabaseConfigured,
  signInWithSharedDemoAccount,
  signInWithSupabase,
  signOutFromSupabase,
  signUpWithSupabase,
} from './lib/supabase';
import { isRateLimitError } from './lib/rateLimit';
import { DashboardView } from './components/DashboardView';
import { MonitoringView } from './components/MonitoringView';
import { EnvironmentView } from './components/EnvironmentView';
import { AlertsView } from './components/AlertsView';
import { AssistantView } from './components/AssistantView';
import { SettingsView } from './components/SettingsView';
import { LandingPage } from './components/LandingPage';
import { InteractiveEmeraldSurface } from './components/InteractiveEmeraldSurface';

const NAV_ITEMS: Array<{
  id: AppPage;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'monitoring', label: 'Live CCTV', shortLabel: 'CCTV', icon: Camera },
  { id: 'environment', label: 'Sensor Stream', shortLabel: 'Sensors', icon: Activity },
  { id: 'alerts', label: 'Alerts', shortLabel: 'Alerts', icon: Bell },
  { id: 'assistant', label: 'AI Advisor', shortLabel: 'AI Chat', icon: Bot },
  { id: 'settings', label: 'Farms & Settings', shortLabel: 'Settings', icon: Settings },
];

export default function App() {
  const [db, setDb] = useState<AppDatabase>(() => loadDatabase());
  const [activePage, setActivePage] = useState<AppPage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [geminiConfigured, setGeminiConfigured] = useState(false);
  const [whatsappConfigured, setWhatsappConfigured] = useState(false);
  const whatsappAutoCooldownRef = useRef(new WhatsAppCooldownTracker());

  // Live CCTV station shared state (persists seamlessly across Overview & Live CCTV tabs)
  const [streamSource, setStreamSource] = useState<StreamSourceKind | null>(null);
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [streamLabel, setStreamLabel] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<UploadedMediaMeta | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [monitoringActive, setMonitoringActive] = useState(false);
  const [captureIntervalSec, setCaptureIntervalSec] = useState(15);
  const [secondsToNextCapture, setSecondsToNextCapture] = useState(15);
  const [inspectingFrame, setInspectingFrame] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState<AnalysisStatus>('idle');
  const [rateLimitCooldownSec, setRateLimitCooldownSec] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [imageQualityWarning, setImageQualityWarning] = useState<ImageQualityMetrics | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const inspectingRef = useRef(false);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const streamUrlRef = useRef<string | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const dbRef = useRef(db);
  const activeUserIdForSyncRef = useRef<string | null>(db.activeUserId);
  activeUserIdForSyncRef.current = db.activeUserId;

  // Synchronized CSV / JSON Sensor Replay state
  const [replayRows, setReplayRows] = useState<ParsedReadingRow[]>([]);
  const [replayFileName, setReplayFileName] = useState('');
  const [replayIndex, setReplayIndex] = useState(0);
  const [replayActive, setReplayActive] = useState(false);
  const [replayIntervalSec, setReplayIntervalSec] = useState(5);

  // AI Assistant state
  const [assistantSending, setAssistantSending] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  const assistantAbortRef = useRef<AbortController | null>(null);
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [pendingAssistantPrompt, setPendingAssistantPrompt] = useState<string | null>(null);

  // Deep-link focus state
  const [focusReadingId, setFocusReadingId] = useState<string | null>(null);
  const [focusAnalysisId, setFocusAnalysisId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Onboarding auth state
  const [unauthScreen, setUnauthScreen] = useState<'landing' | 'auth'>('landing');
  const [onboardMode, setOnboardMode] = useState<'signup' | 'login'>('login');
  const [onboardName, setOnboardName] = useState('');
  const [onboardEmail, setOnboardEmail] = useState('');
  const [onboardPassword, setOnboardPassword] = useState('');
  const [showOnboardPassword, setShowOnboardPassword] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);
  const [onboardNotice, setOnboardNotice] = useState<string | null>(null);
  const [onboardSubmitting, setOnboardSubmitting] = useState(false);
  const [onboardRateLimited, setOnboardRateLimited] = useState(false);
  const [hasSupabaseSession, setHasSupabaseSession] = useState(false);
  const supabaseEnabled = useMemo(() => isSupabaseConfigured(), []);
  const storageMode = useMemo(
    () => resolveStorageBackendMode(supabaseEnabled, hasSupabaseSession),
    [supabaseEnabled, hasSupabaseSession]
  );
  const storageRepo = useMemo(
    () => createStorageRepository(supabaseEnabled ? getSupabaseClient() : null, hasSupabaseSession),
    [supabaseEnabled, hasSupabaseSession]
  );

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 4000);
  }, []);

  useEffect(() => {
    dbRef.current = db;
    const id = window.setTimeout(() => {
      saveDatabase(db);
    }, 180);
    return () => window.clearTimeout(id);
  }, [db]);

  useEffect(() => {
    const flush = () => saveDatabase(dbRef.current);
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, []);

  useEffect(() => {
    fetchApiHealth().then((status) => {
      setGeminiConfigured(status.geminiConfigured);
      setWhatsappConfigured(status.whatsappConfigured);
    });
  }, []);

  // Hydrate authenticated Supabase session into local workspace state when configured
  useEffect(() => {
    if (!supabaseEnabled) return;
    const client = getSupabaseClient();
    if (!client) return;

    const hydrateSupabaseUser = (sbUser: {
      id: string;
      email?: string;
      created_at?: string;
      user_metadata?: Record<string, unknown>;
    }) => {
      const meta = sbUser.user_metadata ?? {};
      const fullName =
        String(meta.full_name || meta.name || '').trim() ||
        (sbUser.email ? sbUser.email.split('@')[0] : 'Farm Manager');
      const houseName = String(meta.house_name || '').trim() || `${fullName.split(' ')[0]}'s Poultry House`;
      const houseLocation = String(meta.house_location || '').trim() || DEMO_FARM_DEFAULTS.location;
      const flockType: Farm['flockType'] =
        meta.flock_type === 'Layer' || meta.flock_type === 'Pullet' ? meta.flock_type : 'Broiler';
      const flockSize = Math.max(100, Number(meta.flock_size) || 4000);
      const flockAgeDays = Math.min(56, Math.max(1, Number(meta.flock_age_days) || 14));
      const nowIso = sbUser.created_at || new Date().toISOString();

      setDb((prev) => {
        const exists = prev.users.some((u) => u.id === sbUser.id);
        const userFarmsExisting = prev.farms.filter((f) => f.userId === sbUser.id);
        const nextUsers = exists
          ? prev.users
          : [
              ...prev.users,
              {
                id: sbUser.id,
                name: fullName,
                email: sbUser.email || DEMO_FARM_DEFAULTS.userEmail,
                role: 'Farm Manager',
                passwordHash: 'supabase_auth',
                createdAt: nowIso,
              },
            ];
        const starterFarm: Farm | null =
          userFarmsExisting.length > 0
            ? null
            : {
                id: `farm_${sbUser.id.slice(0, 8)}`,
                userId: sbUser.id,
                name: houseName,
                location: houseLocation,
                flockType,
                flockSize,
                flockAgeDays,
                thresholdMode: 'auto_age_curve',
                lightState: 'lights_on',
                thresholds: {
                  minTempWarningC: flockType === 'Layer' ? 20.0 : 22.0,
                  maxTempWarningC: flockType === 'Layer' ? 27.5 : 29.0,
                  criticalTempC: flockType === 'Layer' ? 31.0 : 32.5,
                  maxHumidityWarningPct: 70,
                  lowActivitySensitivity: 'medium',
                  alertCooldownMinutes: 5,
                  recoveryDeadbandC: 1.0,
                },
                createdAt: nowIso,
              };
        return {
          ...prev,
          users: nextUsers,
          activeUserId: sbUser.id,
          farms: starterFarm ? [...prev.farms, starterFarm] : prev.farms,
          activeFarmByUser: starterFarm
            ? { ...prev.activeFarmByUser, [sbUser.id]: starterFarm.id }
            : prev.activeFarmByUser,
        };
      });
    };

    void client.auth.getSession().then(({ data }) => {
      const hasSession = Boolean(data.session?.user);
      setHasSupabaseSession(hasSession);
      if (data.session?.user) {
        hydrateSupabaseUser(data.session.user);
      }
    });

    const { data: sub } = client.auth.onAuthStateChange((event, session) => {
      const hasSession = Boolean(session?.user);
      setHasSupabaseSession(hasSession);
      if (session?.user && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION')) {
        hydrateSupabaseUser(session.user);
      }
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, [supabaseEnabled]);

  // Load persisted Supabase workspace when authenticated with a real Supabase session
  useEffect(() => {
    if (storageMode !== 'supabase' || !activeUserIdForSyncRef.current) return;
    let cancelled = false;
    const uid = activeUserIdForSyncRef.current;
    void storageRepo.loadUserWorkspace(uid).then((remote) => {
      if (cancelled || !remote) return;
      setDb((prev) => {
        const nextUsers = remote.profile
          ? prev.users.some((u) => u.id === uid)
            ? prev.users.map((u) =>
                u.id === uid
                  ? {
                      ...u,
                      name: remote.profile!.name,
                      email: remote.profile!.email || u.email,
                      role: remote.profile!.role,
                    }
                  : u
              )
            : [
                ...prev.users,
                {
                  id: uid,
                  name: remote.profile.name,
                  email: remote.profile.email,
                  role: remote.profile.role,
                  passwordHash: 'supabase_auth',
                  createdAt: new Date().toISOString(),
                },
              ]
          : prev.users;

        const hasRemoteFarms = remote.farms.length > 0;
        const activeFarmCandidate = prev.activeFarmByUser[uid];
        const nextActiveFarm = hasRemoteFarms
          ? remote.farms.some((f) => f.id === activeFarmCandidate)
            ? activeFarmCandidate
            : remote.farms[0].id
          : activeFarmCandidate;

        return {
          ...prev,
          users: nextUsers,
          ...(hasRemoteFarms
            ? {
                farms: [...prev.farms.filter((f) => f.userId !== uid), ...remote.farms],
                activeFarmByUser: {
                  ...prev.activeFarmByUser,
                  [uid]: nextActiveFarm,
                },
                sensorReadings: [
                  ...prev.sensorReadings.filter((r) => r.userId !== uid),
                  ...remote.sensorReadings,
                ],
                analyses: [
                  ...prev.analyses.filter((a) => a.userId !== uid),
                  ...remote.analyses,
                ],
                alerts: [...prev.alerts.filter((al) => al.userId !== uid), ...remote.alerts],
              }
            : {}),
          conversations: [
            ...prev.conversations.filter((c) => c.userId !== uid),
            ...remote.conversations,
          ],
        };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [storageMode, storageRepo]);

  // Online / Offline resilience listener + auto-flush queued readings on reconnect
  useEffect(() => {
    const handleOnline = () => {
      setIsOffline(false);
      setDb((prev) => {
        const queued = prev.offlineQueue ?? [];
        if (queued.length === 0) return prev;
        showToast(`Back online — synced ${queued.length} queued reading${queued.length === 1 ? '' : 's'}.`);
        return {
          ...prev,
          sensorReadings: [...prev.sensorReadings, ...queued.map((r) => ({ ...r, queuedOffline: false }))],
          offlineQueue: [],
        };
      });
    };
    const handleOffline = () => {
      setIsOffline(true);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [showToast]);

  // Keep latest object URL / webcam stream in refs so cleanup ONLY runs on true app unmount
  useEffect(() => {
    streamUrlRef.current = streamUrl;
  }, [streamUrl]);

  useEffect(() => {
    webcamStreamRef.current = webcamStream;
  }, [webcamStream]);

  useEffect(() => {
    return () => {
      analysisAbortRef.current?.abort();
      assistantAbortRef.current?.abort();
      if (streamUrlRef.current) {
        URL.revokeObjectURL(streamUrlRef.current);
        streamUrlRef.current = null;
      }
      webcamStreamRef.current?.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
    };
  }, []);

  // Active user & strictly scoped data slices
  const activeUser = useMemo(
    () => (db.activeUserId ? db.users.find((u) => u.id === db.activeUserId) ?? null : null),
    [db.users, db.activeUserId]
  );

  const userFarms = useMemo(
    () => (activeUser ? db.farms.filter((f) => f.userId === activeUser.id) : []),
    [db.farms, activeUser]
  );

  const activeFarm = useMemo(() => {
    if (!activeUser) return undefined;
    const selectedId = db.activeFarmByUser[activeUser.id];
    return userFarms.find((f) => f.id === selectedId) ?? userFarms[0];
  }, [userFarms, db.activeFarmByUser, activeUser]);

  const farmReadings = useMemo(
    () =>
      activeUser && activeFarm
        ? db.sensorReadings
            .filter((r) => r.userId === activeUser.id && r.farmId === activeFarm.id)
            .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
        : [],
    [db.sensorReadings, activeUser, activeFarm]
  );

  const farmAnalyses = useMemo(
    () =>
      activeUser && activeFarm
        ? db.analyses
            .filter((a) => a.userId === activeUser.id && a.farmId === activeFarm.id)
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        : [],
    [db.analyses, activeUser, activeFarm]
  );

  const farmAlerts = useMemo(
    () =>
      activeUser && activeFarm
        ? db.alerts
            .filter((al) => al.userId === activeUser.id && al.farmId === activeFarm.id)
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        : [],
    [db.alerts, activeUser, activeFarm]
  );

  const activeAlerts = useMemo(
    () => farmAlerts.filter((a) => a.status === 'active' || a.status === 'acknowledged'),
    [farmAlerts]
  );
  const latestReading = farmReadings[farmReadings.length - 1];
  const latestAnalysis = farmAnalyses[0];
  const effectiveThresholds = useMemo(
    () => (activeFarm ? resolveEffectiveThresholds(activeFarm) : undefined),
    [activeFarm]
  );
  const latestThi = useMemo(() => {
    if (!latestReading || (latestReading.sensorHealth ?? 'ok') !== 'ok') return null;
    if (latestReading.temperature === null || latestReading.humidity === null) return null;
    return latestReading.thi ?? calculateTHI(latestReading.temperature, latestReading.humidity);
  }, [latestReading]);
  const latestThiCategory = useMemo(() => {
    if (latestThi === null || !latestReading || !effectiveThresholds) return null;
    return (
      latestReading.thiCategory ??
      classifyThiCategory(latestThi, latestReading.temperature, effectiveThresholds.minTempWarningC)
    );
  }, [latestThi, latestReading, effectiveThresholds]);

  const correlationInsight = useMemo(
    () =>
      activeFarm
        ? correlateVisionAndSensors(latestAnalysis, latestReading, activeFarm)
        : {
            farmId: '',
            timestamp: new Date().toISOString(),
            title: 'Awaiting Workspace',
            severity: 'normal' as const,
            confidenceLevel: 'low' as const,
            fusionActive: false,
            missingInputs: ['vision', 'sensor'] as Array<'vision' | 'sensor'>,
            cameraSaw:
              'Vision data pending — upload media or enable camera to unlock correlated behavioral + environmental insights.',
            sensorsRead: 'No environmental sensor reading yet.',
            recommendation: 'Sign in to activate live monitoring.',
            nonDiagnosticNote: '',
          },
    [activeFarm, latestAnalysis, latestReading]
  );

  const activeConversation = useMemo(
    () =>
      activeUser && activeFarm
        ? db.conversations.find((c) => c.userId === activeUser.id && c.farmId === activeFarm.id)
        : undefined,
    [db.conversations, activeUser, activeFarm]
  );

  // Bind whichever LiveCameraViewport <video> element is mounted
  const handleBindVideoElement = useCallback((el: HTMLVideoElement | null) => {
    activeVideoRef.current = el;
  }, []);

  const handleStopStream = useCallback(() => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setMonitoringActive(false);
    setCameraError(null);
    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }
    if (streamUrlRef.current) {
      URL.revokeObjectURL(streamUrlRef.current);
      streamUrlRef.current = null;
      setStreamUrl(null);
    }
    setStreamSource(null);
    setStreamLabel('');
    setUploadedMedia(null);
    setImageQualityWarning(null);
  }, []);

  const handleMediaMetadataReady = useCallback((patch: Partial<UploadedMediaMeta>) => {
    setUploadedMedia((prev) => {
      if (!prev) return prev;
      if (
        prev.width === patch.width &&
        prev.height === patch.height &&
        prev.durationSec === patch.durationSec
      ) {
        return prev;
      }
      return { ...prev, ...patch };
    });
  }, []);

  const handleMediaError = useCallback((message: string) => {
    console.error('[AgriWatch Upload/Media]', message);
    setMonitoringActive(false);
    setCameraError(message);
  }, []);

  const handleUploadVideoLoop = useCallback(
    (file: File) => {
      const validation = validateMediaFile(file);
      if (!validation.valid) {
        console.error('[AgriWatch Upload] Validation rejected file:', validation.error);
        setCameraError(validation.error);
        return;
      }

      analysisAbortRef.current?.abort();
      analysisAbortRef.current = null;
      setMonitoringActive(false);
      setCameraError(null);

      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((t) => t.stop());
        webcamStreamRef.current = null;
        setWebcamStream(null);
      }
      if (streamUrlRef.current) {
        URL.revokeObjectURL(streamUrlRef.current);
        streamUrlRef.current = null;
      }

      try {
        const freshUrl = URL.createObjectURL(file);
        streamUrlRef.current = freshUrl;
        setStreamUrl(freshUrl);
        setStreamSource(validation.kind === 'video' ? 'video_loop' : 'image_upload');
        setStreamLabel(file.name.replace(/\.[^.]+$/, ''));
        setUploadedMedia({
          name: file.name,
          sizeBytes: file.size,
          mimeType: validation.normalizedMime,
          kind: validation.kind,
        });
        setSecondsToNextCapture(captureIntervalSec);
        showToast(
          `Loaded "${file.name}" (${formatFileSize(file.size)}) — ${
            validation.kind === 'video'
              ? 'ready for live monitoring or frame inspection.'
              : 'ready to analyze.'
          }`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to read the selected file.';
        console.error('[AgriWatch Upload] Failed creating object URL:', err);
        setCameraError(`Failed to load "${file.name}": ${msg}`);
      }
    },
    [captureIntervalSec, showToast]
  );

  const handleStartWebcam = useCallback(async () => {
    analysisAbortRef.current?.abort();
    analysisAbortRef.current = null;
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Webcam access is not supported in this browser. Upload a video or image instead.'
      );
      return;
    }

    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((t) => t.stop());
      webcamStreamRef.current = null;
      setWebcamStream(null);
    }

    try {
      let media: MediaStream;
      try {
        media = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch (constraintErr) {
        const name =
          constraintErr && typeof constraintErr === 'object' && 'name' in constraintErr
            ? String((constraintErr as { name: unknown }).name)
            : '';
        if (name === 'OverconstrainedError') {
          media = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw constraintErr;
        }
      }

      if (streamUrlRef.current) {
        URL.revokeObjectURL(streamUrlRef.current);
        streamUrlRef.current = null;
        setStreamUrl(null);
      }
      webcamStreamRef.current = media;
      setUploadedMedia(null);
      setWebcamStream(media);
      setStreamSource('webcam');
      setStreamLabel('Live Device Webcam');
      setSecondsToNextCapture(captureIntervalSec);
      showToast('CAM-01 connected to live webcam.');
    } catch (err) {
      const formatted = formatWebcamError(err);
      if (formatted.isExpectedRejection) {
        console.warn('[AgriWatch Media] Webcam unavailable:', err instanceof Error ? err.message : err);
      } else {
        console.error('[AgriWatch Media] Unexpected webcam error:', err);
      }
      setCameraError(formatted.message);
    }
  }, [captureIntervalSec, showToast]);

  // Client-side 429 cooldown circuit breaker countdown
  useEffect(() => {
    if (rateLimitCooldownSec <= 0) return;
    const id = window.setInterval(() => {
      setRateLimitCooldownSec((prev) => {
        if (prev <= 1) {
          setAnalysisStatus((curr) => (curr === 'rate_limited' ? 'idle' : curr));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [rateLimitCooldownSec]);

  const inspectLiveFrame = useCallback(
    async (mode: 'live_cctv_snapshot' | 'manual_inspect' = 'manual_inspect') => {
      if (!activeFarm || !activeUser || inspectingRef.current) return;
      if (rateLimitCooldownSec > 0) {
        setAnalysisStatus('rate_limited');
        return;
      }

      const abortController = new AbortController();
      analysisAbortRef.current?.abort();
      analysisAbortRef.current = abortController;
      inspectingRef.current = true;
      setInspectingFrame(true);
      setAnalysisStatus('extracting');
      setCameraError(null);

      try {
        const tsLabel = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });

        let frame;
        let mediaType: 'image' | 'video_frame' = 'video_frame';
        let label = `CAM-01 ${mode === 'live_cctv_snapshot' ? 'Auto' : 'Inspect'} (${tsLabel})`;

        if (streamSource === 'image_upload' && streamUrlRef.current) {
          mediaType = 'image';
          label = uploadedMedia?.name
            ? `Image: ${uploadedMedia.name}`
            : `CAM-01 Image (${tsLabel})`;
          frame = await loadAndResizeImageUrl(
            streamUrlRef.current,
            ANALYSIS_IMAGE_MAX_WIDTH,
            label,
            ANALYSIS_IMAGE_QUALITY
          );
        } else {
          const videoEl = activeVideoRef.current;
          if (!videoEl) {
            throw new Error('Camera feed is not mounted. Upload a video/image or start webcam first.');
          }
          if (videoEl.readyState < 2 || videoEl.videoWidth === 0) {
            await waitForVideoReady(videoEl, 10000);
          }
          const isManualInspect = mode === 'manual_inspect';
          frame = captureFrameFromVideoElement(
            videoEl,
            isManualInspect ? ANALYSIS_IMAGE_MAX_WIDTH : DEFAULT_FRAME_MAX_WIDTH,
            `CAM-01 · ${tsLabel}`,
            isManualInspect ? ANALYSIS_IMAGE_QUALITY : undefined
          );
        }

        if (abortController.signal.aborted) {
          return;
        }

        // Surface Stage-1 brightness/blur check warning without blocking analysis
        setImageQualityWarning(frame.imageQuality?.warning ? frame.imageQuality : null);

        setAnalysisStatus('analyzing');
        const payload = await analyzeRealMediaFrames({
          extractedFrames: [frame],
          label,
          mediaType,
          captureMode: streamSource === 'image_upload' ? 'uploaded_media' : mode,
          cameraId: 'CAM-01',
          farm: activeFarm,
          signal: abortController.signal,
        });

        if (abortController.signal.aborted) {
          return;
        }

        // Compress stored thumbnail to max 480px width / 0.6 JPEG quality to prevent localStorage quota crashes
        const compactThumbnail = await createCompressedThumbnail(
          payload.imageSrc,
          THUMBNAIL_MAX_WIDTH,
          THUMBNAIL_JPEG_QUALITY
        );

        if (abortController.signal.aborted) {
          return;
        }

        const saved: VisionAnalysis = {
          ...payload,
          analysisStatus: 'success',
          imageSrc: compactThumbnail,
          frames: payload.frames?.map((f) => ({ ...f, imageSrc: '' })),
          id: `va_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          farmId: activeFarm.id,
          userId: activeUser.id,
          timestamp: new Date().toISOString(),
        };

        setAnalysisStatus('success');
        setDb((prev) => {
          const newAlerts = evaluateVisionAlerts(saved, activeFarm, prev.alerts, latestReading);
          if (newAlerts.length > 0) {
            showToast(`${newAlerts[0].title} (${newAlerts[0].confidenceLevel ?? 'sensor-fusion'})`);
          } else if (saved.no_poultry_in_frame) {
            showToast('CAM-01 inspected: No poultry detected in frame.');
          } else {
            showToast(
              `CAM-01 inspected: ${saved.total_detected_chickens} AI-est. birds · ${saved.activity_level} activity`
            );
          }
          return {
            ...prev,
            analyses: [saved, ...prev.analyses.slice(0, 24)],
            alerts: [...newAlerts, ...prev.alerts],
          };
        });
      } catch (err) {
        if (
          abortController.signal.aborted ||
          (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ABORTED')
        ) {
          setAnalysisStatus('idle');
          return;
        }
        // Strict rule: NEVER treat a failed API call as 0 chickens, save to history, update KPIs, or trigger alerts.
        const msg = err instanceof Error ? err.message : 'Frame inspection failed.';
        if (isRateLimitError(err)) {
          setMonitoringActive(false);
          setAnalysisStatus('rate_limited');
          setRateLimitCooldownSec(60);
          setCameraError(
            msg ||
              'Analysis unavailable — the AI service has reached its request limit (429). Previous valid results are preserved. Please wait before retrying.'
          );
          console.warn('[AgriWatch Upload/Inspect] Rate limited; continuous monitoring paused:', msg);
        } else {
          setAnalysisStatus('error');
          setCameraError(msg);
          console.error('[AgriWatch Upload/Inspect] Error:', err);
        }
      } finally {
        if (analysisAbortRef.current === abortController) {
          analysisAbortRef.current = null;
          inspectingRef.current = false;
          setInspectingFrame(false);
        }
        setSecondsToNextCapture(captureIntervalSec);
      }
    },
    [
      activeFarm,
      activeUser,
      rateLimitCooldownSec,
      streamSource,
      uploadedMedia?.name,
      latestReading,
      captureIntervalSec,
      showToast,
    ]
  );

  // Continuous auto-capture countdown loop (waits cleanly until previous request finishes)
  useEffect(() => {
    if (!monitoringActive || !streamSource) return;
    const id = window.setInterval(() => {
      if (inspectingRef.current) return;
      setSecondsToNextCapture((prev) => {
        if (prev <= 1) {
          void inspectLiveFrame('live_cctv_snapshot');
          return captureIntervalSec;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [monitoringActive, streamSource, captureIntervalSec, inspectLiveFrame]);

  const handleToggleMonitoring = () => {
    if (!streamSource) return;
    setMonitoringActive((prev) => {
      const next = !prev;
      if (next) {
        setSecondsToNextCapture(captureIntervalSec);
        showToast(`Continuous CAM-01 monitoring started (every ${captureIntervalSec}s).`);
      } else {
        showToast('Continuous CAM-01 monitoring paused.');
      }
      return next;
    });
  };

  const handleDeleteAnalysis = useCallback(
    (analysisId: string) => {
      if (!activeUser || !activeFarm) return;
      setDb((prev) => ({
        ...prev,
        analyses: prev.analyses.filter(
          (a) => !(a.id === analysisId && a.userId === activeUser.id && a.farmId === activeFarm.id)
        ),
        alerts: prev.alerts.filter(
          (al) =>
            !(
              al.sourceAnalysisId === analysisId &&
              al.userId === activeUser.id &&
              al.farmId === activeFarm.id
            )
        ),
      }));
      if (focusAnalysisId === analysisId) setFocusAnalysisId(null);
      showToast('Snapshot and linked alerts removed.');
    },
    [activeUser, activeFarm, focusAnalysisId, showToast]
  );

  const handleVerifyAnalysisCount = useCallback(
    (
      analysisId: string,
      payload: { manualVerifiedCount?: number; note: string; flagged: boolean }
    ) => {
      if (!activeUser || !activeFarm) return;
      setDb((prev) => ({
        ...prev,
        analyses: prev.analyses.map((a) =>
          a.id === analysisId && a.userId === activeUser.id && a.farmId === activeFarm.id
            ? {
                ...a,
                manualVerifiedCount: payload.manualVerifiedCount,
                manualVerificationNote: payload.note || undefined,
                manualFlagged: payload.flagged,
                manualVerifiedAt: new Date().toISOString(),
              }
            : a
        ),
      }));
      showToast(
        payload.flagged
          ? 'Count flagged for review and saved.'
          : 'Manual verification saved.'
      );
    },
    [activeUser, activeFarm, showToast]
  );

  const handleAddManualReading = useCallback(
    (input: {
      temperature: number | null;
      humidity: number | null;
      nh3Ppm?: number | null;
      lightState?: LightState;
      timestamp: string;
      note?: string;
      source?: SensorReading['source'];
    }) => {
      if (!activeFarm || !activeUser) return;

      setDb((prev) => {
        const priorFarmReadings = prev.sensorReadings
          .filter((r) => r.userId === activeUser.id && r.farmId === activeFarm.id)
          .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

        const reading = buildCanonicalSensorReading({
          id: `sr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          farm: activeFarm,
          userId: activeUser.id,
          temperature: input.temperature,
          humidity: input.humidity,
          nh3Ppm: input.nh3Ppm,
          lightState: input.lightState,
          source: input.source ?? 'manual_entry',
          timestamp: input.timestamp,
          note: input.note?.trim() || undefined,
          queuedOffline: isOffline,
          recentReadings: priorFarmReadings,
        });

        const reconciledAlerts = autoResolveClearedAlerts(reading, activeFarm, prev.alerts);
        const newAlerts = evaluateCorrelatedAlerts(latestAnalysis, reading, activeFarm, reconciledAlerts);
        if (storageMode === 'supabase' && !isOffline) {
          void storageRepo.syncReading(reading);
          newAlerts.forEach((al) => {
            void storageRepo.syncAlert(al);
          });
        }
        // Non-blocking background WhatsApp auto-dispatch (honors per-house settings + cooldown)
        if (activeFarm.whatsappEnabled && activeFarm.whatsappNumber && newAlerts.length > 0) {
          const phoneCheck = normalizeWhatsAppPhone(activeFarm.whatsappNumber);
          if (phoneCheck.ok) {
            const minSev = activeFarm.whatsappMinSeverity === 'Warning' ? 'Warning' : 'Critical';
            for (const al of newAlerts) {
              if (
                al.status === 'active' &&
                shouldDispatchWhatsAppAlert(al.severity, minSev) &&
                whatsappAutoCooldownRef.current.canSend(activeFarm.id, al.title)
              ) {
                whatsappAutoCooldownRef.current.recordSend(activeFarm.id, al.title);
                void sendWhatsAppNotification({
                  house_id: activeFarm.id,
                  to_phone: phoneCheck.e164,
                  house_name: activeFarm.name,
                  severity: al.severity === 'critical' ? 'Critical' : 'Warning',
                  alert_type: al.title,
                  summary: `${al.triggerValue}${al.sensorsRead ? ` · ${al.sensorsRead}` : ''}`,
                  recommendation: al.combinedRecommendation ?? al.message,
                  mode: 'text',
                })
                  .then((res) => {
                    if (res.delivered) {
                      showToast(`WhatsApp alert sent for "${al.title}".`);
                    } else if (res.dry_run) {
                      showToast(`WhatsApp dry-run logged for "${al.title}" (SIMULATED).`);
                    }
                  })
                  .catch((err) => {
                    console.warn('[AgriWatch WhatsApp] Auto-dispatch skipped:', err);
                  });
              }
            }
          }
        }
        if (reading.sensorHealth && reading.sensorHealth !== 'ok') {
          showToast(`${sensorHealthLabel(reading.sensorHealth)} — environmental alerts suppressed`);
        } else if (newAlerts.length > 0) {
          showToast(
            `${reading.temperature?.toFixed(1) ?? '—'}°C / ${reading.humidity?.toFixed(0) ?? '—'}% → ${newAlerts[0].title}`
          );
        } else {
          showToast(
            `Applied reading: ${reading.temperature?.toFixed(1) ?? '—'}°C / ${reading.humidity?.toFixed(0) ?? '—'}% RH${
              isOffline ? ' (saved offline)' : ''
            }`
          );
        }
        return {
          ...prev,
          sensorReadings: [...prev.sensorReadings, reading],
          offlineQueue: isOffline ? [...(prev.offlineQueue ?? []), reading] : prev.offlineQueue ?? [],
          alerts: [...newAlerts, ...reconciledAlerts],
        };
      });
    },
    [activeFarm, activeUser, latestAnalysis, isOffline, showToast, storageMode, storageRepo]
  );

  const handleInjectFault = useCallback(
    (kind: 'nan_invalid' | 'frozen') => {
      if (!activeFarm || !activeUser) return;
      if (kind === 'nan_invalid') {
        handleAddManualReading({
          temperature: Number.NaN,
          humidity: -10,
          timestamp: new Date().toISOString(),
          source: 'simulation',
          note: 'Presenter fault test: NaN / -10% RH (Simulated)',
        });
        return;
      }

      // Simulate Frozen Sensor: emit 5 identical readings to trigger frozen_flatline detection
      const frozenTemp = 27.4;
      const frozenRh = 58.0;
      const baseMs = Date.now();
      setDb((prev) => {
        const rollingReadings = prev.sensorReadings
          .filter((r) => r.userId === activeUser.id && r.farmId === activeFarm.id)
          .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        const emitted: SensorReading[] = [];
        let rollingAlerts = prev.alerts;
        for (let i = 0; i < 5; i += 1) {
          const ts = new Date(baseMs + i * 1000).toISOString();
          const reading = buildCanonicalSensorReading({
            id: `sr_${baseMs}_frz_${i}_${Math.random().toString(36).slice(2, 4)}`,
            farm: activeFarm,
            userId: activeUser.id,
            temperature: frozenTemp,
            humidity: frozenRh,
            source: 'simulation',
            timestamp: ts,
            note: `Frozen sensor simulation ${i + 1}/5 (Simulated)`,
            recentReadings: [...rollingReadings, ...emitted],
          });
          emitted.push(reading);
          rollingAlerts = autoResolveClearedAlerts(reading, activeFarm, rollingAlerts);
          const triggered = evaluateCorrelatedAlerts(latestAnalysis, reading, activeFarm, rollingAlerts);
          if (triggered.length > 0) rollingAlerts = [...triggered, ...rollingAlerts];
        }
        showToast('Simulated 5 identical readings — Sensor Fault (Frozen Flatline) flagged.');
        return {
          ...prev,
          sensorReadings: [...prev.sensorReadings, ...emitted],
          alerts: rollingAlerts,
        };
      });
    },
    [activeFarm, activeUser, latestAnalysis, handleAddManualReading, showToast]
  );

  const handleImportReadings = useCallback(
    (rows: ParsedReadingRow[], source: 'csv_import' | 'json_import') => {
      if (!activeFarm || !activeUser || rows.length === 0) return;

      const base = Date.now();
      setDb((prev) => {
        const priorReadings = prev.sensorReadings
          .filter((r) => r.userId === activeUser.id && r.farmId === activeFarm.id)
          .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        const imported: SensorReading[] = [];
        let rollingAlerts = prev.alerts;
        const createdAlerts: AlertItem[] = [];
        rows.forEach((row, idx) => {
          const r = buildCanonicalSensorReading({
            id: `sr_${base}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
            farm: activeFarm,
            userId: activeUser.id,
            temperature: row.temperature,
            humidity: row.humidity,
            source,
            timestamp: row.timestamp,
            recentReadings: [...priorReadings, ...imported],
          });
          imported.push(r);
          rollingAlerts = autoResolveClearedAlerts(r, activeFarm, rollingAlerts);
          const triggered = evaluateEnvironmentalAlerts(r, activeFarm, rollingAlerts, latestAnalysis);
          if (triggered.length > 0) {
            createdAlerts.push(...triggered);
            rollingAlerts = [...triggered, ...rollingAlerts];
          }
        });
        showToast(
          `Imported ${imported.length} reading${imported.length === 1 ? '' : 's'}${
            createdAlerts.length > 0 ? ` · ${createdAlerts.length} alert${createdAlerts.length === 1 ? '' : 's'} triggered` : ''
          }.`
        );
        return {
          ...prev,
          sensorReadings: [...prev.sensorReadings, ...imported],
          alerts: rollingAlerts,
        };
      });
    },
    [activeFarm, activeUser, latestAnalysis, showToast]
  );

  // Sensor Replay stepping
  const handleStepReplay = useCallback(() => {
    if (replayIndex >= replayRows.length) {
      setReplayActive(false);
      return;
    }
    const row = replayRows[replayIndex];
    handleAddManualReading({
      temperature: row.temperature,
      humidity: row.humidity,
      timestamp: row.timestamp,
      source: 'replay_stream',
      note: `Replay ${replayIndex + 1}/${replayRows.length} (${replayFileName})`,
    });
    const nextIdx = replayIndex + 1;
    setReplayIndex(nextIdx);
    if (nextIdx >= replayRows.length) {
      setReplayActive(false);
      showToast('Sensor replay finished.');
    }
  }, [replayIndex, replayRows, replayFileName, handleAddManualReading, showToast]);

  useEffect(() => {
    if (!replayActive) return;
    if (replayIndex >= replayRows.length) {
      setReplayActive(false);
      return;
    }
    const id = window.setInterval(() => {
      handleStepReplay();
    }, replayIntervalSec * 1000);
    return () => window.clearInterval(id);
  }, [replayActive, replayIndex, replayRows.length, replayIntervalSec, handleStepReplay]);

  const handleLoadReplayRows = (rows: ParsedReadingRow[], fileName: string) => {
    setReplayRows(rows);
    setReplayFileName(fileName);
    setReplayIndex(0);
    setReplayActive(false);
    showToast(`Loaded ${rows.length} rows into synced Sensor Replay.`);
  };

  const handleDeleteReading = useCallback(
    (readingId: string) => {
      setDb((prev) => ({
        ...prev,
        sensorReadings: prev.sensorReadings.filter((r) => r.id !== readingId),
        alerts: prev.alerts.filter((al) => al.sourceReadingId !== readingId),
      }));
      if (focusReadingId === readingId) setFocusReadingId(null);
      showToast('Sensor reading removed.');
    },
    [focusReadingId, showToast]
  );

  const handleClearReadings = useCallback(() => {
    if (!activeFarm || !activeUser) return;
    setDb((prev) => {
      const removedIds = new Set(
        prev.sensorReadings
          .filter((r) => r.userId === activeUser.id && r.farmId === activeFarm.id)
          .map((r) => r.id)
      );
      return {
        ...prev,
        sensorReadings: prev.sensorReadings.filter(
          (r) => !(r.userId === activeUser.id && r.farmId === activeFarm.id)
        ),
        alerts: prev.alerts.filter(
          (al) => !(al.sourceReadingId && removedIds.has(al.sourceReadingId))
        ),
      };
    });
    setFocusReadingId(null);
    showToast(`Cleared all environmental readings for ${activeFarm.name}.`);
  }, [activeFarm, activeUser, showToast]);

  const handleAcknowledgeAlert = (alertId: string) => {
    setDb((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) =>
        a.id === alertId
          ? {
              ...a,
              status: 'acknowledged',
              acknowledgedAt: new Date().toISOString(),
            }
          : a
      ),
    }));
    showToast('Alert acknowledged — awaiting resolution.');
  };

  const handleResolveAlert = (alertId: string, note: string) => {
    setDb((prev) => ({
      ...prev,
      alerts: prev.alerts.map((a) =>
        a.id === alertId
          ? {
              ...a,
              status: 'resolved',
              resolvedAt: new Date().toISOString(),
              resolutionNote: note || 'Inspected and resolved by operator.',
            }
          : a
      ),
    }));
    showToast('Alert marked as resolved.');
  };

  const handleInspectSourceReading = (readingId: string) => {
    setFocusReadingId(readingId);
    setActivePage('environment');
  };

  const handleInspectSourceAnalysis = (analysisId: string) => {
    setFocusAnalysisId(analysisId);
    setActivePage('monitoring');
  };

  const dispatchAssistantRequest = useCallback(
    async (thread: ChatMessage[], retryPromptText: string) => {
      if (!activeFarm || !activeUser) return;
      const cleanThread = thread.filter((m) => !m.error);
      assistantAbortRef.current?.abort();
      const abortController = new AbortController();
      assistantAbortRef.current = abortController;
      const streamMsgId = `msg_a_${Date.now()}`;
      let insertedStreamBubble = false;

      setAssistantSending(true);
      setStreamingMessageId(null);
      setAssistantError(null);

      try {
        const response = await sendAssistantMessage({
          messages: cleanThread,
          farm: activeFarm,
          recentReadings: farmReadings,
          analysesHistory: farmAnalyses,
          correlationInsight,
          activeAlerts,
          signal: abortController.signal,
          onChunk: (accumulated) => {
            if (abortController.signal.aborted) return;
            const timestamp = new Date().toISOString();
            if (!insertedStreamBubble) {
              insertedStreamBubble = true;
              setStreamingMessageId(streamMsgId);
              const streamingMsg: ChatMessage = {
                id: streamMsgId,
                role: 'assistant',
                content: accumulated,
                source: 'gemini_live',
                timestamp,
              };
              setDb((prev) => ({
                ...prev,
                conversations: prev.conversations.map((c) =>
                  c.userId === activeUser.id && c.farmId === activeFarm.id
                    ? {
                        ...c,
                        messages: [...c.messages.filter((m) => !m.error && m.id !== streamMsgId), streamingMsg],
                        updatedAt: timestamp,
                      }
                    : c
                ),
              }));
            } else {
              setDb((prev) => ({
                ...prev,
                conversations: prev.conversations.map((c) =>
                  c.userId === activeUser.id && c.farmId === activeFarm.id
                    ? {
                        ...c,
                        messages: c.messages.map((m) =>
                          m.id === streamMsgId ? { ...m, content: accumulated } : m
                        ),
                        updatedAt: timestamp,
                      }
                    : c
                ),
              }));
            }
          },
        });

        if (abortController.signal.aborted) return;

        const assistantMsg: ChatMessage = {
          id: streamMsgId,
          role: 'assistant',
          content: response.reply,
          source: response.source,
          ...(response.safetyRefusal ? { safetyRefusal: true } : {}),
          ...(response.citations && response.citations.length > 0
            ? { citations: response.citations }
            : {}),
          timestamp: new Date().toISOString(),
        };

        setDb((prev) => ({
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.userId === activeUser.id && c.farmId === activeFarm.id
              ? {
                  ...c,
                  messages: [
                    ...c.messages.filter((m) => !m.error && m.id !== streamMsgId),
                    assistantMsg,
                  ],
                  updatedAt: assistantMsg.timestamp,
                }
              : c
          ),
        }));
        if (storageMode === 'supabase') {
          void storageRepo
            .ensureChatThread({
              houseId: activeFarm.id,
              userId: activeUser.id,
              title: retryPromptText.slice(0, 48),
            })
            .then((threadId) => {
              if (threadId) {
                return storageRepo.syncChatMessage(threadId, activeUser.id, assistantMsg);
              }
            });
        }
        setLastFailedPrompt(null);
      } catch (err) {
        if (
          abortController.signal.aborted ||
          (err && typeof err === 'object' && 'code' in err && (err as { code?: unknown }).code === 'ABORTED')
        ) {
          return;
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to reach AI Advisor endpoint. Please tap Retry.';
        console.error('[AgriWatch Advisor] Request failed:', message, err);
        setAssistantError(message);
        setLastFailedPrompt(retryPromptText);

        const errorMsg: ChatMessage = {
          id: `msg_err_${Date.now()}`,
          role: 'assistant',
          content: message,
          error: message,
          timestamp: new Date().toISOString(),
        };

        setDb((prev) => ({
          ...prev,
          conversations: prev.conversations.map((c) =>
            c.userId === activeUser.id && c.farmId === activeFarm.id
              ? {
                  ...c,
                  messages: [
                    ...c.messages.filter((m) => !m.error && m.id !== streamMsgId),
                    errorMsg,
                  ],
                  updatedAt: errorMsg.timestamp,
                }
              : c
          ),
        }));
      } finally {
        if (assistantAbortRef.current === abortController) {
          assistantAbortRef.current = null;
          setStreamingMessageId(null);
          setAssistantSending(false);
        }
      }
    },
    [activeFarm, activeUser, farmReadings, farmAnalyses, correlationInsight, activeAlerts, storageMode, storageRepo]
  );

  const handleSendAssistantMessage = useCallback(
    async (content: string) => {
      if (!activeFarm || !activeUser || assistantSending) return;
      const trimmed = content.trim();
      if (!trimmed) return;
      const userMsg: ChatMessage = {
        id: `msg_u_${Date.now()}`,
        role: 'user',
        content: trimmed,
        timestamp: new Date().toISOString(),
      };
      const prevMessages = (activeConversation?.messages ?? []).filter((m) => !m.error);
      const updatedThread = [...prevMessages, userMsg];

      setDb((prev) => {
        const existingConv = prev.conversations.find(
          (c) => c.userId === activeUser.id && c.farmId === activeFarm.id
        );
        if (existingConv) {
          return {
            ...prev,
            conversations: prev.conversations.map((c) =>
              c.id === existingConv.id
                ? { ...c, messages: updatedThread, updatedAt: userMsg.timestamp }
                : c
            ),
          };
        }
        return {
          ...prev,
          conversations: [
            {
              id: `conv_${Date.now()}`,
              userId: activeUser.id,
              farmId: activeFarm.id,
              title: trimmed.slice(0, 48),
              messages: updatedThread,
              updatedAt: userMsg.timestamp,
            },
            ...prev.conversations,
          ],
        };
      });

      if (storageMode === 'supabase') {
        void storageRepo
          .ensureChatThread({
            houseId: activeFarm.id,
            userId: activeUser.id,
            title: trimmed.slice(0, 48),
          })
          .then((threadId) => {
            if (threadId) {
              return storageRepo.syncChatMessage(threadId, activeUser.id, userMsg);
            }
          });
      }

      await dispatchAssistantRequest(updatedThread, trimmed);
    },
    [activeFarm, activeUser, activeConversation?.messages, assistantSending, dispatchAssistantRequest, storageMode, storageRepo]
  );

  const handleRetryLastMessage = useCallback(async () => {
    if (!activeConversation || assistantSending) return;
    const cleanThread = activeConversation.messages.filter((m) => !m.error);
    if (cleanThread.length === 0) return;
    const lastUserText =
      lastFailedPrompt ||
      [...cleanThread].reverse().find((m) => m.role === 'user')?.content ||
      '';
    if (!lastUserText) return;

    // Remove error bubble immediately before re-sending so "Thinking..." appears cleanly
    setDb((prev) => ({
      ...prev,
      conversations: prev.conversations.map((c) =>
        c.id === activeConversation.id
          ? { ...c, messages: cleanThread }
          : c
      ),
    }));
    await dispatchAssistantRequest(cleanThread, lastUserText);
  }, [lastFailedPrompt, activeConversation, assistantSending, dispatchAssistantRequest]);

  const handleExplainAlertWithAI = (alert: AlertItem) => {
    if (!activeFarm) return;
    setActivePage('assistant');
    const prompt = `Explain why the "${alert.title}" alert fired in ${activeFarm.name}. Camera saw: "${alert.cameraSaw ?? 'n/a'}". Sensors read: "${alert.sensorsRead ?? 'n/a'}". What should I inspect physically and when should I contact a vet?`;
    setPendingAssistantPrompt(prompt);
  };

  const handleClearChat = () => {
    if (!activeFarm || !activeUser) return;
    setDb((prev) => ({
      ...prev,
      conversations: prev.conversations.filter(
        (c) => !(c.userId === activeUser.id && c.farmId === activeFarm.id)
      ),
    }));
    setAssistantError(null);
    setLastFailedPrompt(null);
  };

  const handleSwitchFarm = (farmId: string) => {
    if (!activeUser) return;
    setDb((prev) => ({
      ...prev,
      activeFarmByUser: { ...prev.activeFarmByUser, [activeUser.id]: farmId },
    }));
    setFocusReadingId(null);
    setFocusAnalysisId(null);
    setAssistantError(null);
    setLastFailedPrompt(null);
  };

  const handleCreateFarm = (input: {
    name: string;
    location: string;
    flockType: Farm['flockType'];
    flockSize: number;
    flockAgeDays: number;
  }) => {
    if (!activeUser) return;
    const newFarm: Farm = {
      id: `farm_${Date.now()}`,
      userId: activeUser.id,
      name: input.name,
      location: input.location,
      flockType: input.flockType,
      flockSize: input.flockSize,
      flockAgeDays: Math.min(56, Math.max(1, input.flockAgeDays)),
      thresholdMode: 'auto_age_curve',
      lightState: 'lights_on',
      thresholds: {
        minTempWarningC: input.flockType === 'Layer' ? 20.0 : 22.0,
        maxTempWarningC: input.flockType === 'Layer' ? 27.5 : 29.0,
        criticalTempC: input.flockType === 'Layer' ? 31.0 : 32.5,
        maxHumidityWarningPct: 70,
        lowActivitySensitivity: 'medium',
        alertCooldownMinutes: 5,
        recoveryDeadbandC: 1.0,
      },
      createdAt: new Date().toISOString(),
    };
    setDb((prev) => ({
      ...prev,
      farms: [...prev.farms, newFarm],
      activeFarmByUser: { ...prev.activeFarmByUser, [activeUser.id]: newFarm.id },
    }));
    showToast(`Created ${newFarm.name}.`);
  };

  const handleUpdateFarm = (
    farmId: string,
    patch: Partial<
      Pick<
        Farm,
        | 'name'
        | 'location'
        | 'flockType'
        | 'flockSize'
        | 'flockAgeDays'
        | 'thresholdMode'
        | 'lightState'
        | 'whatsappEnabled'
        | 'whatsappNumber'
        | 'whatsappMinSeverity'
      >
    >
  ) => {
    const safePatch = {
      ...patch,
      ...(typeof patch.flockAgeDays === 'number'
        ? { flockAgeDays: Math.min(56, Math.max(1, Math.round(patch.flockAgeDays))) }
        : {}),
    };
    setDb((prev) => {
      const nextFarms = prev.farms.map((f) => (f.id === farmId ? { ...f, ...safePatch } : f));
      const updatedFarm = nextFarms.find((f) => f.id === farmId);
      if (!updatedFarm) return { ...prev, farms: nextFarms };
      if (storageMode === 'supabase' && !isOffline) {
        void storageRepo.syncHouse(updatedFarm);
      }
      const eff = resolveEffectiveThresholds(updatedFarm);
      const nextReadings = prev.sensorReadings.map((r) =>
        r.farmId === farmId && r.userId === updatedFarm.userId
          ? {
              ...r,
              status: classifyReadingStatus(r.temperature, r.humidity, eff, r.sensorHealth),
            }
          : r
      );
      const farmReadingsSorted = nextReadings
        .filter((r) => r.farmId === farmId && r.userId === updatedFarm.userId)
        .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      const latestR = farmReadingsSorted[farmReadingsSorted.length - 1];
      let nextAlerts = latestR ? autoResolveClearedAlerts(latestR, updatedFarm, prev.alerts) : prev.alerts;
      if (latestR && (safePatch.flockAgeDays !== undefined || safePatch.thresholdMode !== undefined)) {
        const triggered = evaluateCorrelatedAlerts(latestAnalysis, latestR, updatedFarm, nextAlerts);
        if (triggered.length > 0) nextAlerts = [...triggered, ...nextAlerts];
      }
      return {
        ...prev,
        farms: nextFarms,
        sensorReadings: nextReadings,
        alerts: nextAlerts,
      };
    });
  };

  const handleDeleteFarm = (farmId: string) => {
    if (!activeUser) return;
    setDb((prev) => {
      const remaining = prev.farms.filter((f) => f.id !== farmId);
      const userRemaining = remaining.filter((f) => f.userId === activeUser.id);
      if (userRemaining.length === 0) return prev;
      return {
        ...prev,
        farms: remaining,
        activeFarmByUser: { ...prev.activeFarmByUser, [activeUser.id]: userRemaining[0].id },
        sensorReadings: prev.sensorReadings.filter((r) => r.farmId !== farmId),
        analyses: prev.analyses.filter((a) => a.farmId !== farmId),
        alerts: prev.alerts.filter((a) => a.farmId !== farmId),
        conversations: prev.conversations.filter((c) => c.farmId !== farmId),
      };
    });
    showToast('Poultry house removed.');
  };

  const handleUpdateThresholds = (farmId: string, thresholds: FarmThresholds) => {
    if (!activeUser) return;
    setDb((prev) => {
      const nextFarms = prev.farms.map((f) =>
        f.id === farmId && f.userId === activeUser.id ? { ...f, thresholds } : f
      );
      const updatedFarm = nextFarms.find((f) => f.id === farmId);
      const eff = updatedFarm ? resolveEffectiveThresholds(updatedFarm) : thresholds;
      return {
        ...prev,
        farms: nextFarms,
        sensorReadings: prev.sensorReadings.map((r) =>
          r.farmId === farmId && r.userId === activeUser.id
            ? { ...r, status: classifyReadingStatus(r.temperature, r.humidity, eff, r.sensorHealth) }
            : r
        ),
      };
    });
  };

  const handleResetFarmData = (farmId: string) => {
    if (!activeUser) return;
    setDb((prev) => ({
      ...prev,
      sensorReadings: prev.sensorReadings.filter(
        (r) => !(r.userId === activeUser.id && r.farmId === farmId)
      ),
      analyses: prev.analyses.filter(
        (a) => !(a.userId === activeUser.id && a.farmId === farmId)
      ),
      alerts: prev.alerts.filter(
        (al) => !(al.userId === activeUser.id && al.farmId === farmId)
      ),
      conversations: prev.conversations.filter(
        (c) => !(c.userId === activeUser.id && c.farmId === farmId)
      ),
    }));
    setFocusReadingId(null);
    setFocusAnalysisId(null);
    setAnalysisStatus('idle');
    setCameraError(null);
    setAssistantError(null);
    setLastFailedPrompt(null);
    showToast('Cleared all snapshots, readings, alerts, and threads for this house.');
  };

  const createAccountAndFarm = (params: {
    name: string;
    email: string;
    password: string;
    farmName?: string;
    location?: string;
    flockType?: Farm['flockType'];
    flockSize?: number;
    flockAgeDays?: number;
  }): string | null => {
    if (!params.name || !params.email || params.password.length < 6) {
      return 'Provide your full name, a valid email, and a password (min. 6 characters).';
    }
    const normalized = params.email.toLowerCase();
    if (db.users.some((u) => u.email.toLowerCase() === normalized)) {
      return 'An account with this email already exists.';
    }
    const userId = `user_${Date.now()}`;
    const flockType = params.flockType ?? 'Broiler';
    const starterFarm: Farm = {
      id: `farm_${Date.now()}`,
      userId,
      name: params.farmName?.trim() || `${params.name.split(' ')[0]}'s Poultry House`,
      location: params.location?.trim() || DEMO_FARM_DEFAULTS.location,
      flockType,
      flockSize: Math.max(100, Number(params.flockSize) || 4000),
      flockAgeDays: Math.min(56, Math.max(1, Number(params.flockAgeDays) || 14)),
      thresholdMode: 'auto_age_curve',
      lightState: 'lights_on',
      thresholds: {
        minTempWarningC: flockType === 'Layer' ? 20.0 : 22.0,
        maxTempWarningC: flockType === 'Layer' ? 27.5 : 29.0,
        criticalTempC: flockType === 'Layer' ? 31.0 : 32.5,
        maxHumidityWarningPct: 70,
        lowActivitySensitivity: 'medium',
        alertCooldownMinutes: 5,
        recoveryDeadbandC: 1.0,
      },
      createdAt: new Date().toISOString(),
    };

    setDb((prev) => ({
      ...prev,
      users: [
        ...prev.users,
        {
          id: userId,
          name: params.name,
          email: normalized,
          role: 'Farm Manager',
          passwordHash: hashPassword(params.password),
          createdAt: new Date().toISOString(),
        },
      ],
      activeUserId: userId,
      farms: [...prev.farms, starterFarm],
      activeFarmByUser: { ...prev.activeFarmByUser, [userId]: starterFarm.id },
    }));
    setActivePage('dashboard');
    showToast(`Created live monitoring workspace for ${params.name}.`);
    return null;
  };

  const handleLoadSampleDemoData = useCallback(() => {
    if (!activeFarm || !activeUser) return;
    const bundle = buildSampleDemoBundle(activeFarm, activeUser.id);
    setDb((prev) => ({
      ...prev,
      sensorReadings: [...prev.sensorReadings, ...bundle.readings],
      alerts: [...bundle.alerts, ...prev.alerts],
    }));
    showToast(
      `Loaded SIMULATED sample telemetry (${bundle.readings.length} readings) & ${bundle.alerts.length} environmental alert${bundle.alerts.length === 1 ? '' : 's'}.`
    );
  }, [activeFarm, activeUser, showToast]);

  const handleOpenDemoWorkspace = useCallback(async () => {
    if (supabaseEnabled && hasSharedDemoCredentials()) {
      const result = await signInWithSharedDemoAccount();
      if (result?.session?.user) {
        setHasSupabaseSession(true);
        setActivePage('dashboard');
        showToast('Signed into shared Demo Farm account (Supabase Sync).');
        return;
      }
    }

    const existingDemo = db.users.find((u) => u.email.toLowerCase() === DEMO_FARM_DEFAULTS.userEmail);
    if (existingDemo) {
      const demoFarm = db.farms.find((f) => f.userId === existingDemo.id);
      setDb((prev) => {
        // Always scrub any legacy cached fake demo vision scans & their derived alerts
        const fakeScanIds = new Set(
          prev.analyses
            .filter((a) => a.userId === existingDemo.id && a.id.startsWith('va_demo_'))
            .map((a) => a.id)
        );
        const cleanAnalyses =
          fakeScanIds.size > 0
            ? prev.analyses.filter((a) => !fakeScanIds.has(a.id))
            : prev.analyses;
        const cleanAlerts =
          fakeScanIds.size > 0
            ? prev.alerts.filter(
                (al) => !al.sourceAnalysisId || !fakeScanIds.has(al.sourceAnalysisId)
              )
            : prev.alerts;

        const hasReadings = demoFarm
          ? prev.sensorReadings.some((r) => r.farmId === demoFarm.id && r.userId === existingDemo.id)
          : false;
        if (demoFarm && !hasReadings) {
          const bundle = buildSampleDemoBundle(demoFarm, existingDemo.id);
          return {
            ...prev,
            activeUserId: existingDemo.id,
            activeFarmByUser: { ...prev.activeFarmByUser, [existingDemo.id]: demoFarm.id },
            sensorReadings: [...prev.sensorReadings, ...bundle.readings],
            analyses: cleanAnalyses,
            alerts: [...bundle.alerts, ...cleanAlerts],
          };
        }
        return {
          ...prev,
          activeUserId: existingDemo.id,
          analyses: cleanAnalyses,
          alerts: cleanAlerts,
        };
      });
      setActivePage('dashboard');
      showToast(`Opened ${DEMO_FARM_DEFAULTS.farmName} (SIMULATED telemetry — no vision scans yet).`);
      return;
    }

    const nowMs = Date.now();
    const userId = `user_demo_${nowMs}`;
    const demoFarm: Farm = {
      id: `farm_demo_${nowMs}`,
      userId,
      name: DEMO_FARM_DEFAULTS.farmName,
      location: DEMO_FARM_DEFAULTS.location,
      flockType: DEMO_FARM_DEFAULTS.flockType,
      flockSize: DEMO_FARM_DEFAULTS.flockSize,
      flockAgeDays: DEMO_FARM_DEFAULTS.flockAgeDays,
      thresholdMode: 'auto_age_curve',
      lightState: 'lights_on',
      thresholds: {
        minTempWarningC: 22.0,
        maxTempWarningC: 29.0,
        criticalTempC: 32.5,
        maxHumidityWarningPct: 70,
        lowActivitySensitivity: 'medium',
        alertCooldownMinutes: 5,
        recoveryDeadbandC: 1.0,
      },
      createdAt: new Date(nowMs).toISOString(),
    };
    const bundle = buildSampleDemoBundle(demoFarm, userId, nowMs);

    setDb((prev) => ({
      ...prev,
      users: [
        ...prev.users,
        {
          id: userId,
          name: DEMO_FARM_DEFAULTS.userName,
          email: DEMO_FARM_DEFAULTS.userEmail,
          role: 'Farm Manager',
          passwordHash: hashPassword('demo1234'),
          createdAt: new Date(nowMs).toISOString(),
        },
      ],
      activeUserId: userId,
      farms: [...prev.farms, demoFarm],
      activeFarmByUser: { ...prev.activeFarmByUser, [userId]: demoFarm.id },
      sensorReadings: [...prev.sensorReadings, ...bundle.readings],
      alerts: [...bundle.alerts, ...prev.alerts],
    }));
    setActivePage('dashboard');
    showToast(`Loaded ${DEMO_FARM_DEFAULTS.farmName} with SIMULATED telemetry.`);
  }, [db.users, db.farms, showToast, supabaseEnabled]);

  const handleSignup = (name: string, email: string, password: string): string | null =>
    createAccountAndFarm({ name, email, password });

  const handleLogin = (email: string, password: string): string | null => {
    const normalized = email.toLowerCase();
    const user = db.users.find((u) => u.email.toLowerCase() === normalized);
    if (!user) return 'No account found for that email.';
    if (user.passwordHash !== hashPassword(password)) return 'Incorrect password.';
    setDb((prev) => ({ ...prev, activeUserId: user.id }));
    setActivePage('dashboard');
    showToast(`Signed in as ${user.name}`);
    return null;
  };

  const handleSignOut = (targetScreen: 'landing' | 'auth' = 'landing') => {
    handleStopStream();
    setReplayActive(false);
    if (supabaseEnabled) {
      void signOutFromSupabase();
    }
    setDb((prev) => ({ ...prev, activeUserId: null }));
    setUnauthScreen(targetScreen);
    setOnboardMode(targetScreen === 'auth' ? 'login' : db.users.length > 0 ? 'login' : 'signup');
    setOnboardError(null);
    setOnboardNotice(null);
    setOnboardRateLimited(false);
    setAssistantError(null);
    setLastFailedPrompt(null);
    setFocusReadingId(null);
    setFocusAnalysisId(null);
  };

  const handleOnboardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOnboardError(null);
    setOnboardNotice(null);
    setOnboardRateLimited(false);

    const trimmedName = onboardName.trim();
    const trimmedEmail = onboardEmail.trim();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (onboardMode === 'signup' && !trimmedName) {
      setOnboardError('Please enter your full name.');
      return;
    }
    if (!emailPattern.test(trimmedEmail)) {
      setOnboardError('Please enter a valid email address.');
      return;
    }
    if (!onboardPassword) {
      setOnboardError('Please enter your password.');
      return;
    }
    if (onboardMode === 'signup' && onboardPassword.length < 6) {
      setOnboardError('Password must be at least 6 characters long.');
      return;
    }

    if (supabaseEnabled) {
      setOnboardSubmitting(true);
      try {
        if (onboardMode === 'signup') {
          const result = await signUpWithSupabase({
            fullName: trimmedName,
            email: trimmedEmail,
            password: onboardPassword,
          });
          if (result.needsEmailConfirmation) {
            setOnboardNotice(
              'Account created! Check your inbox for the confirmation link before signing in. (Supabase free tier limits confirmation emails to 2/hour — click "Try Demo Farm" anytime to explore immediately.)'
            );
            setOnboardPassword('');
          } else if (result.user) {
            setActivePage('dashboard');
            showToast(`Signed in as ${trimmedName || result.user.email}`);
            setOnboardName('');
            setOnboardEmail('');
            setOnboardPassword('');
          }
        } else {
          const result = await signInWithSupabase(trimmedEmail, onboardPassword);
          if (result.user) {
            setActivePage('dashboard');
            showToast(`Signed in as ${result.user.email}`);
            setOnboardEmail('');
            setOnboardPassword('');
          }
        }
      } catch (err) {
        const info = classifySupabaseAuthError(err);
        setOnboardError(info.message);
        setOnboardRateLimited(info.isEmailRateLimit);
      } finally {
        setOnboardSubmitting(false);
      }
      return;
    }

    if (onboardMode === 'signup') {
      const err = createAccountAndFarm({
        name: trimmedName,
        email: trimmedEmail,
        password: onboardPassword,
      });
      if (err) setOnboardError(err);
      else {
        setOnboardName('');
        setOnboardEmail('');
        setOnboardPassword('');
      }
    } else {
      const err = handleLogin(trimmedEmail, onboardPassword);
      if (err) setOnboardError(err);
      else {
        setOnboardEmail('');
        setOnboardPassword('');
      }
    }
  };

  const openAuthScreen = (mode: 'login' | 'signup') => {
    setOnboardMode(mode);
    setOnboardError(null);
    setOnboardNotice(null);
    setOnboardRateLimited(false);
    setUnauthScreen('auth');
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  };

  if (!activeUser) {
    if (unauthScreen === 'landing') {
      return (
        <LandingPage
          onOpenSignIn={() => openAuthScreen('login')}
          onOpenSignUp={() => openAuthScreen('signup')}
          onTryDemoFarm={handleOpenDemoWorkspace}
        />
      );
    }

    return (
      <InteractiveEmeraldSurface
        variant="hero"
        className="min-h-screen w-full"
      >
        <div className="min-h-screen w-full flex items-center justify-center p-3 sm:p-6">
          <div className="relative z-10 w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl border border-white/25 bg-white shadow-[0_24px_70px_-20px_rgba(7,29,16,0.55)] overflow-hidden">
          <div className="lg:col-span-5 bg-[#0B2B18] text-white p-6 sm:p-9 flex flex-col justify-between gap-6">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-emerald-400/15 border border-emerald-300/25 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-emerald-300" />
                </span>
                <span className="font-display text-xl font-bold tracking-tight">AgriWatch AI</span>
              </div>
              <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-[-0.025em] leading-[1.12]">
                Calm telemetry for your flock,{' '}
                <em className="font-serif-editorial italic font-normal text-[1.14em] text-emerald-200">
                  synced everywhere.
                </em>
              </h1>
              <p className="hidden sm:block text-sm text-emerald-100/80 leading-relaxed">
                Stream a looping coop video or live webcam on CAM-01, fuse Gemini Vision checks with live temperature/humidity sensors, and receive correlated early-warning alerts.
              </p>
            </div>
            <div className="hidden lg:block text-xs text-emerald-100/70 space-y-1.5 border-t border-white/12 pt-4">
              <p>Each account isolates its own poultry houses, snapshots, readings, and alerts.</p>
              <p>Early-warning decision support only — never diagnoses disease or replaces veterinary care.</p>
            </div>
          </div>

          <div className="lg:col-span-7 p-5 sm:p-9 flex flex-col justify-center bg-white">
            <div className="mb-4">
              <button
                type="button"
                onClick={() => {
                  setUnauthScreen('landing');
                  setOnboardError(null);
                  setOnboardNotice(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-[#14532D] transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to overview</span>
              </button>
            </div>
            <div className="mb-5">
              <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-[#F3F7F4] border border-gray-200/70 rounded-full w-full sm:w-fit" role="tablist" aria-label="Authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={onboardMode === 'login'}
                  onClick={() => {
                    setOnboardMode('login');
                    setOnboardError(null);
                    setOnboardNotice(null);
                    setOnboardRateLimited(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 text-xs font-semibold rounded-full cursor-pointer transition-all whitespace-nowrap ${
                    onboardMode === 'login' ? 'bg-white text-[#0B2B18] shadow-sm' : 'text-gray-600 hover:text-[#0B2B18]'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign In</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={onboardMode === 'signup'}
                  onClick={() => {
                    setOnboardMode('signup');
                    setOnboardError(null);
                    setOnboardNotice(null);
                    setOnboardRateLimited(false);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 text-xs font-semibold rounded-full cursor-pointer transition-all whitespace-nowrap ${
                    onboardMode === 'signup' ? 'bg-white text-[#0B2B18] shadow-sm' : 'text-gray-600 hover:text-[#0B2B18]'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Create Account</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleOnboardSubmit} noValidate className="space-y-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-[#0B2B18]">
                    {onboardMode === 'signup' ? 'Create your account' : 'Welcome back'}
                  </h2>
                  <span className="inline-flex items-center rounded-full border border-gray-200 bg-[#F8FAF9] px-2.5 py-0.5 text-[11px] font-medium text-gray-600 whitespace-nowrap shrink-0">
                    {supabaseEnabled ? 'Supabase Sync' : 'Local Demo Mode'}
                  </span>
                </div>
                <p className="text-xs text-gray-500 mt-0.5">
                  {onboardMode === 'signup'
                    ? 'Quick setup — customize your poultry house details after signing in.'
                    : 'Access your poultry houses, snapshots, and alerts.'}
                </p>
              </div>

              <div className="space-y-3.5">
                {onboardMode === 'signup' && (
                  <div className="space-y-1">
                    <label htmlFor="onboard-name" className="block text-xs font-medium text-gray-700">
                      Full Name
                    </label>
                    <input
                      id="onboard-name"
                      type="text"
                      required
                      autoComplete="name"
                      value={onboardName}
                      onChange={(e) => setOnboardName(e.target.value)}
                      placeholder="e.g., Demo Farm Manager"
                      className="w-full rounded-xl border border-gray-200 bg-[#F8FAF9]/60 px-3.5 py-2.5 text-sm text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D] transition-colors"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="onboard-email" className="block text-xs font-medium text-gray-700">
                    Email
                  </label>
                  <input
                    id="onboard-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={onboardEmail}
                    onChange={(e) => setOnboardEmail(e.target.value)}
                    placeholder={DEMO_FARM_DEFAULTS.userEmail}
                    className="w-full rounded-xl border border-gray-200 bg-[#F8FAF9]/60 px-3.5 py-2.5 text-sm text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D] transition-colors"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="onboard-password" className="block text-xs font-medium text-gray-700">
                      Password
                    </label>
                    {onboardMode === 'signup' && (
                      <span className="text-[11px] text-gray-500">Min. 6 characters</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="onboard-password"
                      type={showOnboardPassword ? 'text' : 'password'}
                      required
                      autoComplete={onboardMode === 'signup' ? 'new-password' : 'current-password'}
                      minLength={onboardMode === 'signup' ? 6 : undefined}
                      value={onboardPassword}
                      onChange={(e) => setOnboardPassword(e.target.value)}
                      placeholder={onboardMode === 'signup' ? 'Create a password' : 'Enter your password'}
                      className="w-full rounded-xl border border-gray-200 bg-[#F8FAF9]/60 pl-3.5 pr-10 py-2.5 text-sm text-[#0B2B18] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#15803D]/25 focus:border-[#15803D] transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowOnboardPassword((prev) => !prev)}
                      aria-label={showOnboardPassword ? 'Hide password' : 'Show password'}
                      className="absolute inset-y-0 right-0 px-3 flex items-center text-gray-400 hover:text-[#0B2B18] cursor-pointer"
                    >
                      {showOnboardPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {onboardNotice && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900 leading-relaxed"
                >
                  {onboardNotice}
                </div>
              )}

              {onboardError && (
                <div
                  role="alert"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                    onboardRateLimited
                      ? 'border-amber-300 bg-amber-50 text-amber-900'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  <p className="font-medium">{onboardError}</p>
                  {onboardRateLimited && (
                    <button
                      type="button"
                      onClick={handleOpenDemoWorkspace}
                      className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-amber-700 px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-800 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Open Try Demo Farm Instead</span>
                    </button>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={onboardSubmitting}
                className="w-full rounded-full bg-[#14532D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0B2B18] active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer shadow-sm"
              >
                {onboardSubmitting
                  ? onboardMode === 'signup'
                    ? 'Creating Account...'
                    : 'Signing In...'
                  : onboardMode === 'signup'
                  ? 'Create Account'
                  : 'Sign In'}
              </button>

              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                  <div className="w-full border-t border-gray-200" />
                </div>
                <div className="relative flex justify-center">
                  <span className="bg-white px-3 text-xs font-medium text-gray-400">or</span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleOpenDemoWorkspace}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full border border-emerald-200 bg-[#EDF7F0] px-5 py-2.5 text-sm font-semibold text-[#14532D] hover:bg-emerald-100/90 active:scale-[0.98] transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>Try Demo Farm (SIMULATED)</span>
              </button>
              <p className="text-[11px] text-center text-gray-500">
                Opens {DEMO_FARM_DEFAULTS.farmName} immediately with no signup required.
              </p>
            </form>
          </div>
        </div>
        </div>
      </InteractiveEmeraldSurface>
    );
  }

  const pageTitle = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Overview';

  return (
    <div className="min-h-screen bg-[#F8FAF9] text-[#0B2B18] flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-[#0B2B18] text-white border-r border-emerald-950/20 z-30">
        <div className="px-6 py-5 border-b border-white/10">
          <button
            type="button"
            onClick={() => setActivePage('dashboard')}
            className="flex items-center gap-2.5 text-left cursor-pointer"
          >
            <span className="w-8 h-8 rounded-xl bg-emerald-400/15 border border-emerald-300/25 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 text-emerald-300" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
              AgriWatch AI
            </span>
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-full text-sm font-medium transition-all cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-white text-[#0B2B18] font-semibold shadow-sm'
                    : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'alerts' && activeAlerts.length > 0 && (
                  <span className="font-mono text-[11px] font-semibold bg-red-500 text-white px-2 py-0.5 rounded-full tabular-nums">
                    {activeAlerts.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-white/10 space-y-2.5">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide uppercase ${
              storageMode === 'supabase'
                ? 'border-emerald-300/40 bg-emerald-400/15 text-emerald-100'
                : 'border-amber-300/40 bg-amber-400/15 text-amber-100'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                storageMode === 'supabase' ? 'bg-emerald-300' : 'bg-amber-300'
              }`}
            />
            <span>{storageModeLabel(storageMode)}</span>
          </div>
          <div className="text-xs flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium text-white truncate">{activeUser.name}</p>
              <p className="text-emerald-200/75 truncate mt-0.5">{activeUser.role}</p>
            </div>
            <button
              type="button"
              onClick={() => handleSignOut('landing')}
              aria-label="Sign out"
              title="Sign out"
              className="p-2 text-emerald-100/80 hover:text-white hover:bg-white/10 rounded-full cursor-pointer shrink-0 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0B2B18]/50 backdrop-blur-[2px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[80vw] bg-[#0B2B18] text-white flex flex-col h-full shadow-2xl">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-emerald-400/15 border border-emerald-300/25 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4 text-emerald-300" />
                </span>
                <span className="font-display text-base font-bold">AgriWatch AI</span>
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-emerald-100 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePage(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-full text-sm font-medium cursor-pointer transition-colors ${
                      isActive ? 'bg-white text-[#0B2B18] font-semibold' : 'text-emerald-100/80 hover:bg-white/10'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'alerts' && activeAlerts.length > 0 && (
                      <span className="font-mono text-[11px] font-semibold bg-red-500 text-white px-2 py-0.5 rounded-full tabular-nums">
                        {activeAlerts.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="px-4 py-3.5 border-t border-white/10 flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-emerald-100">{activeUser.name}</span>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  handleSignOut();
                }}
                className="inline-flex items-center gap-1 text-emerald-100 hover:text-white cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Status Bar */}
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-md border-b border-gray-100 px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 -ml-1.5 text-gray-600 hover:text-[#0B2B18] cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="font-display text-base sm:text-lg font-bold tracking-[-0.02em] text-[#0B2B18] whitespace-nowrap truncate">
              {pageTitle}
            </h1>
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                storageMode === 'supabase'
                  ? 'border-emerald-200 bg-[#EDF7F0] text-[#14532D]'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
              title={
                storageMode === 'supabase'
                  ? 'Synced with Supabase Postgres & private coop-snapshots Storage'
                  : 'Data is persisted locally in this browser. Configure Supabase env vars to enable cloud sync.'
              }
            >
              <span>{storageModeLabel(storageMode)}</span>
            </span>
            {monitoringActive && streamSource && (
              <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] whitespace-nowrap">
                <span aria-hidden="true" className="text-gray-300">
                  ·
                </span>
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="font-mono">CAM-01 Live ({secondsToNextCapture}s)</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeFarm && (
              <>
                <button
                  type="button"
                  onClick={() => setActivePage('settings')}
                  title="Edit flock age and thermal curve in Settings"
                  className="hidden md:inline-flex items-center gap-1 rounded-full border border-gray-200 bg-[#F8FAF9] px-3 py-1 text-xs font-mono font-medium text-[#0B2B18] hover:bg-gray-100 whitespace-nowrap cursor-pointer tabular-nums transition-colors"
                >
                  <span>Day {activeFarm.flockAgeDays}</span>
                </button>
                {latestThi !== null && latestThiCategory && (
                  <span
                    className={`hidden xl:inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-mono font-semibold whitespace-nowrap tabular-nums ${
                      latestThi >= 84
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : latestThi >= 78
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-emerald-200 bg-[#EDF7F0] text-[#14532D]'
                    }`}
                    title={`Temperature-Humidity Index: ${latestThiCategory}`}
                  >
                    <span>THI {latestThi.toFixed(1)}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const nextState: LightState =
                      (activeFarm.lightState ?? 'lights_on') === 'lights_on'
                        ? 'lights_off'
                        : 'lights_on';
                    handleUpdateFarm(activeFarm.id, { lightState: nextState });
                    showToast(
                      nextState === 'lights_off'
                        ? 'Lights Off — low movement treated as resting period.'
                        : 'Lights On — normal daytime monitoring resumed.'
                    );
                  }}
                  title="Toggle house lights state (suppresses false low-activity alerts when lights are off)"
                  aria-label="Toggle house lighting state"
                  className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                    (activeFarm.lightState ?? 'lights_on') === 'lights_off'
                      ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                      : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {(activeFarm.lightState ?? 'lights_on') === 'lights_off' ? (
                    <>
                      <Moon className="w-3.5 h-3.5" />
                      <span className="hidden md:inline">Lights Off</span>
                    </>
                  ) : (
                    <>
                      <Sun className="w-3.5 h-3.5 text-amber-500" />
                      <span className="hidden md:inline">Lights On</span>
                    </>
                  )}
                </button>
              </>
            )}

            <label htmlFor="active-farm-select" className="sr-only">
              Active Poultry House
            </label>
            <select
              id="active-farm-select"
              value={activeFarm?.id ?? ''}
              onChange={(e) => handleSwitchFarm(e.target.value)}
              className="rounded-full border border-gray-200 bg-[#F8FAF9] px-3 py-1.5 text-xs sm:text-sm font-medium text-[#0B2B18] max-w-[116px] sm:max-w-[180px] truncate cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#15803D]/25"
            >
              {userFarms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setActivePage('alerts')}
              aria-label={`View ${activeAlerts.length} active alerts`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeAlerts.length > 0
                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                  : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>{activeAlerts.length}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSignOut('landing')}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50 hover:text-[#0B2B18] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        {storageMode === 'local_demo' && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-50/90 border-b border-amber-200/80 px-4 sm:px-6 py-1.5 flex items-center justify-between gap-3 text-xs text-amber-950"
          >
            <span className="min-w-0 truncate sm:whitespace-normal font-medium">
              Viewing locally — Sign up or sign in to save across devices.
            </span>
            <button
              type="button"
              onClick={() => handleSignOut('auth')}
              className="shrink-0 rounded-full border border-amber-300 bg-white px-3 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer"
            >
              Sign In
            </button>
          </div>
        )}

        {isOffline && (
          <div
            role="status"
            aria-live="polite"
            className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2 flex items-center justify-between gap-2 text-xs text-amber-950"
          >
            <div className="flex items-center gap-2 min-w-0">
              <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span className="font-medium">
                Offline Mode — viewing cached alerts &amp; telemetry
                {(db.offlineQueue?.length ?? 0) > 0
                  ? ` (${db.offlineQueue!.length} reading${db.offlineQueue!.length === 1 ? '' : 's'} queued to sync)`
                  : ''}
              </span>
            </div>
          </div>
        )}

        {toastMessage && (
          <div className="fixed bottom-20 lg:bottom-6 right-4 lg:right-6 z-40 rounded-lg bg-slate-900 text-white px-4 py-2.5 text-xs font-medium shadow-lg max-w-sm">
            {toastMessage}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-[1400px] w-full mx-auto">
          {activeFarm && activePage === 'dashboard' && (
            <DashboardView
              farm={activeFarm}
              readings={farmReadings}
              latestReading={latestReading}
              latestAnalysis={latestAnalysis}
              recentAnalyses={farmAnalyses}
              correlationInsight={correlationInsight}
              activeAlerts={activeAlerts}
              allAlerts={farmAlerts}
              geminiConfigured={geminiConfigured}
              streamSource={streamSource}
              streamUrl={streamUrl}
              streamLabel={streamLabel}
              uploadedMedia={uploadedMedia}
              webcamStream={webcamStream}
              monitoringActive={monitoringActive}
              captureIntervalSec={captureIntervalSec}
              secondsToNextCapture={secondsToNextCapture}
              inspecting={inspectingFrame}
              analysisStatus={analysisStatus}
              rateLimitCooldownSec={rateLimitCooldownSec}
              cameraError={cameraError}
              imageQualityWarning={imageQualityWarning}
              onUploadVideoLoop={handleUploadVideoLoop}
              onStartWebcam={() => void handleStartWebcam()}
              onStopStream={handleStopStream}
              onToggleMonitoring={handleToggleMonitoring}
              onChangeInterval={(sec) => {
                setCaptureIntervalSec(sec);
                setSecondsToNextCapture(sec);
              }}
              onInspectNow={() => void inspectLiveFrame('manual_inspect')}
              onDismissCameraError={() => {
                setCameraError(null);
                setAnalysisStatus((curr) => (curr === 'error' ? 'idle' : curr));
              }}
              onBindVideoElement={handleBindVideoElement}
              onMediaMetadataReady={handleMediaMetadataReady}
              onMediaError={handleMediaError}
              onNavigate={setActivePage}
              onExplainAlertWithAI={handleExplainAlertWithAI}
              onInspectAnalysis={handleInspectSourceAnalysis}
              onLoadSampleDemoData={handleLoadSampleDemoData}
            />
          )}

          {activeFarm && activePage === 'monitoring' && (
            <MonitoringView
              farm={activeFarm}
              analyses={farmAnalyses}
              correlationInsight={correlationInsight}
              geminiConfigured={geminiConfigured}
              focusAnalysisId={focusAnalysisId}
              onClearFocusAnalysis={() => setFocusAnalysisId(null)}
              onDeleteAnalysis={handleDeleteAnalysis}
              onVerifyAnalysisCount={handleVerifyAnalysisCount}
              onOpenEnvironment={() => setActivePage('environment')}
              streamSource={streamSource}
              streamUrl={streamUrl}
              streamLabel={streamLabel}
              uploadedMedia={uploadedMedia}
              webcamStream={webcamStream}
              monitoringActive={monitoringActive}
              captureIntervalSec={captureIntervalSec}
              secondsToNextCapture={secondsToNextCapture}
              inspecting={inspectingFrame}
              analysisStatus={analysisStatus}
              rateLimitCooldownSec={rateLimitCooldownSec}
              cameraError={cameraError}
              imageQualityWarning={imageQualityWarning}
              onUploadVideoLoop={handleUploadVideoLoop}
              onStartWebcam={() => void handleStartWebcam()}
              onStopStream={handleStopStream}
              onToggleMonitoring={handleToggleMonitoring}
              onChangeInterval={(sec) => {
                setCaptureIntervalSec(sec);
                setSecondsToNextCapture(sec);
              }}
              onInspectNow={() => void inspectLiveFrame('manual_inspect')}
              onDismissCameraError={() => {
                setCameraError(null);
                setAnalysisStatus((curr) => (curr === 'error' ? 'idle' : curr));
              }}
              onBindVideoElement={handleBindVideoElement}
              onMediaMetadataReady={handleMediaMetadataReady}
              onMediaError={handleMediaError}
            />
          )}

          {activeFarm && activePage === 'environment' && (
            <EnvironmentView
              farm={activeFarm}
              readings={farmReadings}
              latestReading={latestReading}
              correlationInsight={correlationInsight}
              focusReadingId={focusReadingId}
              onClearFocusReading={() => setFocusReadingId(null)}
              onAddManualReading={handleAddManualReading}
              onInjectFault={handleInjectFault}
              onToggleLightState={() => {
                if (!activeFarm) return;
                const nextState: LightState =
                  (activeFarm.lightState ?? 'lights_on') === 'lights_on' ? 'lights_off' : 'lights_on';
                handleUpdateFarm(activeFarm.id, { lightState: nextState });
              }}
              onImportReadings={handleImportReadings}
              onDeleteReading={handleDeleteReading}
              onClearReadings={handleClearReadings}
              replayRows={replayRows}
              replayFileName={replayFileName}
              replayIndex={replayIndex}
              replayActive={replayActive}
              replayIntervalSec={replayIntervalSec}
              onLoadReplayRows={handleLoadReplayRows}
              onToggleReplay={() => setReplayActive((v) => !v)}
              onStepReplay={handleStepReplay}
              onClearReplay={() => {
                setReplayActive(false);
                setReplayRows([]);
                setReplayFileName('');
                setReplayIndex(0);
              }}
              onChangeReplayInterval={setReplayIntervalSec}
            />
          )}

          {activeFarm && activePage === 'alerts' && (
            <AlertsView
              farm={activeFarm}
              alerts={farmAlerts}
              latestReading={latestReading}
              onAcknowledgeAlert={handleAcknowledgeAlert}
              onResolveAlert={handleResolveAlert}
              onExplainAlertWithAI={handleExplainAlertWithAI}
              onSendAlertWhatsApp={async (alert) => {
                if (!activeFarm) return null;
                const phone = activeFarm.whatsappNumber?.trim() ?? '';
                if (!phone) {
                  throw new Error(
                    'Add a Recipient WhatsApp Number (E.164) in Farms & Settings first.'
                  );
                }
                const res = await sendWhatsAppNotification({
                  house_id: activeFarm.id,
                  to_phone: phone,
                  house_name: activeFarm.name,
                  severity:
                    alert.severity === 'critical'
                      ? 'Critical'
                      : alert.severity === 'warning'
                      ? 'Warning'
                      : 'Info',
                  alert_type: alert.title,
                  summary: `${alert.triggerValue}${alert.sensorsRead ? ` · ${alert.sensorsRead}` : ''}`,
                  recommendation: alert.combinedRecommendation ?? alert.message,
                  mode: 'text',
                });
                return res;
              }}
              onInspectSourceReading={handleInspectSourceReading}
              onInspectSourceAnalysis={handleInspectSourceAnalysis}
            />
          )}

          {activeFarm && activePage === 'assistant' && (
            <AssistantView
              farm={activeFarm}
              readingsCount={farmReadings.length}
              analysesCount={farmAnalyses.length}
              latestReading={latestReading}
              latestAnalysis={latestAnalysis}
              correlationInsight={correlationInsight}
              activeAlerts={activeAlerts}
              messages={activeConversation?.messages ?? []}
              pendingPrompt={pendingAssistantPrompt}
              geminiConfigured={geminiConfigured}
              sending={assistantSending}
              streamingMessageId={streamingMessageId}
              errorMessage={assistantError}
              canRetryLastMessage={Boolean(lastFailedPrompt)}
              onClearPendingPrompt={() => setPendingAssistantPrompt(null)}
              onSendMessage={handleSendAssistantMessage}
              onRetryLastMessage={handleRetryLastMessage}
              onDismissError={() => setAssistantError(null)}
              onClearChat={handleClearChat}
            />
          )}

          {activeFarm && activePage === 'settings' && (
            <SettingsView
              activeUser={activeUser}
              users={db.users}
              farms={userFarms}
              activeFarm={activeFarm}
              readings={farmReadings}
              analyses={farmAnalyses}
              alerts={farmAlerts}
              whatsappConfigured={whatsappConfigured}
              onSwitchUser={(userId) => setDb((prev) => ({ ...prev, activeUserId: userId }))}
              onSignOut={handleSignOut}
              onLogin={handleLogin}
              onSignup={handleSignup}
              onSwitchFarm={handleSwitchFarm}
              onCreateFarm={handleCreateFarm}
              onUpdateFarm={handleUpdateFarm}
              onDeleteFarm={handleDeleteFarm}
              onUpdateThresholds={handleUpdateThresholds}
              onResetFarmData={handleResetFarmData}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-gray-100 grid grid-cols-6 h-15"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActivePage(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer relative transition-colors ${
                isActive ? 'text-[#14532D] font-semibold' : 'text-gray-500'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-full px-0.5">{item.shortLabel}</span>
              {item.id === 'alerts' && activeAlerts.length > 0 && (
                <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-red-600" />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
