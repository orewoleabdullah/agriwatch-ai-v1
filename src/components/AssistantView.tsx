import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  ClipboardCheck,
  Globe,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  Thermometer,
  User as UserIcon,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AlertItem,
  ChatMessage,
  CorrelationInsight,
  Farm,
  SensorReading,
  VisionAnalysis,
} from '../types';
import { formatShortTime, NON_DIAGNOSTIC_NOTE } from '../lib/rules';
import { FARMER_QUICK_PROMPTS, type ViewMode } from '../lib/farmerCopy';
import {
  COMING_SOON_LANGUAGES,
  fetchAdvisorSpeechAudio,
  formatComingSoonToast,
  formatSpeechRecognitionError,
  mergeSpeechTranscript,
  pickPreferredEnglishVoice,
  sanitizeTextForTts,
  shouldFallbackToBrowserSpeech,
  UNSUPPORTED_SPEECH_MESSAGE,
  type ComingSoonLanguage,
} from '../lib/speech';
import { MarkdownText } from './MarkdownText';
import { useElapsedSeconds } from '../lib/useElapsedTimer';
import { parseWayForwardReply, stripKbCitations } from '../lib/advisorFormat';

interface SpeechRecognitionResultAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionResultAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

interface SpeechWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

interface AssistantViewProps {
  farm: Farm;
  readingsCount: number;
  analysesCount: number;
  latestReading?: SensorReading;
  latestAnalysis?: VisionAnalysis;
  correlationInsight: CorrelationInsight;
  activeAlerts: AlertItem[];
  messages: ChatMessage[];
  pendingPrompt: string | null;
  geminiConfigured: boolean;
  viewMode?: ViewMode;
  autoListenOnOpen?: boolean;
  onClearAutoListen?: () => void;
  sending: boolean;
  streamingMessageId?: string | null;
  errorMessage: string | null;
  canRetryLastMessage: boolean;
  onClearPendingPrompt: () => void;
  onSendMessage: (content: string) => void;
  onRetryLastMessage: () => void;
  onDismissError: () => void;
  onClearChat: () => void;
}

const QUICK_PROMPTS = [
  "Summarize my farm's camera + sensor timeline",
  'Why did my latest correlated alert fire?',
  'Have any dropping or behavior irregularities been flagged?',
  'What should I physically check inside the house right now?',
];

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as SpeechWindow;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

export function AssistantView({
  farm,
  readingsCount,
  analysesCount,
  latestReading,
  latestAnalysis,
  correlationInsight,
  activeAlerts,
  messages,
  pendingPrompt,
  geminiConfigured,
  viewMode = 'simple',
  autoListenOnOpen = false,
  onClearAutoListen,
  sending,
  streamingMessageId = null,
  errorMessage,
  canRetryLastMessage,
  onClearPendingPrompt,
  onSendMessage,
  onRetryLastMessage,
  onDismissError,
  onClearChat,
}: AssistantViewProps) {
  const [inputValue, setInputValue] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingSpeechMessageId, setLoadingSpeechMessageId] = useState<string | null>(null);
  const [voiceFallbackNotice, setVoiceFallbackNotice] = useState<string | null>(null);
  const [autoReadReplies, setAutoReadReplies] = useState(false);
  const [languageToast, setLanguageToast] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const elapsedSec = useElapsedSeconds(sending);

  const endRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const baseInputRef = useRef('');
  const finalTranscriptRef = useRef('');
  const toastTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef(true);
  const lastSeenAssistantIdRef = useRef<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const ttsBlobCacheRef = useRef<Map<string, string>>(new Map());

  const browserTtsSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.speechSynthesis !== 'undefined' &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';
  // Server-side Nigerian English AI voice is available whenever online, with browser fallback
  const ttsSupported = typeof window !== 'undefined' && (typeof Audio !== 'undefined' || browserTtsSupported);

  // Seed lastSeenAssistantIdRef on mount so existing history is never auto-read
  useEffect(() => {
    const latestAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && !m.error);
    lastSeenAssistantIdRef.current = latestAssistant?.id ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load available browser TTS voices (for offline/error fallback)
  useEffect(() => {
    if (!browserTtsSupported) return;
    const synth = window.speechSynthesis;
    const syncVoices = () => {
      try {
        setVoices(synth.getVoices());
      } catch {
        setVoices([]);
      }
    };
    syncVoices();
    synth.addEventListener?.('voiceschanged', syncVoices);
    return () => {
      synth.removeEventListener?.('voiceschanged', syncVoices);
    };
  }, [browserTtsSupported]);

  const stopSpeaking = useCallback(() => {
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioElRef.current) {
      try {
        audioElRef.current.pause();
        audioElRef.current.currentTime = 0;
        audioElRef.current.onended = null;
        audioElRef.current.onerror = null;
      } catch {
        // Ignore audio stop quirks
      }
      audioElRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser synthesis cancel quirks
      }
    }
    if (isMountedRef.current) {
      setLoadingSpeechMessageId(null);
      setSpeakingMessageId(null);
    }
  }, []);

  const stopListening = useCallback((abort = false) => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        if (abort) rec.abort();
        else rec.stop();
      } catch {
        // Already stopped
      }
    }
    if (isMountedRef.current) {
      setIsListening(false);
    }
  }, []);

  const speakWithBrowserFallback = useCallback(
    (msgId: string, cleanText: string, reasonNote?: string) => {
      if (!browserTtsSupported) {
        if (isMountedRef.current) {
          setLoadingSpeechMessageId(null);
          setSpeakingMessageId(null);
          setVoiceError('Unable to play Nigerian English AI voice right now, and browser speech is unavailable.');
        }
        return;
      }
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const utterance = new SpeechSynthesisUtterance(cleanText);
        const preferredVoice = pickPreferredEnglishVoice(
          voices.length > 0 ? voices : synth.getVoices()
        );
        if (preferredVoice) {
          utterance.voice = preferredVoice;
          utterance.lang = preferredVoice.lang;
        } else {
          utterance.lang = 'en-NG';
        }
        utterance.rate = 0.96;

        utterance.onstart = () => {
          if (isMountedRef.current) {
            setLoadingSpeechMessageId(null);
            setSpeakingMessageId(msgId);
          }
        };
        utterance.onend = () => {
          if (isMountedRef.current) {
            setSpeakingMessageId((curr) => (curr === msgId ? null : curr));
          }
        };
        utterance.onerror = () => {
          if (isMountedRef.current) {
            setLoadingSpeechMessageId(null);
            setSpeakingMessageId((curr) => (curr === msgId ? null : curr));
          }
        };

        if (isMountedRef.current) {
          setLoadingSpeechMessageId(null);
          setSpeakingMessageId(msgId);
          if (reasonNote) setVoiceFallbackNotice(reasonNote);
        }
        synth.speak(utterance);
      } catch {
        if (isMountedRef.current) {
          setLoadingSpeechMessageId(null);
          setSpeakingMessageId(null);
          setVoiceError('Unable to play voice reply in this browser right now.');
        }
      }
    },
    [browserTtsSupported, voices]
  );

  const playCachedAudioUrl = useCallback(
    (msgId: string, objectUrl: string, cleanText: string) => {
      const audio = new Audio(objectUrl);
      audioElRef.current = audio;
      audio.onended = () => {
        if (audioElRef.current === audio) audioElRef.current = null;
        if (isMountedRef.current) {
          setSpeakingMessageId((curr) => (curr === msgId ? null : curr));
        }
      };
      audio.onerror = () => {
        if (audioElRef.current === audio) audioElRef.current = null;
        speakWithBrowserFallback(msgId, cleanText, 'Using device English voice (audio playback fallback).');
      };
      setLoadingSpeechMessageId(null);
      setSpeakingMessageId(msgId);
      audio.play().catch(() => {
        if (audioElRef.current === audio) audioElRef.current = null;
        speakWithBrowserFallback(msgId, cleanText, 'Using device English voice (autoplay fallback).');
      });
    },
    [speakWithBrowserFallback]
  );

  const speakMessage = useCallback(
    (msg: ChatMessage) => {
      const cleanText = sanitizeTextForTts(
        viewMode === 'simple' ? stripKbCitations(msg.content) : msg.content
      );
      if (!cleanText) return;

      // Stop mic and any active playback before starting new speech
      stopListening(false);
      stopSpeaking();
      setVoiceError(null);
      setVoiceFallbackNotice(null);

      // Instant replay from cache for repeated Listen clicks on the same message
      const cacheKey = `${msg.id}:${viewMode}`;
      const cachedUrl = ttsBlobCacheRef.current.get(cacheKey);
      if (cachedUrl && typeof Audio !== 'undefined') {
        playCachedAudioUrl(msg.id, cachedUrl, cleanText);
        return;
      }

      // If browser reports offline, fall straight back to device voice
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        speakWithBrowserFallback(msg.id, cleanText, 'Offline — using device English voice.');
        return;
      }

      const controller = new AbortController();
      ttsAbortRef.current = controller;
      setLoadingSpeechMessageId(msg.id);

      fetchAdvisorSpeechAudio(cleanText, controller.signal)
        .then((result) => {
          if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
          if (!isMountedRef.current || controller.signal.aborted) return;
          const objectUrl = URL.createObjectURL(result.blob);
          ttsBlobCacheRef.current.set(cacheKey, objectUrl);
          playCachedAudioUrl(msg.id, objectUrl, cleanText);
        })
        .catch((err: unknown) => {
          if (ttsAbortRef.current === controller) ttsAbortRef.current = null;
          if (controller.signal.aborted || !isMountedRef.current) return;
          const status = Number((err as { status?: number })?.status ?? 0);
          if (shouldFallbackToBrowserSpeech(status) || browserTtsSupported) {
            speakWithBrowserFallback(
              msg.id,
              cleanText,
              'Using device English voice (Nigerian AI voice temporarily unavailable).'
            );
          } else {
            setLoadingSpeechMessageId(null);
            setSpeakingMessageId(null);
            setVoiceError(
              err instanceof Error ? err.message : 'Unable to generate voice reply right now.'
            );
          }
        });
    },
    [
      browserTtsSupported,
      playCachedAudioUrl,
      speakWithBrowserFallback,
      stopListening,
      stopSpeaking,
      viewMode,
    ]
  );

  // Clean up speech recognition, audio playback, cached blob URLs, and toast timers on unmount
  useEffect(() => {
    isMountedRef.current = true;
    const cache = ttsBlobCacheRef.current;
    return () => {
      isMountedRef.current = false;
      stopListening(true);
      stopSpeaking();
      cache.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revoke failure
        }
      });
      cache.clear();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [stopListening, stopSpeaking]);

  // Auto-read newly received assistant replies when toggle is ON
  useEffect(() => {
    const latestAssistant = [...messages].reverse().find((m) => m.role === 'assistant' && !m.error);
    if (!latestAssistant) {
      lastSeenAssistantIdRef.current = null;
      return;
    }
    if (latestAssistant.id === lastSeenAssistantIdRef.current) return;
    lastSeenAssistantIdRef.current = latestAssistant.id;
    if (autoReadReplies && !sending) {
      speakMessage(latestAssistant);
    }
  }, [autoReadReplies, messages, sending, speakMessage]);

  useEffect(() => {
    if (pendingPrompt) {
      setInputValue(pendingPrompt);
      onClearPendingPrompt();
    }
  }, [pendingPrompt, onClearPendingPrompt]);

  const streamingPreviewLen = streamingMessageId
    ? messages.find((m) => m.id === streamingMessageId)?.content.length ?? 0
    : 0;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: streamingPreviewLen > 0 ? 'auto' : 'smooth' });
  }, [messages.length, sending, errorMessage, streamingPreviewLen]);

  const handleToggleListening = () => {
    if (isListening) {
      stopListening(false);
      return;
    }

    const RecognitionCtor = getSpeechRecognitionCtor();
    if (!RecognitionCtor) {
      setVoiceError(UNSUPPORTED_SPEECH_MESSAGE);
      return;
    }

    // Cancel active TTS playback before opening microphone
    stopSpeaking();
    setVoiceError(null);

    try {
      const recognition = new RecognitionCtor();
      recognition.lang = 'en-US';
      recognition.interimResults = true;
      recognition.continuous = false;

      baseInputRef.current = inputValue;
      finalTranscriptRef.current = '';

      recognition.onstart = () => {
        if (isMountedRef.current) {
          setIsListening(true);
        }
      };

      recognition.onresult = (event) => {
        let interim = '';
        let newlyFinal = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) {
            newlyFinal += `${transcript} `;
          } else {
            interim += transcript;
          }
        }
        if (newlyFinal) {
          finalTranscriptRef.current = `${finalTranscriptRef.current} ${newlyFinal}`.trim();
        }
        const merged = mergeSpeechTranscript(
          baseInputRef.current,
          finalTranscriptRef.current,
          interim
        );
        if (isMountedRef.current) {
          setInputValue(merged);
        }
      };

      recognition.onerror = (event) => {
        console.warn('[AgriWatch Voice] SpeechRecognition error:', event.error);
        if (event.error !== 'aborted' && isMountedRef.current) {
          setVoiceError(formatSpeechRecognitionError(event.error));
        }
        if (isMountedRef.current) {
          setIsListening(false);
        }
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        if (isMountedRef.current) {
          setIsListening(false);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('[AgriWatch Voice] Failed to start SpeechRecognition:', err);
      recognitionRef.current = null;
      setIsListening(false);
      setVoiceError(UNSUPPORTED_SPEECH_MESSAGE);
    }
  };

  const handleToggleSpeaker = (msg: ChatMessage) => {
    if (speakingMessageId === msg.id || loadingSpeechMessageId === msg.id) {
      stopSpeaking();
    } else {
      speakMessage(msg);
    }
  };

  const handleComingSoonLanguageClick = (language: ComingSoonLanguage) => {
    setLanguageToast(formatComingSoonToast(language));
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      if (isMountedRef.current) setLanguageToast(null);
    }, 4500);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    stopListening(false);
    const trimmed = inputValue.trim();
    if (!trimmed || sending) return;
    setInputValue('');
    onSendMessage(trimmed);
  };

  const handleQuickPrompt = (prompt: string) => {
    stopListening(false);
    onSendMessage(prompt);
  };

  const handleClearThread = () => {
    stopListening(true);
    stopSpeaking();
    setVoiceError(null);
    setVoiceFallbackNotice(null);
    ttsBlobCacheRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke failure
      }
    });
    ttsBlobCacheRef.current.clear();
    lastSeenAssistantIdRef.current = null;
    onClearChat();
  };

  const handleToggleAutoRead = () => {
    setAutoReadReplies((prev) => {
      const next = !prev;
      if (!next) stopSpeaking();
      return next;
    });
  };

  useEffect(() => {
    if (!autoListenOnOpen) return;
    onClearAutoListen?.();
    if (!isListening) {
      handleToggleListening();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoListenOnOpen]);

  const isSimple = viewMode === 'simple';

  return (
    <div className="space-y-3.5 flex flex-col lg:h-[calc(100vh-140px)] lg:min-h-[580px]">
      {/* Farm-Specific Timeline Context Header */}
      <section className="rounded-3xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] px-5 py-3.5 shrink-0">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          {isSimple ? (
            <div className="min-w-0">
              <h2 className="font-display text-xl font-bold text-[#0B2B18]">Ask Helper</h2>
              <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
                Tap the green button and speak in English, or tap a question below.
              </p>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <h2 className="text-base font-semibold text-slate-900">
                  Personalized Farm AI Advisor
                </h2>
                <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                  ·
                </span>
                <span className="text-xs text-slate-500">
                  {geminiConfigured ? 'Gemini API Ready' : 'Gemini API Key Missing'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                Timeline loaded for <strong className="font-medium text-slate-900">{farm.name}</strong>: {analysesCount} snapshot{analysesCount === 1 ? '' : 's'} · {readingsCount} reading{readingsCount === 1 ? '' : 's'} · {activeAlerts.length} active alert{activeAlerts.length === 1 ? '' : 's'} · Current fusion:{' '}
                <strong className="font-medium text-slate-900">{correlationInsight.title}</strong>
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Day {farm.flockAgeDays ?? 21} · Latest sensors:{' '}
                {latestReading
                  ? latestReading.temperature === null ||
                    latestReading.humidity === null ||
                    (latestReading.sensorHealth && latestReading.sensorHealth !== 'ok')
                    ? 'Sensor Fault / Offline'
                    : `${latestReading.temperature.toFixed(1)}°C / ${latestReading.humidity.toFixed(0)}% RH${
                        latestReading.thi != null && Number.isFinite(latestReading.thi)
                          ? ` · THI ${latestReading.thi.toFixed(1)}`
                          : ''
                      }`
                  : 'none yet'}{' '}
                · Latest frame:{' '}
                {latestAnalysis
                  ? `${latestAnalysis.total_detected_chickens} birds (${latestAnalysis.activity_level})`
                  : 'No vision scans uploaded yet'}
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto shrink-0">
            <button
              type="button"
              role="switch"
              aria-checked={autoReadReplies}
              disabled={!ttsSupported}
              onClick={handleToggleAutoRead}
              title={
                ttsSupported
                  ? 'Automatically read new AI Advisor replies aloud in English'
                  : 'Text-to-speech is not supported in this browser'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap min-h-[34px] ${
                !ttsSupported
                  ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                  : autoReadReplies
                  ? 'border-emerald-300 bg-emerald-50 text-[#14532D] cursor-pointer'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer'
              }`}
            >
              {autoReadReplies ? (
                <Volume2 className="w-3.5 h-3.5 text-[#14532D]" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>Auto-read replies</span>
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  autoReadReplies ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={handleClearThread}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer whitespace-nowrap min-h-[34px]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>New Thread</span>
            </button>
          </div>
        </div>
      </section>

      {/* Non-Diagnostic Guardrail Strip */}
      {isSimple ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2 text-xs text-amber-950 shrink-0">
          For early help only. Always call a vet for sick birds.
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs text-slate-600 shrink-0">
          <strong className="font-medium text-slate-800">Early-Warning Advisor Only:</strong> {NON_DIAGNOSTIC_NOTE}
        </div>
      )}

      {/* Real API Error Banner (only shown if no inline error bubble is already rendered in thread) */}
      {errorMessage && !messages.some((m) => Boolean(m.error)) && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shrink-0"
        >
          <div className="flex items-start gap-2.5 text-xs text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-red-900">AI Advisor request failed</p>
              <p className="mt-0.5">{errorMessage}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
            {canRetryLastMessage && (
              <button
                type="button"
                onClick={onRetryLastMessage}
                disabled={sending}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retry</span>
              </button>
            )}
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss error"
              className="p-1 text-red-500 hover:text-red-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Chat Thread */}
      <section className="flex-1 min-h-[280px] max-h-[56vh] lg:min-h-0 lg:max-h-none overflow-y-auto rounded-3xl border border-gray-200 bg-white shadow-[0_1px_8px_rgba(11,43,24,0.03)] p-4 sm:p-6 space-y-5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-6 sm:py-8 gap-5">
            <button
              type="button"
              onClick={handleToggleListening}
              aria-pressed={isListening}
              aria-label={isListening ? 'Stop listening' : 'Tap to Speak'}
              className={`relative shrink-0 aspect-square w-24 h-24 rounded-full flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer ${
                isListening
                  ? 'bg-red-600 text-white ring-8 ring-red-100'
                  : 'bg-[#14532D] hover:bg-[#0B2B18] text-white ring-8 ring-[#EDF7F0]'
              }`}
            >
              {isListening ? (
                <MicOff className="w-10 h-10" />
              ) : (
                <Mic className="w-10 h-10" />
              )}
            </button>
            <div className="space-y-1">
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#0B2B18]">
                {isListening ? 'Listening… speak now' : 'Tap to Speak'}
              </h3>
              <p className="text-sm text-gray-500 max-w-sm">
                Ask about heat, water, or sick birds in {farm.name}. Replies can be read aloud in English.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full max-w-xl">
              {FARMER_QUICK_PROMPTS.map((item) => {
                const Icon =
                  item.id === 'hot'
                    ? Thermometer
                    : item.id === 'sick'
                    ? ShieldAlert
                    : ClipboardCheck;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={sending}
                    onClick={() => handleQuickPrompt(item.prompt)}
                    className={`rounded-2xl border px-4 py-3.5 text-left flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
                      item.id === 'sick'
                        ? 'border-amber-200 bg-amber-50/70 hover:bg-amber-100/70 text-[#0B2B18]'
                        : 'border-gray-200 bg-[#F8FAF9] hover:bg-[#EDF7F0] hover:border-emerald-200 text-[#0B2B18]'
                    }`}
                  >
                    <Icon
                      className={`w-5 h-5 shrink-0 ${
                        item.id === 'sick' ? 'text-amber-700' : 'text-[#15803D]'
                      }`}
                    />
                    <span className="text-sm font-semibold leading-snug">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isSpeaking = speakingMessageId === msg.id;
            const isErrorBubble = Boolean(msg.error);
            return (
              <div
                key={msg.id}
                className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.role === 'assistant' && (
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                      isErrorBubble
                        ? 'bg-red-100 text-red-700 border border-red-200'
                        : 'bg-[#14532D] text-white'
                    }`}
                  >
                    {isErrorBubble ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : (
                      <Bot className="w-4 h-4" />
                    )}
                  </div>
                )}

                <div
                  className={`max-w-[85%] lg:max-w-[75%] rounded-xl px-4 py-3 ${
                    msg.role === 'user'
                      ? 'bg-[#14532D] text-white text-sm'
                      : isErrorBubble
                      ? 'border border-red-200 bg-red-50/90 space-y-2.5 text-red-900'
                      : 'border border-slate-200 bg-slate-50/70 space-y-2'
                  }`}
                  role={isErrorBubble ? 'alert' : undefined}
                >
                  {msg.role === 'user' ? (
                    <p className="leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                  ) : isErrorBubble ? (
                    <>
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-red-900">
                          Unable to get AI Advisor reply
                        </p>
                        <p className="text-xs text-red-800 leading-relaxed whitespace-pre-wrap break-words">
                          {msg.error || msg.content}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-red-200/80">
                        <span className="text-[11px] text-red-700/80 tabular-nums">
                          {formatShortTime(msg.timestamp)}
                        </span>
                        <button
                          type="button"
                          onClick={onRetryLastMessage}
                          disabled={sending}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 transition-colors cursor-pointer disabled:opacity-50 min-h-[32px]"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {msg.safetyRefusal && (
                        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                          <span>
                            {viewMode === 'simple' ? (
                              <>
                                <strong className="font-semibold">Vet Safety First:</strong>{' '}
                                I cannot diagnose disease or give medicine doses. Follow the safe steps below and call a licensed vet.
                              </>
                            ) : (
                              <>
                                <strong className="font-semibold">Clinical Safety Guardrail:</strong>{' '}
                                Diagnosis and medication dosing refused deterministically before model invocation. Follow biosecurity isolation steps and consult a licensed veterinarian.
                              </>
                            )}
                          </span>
                        </div>
                      )}
                      {(() => {
                        const isSimpleView = viewMode === 'simple';
                        const structured = parseWayForwardReply(msg.content, isSimpleView);
                        if (structured.usedStructuredLayout) {
                          return (
                            <div className="space-y-3">
                              {structured.summary && (
                                <div className="space-y-1">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-[#15803D]">
                                    What&apos;s happening
                                  </p>
                                  <div className="text-sm leading-relaxed text-[#0B2B18]">
                                    <MarkdownText text={structured.summary} />
                                  </div>
                                </div>
                              )}
                              <div className="rounded-xl border border-emerald-200/80 bg-white px-3.5 py-3 space-y-2">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-[#14532D]">
                                  What to do next
                                </p>
                                <ul className="space-y-2">
                                  {structured.steps.map((step, idx) => (
                                    <li
                                      key={idx}
                                      className="flex items-start gap-2.5 text-sm leading-snug text-[#0B2B18]"
                                    >
                                      <span className="mt-0.5 w-4 h-4 rounded-full bg-[#EDF7F0] border border-emerald-300 text-[#15803D] flex items-center justify-center shrink-0">
                                        <Check className="w-2.5 h-2.5 stroke-[2.75]" />
                                      </span>
                                      <span className="min-w-0 flex-1">
                                        <MarkdownText text={step} />
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                              </div>
                              {structured.closingNote && (
                                <div className="text-xs font-medium leading-relaxed text-amber-900 bg-amber-50/70 border border-amber-200/80 rounded-xl px-3 py-2">
                                  <MarkdownText text={structured.closingNote} />
                                </div>
                              )}
                            </div>
                          );
                        }
                        return (
                          <MarkdownText
                            text={isSimpleView ? stripKbCitations(msg.content) : msg.content}
                          />
                        );
                      })()}
                      {viewMode === 'technical' && msg.citations && msg.citations.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {msg.citations.map((code) => (
                            <span
                              key={code}
                              className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#14532D]"
                            >
                              [{code}]
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="text-[10px] text-slate-500 pt-2 border-t border-slate-200/80">
                        {viewMode === 'simple'
                          ? 'Early warning help only — always call a vet for sick birds.'
                          : 'Early warning guidance only — not a veterinary diagnosis.'}
                      </p>
                    </>
                  )}
                  {!isErrorBubble && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums ${
                        msg.role === 'user' ? 'text-emerald-100/80 justify-end mt-1.5' : 'text-slate-400'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span>{formatShortTime(msg.timestamp)}</span>
                        {msg.role === 'assistant' && streamingMessageId === msg.id && sending ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-[#14532D] font-medium">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              Streaming · {elapsedSec.toFixed(1)}s
                            </span>
                          </>
                        ) : (
                          msg.role === 'assistant' && msg.source === 'gemini_live' && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Gemini Live</span>
                            </>
                          )
                        )}
                      </div>

                      {msg.role === 'assistant' && (() => {
                        const isLoadingVoice = loadingSpeechMessageId === msg.id;
                        return (
                          <button
                            type="button"
                            onClick={() => handleToggleSpeaker(msg)}
                            aria-label={
                              isSpeaking || isLoadingVoice
                                ? 'Stop Nigerian English voice reply'
                                : 'Listen in Nigerian English'
                            }
                            title={
                              isSpeaking || isLoadingVoice
                                ? 'Stop voice playback'
                                : 'Play warm Nigerian English voice reply'
                            }
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer min-h-[30px] ${
                              isSpeaking || isLoadingVoice
                                ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                                : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:text-[#14532D] hover:bg-emerald-50/50'
                            }`}
                          >
                            {isLoadingVoice ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Loading…</span>
                              </>
                            ) : isSpeaking ? (
                              <>
                                <Square className="w-3 h-3 fill-current" />
                                <span>Stop</span>
                              </>
                            ) : (
                              <>
                                <Volume2 className="w-3.5 h-3.5" />
                                <span>{isSimple ? 'Read Aloud' : 'Listen'}</span>
                              </>
                            )}
                          </button>
                        );
                      })()}
                    </div>
                  )}
                </div>

                {msg.role === 'user' && (
                  <div className="w-8 h-8 rounded-lg bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                    <UserIcon className="w-4 h-4" />
                  </div>
                )}
              </div>
            );
          })
        )}

        {sending && !streamingMessageId && (
          <div className="flex items-start gap-3" role="status" aria-live="polite">
            <div className="w-8 h-8 rounded-full bg-[#14532D] text-white flex items-center justify-center shrink-0 mt-0.5">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
            <div className="flex-1 max-w-[85%] lg:max-w-[70%] rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs tabular-nums">
                <span className="font-medium text-slate-900">
                  Analyzing · {elapsedSec.toFixed(1)}s
                </span>
                <span className="text-[11px] text-slate-500">
                  {farm.name}
                </span>
              </div>
              <div className="space-y-1.5 animate-pulse" aria-hidden="true">
                <div className="h-2.5 w-11/12 rounded bg-slate-200/80" />
                <div className="h-2.5 w-4/5 rounded bg-slate-200/70" />
                <div className="h-2.5 w-2/3 rounded bg-slate-200/60" />
              </div>
            </div>
          </div>
        )}
        <div ref={endRef} />
      </section>

      {/* Quick Prompts, Language Selector, & Voice-Enabled Composer */}
      <section className="space-y-2 shrink-0">
        {!isSimple && (
          <div className="flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => handleQuickPrompt(prompt)}
                disabled={sending}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-colors cursor-pointer disabled:opacity-60"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}
        {isSimple && messages.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {FARMER_QUICK_PROMPTS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleQuickPrompt(item.prompt)}
                disabled={sending}
                className="rounded-full border border-gray-200 bg-white px-3.5 py-2 text-xs font-semibold text-[#0B2B18] hover:bg-[#EDF7F0] hover:border-emerald-200 transition-colors cursor-pointer disabled:opacity-60"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        {/* Language Support Bar */}
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 mr-0.5">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>Language:</span>
            </span>

            <span
              className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-[#14532D]"
              aria-current="true"
            >
              <Check className="w-3 h-3" />
              <span>English</span>
            </span>

            {COMING_SOON_LANGUAGES.map((lang) => (
              <button
                key={lang}
                type="button"
                aria-disabled="true"
                title={`${lang} support is coming soon`}
                onClick={() => handleComingSoonLanguageClick(lang)}
                className="inline-flex items-center gap-1 rounded-md border border-dashed border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-400 hover:border-slate-300 hover:text-slate-500 cursor-pointer transition-colors"
              >
                <span>{lang}</span>
                <span className="text-[10px] text-slate-400">· Soon</span>
              </button>
            ))}

            {isListening && (
              <span
                role="status"
                aria-live="polite"
                className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-[11px] font-semibold text-red-700"
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600" />
                </span>
                <span>Listening...</span>
              </span>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-snug">
            Natural <strong className="font-semibold text-[#14532D]">Nigerian English AI voice</strong> active (with device fallback if offline).{' '}
            Local languages (<strong className="font-medium text-slate-600">Pidgin, Yoruba, Hausa</strong>) are coming soon.
          </p>
          {voiceFallbackNotice && (
            <p className="text-[11px] text-amber-800 leading-snug">{voiceFallbackNotice}</p>
          )}
        </div>

        {/* Non-intrusive Coming-Soon Language Toast */}
        {languageToast && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-blue-200 bg-blue-50/80 px-3.5 py-2 text-xs text-blue-900 flex items-center justify-between gap-2"
          >
            <span>{languageToast}</span>
            <button
              type="button"
              onClick={() => setLanguageToast(null)}
              aria-label="Dismiss language notice"
              className="text-blue-600 hover:text-blue-900 cursor-pointer shrink-0 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Voice Unsupported / Permission Denied Inline Banner */}
        {voiceError && (
          <div
            role="alert"
            className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900 flex items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{voiceError}</span>
            </div>
            <button
              type="button"
              onClick={() => setVoiceError(null)}
              aria-label="Dismiss voice message"
              className="text-amber-700 hover:text-amber-950 cursor-pointer shrink-0 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-stretch gap-2">
          <button
            type="button"
            onClick={handleToggleListening}
            title={isListening ? 'Stop listening' : 'Speak in English'}
            aria-label={isListening ? 'Stop listening' : 'Speak in English'}
            aria-pressed={isListening}
            className={`relative inline-flex items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 min-h-[44px] min-w-[44px] ${
              isListening
                ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100 ring-2 ring-red-200/70'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-emerald-50/60 hover:border-emerald-300 hover:text-[#14532D]'
            }`}
          >
            {isListening ? (
              <>
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-red-600" />
                </span>
                <MicOff className="w-4 h-4" />
                <span className="hidden sm:inline">Stop</span>
              </>
            ) : (
              <>
                <Mic className="w-4 h-4" />
                <span className="hidden sm:inline">Speak</span>
              </>
            )}
          </button>

          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder={
              isListening
                ? 'Listening in English… speak clearly into your microphone'
                : viewMode === 'simple'
                ? 'Ask about heat, water, or sick birds…'
                : `Ask in English about ${farm.name}'s camera timeline, sensor trends, or alerts…`
            }
            aria-label="Message AI Poultry Advisor"
            className={`flex-1 min-w-0 rounded-xl border bg-white px-4 py-3 text-sm text-slate-900 focus:outline-none focus:ring-2 min-h-[44px] ${
              isListening
                ? 'border-red-300 focus:ring-red-200'
                : 'border-slate-300 focus:ring-[#14532D]/30'
            }`}
          />
          <button
            type="submit"
            disabled={sending || !inputValue.trim()}
            aria-label="Send message"
            className="inline-flex items-center justify-center gap-2 rounded-full bg-[#14532D] px-5 py-3 text-sm font-semibold text-white hover:bg-[#0B2B18] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0 min-h-[44px] min-w-[44px]"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </section>
    </div>
  );
}
