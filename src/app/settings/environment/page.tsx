'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FolderGit2, Globe, Loader2, Play, Save, Terminal } from 'lucide-react';
import type { RepoItem } from '@/lib/types';

function extractRunnableCommands(yaml: string): Array<{ label: string; cmd: string }> {
  const cmds: Array<{ label: string; cmd: string }> = [];
  for (const rawLine of yaml.split(/\r?\n/)) {
    const m = rawLine.match(/^\s*(maintenance|test|build|lint|compile|check)\s*:\s*(.+)$/i);
    if (m && m[2].trim()) {
      cmds.push({
        label: m[1].toLowerCase(),
        cmd: m[2].trim().replace(/^["']|["']$/g, '')
      });
    }
  }
  return cmds;
}

export default function EnvironmentSettingsPage() {
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [includedInEnv, setIncludedInEnv] = useState(true);
  const [defaultBranch, setDefaultBranch] = useState('main');
  const [blueprintYaml, setBlueprintYaml] = useState('');
  const [browserEnabled, setBrowserEnabled] = useState(false);
  const [browserUrl, setBrowserUrl] = useState('');
  const [browserStartCmd, setBrowserStartCmd] = useState('');

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [runningCmd, setRunningCmd] = useState<string | null>(null);
  const [terminalLog, setTerminalLog] = useState<string[]>([]);

  const load = useCallback(async () => {
    const res = await fetch('/api/repos', { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      const list: RepoItem[] = d.repos ?? [];
      setRepos(list);
      if (!selectedId && list[0]) {
        setSelectedId(list[0].id);
      }
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeRepo = useMemo(() => repos.find((r) => r.id === selectedId) ?? null, [repos, selectedId]);

  useEffect(() => {
    if (!activeRepo) return;
    setIncludedInEnv(activeRepo.included_in_env === 1);
    setDefaultBranch(activeRepo.default_branch);
    setBlueprintYaml(
      activeRepo.blueprint_yaml ||
        (activeRepo.language === 'java'
          ? 'maintenance: mvn test-compile\ntest: mvn test\n'
          : activeRepo.language === 'go'
            ? 'maintenance: go build ./...\ntest: go test ./...\n'
            : 'maintenance: npm install\ntest: npm test\nbuild: npm run build\n')
    );
    setBrowserEnabled(activeRepo.browser_check_enabled === 1);
    setBrowserUrl(activeRepo.browser_check_url || '');
    setBrowserStartCmd(activeRepo.browser_start_cmd || '');
  }, [activeRepo]);

  const runnableCmds = useMemo(() => extractRunnableCommands(blueprintYaml), [blueprintYaml]);

  const handleSave = async () => {
    if (!activeRepo) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      await fetch(`/api/repos/${encodeURIComponent(activeRepo.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includedInEnv,
          defaultBranch,
          blueprintYaml,
          browserCheckEnabled: browserEnabled,
          browserCheckUrl: browserUrl || null,
          browserStartCmd: browserStartCmd || null
        })
      });
      setSaveMsg('Blueprint salvo');
      setTimeout(() => setSaveMsg(null), 1800);
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleRunCommand = async (cmd: string) => {
    if (!activeRepo || runningCmd) return;
    setRunningCmd(cmd);
    setTerminalLog((prev) => [...prev, `$ ${cmd}  (${activeRepo.slug})`]);
    try {
      const res = await fetch(`/api/repos/${encodeURIComponent(activeRepo.id)}/blueprint/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd })
      });
      const data = await res.json();
      setTerminalLog((prev) => [
        ...prev,
        ...(String(data.output || '').split(/\r?\n/)),
        `[${data.ok ? 'OK' : 'ERRO'} em ${data.durationMs ?? 0}ms]`
      ]);
    } finally {
      setRunningCmd(null);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[1040px] mx-auto space-y-5">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
            <Terminal className="w-6 h-6 text-[#49b0ff]" />
            Ambiente & Blueprint IDE
          </h1>
          <p className="text-xs text-white/55 mt-1">
            Configure comandos de build, testes, branch base e verificação browser (Gate 3), testando tudo inline com ▸ Run.
          </p>
        </div>

        {repos.length === 0 ? (
          <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-8 text-center text-xs text-white/50">
            Cadastre um repositório primeiro em Configurações → Repositórios.
          </div>
        ) : (
          <div className="grid grid-cols-12 gap-4">
            {/* Repo List */}
            <div className="col-span-4 rounded-2xl bg-[#191919] border border-white/[0.08] p-3 space-y-1 self-start">
              <div className="px-2 py-1 text-[11px] uppercase tracking-wider text-white/40">Repositórios</div>
              {repos.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between text-xs transition-colors ${
                    r.id === selectedId
                      ? 'bg-[#272727] text-white border border-white/[0.1]'
                      : 'text-white/70 hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <FolderGit2 className="w-3.5 h-3.5 text-[#49b0ff]" />
                    <span className="truncate font-medium">{r.slug}</span>
                  </span>
                  <span className="text-[10px] font-mono text-white/45">{r.language}</span>
                </button>
              ))}
            </div>

            {/* Blueprint IDE */}
            {activeRepo && (
              <div className="col-span-8 space-y-4">
                <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-base font-semibold text-white">{activeRepo.name}</div>
                      <div className="text-[11px] font-mono text-white/45">{activeRepo.local_path}</div>
                    </div>

                    <div className="flex items-center gap-3">
                      <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includedInEnv}
                          onChange={(e) => setIncludedInEnv(e.target.checked)}
                        />
                        Incluir no ambiente
                      </label>

                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleSave()}
                        className="h-8 px-3.5 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {saving ? 'Salvando...' : saveMsg || 'Salvar'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <label className="block text-white/55 mb-1">Branch Base (Base dos worktrees shark/*)</label>
                      <input
                        value={defaultBranch}
                        onChange={(e) => setDefaultBranch(e.target.value)}
                        className="w-full h-8 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                      />
                    </div>
                    <div className="flex items-end">
                      <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer h-8">
                        <input
                          type="checkbox"
                          checked={browserEnabled}
                          onChange={(e) => setBrowserEnabled(e.target.checked)}
                        />
                        <Globe className="w-3.5 h-3.5 text-[#49b0ff]" />
                        Habilitar Gate 3 (Preview Browser)
                      </label>
                    </div>
                  </div>

                  {browserEnabled && (
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-white/55 mb-1">URL do App (ex: http://127.0.0.1:3000)</label>
                        <input
                          value={browserUrl}
                          onChange={(e) => setBrowserUrl(e.target.value)}
                          className="w-full h-8 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-white/55 mb-1">Comando dev server (opcional)</label>
                        <input
                          value={browserStartCmd}
                          onChange={(e) => setBrowserStartCmd(e.target.value)}
                          placeholder="npm run dev"
                          className="w-full h-8 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                        />
                      </div>
                    </div>
                  )}

                  {/* Inline Runnable Blueprint Commands */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-white/75 font-medium">Blueprint YAML & Execução Inline</span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {runnableCmds.map((item) => (
                          <button
                            key={`${item.label}:${item.cmd}`}
                            type="button"
                            disabled={runningCmd !== null}
                            onClick={() => void handleRunCommand(item.cmd)}
                            className="h-7 px-2.5 rounded-lg bg-[#141414] hover:bg-[#49b0ff]/15 border border-white/[0.09] text-[11px] font-mono text-[#49b0ff] flex items-center gap-1"
                          >
                            {runningCmd === item.cmd ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Play className="w-3 h-3 fill-current" />
                            )}
                            Run {item.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <textarea
                      value={blueprintYaml}
                      onChange={(e) => setBlueprintYaml(e.target.value)}
                      rows={6}
                      className="w-full rounded-xl bg-[#111111] border border-white/[0.08] p-3 font-mono text-xs text-white focus:outline-none focus:border-[#49b0ff]/50"
                    />
                  </div>
                </div>

                {/* Attached Blueprint Terminal */}
                <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] overflow-hidden">
                  <div className="px-4 py-2 border-b border-white/[0.07] bg-[#161616] flex items-center justify-between text-xs">
                    <span className="font-mono text-white/75">Terminal do Blueprint</span>
                    <button
                      type="button"
                      onClick={() => setTerminalLog([])}
                      className="text-[11px] text-white/45 hover:text-white"
                    >
                      Limpar
                    </button>
                  </div>
                  <div className="p-3.5 max-h-56 overflow-y-auto font-mono text-xs space-y-0.5 text-white/80">
                    {terminalLog.length === 0 ? (
                      <div className="text-white/35">Clique em qualquer botão ▶ Run acima para testar um comando no repositório.</div>
                    ) : (
                      terminalLog.map((l, i) => (
                        <div key={i} className={l.startsWith('$ ') ? 'text-[#49b0ff]' : ''}>
                          {l}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
