'use client';

import React, { use, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  Loader2,
  Minimize2,
  RefreshCw,
  Sparkles,
  X
} from 'lucide-react';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';
import { EvidenceCodeCard } from '@/components/EvidenceCodeCard';
import type { CitationTarget, RepoItem, WikiPageItem } from '@/lib/types';

export default function WikiRepoPage({
  params
}: {
  params: Promise<{ repoId: string; slug?: string[] }>;
}) {
  const { repoId, slug } = use(params);
  const router = useRouter();
  const activeSlug = slug && slug.length > 0 ? slug.join('/') : 'repo-note';

  const [repo, setRepo] = useState<RepoItem | null>(null);
  const [branch, setBranch] = useState('');
  const [branches, setBranches] = useState<string[]>([]);
  const [commitsBehindWiki, setCommitsBehindWiki] = useState(0);
  const [pages, setPages] = useState<WikiPageItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [reindexing, setReindexing] = useState<'incremental' | 'full' | null>(null);

  const [showFilesBar, setShowFilesBar] = useState(false);
  const [citedCard, setCitedCard] = useState<{
    repo: string;
    path: string;
    content: string;
    fullContent: string;
    startLine: number;
    endLine: number;
  } | null>(null);

  const [askText, setAskText] = useState('');
  const [askSubMode, setAskSubMode] = useState<'auto' | 'qa' | 'plan'>('auto');
  const [askMinimized, setAskMinimized] = useState(false);
  const [askSending, setAskSending] = useState(false);

  const loadWiki = useCallback(
    async (selectedBranch?: string) => {
      setLoading(true);
      try {
        const qs = selectedBranch ? `?branch=${encodeURIComponent(selectedBranch)}` : '';
        const res = await fetch(`/api/repos/${encodeURIComponent(repoId)}/wiki${qs}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          setRepo(data.repo ?? null);
          setBranch(data.branch ?? '');
          setBranches(data.branches ?? []);
          setCommitsBehindWiki(data.commitsBehindWiki ?? 0);
          setPages(data.pages ?? []);
        }
      } finally {
        setLoading(false);
      }
    },
    [repoId]
  );

  useEffect(() => {
    void loadWiki();
  }, [loadWiki]);

  const activePage = useMemo(() => {
    return pages.find((p) => p.slug === activeSlug) ?? pages.find((p) => p.slug === 'repo-note') ?? pages[0] ?? null;
  }, [pages, activeSlug]);

  const relevantFiles: string[] = useMemo(() => {
    if (!activePage) return [];
    try {
      const scope = JSON.parse(activePage.scope_files_json || '[]') as string[];
      const rel = JSON.parse(activePage.relevant_files_json || '[]') as string[];
      return Array.from(new Set([...scope, ...rel]));
    } catch {
      return [];
    }
  }, [activePage]);

  const headings = useMemo(() => {
    if (!activePage?.content_md) return [];
    const list: Array<{ level: number; text: string }> = [];
    for (const line of activePage.content_md.split(/\r?\n/)) {
      const m = line.match(/^(#{1,3})\s+(.+)$/);
      if (m) list.push({ level: m[1].length, text: m[2].trim() });
    }
    return list;
  }, [activePage]);

  const openFilePreview = async (filePath: string, startLine = 1, endLine?: number) => {
    if (!repo) return;
    const qs = new URLSearchParams({
      path: filePath,
      ...(startLine ? { startLine: String(startLine) } : {}),
      ...(endLine ? { endLine: String(endLine) } : {})
    });
    const res = await fetch(`/api/repos/${encodeURIComponent(repo.id)}/file?${qs.toString()}`);
    if (!res.ok) return;
    const data = await res.json();
    setCitedCard({
      repo: repo.slug,
      path: data.path,
      content: data.content,
      fullContent: data.fullContent,
      startLine: data.startLine,
      endLine: data.endLine
    });
  };

  const handleCitationClick = (c: CitationTarget) => {
    void openFilePreview(c.path, c.startLine ?? 1, c.endLine);
  };

  const handleReindex = async (incremental: boolean) => {
    if (!repo || reindexing) return;
    setReindexing(incremental ? 'incremental' : 'full');
    try {
      await fetch(`/api/repos/${encodeURIComponent(repo.id)}/wiki/reindex`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incremental })
      });
      await loadWiki(branch);
    } finally {
      setReindexing(null);
    }
  };

  const handleFloatingAsk = async () => {
    if (!repo || !askText.trim() || askSending) return;
    setAskSending(true);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: askText.trim(),
          mode: 'ask',
          subMode: askSubMode,
          deepMode: false,
          repoIds: [repo.id]
        })
      });
      const data = await res.json();
      if (res.ok && data.sessionId) {
        router.push(`/ask/${data.sessionId}`);
      }
    } finally {
      setAskSending(false);
    }
  };

  return (
    <div className="flex-1 h-full flex flex-col overflow-hidden relative">
      {/* Top Bar */}
      <header className="h-12 shrink-0 px-5 border-b border-white/[0.08] bg-[#141414] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs min-w-0">
          <span className="text-white/45 font-medium">DeepWiki</span>
          <span className="text-white/25">/</span>
          <span className="font-semibold text-white truncate">{repo?.name || repoId}</span>
          {activePage && (
            <>
              <span className="text-white/25">/</span>
              <span className="text-white/75 truncate">{activePage.title}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {commitsBehindWiki > 0 ? (
            <span className="px-2 py-0.5 rounded-md bg-[#f58e3a]/15 text-[#f58e3a] text-[11px] font-medium">
              {commitsBehindWiki} commits novos
            </span>
          ) : (
            <span className="text-[11px] text-white/45">
              {repo?.wiki_synced_sha ? `Sync: ${repo.wiki_synced_sha.slice(0, 7)}` : 'Não indexada'}
            </span>
          )}

          {branches.length > 0 && (
            <div className="flex items-center gap-1 h-7 px-2 rounded-lg bg-[#1f1f1f] border border-white/[0.08] text-xs">
              <GitBranch className="w-3 h-3 text-white/50" />
              <select
                value={branch}
                onChange={(e) => {
                  setBranch(e.target.value);
                  void loadWiki(e.target.value);
                }}
                className="bg-transparent text-xs text-white focus:outline-none"
              >
                {branches.map((b) => (
                  <option key={b} value={b} className="bg-[#191919]">
                    {b}
                  </option>
                ))}
              </select>
            </div>
          )}

          <button
            type="button"
            disabled={reindexing !== null}
            onClick={() => void handleReindex(true)}
            className="h-7 px-2.5 rounded-lg bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-white/[0.09] text-xs text-white flex items-center gap-1.5"
          >
            {reindexing === 'incremental' ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3 text-[#49b0ff]" />
            )}
            Atualizar
          </button>

          <button
            type="button"
            disabled={reindexing !== null}
            onClick={() => void handleReindex(false)}
            className="h-7 px-2.5 rounded-lg bg-[#191919] hover:bg-[#252525] border border-white/[0.08] text-xs text-white/75 flex items-center gap-1"
          >
            {reindexing === 'full' && <Loader2 className="w-3 h-3 animate-spin" />}
            Reindexar tudo
          </button>
        </div>
      </header>

      {/* Main Content + Right Heading Minimap */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 overflow-y-auto px-8 py-6 pb-32">
          <div className="max-w-[820px] mx-auto space-y-5">
            {/* Relevant Source Files Bar */}
            {relevantFiles.length > 0 && (
              <div className="rounded-xl bg-[#191919] border border-white/[0.08] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowFilesBar((v) => !v)}
                  className="w-full px-4 py-2.5 flex items-center justify-between text-xs text-white/80 hover:bg-white/[0.03]"
                >
                  <span className="flex items-center gap-2 font-medium">
                    {showFilesBar ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                    <FileCode2 className="w-3.5 h-3.5 text-[#49b0ff]" />
                    Relevant source files ({relevantFiles.length})
                  </span>
                </button>
                {showFilesBar && (
                  <div className="px-4 pb-3 pt-1 border-t border-white/[0.06] flex flex-wrap gap-1.5">
                    {relevantFiles.map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => void openFilePreview(f)}
                        className="px-2 py-1 rounded-md bg-[#141414] hover:bg-[#49b0ff]/15 border border-white/[0.08] text-[11px] font-mono text-[#49b0ff]"
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Cited File Inline Modal Preview */}
            {citedCard && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-white/55">
                  <span>Visualização de código citado</span>
                  <button
                    type="button"
                    onClick={() => setCitedCard(null)}
                    className="text-white/60 hover:text-white flex items-center gap-1"
                  >
                    <X className="w-3.5 h-3.5" /> Fechar
                  </button>
                </div>
                <EvidenceCodeCard
                  repo={citedCard.repo}
                  filePath={citedCard.path}
                  content={citedCard.content}
                  fullContent={citedCard.fullContent}
                  startLine={citedCard.startLine}
                  endLine={citedCard.endLine}
                  highlighted
                />
              </div>
            )}

            {loading ? (
              <div className="py-12 text-center text-xs text-white/45">Carregando página da DeepWiki...</div>
            ) : !activePage ? (
              <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-8 text-center space-y-3">
                <div className="text-sm font-medium text-white">Wiki ainda não gerada para este repositório</div>
                <button
                  type="button"
                  onClick={() => void handleReindex(false)}
                  className="h-9 px-4 rounded-xl bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold inline-flex items-center gap-2"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Gerar DeepWiki agora
                </button>
              </div>
            ) : (
              <MarkdownRenderer
                content={activePage.content_md}
                defaultRepo={repo?.slug || ''}
                onCitationClick={handleCitationClick}
              />
            )}
          </div>
        </div>

        {/* Heading Minimap */}
        {headings.length > 0 && (
          <aside className="hidden lg:block w-56 shrink-0 border-l border-white/[0.06] p-4 overflow-y-auto">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-white/40 mb-2">Nesta página</div>
            <div className="space-y-1">
              {headings.map((h, i) => (
                <div
                  key={i}
                  style={{ paddingLeft: `${(h.level - 1) * 10}px` }}
                  className="text-xs text-white/55 hover:text-white truncate py-0.5"
                >
                  {h.text}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>

      {/* Floating Translucent Ask Box (Fiel ao DeepWiki do Devin) */}
      {repo && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-3rem)] max-w-[600px] z-20">
          {askMinimized ? (
            <button
              type="button"
              onClick={() => setAskMinimized(false)}
              className="mx-auto flex items-center gap-2 h-9 px-4 rounded-full bg-[#1f1f1f]/95 backdrop-blur-md border border-white/[0.12] text-xs text-white shadow-xl"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#49b0ff]" />
              Perguntar ao Shark sobre {repo.slug}
            </button>
          ) : (
            <div className="rounded-2xl bg-[rgba(31,31,31,0.94)] backdrop-blur-md border border-white/[0.12] shadow-2xl p-2.5 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#49b0ff] ml-1 shrink-0" />
              <input
                value={askText}
                onChange={(e) => setAskText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleFloatingAsk();
                }}
                placeholder={`Perguntar ao Shark sobre ${repo.slug}...`}
                className="flex-1 bg-transparent text-xs text-white placeholder:text-white/45 focus:outline-none"
              />
              <select
                value={askSubMode}
                onChange={(e) => setAskSubMode(e.target.value as 'auto' | 'qa' | 'plan')}
                className="h-7 px-2 rounded-lg bg-[#141414] border border-white/[0.08] text-[11px] text-white/80 focus:outline-none"
              >
                <option value="auto">Auto</option>
                <option value="qa">Q&A</option>
                <option value="plan">Plan</option>
              </select>
              <button
                type="button"
                disabled={!askText.trim() || askSending}
                onClick={() => void handleFloatingAsk()}
                className="h-7 w-7 rounded-lg bg-white text-[#0f0f0f] flex items-center justify-center disabled:opacity-35"
              >
                {askSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUp className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setAskMinimized(true)}
                title="Minimizar"
                className="h-7 w-7 rounded-lg text-white/45 hover:text-white flex items-center justify-center"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
