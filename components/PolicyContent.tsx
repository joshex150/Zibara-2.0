'use client';

import React, { type ReactNode } from 'react';

type PolicyContentProps = {
  lines: unknown;
  fallback: string[];
  tokens?: Record<string, string>;
};

const EMAIL_PATTERN = /[\w.+-]+@[\w-]+\.[\w.-]+/g;

// Renders **bold** spans and turns email addresses into mailto links.
function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const boldParts = text.split(/\*\*(.+?)\*\*/g);
  boldParts.forEach((part, partIndex) => {
    const isBold = partIndex % 2 === 1;
    const emailPieces: ReactNode[] = [];
    let cursor = 0;
    for (const match of part.matchAll(EMAIL_PATTERN)) {
      const start = match.index ?? 0;
      if (start > cursor) emailPieces.push(part.slice(cursor, start));
      emailPieces.push(
        <a key={`${partIndex}-${start}`} href={`mailto:${match[0]}`} className="text-zibara-cream underline underline-offset-2 hover:text-zibara-gold transition-colors">
          {match[0]}
        </a>,
      );
      cursor = start + match[0].length;
    }
    if (cursor < part.length) emailPieces.push(part.slice(cursor));
    nodes.push(isBold ? <strong key={partIndex} className="font-normal text-zibara-cream/90">{emailPieces}</strong> : <React.Fragment key={partIndex}>{emailPieces}</React.Fragment>);
  });
  return nodes;
}

type Block =
  | { kind: 'subhead' | 'paragraph' | 'note' | 'italic'; text: string }
  | { kind: 'bullets'; items: string[] };
type Section = { heading: string; blocks: Block[] };

function parseSections(lines: string[]): Section[] {
  const sections: Section[] = [];
  let current: Section = { heading: '', blocks: [] };
  const pushCurrent = () => {
    if (current.heading || current.blocks.length) sections.push(current);
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('## ')) {
      pushCurrent();
      current = { heading: line.slice(3).trim(), blocks: [] };
    } else if (line.startsWith('### ')) {
      current.blocks.push({ kind: 'subhead', text: line.slice(4).trim() });
    } else if (line.startsWith('• ') || line.startsWith('- ')) {
      const lastBlock = current.blocks[current.blocks.length - 1];
      const item = line.slice(2).trim();
      if (lastBlock?.kind === 'bullets') lastBlock.items.push(item);
      else current.blocks.push({ kind: 'bullets', items: [item] });
    } else if (line.startsWith('> ')) {
      current.blocks.push({ kind: 'note', text: line.slice(2).trim() });
    } else if (/^\*[^*].*\*$/.test(line)) {
      current.blocks.push({ kind: 'italic', text: line.slice(1, -1).trim() });
    } else {
      current.blocks.push({ kind: 'paragraph', text: line });
    }
  }
  pushCurrent();
  return sections;
}

export default function PolicyContent({ lines, fallback, tokens }: PolicyContentProps) {
  const sourceLines = Array.isArray(lines) && lines.length
    ? lines.filter((line): line is string => typeof line === 'string')
    : fallback;
  const substituted = tokens
    ? sourceLines.map((line) => line.replace(/\{(\w+)\}/g, (whole, name) => tokens[name] ?? whole))
    : sourceLines;
  const sections = parseSections(substituted);

  return (
    <div className="space-y-6 text-[11px] md:text-xs font-mono leading-loose text-zibara-cream/75">
      {sections.map((section, sectionIndex) => (
        <div key={sectionIndex} className="bg-zibara-deep/50 border border-zibara-cream/10 p-6 md:p-8">
          {section.heading && (
            <h2 className="text-xs md:text-sm font-mono uppercase tracking-[0.25em] text-zibara-cream mb-5">
              {section.heading}
            </h2>
          )}
          {section.blocks.map((block, blockIndex) => {
            if (block.kind === 'bullets') {
              return (
                <ul key={blockIndex} className="space-y-2 pl-4 mb-4 last:mb-0">
                  {block.items.map((item, itemIndex) => (
                    <li key={itemIndex}>· {renderInline(item)}</li>
                  ))}
                </ul>
              );
            }
            if (block.kind === 'subhead') {
              return <p key={blockIndex} className="text-zibara-cream/90 uppercase tracking-[0.2em] mb-2 mt-4 first:mt-0">{renderInline(block.text)}</p>;
            }
            if (block.kind === 'note') {
              return <p key={blockIndex} className="p-4 bg-zibara-crimson/10 border border-zibara-cream/10 mb-4 last:mb-0">{renderInline(block.text)}</p>;
            }
            if (block.kind === 'italic') {
              return <p key={blockIndex} className="italic text-zibara-cream/70 mb-4 last:mb-0">{renderInline(block.text)}</p>;
            }
            return <p key={blockIndex} className="mb-4 last:mb-0">{renderInline(block.text)}</p>;
          })}
        </div>
      ))}
    </div>
  );
}
