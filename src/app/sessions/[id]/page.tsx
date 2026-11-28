'use client';

import React, { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  FileCode2,
  FileDiff,
  FolderTree,
  GitBranch,
  GitPullRequest,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Plus,
  Send,
  ShieldAlert,
  Square,
  Terminal,
  Upload,
  X,
  XCircle
} from 'lucide-react';
import { DiffViewer } from '@/components/DiffViewer';
import { EvidenceCodeCard } from '@/components/EvidenceCodeCard';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';
import type { RepoItem, SessionEventItem, SessionItem, SessionMessageItem, WavePlanData } from '@/lib/types';

type WorkspaceTabId = 'changes' | 'terminal' | 'files' | 'progress' | 'preview';

interface PendingApprovalItem {
  approvalId: string;
  sessionId: string;
  repo: string;
  command: string;
  cwd: string;
  reason: string;
}

interface WorktreeInfo {
  repoId: string;
  repoSlug: string;
  defaultBranch: string;
  branchName: string | null;
  worktreeDir: string;
  exists: boolean;
  diff: string;
  files: string[];
}

interface TurnGroupData {
  firstAt: string | null;
  lastAt: string | null;
  durationMs: number | null;
  kind: 'thought' | 'worked' | null;
  diffStats: { additions: number; deletions: number } | null;
  wave0Plan: WavePlanData | null;
  waveDoneMap: Map<number, any>;
  waveToolsMap: Map<number, string[]>;
  gateResults: Array<{ waveIndex: number; repo: string; attempt: number; ok: boolean; message: string; time: string }>;
}

function formatDurationPt(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs} s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins} min ${rem} s` : `${mins} min`;
}

export default function AgentSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [session, setSession] = useState<SessionItem | null>(null);
  const [messages, setMessages] = useState<SessionMessageItem[]>([]);
  const [events, setEvents] = useState<SessionEventItem[]>([]);
  const [liveEvents, setLiveEvents] = useState<Array<{ eventType: string; data: any }>>([]);
  const [liveTextByTurn, setLiveTextByTurn] = useState<Record<number, string>>({});
  const [liveReasoningByTurn, setLiveReasoningByTurn] = useState<Record<number, string>>({});
  const [liveActivityByTurn, setLiveActivityByTurn] = useState<Record<number, string>>({});

  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<PendingApprovalItem[]>([]);
  const [queueLength, setQueueLength] = useState(0);

  // Expanded state for "Trabalhou por Xs" / "Pensou por Xs" (collapsed by default like Devin)
  const [expandedWorkByTurn, setExpandedWorkByTurn] = useState<Record<number, boolean>>({});

  const [splitPct, setSplitPct] = useState(55);
  const [rightFullscreen, setRightFullscreen] = useState(false);
  const [rightHidden, setRightHidden] = useState(false);
  const draggingSplit = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const [openTabs, setOpenTabs] = useState<WorkspaceTabId[]>(['changes', 'terminal', 'files', 'progress']);
  const [activeTab, setActiveTab] = useState<WorkspaceTabId>('changes');
  const [showLauncher, setShowLauncher] = useState(false);

  const [terminalLines, setTerminalLines] = useState<string[]>([]);
  const [selectedFilePreview, setSelectedFilePreview] = useState<{
    repo: string;
    path: string;
    content: string;
    fullContent: string;
  } | null>(null);

  const [gitBusy, setGitBusy] = useState<string | null>(null);
  const [gitBanner, setGitBanner] = useState<string | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [followUp, setFollowUp] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [showSlash, setShowSlash] = useState(false);

  const fetchSnapshot = useCallback(async () => {
    const [sRes, rRes] = await Promise.all([
      fetch(`/api/sessions/${encodeURIComponent(id)}`, { cache: 'no-store' }),
      fetch('/api/repos', { cache: 'no-store' })
    ]);
    if (sRes.ok) {
      const data = await sRes.json();
      setSession(data.session ?? null);
      setMessages(data.messages ?? []);
      setEvents(data.events ?? []);
      setWorktrees(data.worktrees ?? []);
      setPendingApprovals(data.pendingApprovals ?? []);
      setQueueLength(Number(data.queueLength ?? 0));
    }
    if (rRes.ok) {
      const rData = await rRes.json();
      setRepos(rData.repos ?? []);
    }
  }, [id]);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  // Persistent multi-turn SSE stream
  useEffect(() => {
    setLiveEvents([]);
    setLiveTextByTurn({});
    setLiveReasoningByTurn({});
    setLiveActivityByTurn({});

    const es = new EventSource(`/api/sessions/${encodeURIComponent(id)}/events`);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data);
        const evType: string = parsed.eventType;
        const payload = parsed.data ?? {};
        const turnIdx = Number(payload.turnIndex || 1);

        if (parsed.seq === null || parsed.seq === undefined) {
          setLiveEvents((prev) => [...prev, { eventType: evType, data: payload }]);
        }

        if (evType === 'activity_status' && payload.label) {
          setLiveActivityByTurn((prev) => ({ ...prev, [turnIdx]: payload.label }));
        }
        if (evType === 'text_delta' && payload.delta) {
          setLiveTextByTurn((prev) => ({ ...prev, [turnIdx]: (prev[turnIdx] || '') + payload.delta }));
        }
        if (evType === 'reasoning_delta' && payload.delta) {
          setLiveReasoningByTurn((prev) => ({
            ...prev,
            [turnIdx]: ((prev[turnIdx] || '') + payload.delta).slice(-1800)
          }));
        }
        if (evType === 'terminal_chunk' && payload.line) {
          setTerminalLines((prev) => [...prev, `[${payload.repo || 'term'}] ${payload.line}`]);
        }
        if (evType === 'approval_request') {
          setPendingApprovals((prev) =>
            prev.some((a) => a.approvalId === payload.approvalId) ? prev : [...prev, payload]
          );
        }
        if (evType === 'message_queued') {
          setQueueLength(Number(payload.queueLength ?? 1));
        }
        if (
          evType === 'user_message' ||
          evType === 'assistant_message' ||
          evType === 'approval_resolved' ||
          evType === 'wave_done' ||
          evType === 'session_done' ||
          evType === 'session_stopped' ||
          evType === 'gate_result' ||
          evType === 'error'
        ) {
          void fetchSnapshot();
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [id, fetchSnapshot]);

  // Aggregate persisted & live events per turnIndex
  const derived = useMemo(() => {
    const lines: string[] = [];
    const byTurn = new Map<number, TurnGroupData>();
    const allGateResults: Array<{ turnIndex: number; waveIndex: number; repo: string; attempt: number; ok: boolean; message: string; time: string }> = [];
    const timestamps: Array<{ seq: number; time: string }> = [];

    const ensureTurn = (t: number): TurnGroupData => {
      let cur = byTurn.get(t);
      if (!cur) {
        cur = {
          firstAt: null,
          lastAt: null,
          durationMs: null,
          kind: null,
          diffStats: null,
          wave0Plan: null,
          waveDoneMap: new Map(),
          waveToolsMap: new Map(),
          gateResults: []
        };
        mapSet(byTurn, t, cur);
      }
      return cur;
    };

    function mapSet<K, V>(m: Map<K, V>, k: K, v: V) {
      m.set(k, v);
    }

    const feed = (evType: string, p: any, createdAt: string, seq: number, recordTerminal: boolean) => {
      const turnIdx = Number(p?.turnIndex || 1);
      const tGroup = ensureTurn(turnIdx);
      if (!tGroup.firstAt) tGroup.firstAt = createdAt;
      tGroup.lastAt = createdAt;
      const hhmm = new Date(createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      if (evType === 'terminal_chunk' && p.line && recordTerminal) {
        lines.push(`[${p.repo || 'term'}] ${p.line}`);
      } else if (evType === 'wave0_done') {
        tGroup.wave0Plan = p.plan;
      } else if (evType === 'tool_call') {
        const w = Number(p.waveIndex || 1);
        const list = tGroup.waveToolsMap.get(w) ?? [];
        list.push(`${p.toolName}`);
        tGroup.waveToolsMap.set(w, list);
      } else if (evType === 'gate_result') {
        const gItem = {
          waveIndex: p.waveIndex,
          repo: p.repo,
          attempt: p.attempt,
          ok: Boolean(p.ok),
          message: p.message,
          time: hhmm
        };
        tGroup.gateResults.push(gItem);
        allGateResults.push({ turnIndex: turnIdx, ...gItem });
      } else if (evType === 'wave_done' && p.result) {
        tGroup.waveDoneMap.set(p.result.waveIndex, p);
      } else if (evType === 'session_done') {
        if (typeof p.durationMs === 'number') tGroup.durationMs = p.durationMs;
        if (p.kind === 'thought' || p.kind === 'worked') tGroup.kind = p.kind;
        if (p.diffStats) tGroup.diffStats = p.diffStats;
        if (seq > 0) timestamps.push({ seq, time: hhmm });
      } else if (evType === 'user_message' && seq > 0) {
        timestamps.push({ seq, time: hhmm });
      }
    };

    for (const ev of events) {
      let p: any = {};
      try {
        p = JSON.parse(ev.payload_json || '{}');
      } catch {}
      feed(ev.event_type, p, ev.created_at, ev.seq, true);
    }
    for (const ev of liveEvents) {
      feed(ev.eventType, ev.data, new Date().toISOString(), 0, false);
    }

    return { persistedLines: lines, byTurn, allGateResults, timestamps };
  }, [events, liveEvents]);

  const effectiveTerminalLines = useMemo(
    () => (terminalLines.length >= derived.persistedLines.length ? terminalLines : derived.persistedLines),
    [terminalLines, derived.persistedLines]
  );

  // Build ordered conversational turns (compatible with legacy 1-turn & Wave-formatted messages)
  const conversationTurns = useMemo(() => {
    const turnNums = new Set<number>();
    for (const m of messages) turnNums.add(m.turn_index);
    for (const k of derived.byTurn.keys()) turnNums.add(k);
    if (turnNums.size === 0 && session) turnNums.add(1);

    const sorted = Array.from(turnNums).sort((a, b) => a - b);
    let fallbackPlan: WavePlanData | null = null;
    if (session?.plan_json) {
      try {
        fallbackPlan = JSON.parse(session.plan_json) as WavePlanData;
      } catch {}
    }

    return sorted.map((turnIndex) => {
      const userMsg = messages.find((m) => m.turn_index === turnIndex && m.role === 'user');
      const assistantMsg = messages.find((m) => m.turn_index === turnIndex && m.role === 'assistant');
      let meta: any = {};
      if (assistantMsg?.meta_json) {
        try {
          meta = JSON.parse(assistantMsg.meta_json);
        } catch {}
      }

      const group = derived.byTurn.get(turnIndex);
      const plan = group?.wave0Plan ?? (turnIndex === 1 ? fallbackPlan : null);
      const waveResults: any[] = Array.isArray(meta.waves)
        ? meta.waves
        : Array.from(group?.waveDoneMap.values() ?? []).map((d) => d.result).filter(Boolean);

      let durationMs: number | null =
        typeof meta.durationMs === 'number'
          ? meta.durationMs
          : typeof group?.durationMs === 'number'
            ? group.durationMs
            : null;
      if (durationMs === null && waveResults.length > 0) {
        const sum = waveResults.reduce((acc, w) => acc + (Number(w?.durationMs) || 0), 0);
        if (sum > 0) durationMs = sum;
      }
      if (durationMs === null && userMsg && assistantMsg) {
        const diff = new Date(assistantMsg.created_at).getTime() - new Date(userMsg.created_at).getTime();
        if (diff > 0) durationMs = diff;
      }

      const worked =
        meta.kind === 'worked' ||
        group?.kind === 'worked' ||
        waveResults.length > 0 ||
        (plan?.waves?.length ?? 0) > 0;

      const diffStats =
        (meta.diffStats as { additions: number; deletions: number } | undefined) ?? group?.diffStats ?? null;

      // Clean legacy Wave-bullet markdown if an old record starts with `- **Wave ...**`
      let cleanAssistantText = assistantMsg?.content_md ?? null;
      if (cleanAssistantText && /^- \*\*Wave \d+/m.test(cleanAssistantText) && waveResults.length > 0) {
        cleanAssistantText = waveResults
          .map(
            (w) =>
              `${w.passed ? 'Concluí' : 'Tentei executar'} as alterações em \`${(w.targetFiles || []).join('`, `')}\`: ${w.objective}${
                w.commitSha ? ` (commit \`${w.commitSha}\`).` : '.'
              }`
          )
          .join('\n\n');
      }

      const timeStr = new Date(
        assistantMsg?.created_at ?? userMsg?.created_at ?? group?.lastAt ?? session?.created_at ?? Date.now()
      ).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      return {
        turnIndex,
        userText: userMsg?.content_md ?? (turnIndex === 1 ? session?.title ?? '' : ''),
        userTime: userMsg?.created_at
          ? new Date(userMsg.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
          : timeStr,
        assistantText: cleanAssistantText,
        assistantTime: timeStr,
        worked,
        durationMs,
        diffStats,
        plan,
        waveResults,
        group
      };
    });
  }, [messages, derived.byTurn, session]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, session?.status]);

  const diffsByRepo = useMemo(() => {
    const map: Record<string, string> = {};
    for (const wt of worktrees) {
      if (wt.diff) map[wt.repoSlug] = wt.diff;
    }
    return map;
  }, [worktrees]);

  const lspEngines: string[] = useMemo(() => {
    try {
      return JSON.parse(session?.lsp_engines_json || '[]');
    } catch {
      return [];
    }
  }, [session]);

  const previewUrl = useMemo(() => {
    const selectedSlugs = new Set<string>(worktrees.map((w) => w.repoSlug));
    const match = repos.find((r) => selectedSlugs.has(r.slug) && r.browser_check_enabled === 1 && r.browser_check_url);
    return match?.browser_check_url ?? null;
  }, [repos, worktrees]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplit.current) return;
      const root = document.getElementById('agent-split-root');
      if (!root) return;
      const rect = root.getBoundingClientRect();
      setSplitPct(Math.min(72, Math.max(35, ((e.clientX - rect.left) / rect.width) * 100)));
    };
    const onUp = () => {
      draggingSplit.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const handleApproval = async (approvalId: string, approved: boolean) => {
    await fetch(`/api/sessions/${encodeURIComponent(id)}/approve-command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvalId, approved })
    });
    setPendingApprovals((prev) => prev.filter((p) => p.approvalId !== approvalId));
  };

  const handleStop = async () => {
    await fetch(`/api/sessions/${encodeURIComponent(id)}/stop`, { method: 'POST' });
    void fetchSnapshot();
  };

  const handleGitPush = async () => {
    setGitBusy('push');
    setGitBanner(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/git/push`, { method: 'POST' });
      const data = await res.json();
      setGitBanner(res.ok ? `Branch ${data.branchName} enviada com sucesso.` : `Erro no push: ${data.error}`);
    } finally {
      setGitBusy(null);
    }
  };

  const handleCreatePR = async () => {
    setGitBusy('pr');
    setGitBanner(null);
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/git/pr`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.created?.[0]?.prUrl) {
        setGitBanner(`PR criada: ${data.created[0].prUrl}`);
      } else {
        setGitBanner(res.ok ? 'PR processada.' : `Erro ao criar PR: ${data.error}`);
      }
    } finally {
      setGitBusy(null);
    }
  };

  const handleRunAudit = async () => {
    setAuditBusy(true);
    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: id })
      });
      if (res.ok) {
        router.push('/customize?tab=audit');
      }
    } finally {
      setAuditBusy(false);
    }
  };

  const handleOpenFile = async (repoId: string, repoSlug: string, filePath: string) => {
    const res = await fetch(
      `/api/repos/${encodeURIComponent(repoId)}/file?path=${encodeURIComponent(filePath)}&sessionId=${encodeURIComponent(id)}`
    );
    if (!res.ok) return;
    const data = await res.json();
    setSelectedFilePreview({
      repo: repoSlug,
      path: data.path,
      content: data.content,
      fullContent: data.fullContent
    });
  };

  const handleFollowUpSubmit = async () => {
    const clean = followUp.trim();
    if (!clean || sendingFollowUp) return;
    if (clean === '/audit') {
      setFollowUp('');
      await handleRunAudit();
      return;
    }
    if (clean === '/stop') {
      setFollowUp('');
      await handleStop();
      return;
    }
    if (clean === '/diff') {
      setFollowUp('');
      setActiveTab('changes');
      return;
    }

    setSendingFollowUp(true);
    setFollowUp('');
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: clean })
      });
      const d = await res.json();
      if (res.ok && d.queued) {
        setQueueLength((n) => n + 1);
      }
      await fetchSnapshot();
    } finally {
      setSendingFollowUp(false);
    }
  };

  const TAB_META: Record<WorkspaceTabId, { label: string; icon: React.ComponentType<any> }> = {
    changes: { label: 'Alterações', icon: FileDiff },
    terminal: { label: 'Terminal', icon: Terminal },
    files: { label: 'Arquivos', icon: FolderTree },
    progress: { label: 'Progresso', icon: Activity },
    preview: { label: 'Preview', icon: Globe }
  };

  const openOrFocusTab = (t: WorkspaceTabId) => {
    if (!openTabs.includes(t)) setOpenTabs((prev) => [...prev, t]);
    setActiveTab(t);
    setShowLauncher(false);
    setRightHidden(false);
  };

  const closeTab = (t: WorkspaceTabId) => {
    setOpenTabs((prev) => {
      const next = prev.filter((x) => x !== t);
      if (activeTab === t && next.length > 0) setActiveTab(next[0]);
      return next;
    });
  };

  return (
    <div className="flex-1 h-full flex flex-col overflow-hidden">
      {/* Top Session Header */}
      <header className="h-12 shrink-0 px-4 border-b border-white/[0.08] bg-[#141414] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <Link href="/" className="text-white/50 hover:text-white">
            Início
          </Link>
          <span className="text-white/30">/</span>
          {session?.parent_session_id && (
            <>
              <Link href={`/ask/${session.parent_session_id}`} className="text-white/55 hover:text-white">
                Perguntar ao Shark
              </Link>
              <span className="text-white/30">/</span>
            </>
          )}
          <span className="font-medium text-white truncate max-w-[260px]">{session?.title || 'Sessão'}</span>

          {session?.branch_name && (
            <span className="px-2 py-0.5 rounded-md bg-white/[0.07] border border-white/[0.08] font-mono text-[11px] text-[#00ec7e] flex items-center gap-1">
              <GitBranch className="w-3 h-3" />
              {session.branch_name}
            </span>
          )}

          {lspEngines.map((eng) => (
            <span key={eng} className="px-2 py-0.5 rounded-md bg-white/[0.05] text-white/60 font-mono text-[10px]">
              {eng}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs font-mono text-white/45 flex items-center gap-1 mr-1">
            <Cpu className="w-3.5 h-3.5" />
            {(session?.total_tokens ?? 0).toLocaleString('pt-BR')}
          </span>

          {(session?.status === 'running' || session?.status === 'awaiting_approval') && (
            <button
              type="button"
              onClick={() => void handleStop()}
              className="h-7 px-2.5 rounded-lg bg-[#f53b3a]/15 hover:bg-[#f53b3a]/25 border border-[#f53b3a]/35 text-xs text-[#ffb4b4] flex items-center gap-1"
            >
              <Square className="w-3 h-3 fill-current" />
              Parar
            </button>
          )}

          {session?.status === 'passed' && (
            <>
              <button
                type="button"
                disabled={gitBusy !== null}
                onClick={() => void handleGitPush()}
                className="h-7 px-2.5 rounded-lg bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-white/[0.1] text-xs text-white flex items-center gap-1.5"
              >
                {gitBusy === 'push' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3 text-[#49b0ff]" />}
                Push
              </button>
              <button
                type="button"
                disabled={gitBusy !== null}
                onClick={() => void handleCreatePR()}
                className="h-7 px-2.5 rounded-lg bg-[#956cde]/20 hover:bg-[#956cde]/30 border border-[#956cde]/40 text-xs text-[#d6bcfa] flex items-center gap-1.5"
              >
                {gitBusy === 'pr' ? <Loader2 className="w-3 h-3 animate-spin" /> : <GitPullRequest className="w-3 h-3" />}
                Criar PR
              </button>
            </>
          )}

          <button
            type="button"
            disabled={auditBusy}
            onClick={() => void handleRunAudit()}
            className="h-7 px-2.5 rounded-lg bg-[#1f1f1f] hover:bg-[#2a2a2a] border border-white/[0.1] text-xs text-white/85 flex items-center gap-1.5"
          >
            {auditBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Activity className="w-3 h-3 text-[#00ec7e]" />}
            Self-Audit
          </button>

          {rightHidden && (
            <button
              type="button"
              onClick={() => setRightHidden(false)}
              className="h-7 px-2.5 rounded-lg bg-white/10 text-xs text-white"
            >
              Mostrar Painel
            </button>
          )}
        </div>
      </header>

      {gitBanner && (
        <div className="px-4 py-2 bg-[#49b0ff]/10 border-b border-[#49b0ff]/25 text-xs text-[#bae6fd] flex items-center justify-between">
          <span>{gitBanner}</span>
          <button type="button" onClick={() => setGitBanner(null)} className="text-white/60 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Split Pane */}
      <div id="agent-split-root" className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Clean Devin Chat Column */}
        {!rightFullscreen && (
          <div
            style={{ width: rightHidden ? '100%' : `${splitPct}%` }}
            className="h-full flex flex-col min-w-0 border-r border-white/[0.08] relative bg-[#141414]"
          >
            <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6 pr-14">
              {conversationTurns.map((turn, idx) => {
                const isLastTurn = idx === conversationTurns.length - 1;
                const isTurnRunning =
                  isLastTurn && (session?.status === 'running' || session?.status === 'awaiting_approval') && !turn.assistantText;
                const liveText = liveTextByTurn[turn.turnIndex] || '';
                const liveReasoning = liveReasoningByTurn[turn.turnIndex] || '';
                const activityLabel = liveActivityByTurn[turn.turnIndex] || 'Pensando...';
                const isExpanded = Boolean(expandedWorkByTurn[turn.turnIndex]);

                const touchedFiles = Array.from(
                  new Set(
                    turn.waveResults.flatMap((w: any) => w.targetFiles || []) ||
                      turn.plan?.waves.flatMap((w) => w.targetFiles) ||
                      []
                  )
                );
                const usedTools = Array.from(
                  new Set(Array.from(turn.group?.waveToolsMap.values() ?? []).flat())
                );

                return (
                  <div key={turn.turnIndex} className="space-y-3">
                    {/* User Prompt Bubble (clean, right/left aligned compact Devin look) */}
                    {turn.userText && (
                      <div className="flex items-start justify-between gap-3">
                        <div className="rounded-2xl bg-[#1f1f1f] border border-white/[0.07] px-4 py-2.5 text-[14px] text-white/95 max-w-[90%] whitespace-pre-wrap leading-relaxed">
                          {turn.userText}
                        </div>
                        <span className="text-[11px] text-white/35 pt-2 shrink-0 font-mono">{turn.userTime}</span>
                      </div>
                    )}

                    {/* Collapsed Single-Line Status / Work Accordion (Devin style: "▸ Pensou por Xs" / "▸ Trabalhou por Xs") */}
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedWorkByTurn((m) => ({ ...m, [turn.turnIndex]: !m[turn.turnIndex] }))
                        }
                        className="group flex items-center gap-2 text-xs text-white/50 hover:text-white/85 transition-colors"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-white/40" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-white/40" />
                        )}
                        {isTurnRunning ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 text-[#49b0ff] animate-spin" />
                            <span className="text-white/75">{activityLabel}</span>
                          </>
                        ) : (
                          <>
                            <span>
                              {turn.worked ? 'Trabalhou' : 'Pensou'}
                              {turn.durationMs ? ` por ${formatDurationPt(turn.durationMs)}` : ''}
                            </span>
                            {turn.diffStats && (turn.diffStats.additions > 0 || turn.diffStats.deletions > 0) && (
                              <span className="font-mono text-[11px] flex items-center gap-1">
                                <span className="text-[#00ec7e]">+{turn.diffStats.additions}</span>
                                <span className="text-[#f53b3a]">-{turn.diffStats.deletions}</span>
                              </span>
                            )}
                            <span className="text-white/30 font-mono text-[11px]">{turn.assistantTime}</span>
                          </>
                        )}
                      </button>

                      {/* Optional expanded details (only visible on click) */}
                      {isExpanded && (
                        <div className="ml-5 rounded-xl bg-[#191919] border border-white/[0.06] px-3.5 py-2.5 space-y-2 text-xs text-white/65">
                          {touchedFiles.length > 0 && (
                            <div>
                              <span className="text-white/45">Arquivos trabalhados:</span>{' '}
                              <span className="font-mono text-white/80">{touchedFiles.join(', ')}</span>
                            </div>
                          )}
                          {usedTools.length > 0 && (
                            <div>
                              <span className="text-white/45">Ações executadas:</span>{' '}
                              <span className="font-mono text-white/70">{usedTools.join(', ')}</span>
                            </div>
                          )}
                          {turn.waveResults.some((w: any) => w.commitSha) && (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-white/45">Commits na branch:</span>
                              {turn.waveResults
                                .filter((w: any) => w.commitSha)
                                .map((w: any, cIdx: number) => (
                                  <span
                                    key={cIdx}
                                    className="px-1.5 py-0.5 rounded bg-[#00ec7e]/10 text-[#00ec7e] font-mono text-[11px]"
                                  >
                                    #{w.commitSha}
                                  </span>
                                ))}
                            </div>
                          )}
                          {isTurnRunning && liveReasoning && (
                            <div className="text-[11px] text-white/50 font-mono whitespace-pre-wrap line-clamp-4">
                              {liveReasoning}
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Live streaming assistant text while running */}
                    {isTurnRunning && liveText && (
                      <div className="text-[14px] text-white/90 leading-relaxed whitespace-pre-wrap">{liveText}</div>
                    )}

                    {/* Clean Assistant Response directly on page canvas */}
                    {turn.assistantText && (
                      <div className="pl-0.5">
                        <MarkdownRenderer content={turn.assistantText} />
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Pending Guardrail Approval Requests */}
              {pendingApprovals.map((req) => (
                <div
                  key={req.approvalId}
                  className="rounded-xl bg-[#f58e3a]/10 border border-[#f58e3a]/40 p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#f58e3a]">
                    <ShieldAlert className="w-4 h-4" />
                    Aprovação L1 Necessária · {req.repo}
                  </div>
                  <pre className="rounded-lg bg-[#0f0f0f] border border-white/[0.08] px-3 py-2 text-xs font-mono text-white overflow-x-auto">
                    $ {req.command}
                  </pre>
                  <div className="text-[11px] text-white/70">{req.reason}</div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleApproval(req.approvalId, true)}
                      className="h-8 px-3 rounded-lg bg-[#00ec7e] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Aprovar e Executar
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApproval(req.approvalId, false)}
                      className="h-8 px-3 rounded-lg bg-[#f53b3a]/20 border border-[#f53b3a]/40 text-xs text-[#ffb4b4] flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Rejeitar
                    </button>
                  </div>
                </div>
              ))}

              {/* Subtle Devin Status Indicator at End of Thread */}
              <div className="pt-2 flex items-center gap-2 text-xs text-white/55">
                {session?.status === 'running' ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[#49b0ff] animate-pulse" />
                    <span>O Shark está trabalhando...</span>
                  </>
                ) : session?.status === 'awaiting_approval' ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[#f58e3a] animate-pulse" />
                    <span>O Shark está aguardando sua aprovação</span>
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-[#f58e3a]" />
                    <span>O Shark está aguardando instruções</span>
                  </>
                )}
              </div>

              <div ref={bottomRef} />
            </div>

            {/* Clean Timestamp Minimap Scrubber */}
            {derived.timestamps.length > 0 && (
              <div className="hidden xl:flex flex-col items-end gap-2 absolute right-3 top-16 bottom-16 pointer-events-none select-none">
                {derived.timestamps.slice(-10).map((t, idx) => (
                  <div
                    key={`${t.seq}-${idx}`}
                    className="flex items-center gap-1.5 text-[10px] font-mono text-white/35"
                  >
                    <span>{t.time}</span>
                    <span className="w-2 h-[1px] bg-white/25" />
                  </div>
                ))}
              </div>
            )}

            {/* Continuous Multi-Turn Follow-up Bar */}
            <div className="p-3 border-t border-white/[0.08] bg-[#161616] relative space-y-1.5">
              {queueLength > 0 && (
                <div className="px-2.5 py-1 rounded-lg bg-[#49b0ff]/12 text-[11px] text-[#49b0ff]">
                  {queueLength} {queueLength === 1 ? 'mensagem na fila' : 'mensagens na fila'} — será executada em seguida.
                </div>
              )}

              {showSlash && (
                <div className="absolute left-3 bottom-14 z-20 w-[260px] rounded-xl bg-[#1f1f1f] border border-white/[0.12] shadow-xl p-1.5 space-y-0.5 text-xs">
                  {[
                    { cmd: '/diff', desc: 'Abrir aba Alterações' },
                    { cmd: '/audit', desc: 'Executar Self-Audit desta sessão' },
                    { cmd: '/stop', desc: 'Interromper execução atual' }
                  ].map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => {
                        setFollowUp(item.cmd);
                        setShowSlash(false);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/[0.07] flex items-center justify-between"
                    >
                      <span className="font-mono text-[#49b0ff]">{item.cmd}</span>
                      <span className="text-[11px] text-white/45">{item.desc}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 rounded-xl bg-[#1f1f1f] border border-white/[0.08] px-3 py-2">
                <button
                  type="button"
                  onClick={() => setShowSlash((v) => !v)}
                  className="text-xs font-mono text-white/50 hover:text-white px-1"
                  title="Comandos /"
                >
                  /
                </button>
                <input
                  value={followUp}
                  onChange={(e) => {
                    setFollowUp(e.target.value);
                    if (e.target.value === '/') setShowSlash(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleFollowUpSubmit();
                    }
                  }}
                  placeholder="Converse com o Shark sobre este trabalho ou peça ajustes..."
                  className="flex-1 bg-transparent text-xs text-white placeholder:text-white/40 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!followUp.trim() || sendingFollowUp}
                  onClick={() => void handleFollowUpSubmit()}
                  className="h-7 px-3 rounded-lg bg-white text-[#0f0f0f] text-xs font-semibold flex items-center gap-1 disabled:opacity-35"
                >
                  <Send className="w-3 h-3" />
                  Enviar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Drag Divider */}
        {!rightFullscreen && !rightHidden && (
          <div
            onMouseDown={() => {
              draggingSplit.current = true;
            }}
            className="w-1 cursor-col-resize hover:bg-[#49b0ff]/50 transition-colors shrink-0"
          />
        )}

        {/* Right Workspace Pane (Closable/Addable Devin Tabs) */}
        {!rightHidden && (
          <div
            style={{ width: rightFullscreen ? '100%' : `${100 - splitPct}%` }}
            className="h-full flex flex-col min-w-0 bg-[#121212]"
          >
            {/* Workspace Tab Strip */}
            <div className="h-10 px-2 border-b border-white/[0.08] bg-[#161616] flex items-center justify-between gap-2 relative">
              <div className="flex items-center gap-1 overflow-x-auto">
                {openTabs.map((tabId) => {
                  const meta = TAB_META[tabId];
                  const Icon = meta.icon;
                  const active = activeTab === tabId && !showLauncher;
                  return (
                    <div
                      key={tabId}
                      className={`h-7 px-2.5 rounded-lg text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#1f1f1f] text-white border border-white/[0.1]'
                          : 'text-white/55 hover:text-white hover:bg-white/[0.04]'
                      }`}
                      onClick={() => {
                        setActiveTab(tabId);
                        setShowLauncher(false);
                      }}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{meta.label}</span>
                      {openTabs.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTab(tabId);
                          }}
                          className="ml-0.5 text-white/40 hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setShowLauncher((v) => !v)}
                  title="Nova aba (Alt+T)"
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.06]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setRightFullscreen((v) => !v)}
                  title={rightFullscreen ? 'Restaurar divisão' : 'Largura total'}
                  className="p-1.5 rounded-md text-white/50 hover:text-white hover:bg-white/[0.06]"
                >
                  {rightFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRightFullscreen(false);
                    setRightHidden(true);
                  }}
                  title="Ocultar painel"
                  className="p-1.5 rounded-md text-white/50 hover:text-white hover:bg-white/[0.06]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Launcher Grid or Active Tab Body */}
            <div className="flex-1 min-h-0 overflow-hidden">
              {showLauncher ? (
                <div className="p-6 grid grid-cols-2 gap-3 max-w-[460px]">
                  {(Object.keys(TAB_META) as WorkspaceTabId[]).map((t) => {
                    const Icon = TAB_META[t].icon;
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => openOrFocusTab(t)}
                        className="rounded-xl bg-[#191919] hover:bg-[#1f1f1f] border border-white/[0.08] p-4 flex items-center gap-3 text-left transition-colors"
                      >
                        <Icon className="w-5 h-5 text-[#49b0ff]" />
                        <span className="text-sm font-medium text-white">{TAB_META[t].label}</span>
                      </button>
                    );
                  })}
                </div>
              ) : activeTab === 'changes' ? (
                <DiffViewer diffsByRepo={diffsByRepo} />
              ) : activeTab === 'terminal' ? (
                <div className="h-full bg-[#0d0d0d] p-4 overflow-y-auto font-mono text-xs leading-relaxed text-white/85 space-y-0.5">
                  {effectiveTerminalLines.length === 0 ? (
                    <div className="text-white/40">Aguardando saída de terminal...</div>
                  ) : (
                    effectiveTerminalLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={
                          line.includes('[BLOCKED')
                            ? 'text-[#f53b3a]'
                            : line.includes('$ ')
                              ? 'text-[#49b0ff]'
                              : 'text-white/80'
                        }
                      >
                        {line}
                      </div>
                    ))
                  )}
                </div>
              ) : activeTab === 'files' ? (
                <div className="h-full flex overflow-hidden">
                  <div className="w-60 shrink-0 border-r border-white/[0.07] overflow-y-auto p-2 space-y-2 bg-[#141414]">
                    {worktrees.length === 0 ? (
                      <div className="p-3 text-xs text-white/45">Arquivos do workspace aparecerão em breve.</div>
                    ) : (
                      worktrees.map((wt) => (
                        <div key={wt.repoId} className="space-y-0.5">
                          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#49b0ff]">
                            {wt.repoSlug}
                          </div>
                          {wt.files.map((file) => (
                            <button
                              key={file}
                              type="button"
                              onClick={() => void handleOpenFile(wt.repoId, wt.repoSlug, file)}
                              className="w-full text-left px-2 py-1 rounded hover:bg-white/[0.06] text-xs font-mono text-white/75 truncate flex items-center gap-1.5"
                            >
                              <FileCode2 className="w-3 h-3 text-white/35 shrink-0" />
                              <span className="truncate">{file}</span>
                            </button>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-3">
                    {selectedFilePreview ? (
                      <EvidenceCodeCard
                        repo={selectedFilePreview.repo}
                        filePath={selectedFilePreview.path}
                        content={selectedFilePreview.content}
                        fullContent={selectedFilePreview.fullContent}
                      />
                    ) : (
                      <div className="p-8 text-center text-xs text-white/40">
                        Selecione um arquivo à esquerda para inspecionar.
                      </div>
                    )}
                  </div>
                </div>
              ) : activeTab === 'progress' ? (
                <div className="p-4 overflow-y-auto h-full space-y-3">
                  <div className="text-xs font-semibold text-white">Validações & Etapas (Progresso)</div>
                  {derived.allGateResults.length === 0 ? (
                    <div className="text-xs text-white/45">Nenhuma validação executada ainda nesta sessão.</div>
                  ) : (
                    derived.allGateResults.map((g, i) => (
                      <div
                        key={i}
                        className="rounded-xl bg-[#191919] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between text-xs"
                      >
                        <div>
                          <div className="font-medium text-white">
                            Turno {g.turnIndex} · Wave {g.waveIndex} ({g.repo}) · Tentativa {g.attempt}
                          </div>
                          <div className="text-white/60 mt-0.5 font-mono text-[11px]">{g.message}</div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                            g.ok ? 'bg-[#00ec7e]/15 text-[#00ec7e]' : 'bg-[#f58e3a]/15 text-[#f58e3a]'
                          }`}
                        >
                          {g.ok ? 'PASS' : 'RETRY'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="h-full flex flex-col">
                  {previewUrl ? (
                    <>
                      <div className="px-3 py-1.5 bg-[#161616] border-b border-white/[0.07] flex items-center justify-between text-xs">
                        <span className="font-mono text-white/75">{previewUrl}</span>
                        <a
                          href={previewUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#49b0ff] flex items-center gap-1"
                        >
                          Abrir <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <iframe src={previewUrl} title="Browser Preview" className="flex-1 w-full bg-white" />
                    </>
                  ) : (
                    <div className="p-8 text-center text-xs text-white/45">
                      Habilite o Gate 3 (Verificação Visual Browser) em Configurações → Ambiente para pré-visualizar o app
                      frontend aqui.
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
