'use client';

import React, { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  FileCode2,
  Loader2,
  Play,
  Send,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import { MarkdownRenderer, parseCitationString } from '@/components/MarkdownRenderer';
import { EvidenceCodeCard } from '@/components/EvidenceCodeCard';
import type {
  AskResultData,
  CitationTarget,
  RepoItem,
  SessionEventItem,
  SessionItem,
  SessionMessageItem
} from '@/lib/types';

interface LoadedEvidence {
  key: string;
  repo: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  fullContent: string;
}

interface TurnDerived {
  turnIndex: number;
  deepPlan: { selectedRepos: string[]; subQuestions: string[] } | null;
  deepTurns: Array<{
    turn: number;
    codeGaps?: string[];
    productQuestions?: string[];
  }>;
  toolCount: number;
  grounding: { verified: number; invalid: number } | null;
  askResult: AskResultData | null;
  durationMs: number | null;
}

function formatDurationPt(ms: number): string {
  const secs = Math.max(1, Math.round(ms / 1000));
  if (secs < 60) return `${secs} s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem > 0 ? `${mins} min ${rem} s` : `${mins} min`;
}

export default function AskSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();

  const [session, setSession] = useState<SessionItem | null>(null);
  const [messages, setMessages] = useState<SessionMessageItem[]>([]);
  const [events, setEvents] = useState<SessionEventItem[]>([]);
  const [liveEvents, setLiveEvents] = useState<Array<{ eventType: string; data: any }>>([]);
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [splitPct, setSplitPct] = useState(55);
  const draggingSplit = useRef(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Collapsed by default (like Devin "▸ Pensou por Xs")
  const [expandedReasoning, setExpandedReasoning] = useState<Record<number, boolean>>({});
  const [evidenceCards, setEvidenceCards] = useState<LoadedEvidence[]>([]);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);

  const [clarifications, setClarifications] = useState('');
  const [launchingAgent, setLaunchingAgent] = useState(false);

  const [followUp, setFollowUp] = useState('');
  const [followUpSubMode, setFollowUpSubMode] = useState<'auto' | 'qa' | 'plan'>('auto');
  const [followUpDeep, setFollowUpDeep] = useState(false);
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [queueNotice, setQueueNotice] = useState<string | null>(null);

  const loadRepoList = useCallback(async () => {
    const r = await fetch('/api/repos', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      setRepos(d.repos ?? []);
    }
  }, []);

  const fetchSessionSnapshot = useCallback(async () => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const s: SessionItem | null = data.session ?? null;
    setSession(s);
    setMessages(data.messages ?? []);
    setEvents(data.events ?? []);
    if (s) {
      setFollowUpSubMode((s.ask_sub_mode as any) || 'auto');
      setFollowUpDeep(s.deep_mode === 1);
    }
  }, [id]);

  useEffect(() => {
    void loadRepoList();
    void fetchSessionSnapshot();
  }, [loadRepoList, fetchSessionSnapshot]);

  // Persistent multi-turn SSE subscription
  useEffect(() => {
    setLiveEvents([]);
    const es = new EventSource(`/api/sessions/${encodeURIComponent(id)}/events`);
    es.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data);
        if (parsed.seq === null || parsed.seq === undefined) {
          setLiveEvents((prev) => [...prev, { eventType: parsed.eventType, data: parsed.data ?? {} }]);
        }
        if (
          parsed.eventType === 'user_message' ||
          parsed.eventType === 'assistant_message' ||
          parsed.eventType === 'ask_done' ||
          parsed.eventType === 'error'
        ) {
          void fetchSessionSnapshot();
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
    };
    return () => es.close();
  }, [id, fetchSessionSnapshot]);

  const turnsDerived = useMemo(() => {
    const map = new Map<number, TurnDerived>();
    const ensure = (t: number): TurnDerived => {
      let cur = map.get(t);
      if (!cur) {
        cur = {
          turnIndex: t,
          deepPlan: null,
          deepTurns: [],
          toolCount: 0,
          grounding: null,
          askResult: null,
          durationMs: null
        };
        map.set(t, cur);
      }
      return cur;
    };

    const feed = (evType: string, payload: any) => {
      const t = Number(payload?.turnIndex || 1);
      const entry = ensure(t);
      if (evType === 'tool_call') entry.toolCount++;
      if (evType === 'deep_plan_done') {
        entry.deepPlan = {
          selectedRepos: payload.selectedRepos ?? [],
          subQuestions: payload.subQuestions ?? []
        };
      }
      if (evType === 'deep_turn_done') {
        if (!entry.deepTurns.some((x) => x.turn === payload.turn)) {
          entry.deepTurns.push(payload);
        }
      }
      if (evType === 'ask_grounding') entry.grounding = payload;
      if (evType === 'ask_done') {
        if (payload.askResult) entry.askResult = payload.askResult;
        if (payload.grounding) entry.grounding = payload.grounding;
        if (typeof payload.durationMs === 'number') entry.durationMs = payload.durationMs;
      }
    };

    for (const ev of events) {
      let payload: any = {};
      try {
        payload = JSON.parse(ev.payload_json || '{}');
      } catch {}
      feed(ev.event_type, payload);
    }
    for (const ev of liveEvents) {
      feed(ev.eventType, ev.data);
    }

    return map;
  }, [events, liveEvents]);

  const conversationTurns = useMemo(() => {
    const turnNums = new Set<number>();
    for (const m of messages) turnNums.add(m.turn_index);
    for (const k of turnsDerived.keys()) turnNums.add(k);
    if (turnNums.size === 0 && session) turnNums.add(1);

    const sorted = Array.from(turnNums).sort((a, b) => a - b);
    return sorted.map((turnIndex) => {
      const userMsg = messages.find((m) => m.turn_index === turnIndex && m.role === 'user');
      const assistantMsg = messages.find((m) => m.turn_index === turnIndex && m.role === 'assistant');
      let meta: any = {};
      if (assistantMsg?.meta_json) {
        try {
          meta = JSON.parse(assistantMsg.meta_json);
        } catch {}
      }
      const derived = turnsDerived.get(turnIndex);
      let durationMs: number | null =
        typeof meta.durationMs === 'number' ? meta.durationMs : derived?.durationMs ?? null;
      if (durationMs === null && userMsg && assistantMsg) {
        const d = new Date(assistantMsg.created_at).getTime() - new Date(userMsg.created_at).getTime();
        if (d > 0) durationMs = d;
      }
      const timeStr = new Date(
        assistantMsg?.created_at ?? userMsg?.created_at ?? session?.created_at ?? Date.now()
      ).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      const userTime = userMsg?.created_at
        ? new Date(userMsg.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
        : timeStr;

      return {
        turnIndex,
        userText: userMsg?.content_md ?? (turnIndex === 1 ? session?.title ?? '' : ''),
        userTime,
        assistantTime: timeStr,
        assistantText: assistantMsg?.content_md ?? derived?.askResult?.answerMarkdown ?? null,
        askResult: (meta.askResult as AskResultData | undefined) ?? derived?.askResult ?? null,
        grounding: (meta.grounding as { verified: number; invalid: number } | undefined) ?? derived?.grounding ?? null,
        deepPlan: derived?.deepPlan ?? null,
        deepTurns: derived?.deepTurns ?? [],
        toolCount: derived?.toolCount ?? 0,
        durationMs
      };
    });
  }, [messages, turnsDerived, session]);

  const latestTurn = conversationTurns[conversationTurns.length - 1];
  const latestAskWithPlan = [...conversationTurns].reverse().find((t) => t.askResult?.plan) ?? latestTurn;
  const defaultRepoSlug = useMemo(
    () => latestAskWithPlan?.askResult?.selectedRepos?.[0] || repos[0]?.slug || '',
    [latestAskWithPlan, repos]
  );

  const loadEvidenceForCitation = useCallback(
    async (c: CitationTarget) => {
      const targetRepo = repos.find((r) => r.slug === c.repo || r.id === c.repo) ?? repos[0];
      if (!targetRepo) return;
      const key = `${targetRepo.slug}/${c.path}:${c.startLine ?? 1}-${c.endLine ?? c.startLine ?? 1}`;
      setHighlightedKey(key);
      if (evidenceCards.some((card) => card.key === key)) return;

      const qs = new URLSearchParams({
        path: c.path,
        ...(c.startLine ? { startLine: String(c.startLine) } : {}),
        ...(c.endLine ? { endLine: String(c.endLine) } : {})
      });
      const res = await fetch(`/api/repos/${encodeURIComponent(targetRepo.id)}/file?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json();
      setEvidenceCards((prev) => {
        if (prev.some((x) => x.key === key)) return prev;
        return [
          {
            key,
            repo: targetRepo.slug,
            path: data.path,
            startLine: data.startLine,
            endLine: data.endLine,
            content: data.content,
            fullContent: data.fullContent
          },
          ...prev
        ];
      });
    },
    [repos, evidenceCards]
  );

  useEffect(() => {
    if (repos.length === 0) return;
    const regex =
      /(?:([a-z0-9_-]+)\/)?((?:src|tests?|app|lib|packages)\/[A-Za-z0-9_.\-\/]+\.(?:tsx?|jsx?|mjs|json|java|go|py|rs|xml|gradle|mod)|package\.json|pom\.xml|build\.gradle|go\.mod|README\.md):L?(\d+)(?:-L?(\d+))?/gi;
    const seen = new Set<string>();
    const matches: CitationTarget[] = [];
    for (const turn of conversationTurns) {
      if (!turn.assistantText) continue;
      let m: RegExpExecArray | null;
      regex.lastIndex = 0;
      while ((m = regex.exec(turn.assistantText)) !== null && matches.length < 8) {
        const parsed = parseCitationString(m[0], turn.askResult?.selectedRepos?.[0] || repos[0]?.slug);
        if (parsed) {
          const k = `${parsed.repo}/${parsed.path}:${parsed.startLine}-${parsed.endLine}`;
          if (!seen.has(k)) {
            seen.add(k);
            matches.push(parsed);
          }
        }
      }
    }
    for (const item of matches) {
      void loadEvidenceForCitation(item);
    }
  }, [conversationTurns, repos, loadEvidenceForCitation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, session?.status]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplit.current) return;
      const container = document.getElementById('ask-split-root');
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const pct = Math.min(75, Math.max(35, ((e.clientX - rect.left) / rect.width) * 100));
      setSplitPct(pct);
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

  const handleLaunchAgent = async () => {
    if (!session || launchingAgent) return;
    setLaunchingAgent(true);
    try {
      const selectedSlugs: string[] = latestAskWithPlan?.askResult?.selectedRepos?.length
        ? latestAskWithPlan.askResult.selectedRepos
        : JSON.parse(session.selected_repos_json || '[]');
      const fullThreadContext = conversationTurns
        .map((t) => `User: ${t.userText}\nAsk: ${t.assistantText?.slice(0, 600) ?? ''}`)
        .join('\n---\n');
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: session.title,
          mode: 'agent',
          approvedPlanSessionId: session.id,
          userClarifications: [clarifications.trim(), fullThreadContext].filter(Boolean).join('\n\n'),
          repoIds: selectedSlugs.length > 0 ? selectedSlugs : undefined
        })
      });
      const data = await res.json();
      if (res.ok && data.sessionId) {
        router.push(`/sessions/${data.sessionId}`);
      } else {
        setLaunchingAgent(false);
      }
    } catch {
      setLaunchingAgent(false);
    }
  };

  const handleFollowUp = async () => {
    const q = followUp.trim();
    if (!q || sendingFollowUp) return;
    setSendingFollowUp(true);
    setQueueNotice(null);
    setFollowUp('');
    try {
      const res = await fetch(`/api/sessions/${encodeURIComponent(id)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: q,
          subMode: followUpSubMode,
          deepMode: followUpDeep
        })
      });
      const data = await res.json();
      if (res.ok && data.queued) {
        setQueueNotice('Mensagem adicionada à fila — será processada logo após o turno atual.');
      }
      await fetchSessionSnapshot();
    } finally {
      setSendingFollowUp(false);
    }
  };

  return (
    <div className="flex-1 h-full flex flex-col overflow-hidden">
      {/* Top Breadcrumb Bar */}
      <header className="h-12 shrink-0 px-4 border-b border-white/[0.08] bg-[#141414] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <Link href="/" className="text-white/50 hover:text-white">
            Início
          </Link>
          <span className="text-white/30">/</span>
          <span className="text-white font-medium truncate max-w-[360px]">{session?.title || 'Ask'}</span>
          {session?.deep_mode === 1 && (
            <span className="px-2 py-0.5 rounded-md bg-white/[0.07] text-white/80 text-[11px] flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-[#49b0ff]" /> Deep
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs shrink-0">
          {latestTurn?.grounding && (
            <span className="px-2 py-0.5 rounded-md bg-[#00ec7e]/12 text-[#00ec7e] flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              {latestTurn.grounding.verified} citações verificadas
            </span>
          )}
          <span className="text-white/45 font-mono flex items-center gap-1">
            <Cpu className="w-3.5 h-3.5" />
            {(session?.total_tokens ?? 0).toLocaleString('pt-BR')} tok
          </span>
        </div>
      </header>

      {/* Split Pane 55 / 45 */}
      <div id="ask-split-root" className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Conversational Thread */}
        <div style={{ width: `${splitPct}%` }} className="h-full flex flex-col min-w-0 border-r border-white/[0.08] bg-[#141414]">
          <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
            {conversationTurns.map((turn, idx) => {
              const isLastTurn = idx === conversationTurns.length - 1;
              const isTurnRunning = isLastTurn && session?.status === 'running' && !turn.assistantText;
              const isExpanded = Boolean(expandedReasoning[turn.turnIndex]);

              return (
                <div key={turn.turnIndex} className="space-y-3">
                  {/* Compact Clean User Prompt Bubble */}
                  {turn.userText && (
                    <div className="flex items-start justify-between gap-3">
                      <div className="rounded-2xl bg-[#1f1f1f] border border-white/[0.07] px-4 py-2.5 text-[14px] text-white/95 max-w-[90%] whitespace-pre-wrap leading-relaxed">
                        {turn.userText}
                      </div>
                      <span className="text-[11px] text-white/35 pt-2 shrink-0 font-mono">{turn.userTime}</span>
                    </div>
                  )}

                  {/* Collapsed-by-default single-line thought summary (Devin style) */}
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedReasoning((m) => ({ ...m, [turn.turnIndex]: !m[turn.turnIndex] }))
                      }
                      className="flex items-center gap-2 text-xs text-white/50 hover:text-white/85 transition-colors"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-white/40" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-white/40" />
                      )}
                      {isTurnRunning ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 text-[#49b0ff] animate-spin" />
                          <span className="text-white/75">Pesquisando no código...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            Pensou
                            {turn.durationMs ? ` por ${formatDurationPt(turn.durationMs)}` : ''}
                            {turn.deepTurns.length > 0 ? ` · ${turn.deepTurns.length} turnos Deep` : ''}
                          </span>
                          <span className="text-white/30 font-mono text-[11px]">{turn.assistantTime}</span>
                        </>
                      )}
                    </button>

                    {isExpanded && (
                      <div className="ml-5 rounded-xl bg-[#191919] border border-white/[0.06] px-3.5 py-2.5 space-y-2 text-xs text-white/65">
                        {turn.deepPlan && (
                          <div>
                            <span className="text-white/45">Repositórios consultados:</span>{' '}
                            <span className="font-mono text-[#49b0ff]">{turn.deepPlan.selectedRepos.join(', ')}</span>
                          </div>
                        )}
                        {turn.deepTurns.map((t) => (
                          <div key={t.turn} className="rounded-lg bg-[#141414] border border-white/[0.06] px-3 py-2 space-y-1">
                            <div className="font-medium text-white/85">Etapa Deep #{t.turn}</div>
                            {t.codeGaps && t.codeGaps.length > 0 && (
                              <div className="text-[11px] text-white/55">Lacunas verificadas: {t.codeGaps.join(' • ')}</div>
                            )}
                            {t.productQuestions && t.productQuestions.length > 0 && (
                              <div className="text-[11px] text-[#f58e3a]">Dúvidas: {t.productQuestions.join(' • ')}</div>
                            )}
                          </div>
                        ))}
                        {turn.deepTurns.length === 0 && (
                          <div className="text-white/45">
                            {turn.toolCount > 0
                              ? `${turn.toolCount} consultas ao código executadas.`
                              : 'Análise concluída sobre o índice e arquivos selecionados.'}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Clean Assistant Answer directly on canvas */}
                  {turn.assistantText && (
                    <div className="space-y-4 pl-0.5">
                      <MarkdownRenderer
                        content={turn.assistantText}
                        defaultRepo={turn.askResult?.selectedRepos?.[0] || defaultRepoSlug}
                        onCitationClick={(c) => void loadEvidenceForCitation(c)}
                      />

                      {turn.askResult && (() => {
                        const isPlanTurn =
                          turn.askResult.resolvedIntent === 'plan' ||
                          (turn.askResult.plan?.waves?.length ?? 0) > 0;
                        return (
                          <div className="rounded-xl bg-[#191919] border border-white/[0.08] p-4 space-y-3">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <div className="flex items-center gap-2 text-xs">
                                <CheckCircle2 className="w-4 h-4 text-[#00ec7e]" />
                                <span className="font-medium text-white">
                                  Confiança: {turn.askResult.confidence.level} ({turn.askResult.confidence.completenessPercent}%)
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                {turn.grounding && (
                                  <span className="text-[11px] text-[#00ec7e]">
                                    {turn.grounding.verified} citações verificadas
                                  </span>
                                )}
                                {isLastTurn && !isPlanTurn && (
                                  <button
                                    type="button"
                                    disabled={launchingAgent}
                                    onClick={() => void handleLaunchAgent()}
                                    className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-white/75 hover:text-white flex items-center gap-1.5 transition-colors disabled:opacity-50"
                                  >
                                    {launchingAgent ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Play className="w-3 h-3" />
                                    )}
                                    <span>Criar tarefa no Modo Agente</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {turn.askResult.plan && turn.askResult.plan.waves.length > 0 && (
                              <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                                <div className="text-xs font-medium text-white/80">
                                  Etapas sugeridas ({turn.askResult.plan.waves.length}):
                                </div>
                                {turn.askResult.plan.waves.map((w) => (
                                  <div
                                    key={w.waveIndex}
                                    className="rounded-lg bg-[#141414] border border-white/[0.06] px-3 py-2 text-xs space-y-1"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold text-[#49b0ff]">
                                        Etapa {w.waveIndex} · {w.repo}
                                      </span>
                                      <span className="text-[11px] font-mono text-white/45">
                                        {w.targetFiles.length} arquivos
                                      </span>
                                    </div>
                                    <div className="text-white/85">{w.objective}</div>
                                    <div className="text-[11px] font-mono text-white/50">{w.targetFiles.join(', ')}</div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {isLastTurn && isPlanTurn && (
                              <div className="pt-2 border-t border-white/[0.06] space-y-2">
                                {turn.askResult.openQuestions.length > 0 && (
                                  <div className="space-y-1">
                                    <div className="text-xs font-medium text-[#f58e3a]">
                                      Perguntas em aberto (Open Questions):
                                    </div>
                                    <ul className="list-disc pl-4 text-xs text-white/75 space-y-0.5">
                                      {turn.askResult.openQuestions.map((q, qIdx) => (
                                        <li key={qIdx}>{q}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                <textarea
                                  value={clarifications}
                                  onChange={(e) => setClarifications(e.target.value)}
                                  rows={2}
                                  placeholder="Respostas às Open Questions ou instruções extras antes de executar no Modo Agent (opcional)..."
                                  className="w-full rounded-lg bg-[#141414] border border-white/[0.08] px-3 py-2 text-xs text-white placeholder:text-white/40 focus:outline-none focus:border-[#49b0ff]/50"
                                />
                                <div className="flex items-center justify-end">
                                  <button
                                    type="button"
                                    disabled={launchingAgent}
                                    onClick={() => void handleLaunchAgent()}
                                    className="h-9 px-4 rounded-xl bg-[#49b0ff] hover:bg-[#66beff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-50"
                                  >
                                    {launchingAgent ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" />
                                    )}
                                    <span>Aprovar e Executar no Modo Agent</span>
                                    <ArrowRight className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}

            <div className="pt-1 flex items-center gap-2 text-xs text-white/50">
              {session?.status === 'running' ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#49b0ff] animate-pulse" />
                  <span>Analisando sua pergunta...</span>
                </>
              ) : (
                <>
                  <span className="w-2 h-2 rounded-full bg-[#49b0ff]" />
                  <span>Pronto para próximas perguntas</span>
                </>
              )}
            </div>

            <div ref={bottomRef} />
          </div>

          {/* Continuous Follow-up Ask Bar */}
          <div className="p-3 border-t border-white/[0.08] bg-[#161616] space-y-1.5">
            {queueNotice && (
              <div className="px-2.5 py-1 rounded-lg bg-[#49b0ff]/12 text-[11px] text-[#49b0ff]">{queueNotice}</div>
            )}
            <div className="flex items-center gap-2 rounded-xl bg-[#1f1f1f] border border-white/[0.08] px-3 py-2">
              <input
                value={followUp}
                onChange={(e) => setFollowUp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleFollowUp();
                  }
                }}
                placeholder="Continuar conversa neste tópico..."
                className="flex-1 bg-transparent text-xs text-white placeholder:text-white/40 focus:outline-none"
              />
              <select
                value={followUpSubMode}
                onChange={(e) => setFollowUpSubMode(e.target.value as any)}
                className="h-7 px-2 rounded-lg bg-[#141414] border border-white/[0.08] text-[11px] text-white/80"
              >
                <option value="auto">Auto</option>
                <option value="qa">Q&A</option>
                <option value="plan">Plan</option>
              </select>
              <button
                type="button"
                onClick={() => setFollowUpDeep((d) => !d)}
                className={`h-7 px-2 rounded-lg border text-[11px] flex items-center gap-1 ${
                  followUpDeep
                    ? 'bg-[#49b0ff]/15 border-[#49b0ff]/45 text-[#49b0ff]'
                    : 'bg-[#141414] border-white/[0.08] text-white/55'
                }`}
              >
                <Sparkles className="w-3 h-3" /> Deep
              </button>
              <button
                type="button"
                disabled={!followUp.trim() || sendingFollowUp}
                onClick={() => void handleFollowUp()}
                className="h-7 px-3 rounded-lg bg-white text-[#0f0f0f] text-xs font-semibold flex items-center gap-1 disabled:opacity-35"
              >
                <Send className="w-3 h-3" />
                Enviar
              </button>
            </div>
          </div>
        </div>

        {/* Center Drag Divider */}
        <div
          onMouseDown={() => {
            draggingSplit.current = true;
          }}
          className="w-1 cursor-col-resize hover:bg-[#49b0ff]/50 transition-colors shrink-0"
        />

        {/* Right Evidence Code Viewer */}
        <div style={{ width: `${100 - splitPct}%` }} className="h-full flex flex-col min-w-0 bg-[#121212]">
          <div className="h-10 px-4 border-b border-white/[0.08] flex items-center justify-between text-xs bg-[#161616]">
            <span className="font-medium text-white/85 flex items-center gap-1.5">
              <FileCode2 className="w-3.5 h-3.5 text-[#49b0ff]" />
              Evidence Code Viewer ({evidenceCards.length})
            </span>
            <Link href="/wiki" className="text-[11px] text-white/50 hover:text-white flex items-center gap-1">
              DeepWiki <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {evidenceCards.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.09] p-8 text-center text-xs text-white/45">
                Clique em qualquer citação <span className="font-mono text-[#49b0ff]">arquivo:L1-L20</span> na resposta ao
                lado para inspecionar as linhas exatas aqui.
              </div>
            ) : (
              evidenceCards.map((card) => (
                <EvidenceCodeCard
                  key={card.key}
                  repo={card.repo}
                  filePath={card.path}
                  content={card.content}
                  fullContent={card.fullContent}
                  startLine={card.startLine}
                  endLine={card.endLine}
                  highlighted={highlightedKey === card.key}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
