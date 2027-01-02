/**
 * Pure parser that turns an Ask Helper reply into a clean, scannable
 * "What's happening" + "What to do next" card structure and hides raw
 * `[KB-...]` citations when Simple View is active.
 */

export interface WayForwardReply {
  summary: string;
  steps: string[];
  closingNote: string | null;
  usedStructuredLayout: boolean;
}

const KB_INLINE_RE = /\s*`?\[KB-[A-Z]+-\d+\]`?/gi;

export function stripKbCitations(text: string): string {
  return String(text || '')
    .replace(KB_INLINE_RE, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .trim();
}

function cleanLinePrefix(line: string, re: RegExp): string {
  return line.replace(re, '').replace(/^\*\*|\*\*$/g, '').trim();
}

export function parseWayForwardReply(
  rawText: string,
  hideCitations: boolean
): WayForwardReply {
  const prepared = hideCitations ? stripKbCitations(rawText) : String(rawText || '').trim();
  const lines = prepared
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      summary: '',
      steps: [],
      closingNote: null,
      usedStructuredLayout: false,
    };
  }

  const summaryParts: string[] = [];
  const steps: string[] = [];
  const trailingParts: string[] = [];
  let seenBullet = false;

  for (const rawLine of lines) {
    // Drop pure section headers like "Do this next:" or "### What to do next"
    if (/^(?:#{1,4}\s*)?(?:\*\*)?(?:do this next|what to do next|next steps?|immediate steps?|action steps?)(?:\*\*)?:?$/i.test(rawLine)) {
      continue;
    }

    const bulletMatch = rawLine.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bulletMatch) {
      seenBullet = true;
      const item = bulletMatch[1].trim();
      if (item) steps.push(item);
      continue;
    }

    // Strip "Right now:" or "What's happening:" prefix cleanly
    const cleaned = cleanLinePrefix(
      rawLine,
      /^(?:#{1,4}\s*)?(?:\*\*)?(?:right now|what(?:'|’)?s happening|status)(?:\*\*)?:\s*/i
    );

    if (!cleaned) continue;

    if (!seenBullet) {
      summaryParts.push(cleaned);
    } else {
      trailingParts.push(cleaned);
    }
  }

  return {
    summary: summaryParts.join(' ').trim(),
    steps,
    closingNote: trailingParts.length > 0 ? trailingParts.join(' ').trim() : null,
    usedStructuredLayout: steps.length > 0,
  };
}
