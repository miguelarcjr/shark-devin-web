'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowUp,
  Check,
  ChevronDown,
  FolderGit2,
  GitBranch,
  Info,
  Loader2,
  Plus,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Terminal
} from 'lucide-react';
import type { CustomizationItem, RepoItem, SettingsPayload } from '@/lib/types';

export default function HomePage() {
  const router = useRouter();

  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<'agent' | 'ask'>('agent');
  const [askSubMode, setAskSubMode] = useState<'auto' | 'qa' | 'plan'>('auto');
  const [deepMode, setDeepMode] = useState(false);

  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [skills, setSkills] = useState<CustomizationItem[]>([]);
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [openPopover, setOpenPopover] = useState<null | 'mode' | 'repos' | 'slash' | 'config'>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [rRes, sRes, cRes] = await Promise.all([
          fetch('/api/repos', { cache: 'no-store' }),
          fetch('/api/settings', { cache: 'no-store' }),
          fetch('/api/customizations?kind=skill', { cache: 'no-store' })
        ]);
        if (!cancelled && rRes.ok) {
          const data = await rRes.json();
          setRepos(data.repos ?? []);
        }
        if (!cancelled && sRes.ok) {
          setSettings(await sRes.json());
        }
        if (!cancelled && cRes.ok) {
          const d = await cRes.json();
          setSkills(d.items ?? []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleRepo = (repoId: string) => {
    setSelectedRepoIds((prev) =>
      prev.includes(repoId) ? prev.filter((id) => id !== repoId) : [...prev, repoId]
    );
  };

  const handleSubmit = async () => {
    const clean = prompt.trim();
    if (!clean || submitting) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          mode,
          subMode: mode === 'ask' ? askSubMode : undefined,
          deepMode: mode === 'ask' ? deepMode : false,
          repoIds: selectedRepoIds.length > 0 ? selectedRepoIds : undefined
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || 'Erro ao iniciar sessão');
        setSubmitting(false);
        return;
      }
      router.push(mode === 'ask' ? `/ask/${data.sessionId}` : `/sessions/${data.sessionId}`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Falha de rede ao iniciar sessão');
      setSubmitting(false);
    }
  };

  const selectedReposList =
    selectedRepoIds.length > 0 ? repos.filter((r) => selectedRepoIds.includes(r.id)) : repos;

  return (
    <div
      className="flex-1 h-full overflow-y-auto flex flex-col items-center justify-center px-6 py-10 relative"
      onClick={() => setOpenPopover(null)}
    >
      <div className="w-full max-w-[688px] flex flex-col items-center">
        {/* Heading */}
        <div className="mb-6 text-center">
          <h1 className="text-[28px] font-semibold tracking-[-0.025em] text-white">
            {mode === 'ask' ? 'Shark Ask' : 'O que vamos construir?'}
          </h1>
          <p className="mt-1.5 text-[13px] text-white/50">
            {mode === 'ask'
              ? 'Pesquisa e planejamento 100% read-only com citações verificadas linha a linha.'
              : 'Execução isolada em worktrees git (branch shark/*) com LSP e Guardrails L1.'}
          </p>
        </div>

        {/* Main Devin-Style Composer (688px, rounded-[20px]) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full rounded-[20px] bg-[#1f1f1f] border border-white/[0.09] shadow-[0_18px_50px_rgba(0,0,0,0.45)] p-3.5 relative focus-within:border-white/[0.18] transition-colors"
        >
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            rows={4}
            placeholder={
              mode === 'ask'
                ? 'Pergunte ao Shark sobre seu código ou peça um plano em Waves...'
                : 'Descreva a funcionalidade, correção ou refatoração multi-repositório...'
            }
            className="w-full bg-transparent text-[15px] leading-relaxed text-white placeholder:text-white/38 resize-none focus:outline-none px-1.5 py-1"
          />

          {/* Bottom Composer Controls */}
          <div className="mt-2.5 pt-2 border-t border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 relative">
              {/* + Mention Repo */}
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'repos' ? null : 'repos'))}
                title="Selecionar repositórios ou mencionar no prompt"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.07] transition-colors"
              >
                <Plus className="w-4 h-4" />
              </button>

              {/* / Skills & Commands */}
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'slash' ? null : 'slash'))}
                title="Skills & Comandos"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-mono text-white/60 hover:text-white hover:bg-white/[0.07] transition-colors"
              >
                /
              </button>

              {/* Config Sliders */}
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'config' ? null : 'config'))}
                title="Configuração do ambiente"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/[0.07] transition-colors"
              >
                <SlidersHorizontal className="w-4 h-4" />
              </button>

              <div className="h-4 w-[1px] bg-white/[0.09] mx-0.5" />

              {/* Mudar de Modo Pill */}
              <button
                type="button"
                onClick={() => setOpenPopover((p) => (p === 'mode' ? null : 'mode'))}
                className="h-8 px-3 rounded-lg bg-[#272727] hover:bg-[#303030] border border-white/[0.09] text-xs font-medium text-white flex items-center gap-1.5 transition-colors"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    mode === 'ask' ? 'bg-[#49b0ff]' : 'bg-[#956cde]'
                  }`}
                />
                <span>
                  {mode === 'agent'
                    ? 'Agente · Código'
                    : `Ask · ${askSubMode === 'qa' ? 'Q&A' : askSubMode === 'plan' ? 'Plan' : 'Auto'}${
                        deepMode ? ' + Deep' : ''
                      }`}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-white/50" />
              </button>

              {/* Popover: Mudar de Modo (Fiel ao Devin) */}
              {openPopover === 'mode' && (
                <div className="absolute left-0 bottom-11 z-30 w-[308px] rounded-2xl bg-[#1f1f1f] border border-white/[0.12] shadow-2xl p-3 space-y-3">
                  {/* Segmented Switch Agente | Ask */}
                  <div className="grid grid-cols-2 p-1 rounded-xl bg-[#141414] border border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setMode('agent')}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        mode === 'agent' ? 'bg-[#2a2a2a] text-white shadow' : 'text-white/55 hover:text-white'
                      }`}
                    >
                      Agente
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('ask')}
                      className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        mode === 'ask' ? 'bg-[#2a2a2a] text-white shadow' : 'text-white/55 hover:text-white'
                      }`}
                    >
                      Ask
                    </button>
                  </div>

                  {mode === 'agent' ? (
                    <div className="rounded-xl bg-[#161616] border border-white/[0.06] p-2.5 space-y-1">
                      <div className="flex items-center justify-between text-xs font-medium text-white">
                        <span>Código (Multi-Repo Waves)</span>
                        <Check className="w-3.5 h-3.5 text-[#49b0ff]" />
                      </div>
                      <p className="text-[11px] text-white/50 leading-relaxed">
                        Edita em worktree isolado (<span className="font-mono">shark/*</span>), valida com LSP,
                        compilador, testes e Guardrails L1.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        {[
                          { id: 'auto', title: 'Auto', desc: 'Escolhe automaticamente entre Q&A e Plan' },
                          { id: 'qa', title: 'Q&A', desc: 'Responde dúvidas sobre arquitetura com citações' },
                          { id: 'plan', title: 'Plan', desc: 'Gera plano estruturado em Waves + Open Questions' }
                        ].map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setAskSubMode(item.id as 'auto' | 'qa' | 'plan')}
                            className={`w-full text-left px-2.5 py-2 rounded-xl flex items-start justify-between gap-2 transition-colors ${
                              askSubMode === item.id
                                ? 'bg-[#49b0ff]/[0.12] border border-[#49b0ff]/30'
                                : 'hover:bg-white/[0.05] border border-transparent'
                            }`}
                          >
                            <div>
                              <div className="text-xs font-medium text-white">{item.title}</div>
                              <div className="text-[11px] text-white/50">{item.desc}</div>
                            </div>
                            {askSubMode === item.id && <Check className="w-3.5 h-3.5 text-[#49b0ff] mt-0.5 shrink-0" />}
                          </button>
                        ))}
                      </div>

                      <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#49b0ff]" />
                          <span className="text-xs font-medium text-white">Modo Deep</span>
                          <span title="Pesquisa multi-turn com análise iterativa de lacunas (codeGaps vs productQuestions).">
                            <Info className="w-3.5 h-3.5 text-white/40" />
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setDeepMode((d) => !d)}
                          className={`w-9 h-5 rounded-full transition-colors relative ${
                            deepMode ? 'bg-[#49b0ff]' : 'bg-white/20'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                              deepMode ? 'left-[18px]' : 'left-0.5'
                            }`}
                          />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Popover: Slash & Skills */}
              {openPopover === 'slash' && (
                <div className="absolute left-0 bottom-11 z-30 w-[300px] rounded-2xl bg-[#1f1f1f] border border-white/[0.12] shadow-2xl p-2 space-y-1">
                  <div className="px-2 py-1 text-[11px] uppercase tracking-wider text-white/40">
                    Skills & Instruções
                  </div>
                  {skills.length === 0 ? (
                    <div className="px-2 py-3 text-xs text-white/45">
                      Nenhuma skill cadastrada.{' '}
                      <Link href="/customize?tab=skills" className="text-[#49b0ff] underline">
                        Criar skill
                      </Link>
                    </div>
                  ) : (
                    skills.slice(0, 8).map((sk) => (
                      <button
                        key={sk.id}
                        type="button"
                        onClick={() => {
                          setPrompt((p) => `${p ? p + '\n' : ''}[Skill: ${sk.name}] `);
                          setOpenPopover(null);
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-white/[0.07] text-xs"
                      >
                        <div className="font-medium text-white">{sk.name}</div>
                        {sk.description && <div className="text-[11px] text-white/45 truncate">{sk.description}</div>}
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* Popover: Config */}
              {openPopover === 'config' && (
                <div className="absolute left-0 bottom-11 z-30 w-[300px] rounded-2xl bg-[#1f1f1f] border border-white/[0.12] shadow-2xl p-3 space-y-2.5 text-xs">
                  <div className="font-medium text-white">Ambiente & Guardrails</div>
                  <div className="flex items-center justify-between text-white/70">
                    <span className="flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-[#00ec7e]" />
                      Terminal L1
                    </span>
                    <span className="text-white/90 font-medium">Perfil Padrão</span>
                  </div>
                  <div className="flex items-center justify-between text-white/70">
                    <span className="flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-[#49b0ff]" />
                      LSP Engines
                    </span>
                    <span className="text-white/90 font-mono text-[11px]">
                      {[
                        settings?.lspAvailability?.typescript && 'TS',
                        settings?.lspAvailability?.java && 'Java',
                        settings?.lspAvailability?.go && 'Go'
                      ]
                        .filter(Boolean)
                        .join(' · ') || 'Compiler'}
                    </span>
                  </div>
                  <Link
                    href="/settings/environment"
                    className="block pt-1.5 border-t border-white/[0.08] text-[#49b0ff] hover:underline"
                  >
                    Configurar Blueprints & Ambiente →
                  </Link>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {/* Submit Button */}
              <button
                type="button"
                disabled={!prompt.trim() || submitting || repos.length === 0}
                onClick={() => void handleSubmit()}
                className="h-8 px-3.5 rounded-lg bg-white text-[#0f0f0f] hover:bg-white/90 disabled:opacity-35 disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1.5 transition-all"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ArrowUp className="w-3.5 h-3.5" />}
                <span>{mode === 'ask' ? 'Perguntar' : 'Executar'}</span>
              </button>
            </div>
          </div>

          {/* Popover: Multi-Repo Picker */}
          {openPopover === 'repos' && (
            <div className="absolute left-3.5 bottom-12 z-30 w-[320px] rounded-2xl bg-[#1f1f1f] border border-white/[0.12] shadow-2xl p-2.5 space-y-1.5">
              <div className="flex items-center justify-between px-1.5">
                <span className="text-[11px] uppercase tracking-wider text-white/40">Escopo de Repositórios</span>
                <button
                  type="button"
                  onClick={() => setSelectedRepoIds([])}
                  className="text-[11px] text-[#49b0ff] hover:underline"
                >
                  Auto (Todos)
                </button>
              </div>
              {repos.map((r) => {
                const checked = selectedRepoIds.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggleRepo(r.id)}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-white/[0.06] flex items-center justify-between text-xs"
                  >
                    <span className="flex items-center gap-2 text-white/90">
                      <FolderGit2 className="w-3.5 h-3.5 text-white/50" />
                      {r.slug}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="text-[10px] text-white/45">{r.default_branch}</span>
                      {checked && <Check className="w-3.5 h-3.5 text-[#49b0ff]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Error banner */}
        {errorMsg && (
          <div className="mt-3 w-full rounded-xl bg-[#f53b3a]/10 border border-[#f53b3a]/30 px-3.5 py-2 text-xs text-[#ffb4b4]">
            {errorMsg}
          </div>
        )}

        {/* Repo + Branch Context Bar beneath Composer */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-3 w-full flex items-center justify-between gap-2 flex-wrap px-1"
        >
          {loading ? (
            <span className="text-xs text-white/40">Carregando repositórios...</span>
          ) : repos.length === 0 ? (
            <div className="w-full rounded-xl bg-[#191919] border border-white/[0.08] p-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-sm font-medium text-white">Nenhum repositório conectado ainda</div>
                <div className="text-xs text-white/50 mt-0.5">
                  Indique uma pasta local ou clone uma URL Git para indexar no DeepWiki e iniciar sessões.
                </div>
              </div>
              <Link
                href="/settings/repositories"
                className="shrink-0 h-8 px-3 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5 hover:bg-[#66beff]"
              >
                <Plus className="w-3.5 h-3.5" />
                Adicionar repositório
              </Link>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedRepoIds([])}
                className={`h-7 px-2.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
                  selectedRepoIds.length === 0
                    ? 'bg-[#1f1f1f] border-[#49b0ff]/45 text-white'
                    : 'bg-[#171717] border-white/[0.07] text-white/55 hover:text-white'
                }`}
              >
                <span>Auto ({repos.length} repos)</span>
              </button>
              {repos.map((r) => {
                const active = selectedRepoIds.includes(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => toggleRepo(r.id)}
                    className={`h-7 px-2.5 rounded-lg border text-xs flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'bg-[#49b0ff]/15 border-[#49b0ff]/50 text-white'
                        : 'bg-[#171717] border-white/[0.07] text-white/60 hover:text-white'
                    }`}
                  >
                    <FolderGit2 className="w-3 h-3 text-white/50" />
                    <span>{r.slug}</span>
                    <span className="text-[10px] text-white/40 flex items-center gap-0.5">
                      <GitBranch className="w-2.5 h-2.5" />
                      {r.default_branch}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {repos.length > 0 && selectedReposList.length > 0 && (
            <div className="text-[11px] text-white/40 font-mono">
              {mode === 'agent' ? 'Worktree: shark/*' : 'Read-Only Grounded'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
