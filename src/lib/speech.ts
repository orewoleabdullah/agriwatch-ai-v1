export type SupportedLanguage = 'English';
export type ComingSoonLanguage = 'Pidgin' | 'Yoruba' | 'Hausa';

export const COMING_SOON_LANGUAGES: readonly ComingSoonLanguage[] = [
  'Pidgin',
  'Yoruba',
  'Hausa',
];

export const UNSUPPORTED_SPEECH_MESSAGE =
  "Voice input isn't supported in this browser. Please use Chrome or Edge.";

export const MIC_PERMISSION_DENIED_MESSAGE =
  'Microphone permission denied. Allow mic access in your browser bar (or open the published app in a new Chrome/Edge tab—AI Studio preview frames can block mic access).';

export const NO_SPEECH_MESSAGE = 'No speech detected. Try speaking again.';

export interface SpeechVoiceLike {
  lang: string;
  name: string;
  default?: boolean;
}

/**
 * Strips Markdown formatting (headings, emphasis, code fences, links, bullets, blockquotes)
 * so Web Speech API Text-to-Speech reads AI replies cleanly and naturally.
 */
export function stripMarkdownForSpeech(raw: string): string {
  if (!raw) return '';
  let text = raw;

  // Remove fenced code blocks while preserving short readable content
  text = text.replace(/```[\w-]*\n?([\s\S]*?)```/g, (_match, body: string) =>
    body.trim() ? ` ${body.trim()} ` : ' '
  );

  // Convert Markdown links [label](url) -> label
  text = text.replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1');

  // Remove inline backticks
  text = text.replace(/`([^`]+)`/g, '$1');

  // Remove image syntax ![alt](url) -> alt
  text = text.replace(/!\[([^\]]*)\]\((?:[^)]+)\)/g, '$1');

  // Strip heading hashes, blockquotes, horizontal rules, and list markers per line
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) return '';
      return trimmed
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s+/, '')
        .replace(/^[-*+•]\s+/, '')
        .replace(/^\d+[.)]\s+/, '');
    })
    .filter(Boolean)
    .join('. ');

  // Strip bold, italic, and strikethrough markers
  text = text
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1');

  // Clean stray markdown symbols and normalize punctuation/spaces
  text = text
    .replace(/[#*_~|>]+/g, ' ')
    .replace(/\.{2,}/g, '.')
    .replace(/\s+\./g, '.')
    .replace(/:\./g, ':')
    .replace(/\?\./g, '?')
    .replace(/!\./g, '!')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}

/**
 * Selects the best available English voice with preference order:
 * en-NG -> en-GB -> en-US -> any other en-* locale.
 */
export function pickPreferredEnglishVoice<T extends SpeechVoiceLike>(
  voices: readonly T[]
): T | undefined {
  if (!Array.isArray(voices) || voices.length === 0) return undefined;

  const preferredOrder = ['en-ng', 'en-gb', 'en-us'];
  for (const locale of preferredOrder) {
    const exact = voices.find((v) => v.lang.toLowerCase().replace('_', '-') === locale);
    if (exact) return exact;
  }

  for (const locale of preferredOrder) {
    const prefixMatch = voices.find((v) =>
      v.lang.toLowerCase().replace('_', '-').startsWith(locale)
    );
    if (prefixMatch) return prefixMatch;
  }

  return voices.find((v) => v.lang.toLowerCase().startsWith('en'));
}

/**
 * Combines pre-existing draft text with final and interim SpeechRecognition transcripts.
 */
export function mergeSpeechTranscript(
  baseText: string,
  finalTranscript: string,
  interimTranscript: string
): string {
  const parts = [baseText.trim(), finalTranscript.trim(), interimTranscript.trim()].filter(
    Boolean
  );
  return parts.join(' ');
}

/**
 * Maps Web Speech API error codes into clear, user-friendly guidance.
 */
export function formatSpeechRecognitionError(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'permission-denied':
    case 'service-not-allowed':
      return MIC_PERMISSION_DENIED_MESSAGE;
    case 'audio-capture':
      return 'No working microphone was detected. Check your audio input device and try again.';
    case 'no-speech':
      return NO_SPEECH_MESSAGE;
    case 'network':
      return 'Voice recognition encountered a network error. Please try again or type your message.';
    default:
      return UNSUPPORTED_SPEECH_MESSAGE;
  }
}

export function formatComingSoonToast(language: ComingSoonLanguage): string {
  return `${language} support is coming soon—continuing in English for now.`;
}
