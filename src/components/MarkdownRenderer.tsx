'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { marked } from 'marked';
import type { CitationTarget } from '@/lib/types';

export function parseCitationString(raw: string, fallbackRepo = ''): CitationTarget | null {
  const cleaned = raw.trim().replace(/^`|`$/g, '');
  const m = cleaned.match(
    /^(?:([a-z0-9_-]+)\/)?([A-Za-z0-9_.\-\/]+\.[A-Za-z0-9]+):L?(\d+)(?:-L?(\d+))?$/i
  );
  if (!m) return null;
  const repo = m[1] || fallbackRepo;
  const relPath = m[2].replace(/\\/g, '/');
  return {
    raw: cleaned,
    repo,
    path: relPath,
    startLine: Number(m[3]),
    endLine: m[4] ? Number(m[4]) : Number(m[3])
  };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function injectCitationButtons(html: string): string {
  const citationRegex =
    /(?:([a-z0-9_-]+)\/)?((?:src|tests?|app|lib|packages)\/[A-Za-z0-9_.\-\/]+\.(?:tsx?|jsx?|mjs|json|java|go|py|rs|xml|gradle|mod)|package\.json|pom\.xml|build\.gradle|go\.mod|README\.md):L?(\d+)(?:-L?(\d+))?/gi;

  // Replace inside <code>...</code> first, then plain text outside HTML tags
  let out = html.replace(
    new RegExp(`<code>(${citationRegex.source})</code>`, 'gi'),
    (_full, inner: string) =>
      `<button type="button" data-citation="${escapeHtml(inner)}" class="devin-citation-pill">${escapeHtml(inner)}</button>`
  );

  // Also replace bare citations in text nodes (split on tags)
  const parts = out.split(/(<[^>]+>)/g);
  let insideButtonOrPre = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.startsWith('<')) {
      const lower = part.toLowerCase();
      if (lower.startsWith('<button') || lower.startsWith('<pre')) insideButtonOrPre++;
      if (lower.startsWith('</button') || lower.startsWith('</pre')) insideButtonOrPre = Math.max(0, insideButtonOrPre - 1);
      continue;
    }
    if (insideButtonOrPre === 0) {
      parts[i] = part.replace(
        citationRegex,
        (match) =>
          `<button type="button" data-citation="${escapeHtml(match)}" class="devin-citation-pill">${escapeHtml(match)}</button>`
      );
    }
  }
  return parts.join('');
}

export function MarkdownRenderer({
  content,
  defaultRepo = '',
  onCitationClick,
  className = ''
}: {
  content: string;
  defaultRepo?: string;
  onCitationClick?: (citation: CitationTarget) => void;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  const renderedHtml = useMemo(() => {
    const renderer = new marked.Renderer();
    renderer.code = ({ text, lang }) => {
      if ((lang || '').toLowerCase() === 'mermaid') {
        return `<div class="mermaid-shell my-4 rounded-xl bg-[#0f0f0f] border border-white/[0.08] p-4 overflow-x-auto" data-mermaid="${escapeHtml(text)}"><pre class="text-xs text-white/60 font-mono">${escapeHtml(text)}</pre></div>`;
      }
      return `<pre><code class="language-${escapeHtml(lang || 'text')}">${escapeHtml(text)}</code></pre>`;
    };

    const rawHtml = marked.parse(content || '', {
      renderer,
      gfm: true,
      breaks: false
    }) as string;

    return injectCitationButtons(rawHtml);
  }, [content]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const mermaidNodes = Array.from(root.querySelectorAll<HTMLElement>('[data-mermaid]'));
    if (mermaidNodes.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const mod = await import('mermaid');
        const mermaid = mod.default;
        mermaid.initialize({
          startOnLoad: false,
          theme: 'dark',
          securityLevel: 'loose',
          fontFamily: 'Inter, sans-serif'
        });
        for (let i = 0; i < mermaidNodes.length; i++) {
          if (cancelled) break;
          const node = mermaidNodes[i];
          const src = node.getAttribute('data-mermaid') || '';
          if (!src.trim()) continue;
          try {
            const id = `shark-mermaid-${Date.now()}-${i}`;
            const { svg } = await mermaid.render(id, src);
            if (!cancelled) {
              node.innerHTML = svg;
            }
          } catch {
            // Keep preformatted fallback on invalid diagram syntax
          }
        }
      } catch {}
    })();

    return () => {
      cancelled = true;
    };
  }, [renderedHtml]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>('[data-citation]');
    if (!target) return;
    const raw = target.getAttribute('data-citation');
    if (!raw) return;
    const parsed = parseCitationString(raw, defaultRepo);
    if (parsed && onCitationClick) {
      onCitationClick(parsed);
    }
  };

  return (
    <div
      ref={containerRef}
      onClick={handleClick}
      className={`devin-prose ${className}`}
      dangerouslySetInnerHTML={{ __html: renderedHtml }}
    />
  );
}
