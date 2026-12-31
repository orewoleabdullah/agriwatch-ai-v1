import React from 'react';

interface MarkdownTextProps {
  text: string;
  className?: string;
}

function renderInline(line: string, keyPrefix: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(line);
  let idx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-slate-900">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={`${keyPrefix}-i-${idx}`} className="italic text-slate-600">
          {raw.slice(1, -1)}
        </em>
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="font-mono text-[12px] bg-slate-100 text-slate-800 px-1 py-0.5 rounded"
        >
          {raw.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + raw.length;
    idx += 1;
    match = regex.exec(line);
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

export function MarkdownText({ text, className = '' }: MarkdownTextProps) {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];
  let listType: 'ul' | 'ol' | null = null;

  const flushList = (key: string) => {
    if (!listType || listItems.length === 0) return;
    if (listType === 'ul') {
      elements.push(
        <ul key={key} className="list-disc pl-5 space-y-1 text-slate-700">
          {listItems}
        </ul>
      );
    } else {
      elements.push(
        <ol key={key} className="list-decimal pl-5 space-y-1 text-slate-700">
          {listItems}
        </ol>
      );
    }
    listItems = [];
    listType = null;
  };

  lines.forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(`list-${index}`);
      return;
    }

    if (line.startsWith('- ') || line.startsWith('* ')) {
      if (listType && listType !== 'ul') flushList(`list-${index}`);
      listType = 'ul';
      listItems.push(
        <li key={`li-${index}`} className="leading-relaxed">
          {renderInline(line.slice(2), `li-${index}`)}
        </li>
      );
      return;
    }

    const orderedMatch = line.match(/^(\d+)\.\s+(.*)$/);
    if (orderedMatch) {
      if (listType && listType !== 'ol') flushList(`list-${index}`);
      listType = 'ol';
      listItems.push(
        <li key={`ol-${index}`} className="leading-relaxed">
          {renderInline(orderedMatch[2], `ol-${index}`)}
        </li>
      );
      return;
    }

    flushList(`list-${index}`);

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const cls =
        level === 1
          ? 'text-base font-semibold text-slate-900 pt-1'
          : level === 2
          ? 'text-sm font-semibold text-slate-900 pt-1'
          : 'text-sm font-semibold text-slate-800 pt-0.5';
      elements.push(
        <p key={`h-${index}`} className={cls}>
          {renderInline(headingMatch[2], `h-${index}`)}
        </p>
      );
      return;
    }

    elements.push(
      <p key={`p-${index}`} className="leading-relaxed text-slate-700">
        {renderInline(line, `p-${index}`)}
      </p>
    );
  });

  flushList('list-end');

  return <div className={`space-y-2.5 text-sm ${className}`}>{elements}</div>;
}
