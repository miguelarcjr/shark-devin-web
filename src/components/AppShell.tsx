'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  BookOpen,
  ChevronLeft,
  Cpu,
  FolderGit2,
  GitBranch,
  Home,
  KeyRound,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Server,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Webhook,
  Brain,
  X
} from 'lucide-react';
import type { RepoItem, SessionItem, SettingsPayload, WikiPageItem } from '@/lib/types';

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return 'agora';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

function SessionStatusDot({ status }: { status: string }) {
  if (status === 'running' || status === 'initializing') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-[#49b0ff] animate-pulse" title="Em execução" />;
  }
  if (status === 'awaiting_approval') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-[#f58e3a] animate-pulse" title="Aguardando aprovação" />;
  }
  if (status === 'passed' || status === 'completed') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-[#00ec7e]" title="Concluído" />;
  }
  if (status === 'planned' || status === 'answered') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-[#49b0ff]" title="Concluído" />;
  }
  if (status === 'failed') {
    return <span className="h-2 w-2 shrink-0 rounded-full bg-[#f53b3a]" title="Falhou" />;
  }
  return <span className="h-2 w-2 shrink-0 rounded-full bg-white/30" title={status} />;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(292);
  const draggingRef = useRef(false);

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [wikiPages, setWikiPages] = useState<WikiPageItem[]>([]);
  const [activeWikiRepo, setActiveWikiRepo] = useState<RepoItem | null>(null);

  const [sessionFilter, setSessionFilter] = useState('');
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [modalQuery, setModalQuery] = useState('');

  const section: 'sessions' | 'wiki' | 'customize' | 'settings' = useMemo(() => {
    if (pathname.startsWith('/wiki')) return 'wiki';
    if (pathname.startsWith('/customize')) return 'customize';
    if (pathname.startsWith('/settings')) return 'settings';
    return 'sessions';
  }, [pathname]);

  const activeWikiRepoId = useMemo(() => {
    if (!pathname.startsWith('/wiki/')) return null;
    const parts = pathname.split('/').filter(Boolean);
    return parts[1] ?? null;
  }, [pathname]);

  const activeWikiSlug = useMemo(() => {
    if (!pathname.startsWith('/wiki/')) return 'repo-note';
    const parts = pathname.split('/').filter(Boolean);
    return parts.slice(2).join('/') || 'repo-note';
  }, [pathname]);

  const refreshShellData = useCallback(async () => {
    try {
      const [sessRes, repoRes, setRes] = await Promise.all([
        fetch('/api/sessions?limit=50', { cache: 'no-store' }),
        fetch('/api/repos', { cache: 'no-store' }),
        fetch('/api/settings', { cache: 'no-store' })
      ]);
      if (sessRes.ok) {
        const d = await sessRes.json();
        setSessions(d.sessions ?? []);
      }
      if (repoRes.ok) {
        const d = await repoRes.json();
        setRepos(d.repos ?? []);
      }
      if (setRes.ok) {
        setSettings(await setRes.json());
      }
    } catch {}
  }, []);

  useEffect(() => {
    void refreshShellData();
    const timer = setInterval(() => {
      void refreshShellData();
    }, 4500);
    return () => clearInterval(timer);
  }, [refreshShellData, pathname]);

  useEffect(() => {
    if (!activeWikiRepoId) {
      setWikiPages([]);
      setActiveWikiRepo(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/repos/${encodeURIComponent(activeWikiRepoId)}/wiki`, { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled) {
          setActiveWikiRepo(data.repo ?? null);
          setWikiPages(data.pages ?? []);
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [activeWikiRepoId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setSearchModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(440, Math.max(220, e.clientX - 52));
      setSidebarWidth(next);
    };
    const onMouseUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const filteredSessions = useMemo(() => {
    const q = sessionFilter.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || (s.branch_name || '').toLowerCase().includes(q) || s.mode.includes(q)
    );
  }, [sessions, sessionFilter]);

  const railBtnClass = (active: boolean) =>
    `w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
      active
        ? 'bg-[#1f1f1f] text-white border border-white/10'
        : 'text-white/50 hover:text-white/90 hover:bg-white/[0.05]'
    }`;

  return (
    <div className="h-screen w-screen flex bg-[#0f0f0f] text-[rgba(255,255,255,0.9)] overflow-hidden">
      {/* Left 52px Fixed Service Rail */}
      <aside className="w-[52px] shrink-0 h-full bg-[#0f0f0f] border-r border-white/[0.08] flex flex-col items-center py-2.5 justify-between select-none z-20">
        <div className="flex flex-col items-center gap-2">
          <Link
            href="/"
            title="Shark Devin — Início"
            className="w-9 h-9 rounded-lg bg-[#191919] border border-white/[0.08] flex items-center justify-center hover:border-[#49b0ff]/50 transition-colors mb-1"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 2.5L20 7V17L12 21.5L4 17V7L12 2.5Z"
                stroke="#49b0ff"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              <path d="M12 7.5L16.5 15H7.5L12 7.5Z" fill="#49b0ff" fillOpacity="0.85" />
            </svg>
          </Link>

          <Link href="/" title="Início / Nova Sessão" className={railBtnClass(section === 'sessions')}>
            <Home className="w-[18px] h-[18px]" />
          </Link>

          <button
            type="button"
            onClick={() => setSearchModalOpen(true)}
            title="Buscar (Ctrl+K)"
            className={railBtnClass(searchModalOpen)}
          >
            <Search className="w-[18px] h-[18px]" />
          </button>

          <Link href="/wiki" title="DeepWiki" className={railBtnClass(section === 'wiki')}>
            <BookOpen className="w-[18px] h-[18px]" />
          </Link>
        </div>

        <div className="flex flex-col items-center gap-2">
          <Link href="/customize?tab=skills" title="Personalizações" className={railBtnClass(section === 'customize')}>
            <Sliders className="w-[18px] h-[18px]" />
          </Link>

          <Link href="/settings" title="Configurações" className={railBtnClass(section === 'settings')}>
            <Settings className="w-[18px] h-[18px]" />
          </Link>

          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? 'Recolher barra lateral' : 'Expandir barra lateral'}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-white/45 hover:text-white/90 hover:bg-white/[0.05] transition-colors mt-1"
          >
            {sidebarOpen ? <PanelLeftClose className="w-[17px] h-[17px]" /> : <PanelLeftOpen className="w-[17px] h-[17px]" />}
          </button>
        </div>
      </aside>

      {/* Secondary Contextual Sidebar */}
      {sidebarOpen && (
        <>
          <aside
            style={{ width: sidebarWidth }}
            className="shrink-0 h-full bg-[#141414] border-r border-white/[0.08] flex flex-col justify-between overflow-hidden"
          >
            {section === 'sessions' && (
              <div className="flex flex-col h-full min-h-0">
                <div className="p-3 border-b border-white/[0.06] space-y-2.5">
                  <Link
                    href="/"
                    className="w-full h-9 rounded-[10px] bg-[#1f1f1f] hover:bg-[#272727] border border-white/[0.09] text-sm font-medium text-white flex items-center justify-center gap-2 transition-colors"
                  >
                    <Plus className="w-4 h-4 text-[#49b0ff]" />
                    Nova sessão
                  </Link>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-2.5 pointer-events-none" />
                    <input
                      value={sessionFilter}
                      onChange={(e) => setSessionFilter(e.target.value)}
                      placeholder="Filtrar sessões..."
                      className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-[#191919] border border-white/[0.06] text-xs text-white/90 placeholder:text-white/40 focus:outline-none focus:border-[#49b0ff]/50"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                  <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-white/40">
                    Sessões ({filteredSessions.length})
                  </div>
                  {filteredSessions.length === 0 ? (
                    <div className="px-3 py-6 text-xs text-white/40 text-center">
                      Nenhuma sessão ainda. Inicie uma pergunta ou tarefa ao lado.
                    </div>
                  ) : (
                    filteredSessions.map((s) => {
                      const href = s.mode === 'ask' ? `/ask/${s.id}` : `/sessions/${s.id}`;
                      const active = pathname === href;
                      return (
                        <Link
                          key={s.id}
                          href={href}
                          className={`block rounded-lg px-2.5 py-2 transition-colors ${
                            active ? 'bg-[#1f1f1f] border border-white/[0.09]' : 'hover:bg-[#191919] border border-transparent'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <SessionStatusDot status={s.status} />
                              <span className="text-[13px] text-white/90 truncate font-medium">{s.title}</span>
                            </div>
                            <span className="text-[11px] text-white/40 shrink-0">{formatRelativeTime(s.created_at)}</span>
                          </div>
                          <div className="mt-1 pl-4 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                s.mode === 'ask'
                                  ? 'bg-[#49b0ff]/15 text-[#49b0ff]'
                                  : 'bg-[#956cde]/20 text-[#b794f4]'
                              }`}
                            >
                              {s.mode === 'ask'
                                ? s.ask_sub_mode === 'plan'
                                  ? 'Ask · Plan'
                                  : s.ask_sub_mode === 'qa'
                                    ? 'Ask · Q&A'
                                    : 'Ask'
                                : 'Agente'}
                            </span>
                            {s.deep_mode === 1 && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/[0.07] text-white/75">Deep</span>
                            )}
                            {s.branch_name && (
                              <span className="text-[10px] font-mono text-white/45 truncate max-w-[140px]">
                                {s.branch_name}
                              </span>
                            )}
                          </div>
                        </Link>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {section === 'wiki' && (
              <div className="flex flex-col h-full min-h-0">
                <div className="p-3 border-b border-white/[0.06]">
                  <Link
                    href="/wiki"
                    className="inline-flex items-center gap-1.5 text-xs text-white/60 hover:text-white transition-colors"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Voltar para Wikis
                  </Link>
                  {activeWikiRepo && (
                    <div className="mt-2">
                      <div className="text-sm font-semibold text-white truncate">{activeWikiRepo.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-white/50">
                        <GitBranch className="w-3 h-3" />
                        <span>{activeWikiRepo.default_branch}</span>
                        <span>•</span>
                        <span>{activeWikiRepo.language}</span>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                  {activeWikiRepoId ? (
                    <>
                      {wikiPages
                        .slice()
                        .sort((a, b) => (a.slug === 'repo-note' ? -1 : b.slug === 'repo-note' ? 1 : a.order_index - b.order_index))
                        .map((p) => {
                          const targetHref =
                            p.slug === 'repo-note'
                              ? `/wiki/${activeWikiRepoId}`
                              : `/wiki/${activeWikiRepoId}/${p.slug}`;
                          const active = activeWikiSlug === p.slug;
                          return (
                            <Link
                              key={p.id}
                              href={targetHref}
                              className={`block px-2.5 py-1.5 rounded-lg text-[13px] truncate transition-colors ${
                                active
                                  ? 'bg-[#1f1f1f] text-white font-medium border border-white/[0.08]'
                                  : 'text-white/65 hover:text-white hover:bg-[#191919]'
                              }`}
                            >
                              {p.slug === 'repo-note' ? 'Nota do repositório' : p.title}
                            </Link>
                          );
                        })}
                    </>
                  ) : (
                    <>
                      <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-white/40">
                        Repositórios indexados
                      </div>
                      {repos.map((r) => (
                        <Link
                          key={r.id}
                          href={`/wiki/${r.id}`}
                          className="flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] text-white/75 hover:text-white hover:bg-[#191919]"
                        >
                          <span className="truncate">{r.slug}</span>
                          {(r.commitsBehindWiki ?? 0) > 0 && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#f58e3a]/15 text-[#f58e3a]">
                              +{r.commitsBehindWiki}
                            </span>
                          )}
                        </Link>
                      ))}
                    </>
                  )}
                </div>
              </div>
            )}

            {section === 'customize' && (
              <div className="flex flex-col h-full p-2.5 space-y-1">
                <div className="px-2 py-1.5 text-xs font-semibold text-white">Personalizações</div>
                {[
                  { key: 'skills', label: 'Skills', icon: Sparkles },
                  { key: 'mcps', label: 'MCPs', icon: Server },
                  { key: 'hooks', label: 'Hooks', icon: Webhook },
                  { key: 'rules', label: 'Regras', icon: ShieldCheck },
                  { key: 'memory', label: 'Memória', icon: Brain },
                  { key: 'audit', label: 'Self-Audit', icon: Activity }
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.key}
                      href={`/customize?tab=${item.key}`}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-white/75 hover:text-white hover:bg-[#191919] transition-colors"
                    >
                      <Icon className="w-4 h-4 text-white/55" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            )}

            {section === 'settings' && (
              <div className="flex flex-col h-full p-2.5 space-y-1">
                <div className="px-2 py-1.5 text-xs font-semibold text-white">Configurações</div>
                {[
                  { href: '/settings', label: 'Visão Geral', icon: Layers },
                  { href: '/settings/repositories', label: 'Repositórios', icon: FolderGit2 },
                  { href: '/settings/environment', label: 'Ambiente & Blueprints', icon: Terminal },
                  { href: '/settings/secrets', label: 'Segredos', icon: KeyRound },
                  { href: '/settings/deepwiki', label: 'DeepWiki', icon: BookOpen }
                ].map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href;
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors ${
                        active
                          ? 'bg-[#1f1f1f] text-white font-medium border border-white/[0.08]'
                          : 'text-white/70 hover:text-white hover:bg-[#191919]'
                      }`}
                    >
                      <Icon className="w-4 h-4 text-white/55" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            )}

            {/* Footer Workspace & Active Model Bar */}
            <div className="p-2.5 border-t border-white/[0.06] bg-[#121212] flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-6 h-6 rounded-md bg-[#49b0ff]/15 border border-[#49b0ff]/35 text-[#49b0ff] text-xs font-semibold flex items-center justify-center shrink-0">
                  S
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-white/90 truncate">local-workspace</div>
                  <div className="text-[10px] text-white/45 truncate flex items-center gap-1">
                    <Cpu className="w-2.5 h-2.5" />
                    {settings?.activeModel?.configured ? 'Conectado' : 'Configurar ~/.sharkrc'}
                  </div>
                </div>
              </div>
              <Link
                href="/settings"
                title="Configurações do Workspace"
                className="p-1.5 rounded-md text-white/45 hover:text-white hover:bg-white/[0.06]"
              >
                <Settings className="w-3.5 h-3.5" />
              </Link>
            </div>
          </aside>

          {/* Drag handle for sidebar width */}
          <div
            onMouseDown={() => {
              draggingRef.current = true;
            }}
            className="w-[3px] h-full cursor-col-resize hover:bg-[#49b0ff]/40 transition-colors shrink-0"
            title="Arraste para redimensionar"
          />
        </>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 h-full bg-[#141414] overflow-hidden flex flex-col">{children}</main>

      {/* Ctrl+K Search Modal */}
      {searchModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-start justify-center pt-[12vh]"
          onClick={() => setSearchModalOpen(false)}
        >
          <div
            className="w-full max-w-[560px] rounded-2xl bg-[#1f1f1f] border border-white/[0.1] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.08]">
              <Search className="w-4 h-4 text-white/50" />
              <input
                autoFocus
                value={modalQuery}
                onChange={(e) => setModalQuery(e.target.value)}
                placeholder="Buscar sessões, repositórios, wikis ou telas..."
                className="flex-1 bg-transparent text-sm text-white placeholder:text-white/40 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchModalOpen(false)}
                className="text-white/45 hover:text-white p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[380px] overflow-y-auto p-2 space-y-1">
              <div className="px-2 py-1 text-[11px] uppercase tracking-wider text-white/40">Sessões</div>
              {sessions
                .filter((s) => !modalQuery.trim() || s.title.toLowerCase().includes(modalQuery.toLowerCase()))
                .slice(0, 8)
                .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSearchModalOpen(false);
                      router.push(s.mode === 'ask' ? `/ask/${s.id}` : `/sessions/${s.id}`);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/[0.06] flex items-center justify-between text-xs"
                  >
                    <span className="truncate text-white/90">{s.title}</span>
                    <span className="text-white/40 ml-2 shrink-0">{s.mode.toUpperCase()}</span>
                  </button>
                ))}
              <div className="px-2 pt-2 py-1 text-[11px] uppercase tracking-wider text-white/40">DeepWiki</div>
              {repos
                .filter((r) => !modalQuery.trim() || r.slug.toLowerCase().includes(modalQuery.toLowerCase()))
                .map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSearchModalOpen(false);
                      router.push(`/wiki/${r.id}`);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/[0.06] flex items-center justify-between text-xs"
                  >
                    <span className="text-white/90">{r.slug}</span>
                    <span className="text-[#49b0ff]/80">{r.language}</span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
