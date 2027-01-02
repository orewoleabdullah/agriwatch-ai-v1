import assert from 'node:assert/strict';
import test from 'node:test';
import {
  COMING_SOON_LANGUAGES,
  formatComingSoonToast,
  formatSpeechRecognitionError,
  mergeSpeechTranscript,
  MIC_PERMISSION_DENIED_MESSAGE,
  NIGERIAN_ENGLISH_VOICE_STYLE,
  NO_SPEECH_MESSAGE,
  pickPreferredEnglishVoice,
  sanitizeTextForTts,
  shouldFallbackToBrowserSpeech,
  stripMarkdownForSpeech,
  UNSUPPORTED_SPEECH_MESSAGE,
} from './speech.ts';

test('stripMarkdownForSpeech removes headings, bold, bullets, links, and code blocks cleanly', () => {
  const md = [
    '## Temperature Check',
    '',
    'House is at **31.2°C** (*above* target).',
    '- Check the [exhaust fan guide](https://example.com/fans)',
    '- Verify `drinker` pressure',
    '> Early warning only.',
    '---',
    '```',
    'Temp: 31.2C',
    '```',
  ].join('\n');

  const spoken = stripMarkdownForSpeech(md);
  assert.doesNotMatch(spoken, /[#*`[\]>]|https:\/\//);
  assert.match(spoken, /Temperature Check/);
  assert.match(spoken, /31\.2°C/);
  assert.match(spoken, /exhaust fan guide/);
  assert.match(spoken, /drinker pressure/);
  assert.match(spoken, /Early warning only/);
  assert.match(spoken, /Temp: 31\.2C/);
});

test('pickPreferredEnglishVoice prioritizes en-NG, then en-GB, then en-US, then any en-*', () => {
  const fr = { lang: 'fr-FR', name: 'French' };
  const enUs = { lang: 'en-US', name: 'US English' };
  const enGb = { lang: 'en-GB', name: 'UK English' };
  const enNg = { lang: 'en-NG', name: 'Nigerian English' };
  const enAu = { lang: 'en-AU', name: 'Australian English' };

  assert.equal(pickPreferredEnglishVoice([fr, enUs, enGb, enNg])?.lang, 'en-NG');
  assert.equal(pickPreferredEnglishVoice([fr, enUs, enGb])?.lang, 'en-GB');
  assert.equal(pickPreferredEnglishVoice([fr, enAu, enUs])?.lang, 'en-US');
  assert.equal(pickPreferredEnglishVoice([fr, enAu])?.lang, 'en-AU');
  assert.equal(pickPreferredEnglishVoice([fr]), undefined);
  assert.equal(pickPreferredEnglishVoice([]), undefined);
});

test('mergeSpeechTranscript appends final and interim text cleanly without extra spaces', () => {
  assert.equal(mergeSpeechTranscript('', 'Check house A', 'temperature'), 'Check house A temperature');
  assert.equal(mergeSpeechTranscript('Existing note', 'and humidity', ''), 'Existing note and humidity');
  assert.equal(mergeSpeechTranscript('  ', '  Hello ', ' '), 'Hello');
  assert.equal(mergeSpeechTranscript('', '', ''), '');
});

test('formatSpeechRecognitionError maps browser error codes to clear guidance', () => {
  assert.equal(formatSpeechRecognitionError('not-allowed'), MIC_PERMISSION_DENIED_MESSAGE);
  assert.equal(formatSpeechRecognitionError('permission-denied'), MIC_PERMISSION_DENIED_MESSAGE);
  assert.equal(formatSpeechRecognitionError('service-not-allowed'), MIC_PERMISSION_DENIED_MESSAGE);
  assert.match(formatSpeechRecognitionError('audio-capture'), /microphone/i);
  assert.equal(formatSpeechRecognitionError('no-speech'), NO_SPEECH_MESSAGE);
  assert.match(formatSpeechRecognitionError('network'), /network/i);
  assert.equal(formatSpeechRecognitionError('unknown-code'), UNSUPPORTED_SPEECH_MESSAGE);
});

test('COMING_SOON_LANGUAGES and toast formatting cover Pidgin, Yoruba, and Hausa', () => {
  assert.deepEqual([...COMING_SOON_LANGUAGES], ['Pidgin', 'Yoruba', 'Hausa']);
  assert.equal(
    formatComingSoonToast('Yoruba'),
    'Yoruba support is coming soon—continuing in English for now.'
  );
  assert.equal(
    formatComingSoonToast('Pidgin'),
    'Pidgin support is coming soon—continuing in English for now.'
  );
});

test('NIGERIAN_ENGLISH_VOICE_STYLE and sanitizeTextForTts keep speech natural and sentence-bounded', () => {
  assert.match(NIGERIAN_ENGLISH_VOICE_STYLE, /Nigerian English/i);
  assert.match(NIGERIAN_ENGLISH_VOICE_STYLE, /syllable-timed/i);

  const longText = '**Open curtains now.** Give birds fresh cool water. Check the fan belt carefully. Watch birds closely.';
  const cleaned = sanitizeTextForTts(longText, 60);
  assert.doesNotMatch(cleaned, /\*\*/);
  assert.ok(cleaned.length <= 60);
  assert.match(cleaned, /\.$/);

  assert.equal(shouldFallbackToBrowserSpeech(0), true);
  assert.equal(shouldFallbackToBrowserSpeech(503), true);
  assert.equal(shouldFallbackToBrowserSpeech(429), true);
  assert.equal(shouldFallbackToBrowserSpeech(400), false);
});

