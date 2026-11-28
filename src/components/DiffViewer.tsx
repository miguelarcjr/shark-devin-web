'use client';

import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileDiff, Search } from 'lucide-react';

interface ParsedFileDiff {
  repo: string;
  filePath: string;
  additions: number;
  deletions: number;
  lines: string[];
}

function parseUnifiedDiff(repo: string, rawDiff: string): ParsedFileDiff[] {
  if (!rawDiff.trim()) return [];
  const sections = rawDiff.split(/^diff --git /m).filter(Boolean);
  return sections.map((sec) => {
    const rawLines = sec.split(/\r?\n/);
    const header = rawLines[0] || '';
    const m = header.match(/b\/(.+)$/);
    const filePath = m ? m[1].trim() : 'arquivo';
    let additions = 0;
    let deletions = 0;
    for (const line of rawLines.slice(1)) {
      if (line.startsWith('+') && !line.startsWith('+++')) additions++;
      if (line.startsWith('-') && !line.startsWith('---')) deletions++;
    }
    return {
      repo,
      filePath,
      additions,
      deletions,
      lines: rawLines.slice(1)
    };
  });
}

export function DiffViewer({ diffsByRepo }: { diffsByRepo: Record<string, string> }) {
  const [filter, setFilter] = useState('');
  const [collapsedMap, setCollapsedMap] = useState<Record<string, boolean>>({});

  const parsedFiles = useMemo(() => {
    const all: ParsedFileDiff[] = [];
    for (const [repo, diff] of Object.entries(diffsByRepo)) {
      all.push(...parseUnifiedDiff(repo, diff));
    }
    const q = filter.trim().toLowerCase();
    if (!q) return all;
    return all.filter((f) => f.filePath.toLowerCase().includes(q) || f.repo.toLowerCase().includes(q));
  }, [diffsByRepo, filter]);

  const totals = useMemo(() => {
    return parsedFiles.reduce(
      (acc, f) => ({
        files: acc.files + 1,
        adds: acc.adds + f.additions,
        dels: acc.dels + f.deletions
      }),
      { files: 0, adds: 0, dels: 0 }
    );
  }, [parsedFiles]);

  if (Object.values(diffsByRepo).every((d) => !d.trim())) {
    return (
      <div className="p-8 text-center text-xs text-white/45">
        Nenhuma alteração comitada no diff ainda.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="p-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2 bg-[#161616]">
        <div className="relative flex-1 max-w-[260px]">
          <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-2" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar arquivos modificados..."
            className="w-full h-7 pl-8 pr-2 rounded-md bg-[#1f1f1f] border border-white/[0.08] text-xs text-white/90 placeholder:text-white/40 focus:outline-none focus:border-[#49b0ff]/50"
          />
        </div>
        <div className="text-xs font-mono text-white/60 flex items-center gap-2">
          <span>{totals.files} arquivos</span>
          <span className="text-[#00ec7e]">+{totals.adds}</span>
          <span className="text-[#f53b3a]">-{totals.dels}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {parsedFiles.map((f) => {
          const key = `${f.repo}/${f.filePath}`;
          const collapsed = Boolean(collapsedMap[key]);
          return (
            <div key={key} className="rounded-xl border border-white/[0.08] bg-[#191919] overflow-hidden">
              <button
                type="button"
                onClick={() => setCollapsedMap((m) => ({ ...m, [key]: !m[key] }))}
                className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-[#1c1c1c] border-b border-white/[0.06] text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {collapsed ? <ChevronRight className="w-3.5 h-3.5 text-white/50" /> : <ChevronDown className="w-3.5 h-3.5 text-white/50" />}
                  <FileDiff className="w-3.5 h-3.5 text-[#49b0ff] shrink-0" />
                  <span className="text-xs font-mono text-white/90 truncate">{key}</span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-mono shrink-0">
                  <span className="text-[#00ec7e]">+{f.additions}</span>
                  <span className="text-[#f53b3a]">-{f.deletions}</span>
                </div>
              </button>

              {!collapsed && (
                <div className="bg-[#111111] overflow-x-auto font-mono text-[12px] leading-[1.55]">
                  {f.lines.map((line, i) => {
                    const isAdd = line.startsWith('+') && !line.startsWith('+++');
                    const isDel = line.startsWith('-') && !line.startsWith('---');
                    const isHunk = line.startsWith('@@');
                    return (
                      <div
                        key={i}
                        className={`px-3 whitespace-pre ${
                          isAdd
                            ? 'bg-[#00ec7e]/[0.1] text-[#b8f7d4]'
                            : isDel
                              ? 'bg-[#f53b3a]/[0.11] text-[#ffb4b4]'
                              : isHunk
                                ? 'bg-[#49b0ff]/[0.08] text-[#49b0ff]'
                                : 'text-white/60'
                        }`}
                      >
                        {line || ' '}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
