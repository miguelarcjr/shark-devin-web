'use client';

import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, FileCode2 } from 'lucide-react';

function langBadge(filePath: string): { label: string; color: string } {
  if (filePath.endsWith('.ts') || filePath.endsWith('.tsx')) return { label: 'TS', color: 'text-[#49b0ff]' };
  if (filePath.endsWith('.java')) return { label: 'JAVA', color: 'text-[#f58e3a]' };
  if (filePath.endsWith('.go')) return { label: 'GO', color: 'text-[#00ec7e]' };
  if (filePath.endsWith('.json')) return { label: '{}', color: 'text-amber-300' };
  if (filePath.endsWith('.md')) return { label: 'MD', color: 'text-white/70' };
  return { label: 'FILE', color: 'text-white/60' };
}

export function EvidenceCodeCard({
  repo,
  filePath,
  content,
  fullContent,
  startLine = 1,
  endLine,
  highlighted = false,
  defaultCollapsed = false
}: {
  repo: string;
  filePath: string;
  content: string;
  fullContent?: string;
  startLine?: number;
  endLine?: number;
  highlighted?: boolean;
  defaultCollapsed?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [showFull, setShowFull] = useState(false);
  const [copied, setCopied] = useState(false);

  const badge = langBadge(filePath);
  const activeText = showFull && fullContent ? fullContent : content;
  const activeStart = showFull && fullContent ? 1 : startLine;
  const lines = activeText.split(/\r?\n/);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activeText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`rounded-xl border overflow-hidden transition-colors ${
        highlighted
          ? 'border-[#49b0ff]/60 bg-[#191919] shadow-[0_0_0_1px_rgba(73,176,255,0.2)]'
          : 'border-white/[0.08] bg-[#191919]'
      }`}
    >
      <div className="px-3 py-2 flex items-center justify-between gap-2 bg-[#1a1a1a] border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          className="flex items-center gap-2 min-w-0 text-left"
        >
          {collapsed ? <ChevronRight className="w-3.5 h-3.5 text-white/50 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 text-white/50 shrink-0" />}
          <span className={`text-[10px] font-mono font-bold shrink-0 ${badge.color}`}>{badge.label}</span>
          <FileCode2 className="w-3.5 h-3.5 text-white/40 shrink-0" />
          <span className="text-xs font-mono text-white/90 truncate">
            {repo ? `${repo}/${filePath}` : filePath}
          </span>
          {startLine && (
            <span className="text-[11px] font-mono text-[#49b0ff]/85 shrink-0">
              L{startLine}
              {endLine && endLine !== startLine ? `-L${endLine}` : ''}
            </span>
          )}
        </button>

        <div className="flex items-center gap-1.5 shrink-0">
          {fullContent && fullContent !== content && (
            <button
              type="button"
              onClick={() => setShowFull((v) => !v)}
              className="px-2 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-white/75"
            >
              {showFull ? 'Mostrar trecho' : `Mostrar arquivo todo (${fullContent.split(/\r?\n/).length} linhas)`}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            title="Copiar código"
            className="p-1 rounded hover:bg-white/[0.08] text-white/55 hover:text-white"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#00ec7e]" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="bg-[#111111] overflow-x-auto max-h-[360px] overflow-y-auto font-mono text-[12px] leading-[1.55]">
          <table className="w-full border-collapse">
            <tbody>
              {lines.map((lineText, idx) => {
                const ln = activeStart + idx;
                const isTarget =
                  startLine !== undefined && ln >= startLine && ln <= (endLine ?? startLine);
                return (
                  <tr
                    key={ln}
                    className={isTarget && showFull ? 'bg-[#49b0ff]/[0.12]' : 'hover:bg-white/[0.025]'}
                  >
                    <td className="w-11 px-2.5 text-right select-none text-white/30 border-r border-white/[0.05] align-top">
                      {ln}
                    </td>
                    <td className="px-3 whitespace-pre text-white/85">{lineText || ' '}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
