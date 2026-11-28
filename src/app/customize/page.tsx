'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  Brain,
  Check,
  FileText,
  History,
  Lock,
  Plus,
  Save,
  Search,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  Webhook
} from 'lucide-react';
import { ResizableDrawer } from '@/components/ResizableDrawer';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';
import type {
  AuditProposalItem,
  CustomizationItem,
  CustomizationVersion,
  MemoryFileItem,
  RepoItem,
  SessionItem
} from '@/lib/types';

type TabKey = 'skills' | 'mcps' | 'hooks' | 'rules' | 'memory' | 'audit';

function CustomizeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: TabKey = (
    ['skills', 'mcps', 'hooks', 'rules', 'memory', 'audit'].includes(rawTab || '') ? rawTab : 'skills'
  ) as TabKey;

  const [scope, setScope] = useState<'global' | 'repo'>('global');
  const [selectedRepoId, setSelectedRepoId] = useState<string>('');
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [items, setItems] = useState<CustomizationItem[]>([]);
  const [memoryFiles, setMemoryFiles] = useState<MemoryFileItem[]>([]);
  const [auditProposals, setAuditProposals] = useState<AuditProposalItem[]>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [query, setQuery] = useState('');

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<CustomizationItem | null>(null);
  const [versions, setVersions] = useState<CustomizationVersion[]>([]);
  const [drawerTab, setDrawerTab] = useState<'edit' | 'preview' | 'history'>('edit');

  // Form states inside drawer
  const [fName, setFName] = useState('');
  const [fDesc, setFDesc] = useState('');
  const [fTrigger, setFTrigger] = useState<'always' | 'glob' | 'auto' | 'manual'>('auto');
  const [fGlob, setFGlob] = useState('');
  const [fInstructions, setFInstructions] = useState('');
  const [fAutoUse, setFAutoUse] = useState(true);
  const [fMcpTransport, setFMcpTransport] = useState<'stdio' | 'sse' | 'http'>('stdio');
  const [fMcpCommand, setFMcpCommand] = useState('');
  const [fMcpArgs, setFMcpArgs] = useState<string[]>(['']);
  const [fMcpEnv, setFMcpEnv] = useState<Array<{ key: string; value: string }>>([]);
  const [fMcpJsonImport, setFMcpJsonImport] = useState('');
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [fHooksJson, setFHooksJson] = useState(
    JSON.stringify(
      {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo "check"' }] }]
      },
      null,
      2
    )
  );
  const [saving, setSaving] = useState(false);

  // Memory editor state
  const [activeMemPath, setActiveMemPath] = useState('MEMORY.md');
  const [memDraft, setMemDraft] = useState('');
  const [newMemPath, setNewMemPath] = useState('');
  const [memSavedMsg, setMemSavedMsg] = useState<string | null>(null);

  // Self-Audit state
  const [auditSessionId, setAuditSessionId] = useState('');
  const [auditRunning, setAuditRunning] = useState(false);

  const loadAll = useCallback(async () => {
    const [rRes, cRes, mRes, aRes, sRes] = await Promise.all([
      fetch('/api/repos', { cache: 'no-store' }),
      fetch('/api/customizations', { cache: 'no-store' }),
      fetch('/api/memory', { cache: 'no-store' }),
      fetch('/api/audit', { cache: 'no-store' }),
      fetch('/api/sessions?limit=30', { cache: 'no-store' })
    ]);
    if (rRes.ok) {
      const rd = await rRes.json();
      setRepos(rd.repos ?? []);
      if (!selectedRepoId && rd.repos?.[0]) setSelectedRepoId(rd.repos[0].id);
    }
    if (cRes.ok) {
      const cd = await cRes.json();
      setItems(cd.items ?? []);
    }
    if (mRes.ok) {
      const md = await mRes.json();
      const files: MemoryFileItem[] = md.files ?? [];
      setMemoryFiles(files);
      const cur = files.find((f) => f.path === activeMemPath) ?? files[0];
      if (cur) {
        setActiveMemPath(cur.path);
        setMemDraft(cur.content_md);
      }
    }
    if (aRes.ok) {
      const ad = await aRes.json();
      setAuditProposals(ad.proposals ?? []);
    }
    if (sRes.ok) {
      const sd = await sRes.json();
      const list: SessionItem[] = sd.sessions ?? [];
      setSessions(list);
      if (!auditSessionId && list[0]) setAuditSessionId(list[0].id);
    }
  }, [activeMemPath, auditSessionId, selectedRepoId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const kindMap: Record<'skills' | 'mcps' | 'hooks' | 'rules', 'skill' | 'mcp' | 'hook' | 'rule'> = {
    skills: 'skill',
    mcps: 'mcp',
    hooks: 'hook',
    rules: 'rule'
  };

  const filteredItems = useMemo(() => {
    if (activeTab === 'memory' || activeTab === 'audit') return [];
    const targetKind = kindMap[activeTab];
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (item.kind !== targetKind) return false;
      if (scope === 'global' && item.scope !== 'global') return false;
      if (scope === 'repo' && selectedRepoId && item.repoId !== selectedRepoId) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.description.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, activeTab, scope, selectedRepoId, query]);

  const openNewDrawer = () => {
    setEditingItem(null);
    setVersions([]);
    setDrawerTab('edit');
    setShowJsonImport(false);
    setFName('');
    setFDesc('');
    setFTrigger(activeTab === 'skills' ? 'auto' : 'always');
    setFGlob('src/**/*.ts');
    setFInstructions('');
    setFAutoUse(true);
    setFMcpTransport('stdio');
    setFMcpCommand('npx');
    setFMcpArgs(['-y', '@modelcontextprotocol/server-filesystem']);
    setFMcpEnv([]);
    setFHooksJson(
      JSON.stringify({ PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo ok' }] }] }, null, 2)
    );
    setDrawerOpen(true);
  };

  const openEditDrawer = async (item: CustomizationItem) => {
    setEditingItem(item);
    setDrawerTab('edit');
    setShowJsonImport(false);
    setFName(item.name);
    setFDesc(item.description);
    setFTrigger(item.triggerType);
    setFGlob(item.globPattern || '');
    setFInstructions(String(item.payload?.instructions ?? item.payload?.content ?? ''));
    setFAutoUse(item.payload?.autoUse !== false);
    setFMcpTransport(item.payload?.transport || 'stdio');
    setFMcpCommand(String(item.payload?.command || ''));
    setFMcpArgs(Array.isArray(item.payload?.args) && item.payload.args.length > 0 ? item.payload.args : ['']);
    setFMcpEnv(Array.isArray(item.payload?.env) ? item.payload.env : []);
    setFHooksJson(String(item.payload?.hooksJson || JSON.stringify(item.payload || {}, null, 2)));
    setDrawerOpen(true);

    if (!item.readOnly) {
      const res = await fetch(`/api/customizations/${encodeURIComponent(item.id)}`, { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setVersions(d.versions ?? []);
      }
    } else {
      setVersions([]);
    }
  };

  const handleImportMcpJson = () => {
    try {
      const parsed = JSON.parse(fMcpJsonImport);
      const firstKey = parsed.mcpServers ? Object.keys(parsed.mcpServers)[0] : null;
      const cfg = firstKey ? parsed.mcpServers[firstKey] : parsed;
      if (firstKey && !fName) setFName(firstKey);
      if (cfg.command) setFMcpCommand(String(cfg.command));
      if (Array.isArray(cfg.args)) setFMcpArgs(cfg.args.map(String));
      if (cfg.env && typeof cfg.env === 'object') {
        setFMcpEnv(Object.entries(cfg.env).map(([k, v]) => ({ key: k, value: String(v) })));
      }
      setShowJsonImport(false);
    } catch {}
  };

  const handleSaveDrawer = async () => {
    if (editingItem?.readOnly || !fName.trim()) return;
    setSaving(true);
    try {
      let payload: Record<string, any> = {};
      let triggerType = fTrigger;
      if (activeTab === 'skills') {
        payload = { instructions: fInstructions, autoUse: fAutoUse };
        triggerType = fAutoUse ? 'auto' : 'manual';
      } else if (activeTab === 'mcps') {
        payload = {
          transport: fMcpTransport,
          command: fMcpCommand,
          args: fMcpArgs.filter((a) => a.trim()),
          env: fMcpEnv.filter((e) => e.key.trim())
        };
      } else if (activeTab === 'hooks') {
        payload = { hooksJson: fHooksJson };
      } else if (activeTab === 'rules') {
        payload = { content: fInstructions };
      }

      if (editingItem) {
        await fetch(`/api/customizations/${encodeURIComponent(editingItem.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: fName.trim(),
            description: fDesc.trim(),
            triggerType,
            globPattern: triggerType === 'glob' ? fGlob.trim() : null,
            payload
          })
        });
      } else {
        await fetch('/api/customizations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: kindMap[activeTab as 'skills' | 'mcps' | 'hooks' | 'rules'],
            scope,
            repoId: scope === 'repo' ? selectedRepoId : null,
            name: fName.trim(),
            description: fDesc.trim(),
            triggerType,
            globPattern: triggerType === 'glob' ? fGlob.trim() : null,
            payload
          })
        });
      }
      setDrawerOpen(false);
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (item: CustomizationItem) => {
    if (item.readOnly) return;
    await fetch(`/api/customizations/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    setDrawerOpen(false);
    await loadAll();
  };

  const handleSaveMemory = async () => {
    await fetch('/api/memory', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: activeMemPath, contentMd: memDraft })
    });
    setMemSavedMsg('Salvo no SQLite');
    setTimeout(() => setMemSavedMsg(null), 1800);
    await loadAll();
  };

  const handleCreateMemoryFile = async () => {
    const clean = newMemPath.trim();
    if (!clean) return;
    await fetch('/api/memory', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: clean, contentMd: `# ${clean}\n\n` })
    });
    setActiveMemPath(clean);
    setMemDraft(`# ${clean}\n\n`);
    setNewMemPath('');
    await loadAll();
  };

  const handleRunAudit = async () => {
    if (!auditSessionId || auditRunning) return;
    setAuditRunning(true);
    try {
      await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: auditSessionId })
      });
      await loadAll();
    } finally {
      setAuditRunning(false);
    }
  };

  const handleAuditDecision = async (proposalId: string, decision: 'approved' | 'rejected') => {
    await fetch(`/api/audit/${encodeURIComponent(proposalId)}/apply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision })
    });
    await loadAll();
  };

  const tabs: Array<{ key: TabKey; label: string; icon: React.ComponentType<any> }> = [
    { key: 'skills', label: 'Skills', icon: Sparkles },
    { key: 'mcps', label: 'MCPs', icon: Server },
    { key: 'hooks', label: 'Hooks', icon: Webhook },
    { key: 'rules', label: 'Regras', icon: ShieldCheck },
    { key: 'memory', label: 'Memória', icon: Brain },
    { key: 'audit', label: 'Self-Audit', icon: Activity }
  ];

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[1040px] mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold text-white tracking-tight">Personalizações</h1>
            <p className="text-xs text-white/55 mt-1">
              Skills, MCPs, Hooks (`hooks.json`), Regras (Sempre ativa | Glob), Memória e Self-Audit.
            </p>
          </div>
          <div className="flex items-center gap-1.5 bg-[#191919] border border-white/[0.08] p-1 rounded-xl">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => router.push(`/customize?tab=${t.key}`)}
                  className={`h-8 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                    active ? 'bg-[#2a2a2a] text-white' : 'text-white/55 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Skills / MCPs / Hooks / Regras Views */}
        {activeTab !== 'memory' && activeTab !== 'audit' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-[#191919] border border-white/[0.08] rounded-xl p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setScope('global')}
                    className={`px-3 py-1 rounded-lg ${scope === 'global' ? 'bg-[#2a2a2a] text-white' : 'text-white/55'}`}
                  >
                    Global
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('repo')}
                    className={`px-3 py-1 rounded-lg ${scope === 'repo' ? 'bg-[#2a2a2a] text-white' : 'text-white/55'}`}
                  >
                    Por Repositório
                  </button>
                </div>

                {scope === 'repo' && (
                  <select
                    value={selectedRepoId}
                    onChange={(e) => setSelectedRepoId(e.target.value)}
                    className="h-9 px-3 rounded-xl bg-[#191919] border border-white/[0.08] text-xs text-white focus:outline-none"
                  >
                    {repos.map((r) => (
                      <option key={r.id} value={r.id} className="bg-[#191919]">
                        {r.slug}
                      </option>
                    ))}
                  </select>
                )}

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-white/40 absolute left-3 top-2.5" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar..."
                    className="h-9 pl-8 pr-3 rounded-xl bg-[#191919] border border-white/[0.08] text-xs text-white placeholder:text-white/40 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={openNewDrawer}
                className="h-9 px-4 rounded-xl bg-[#49b0ff] hover:bg-[#66beff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Novo {activeTab === 'skills' ? 'Skill' : activeTab === 'mcps' ? 'MCP' : activeTab === 'hooks' ? 'Hook' : 'Regra'}
              </button>
            </div>

            {filteredItems.length === 0 ? (
              <div className="rounded-2xl bg-[#191919] border border-dashed border-white/[0.09] p-10 text-center text-xs text-white/45">
                Nenhum item configurado neste escopo. Clique em + Novo acima para criar.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void openEditDrawer(item)}
                    className="text-left rounded-2xl bg-[#191919] hover:bg-[#1f1f1f] border border-white/[0.08] p-4 space-y-2 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">{item.name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.globPattern && (
                          <span className="px-2 py-0.5 rounded bg-[#49b0ff]/15 text-[#49b0ff] font-mono text-[10px]">
                            {item.globPattern}
                          </span>
                        )}
                        {item.readOnly && (
                          <span className="px-2 py-0.5 rounded bg-white/[0.07] text-white/65 text-[10px] flex items-center gap-1">
                            <Lock className="w-2.5 h-2.5" />
                            Do repositório (somente leitura)
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-white/55 line-clamp-2">{item.description || 'Sem descrição'}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Memory Tree Editor */}
        {activeTab === 'memory' && (
          <div className="rounded-2xl bg-[#191919] border border-white/[0.08] overflow-hidden grid grid-cols-12 min-h-[460px]">
            <div className="col-span-4 border-r border-white/[0.08] p-3 space-y-3 bg-[#161616]">
              <div className="text-xs font-semibold text-white">Arquivos de Memória</div>
              <div className="space-y-1">
                {memoryFiles.map((mf) => (
                  <button
                    key={mf.id}
                    type="button"
                    onClick={() => {
                      setActiveMemPath(mf.path);
                      setMemDraft(mf.content_md);
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-mono flex items-center gap-2 ${
                      activeMemPath === mf.path
                        ? 'bg-[#272727] text-white'
                        : 'text-white/65 hover:text-white hover:bg-white/[0.05]'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 text-[#49b0ff]" />
                    {mf.path}
                  </button>
                ))}
              </div>
              <div className="pt-2 border-t border-white/[0.07] flex items-center gap-1.5">
                <input
                  value={newMemPath}
                  onChange={(e) => setNewMemPath(e.target.value)}
                  placeholder="repos/meu-repo.md"
                  className="flex-1 h-8 px-2 rounded-lg bg-[#111111] border border-white/[0.08] text-xs font-mono text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateMemoryFile()}
                  className="h-8 px-2.5 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold"
                >
                  +
                </button>
              </div>
            </div>

            <div className="col-span-8 p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-[#49b0ff]">{activeMemPath}</span>
                <div className="flex items-center gap-2">
                  {memSavedMsg && <span className="text-xs text-[#00ec7e]">{memSavedMsg}</span>}
                  <button
                    type="button"
                    onClick={() => void handleSaveMemory()}
                    className="h-8 px-3 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Save className="w-3.5 h-3.5" /> Salvar Memória
                  </button>
                </div>
              </div>
              <textarea
                value={memDraft}
                onChange={(e) => setMemDraft(e.target.value)}
                rows={16}
                className="flex-1 w-full rounded-xl bg-[#111111] border border-white/[0.08] p-3 font-mono text-xs text-white focus:outline-none focus:border-[#49b0ff]/50"
              />
            </div>
          </div>
        )}

        {/* Self-Audit Tab */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-4 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2 flex-1 min-w-[260px]">
                <select
                  value={auditSessionId}
                  onChange={(e) => setAuditSessionId(e.target.value)}
                  className="flex-1 h-9 px-3 rounded-xl bg-[#141414] border border-white/[0.08] text-xs text-white"
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id} className="bg-[#191919]">
                      [{s.mode.toUpperCase()}] {s.title} ({s.status})
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                disabled={!auditSessionId || auditRunning}
                onClick={() => void handleRunAudit()}
                className="h-9 px-4 rounded-xl bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40"
              >
                <Activity className="w-3.5 h-3.5" />
                {auditRunning ? 'Auditando traces...' : 'Executar Self-Audit'}
              </button>
            </div>

            {auditProposals.length === 0 ? (
              <div className="rounded-2xl bg-[#191919] border border-dashed border-white/[0.09] p-8 text-center text-xs text-white/45">
                Nenhuma auditoria executada ainda. Selecione uma sessão concluída acima para analisar os traces.
              </div>
            ) : (
              auditProposals.map((prop) => {
                const findings = JSON.parse(prop.findings_json || '[]') as Array<{
                  severity: string;
                  evidence: string;
                  rootCause: string;
                }>;
                const changes = JSON.parse(prop.proposed_changes_json || '[]') as Array<{
                  targetLayer: string;
                  action: string;
                  name?: string;
                  proposalDiff: string;
                  expectedImpact: string;
                }>;
                return (
                  <div key={prop.id} className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-white">{prop.summary}</div>
                        <div className="text-[11px] font-mono text-white/45 mt-0.5">Sessão: {prop.session_id}</div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          prop.status === 'approved'
                            ? 'bg-[#00ec7e]/15 text-[#00ec7e]'
                            : prop.status === 'rejected'
                              ? 'bg-[#f53b3a]/15 text-[#f53b3a]'
                              : 'bg-[#f58e3a]/15 text-[#f58e3a]'
                        }`}
                      >
                        {prop.status}
                      </span>
                    </div>

                    {findings.map((f, i) => (
                      <div key={i} className="rounded-lg bg-[#141414] border border-white/[0.06] p-3 text-xs space-y-1">
                        <span className="font-semibold text-[#f58e3a] uppercase text-[10px]">{f.severity}</span>
                        <div className="text-white/85">{f.rootCause}</div>
                        <div className="text-white/50 font-mono text-[11px]">{f.evidence}</div>
                      </div>
                    ))}

                    {changes.map((c, i) => (
                      <div key={i} className="rounded-lg bg-[#111111] border border-white/[0.07] p-3 text-xs space-y-1.5">
                        <div className="text-[#49b0ff] font-mono text-[11px]">
                          [{c.targetLayer}] {c.action} {c.name ? `(${c.name})` : ''}
                        </div>
                        <pre className="text-xs font-mono text-white/80 whitespace-pre-wrap">{c.proposalDiff}</pre>
                        <div className="text-[11px] text-white/50">{c.expectedImpact}</div>
                      </div>
                    ))}

                    {prop.status === 'pending' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleAuditDecision(prop.id, 'approved')}
                          className="h-8 px-3 rounded-lg bg-[#00ec7e] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1"
                        >
                          <Check className="w-3.5 h-3.5" /> Aprovar e Aplicar no DB
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleAuditDecision(prop.id, 'rejected')}
                          className="h-8 px-3 rounded-lg bg-white/[0.08] text-xs text-white/80"
                        >
                          Rejeitar
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Devin-Style Resizable Drawer for Skills / MCPs / Hooks / Rules */}
      <ResizableDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        defaultWidth={activeTab === 'hooks' ? 880 : 680}
        title={
          editingItem
            ? `${editingItem.name}${editingItem.readOnly ? ' (Somente Leitura)' : ''}`
            : `Novo ${activeTab === 'skills' ? 'Skill' : activeTab === 'mcps' ? 'MCP' : activeTab === 'hooks' ? 'Hook' : 'Regra'}`
        }
        subtitle={
          editingItem?.readOnly
            ? `Origem no repositório: ${editingItem.sourcePath}`
            : `Escopo: ${scope === 'global' ? 'Global' : 'Repositório'}`
        }
        footer={
          !editingItem?.readOnly && (
            <>
              {editingItem && (
                <button
                  type="button"
                  onClick={() => void handleDeleteItem(editingItem)}
                  className="mr-auto h-8 px-3 rounded-lg bg-[#f53b3a]/15 text-[#ffb4b4] text-xs flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Excluir
                </button>
              )}
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="h-8 px-3.5 rounded-lg bg-white/[0.07] text-xs text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving || !fName.trim()}
                onClick={() => void handleSaveDrawer()}
                className="h-8 px-4 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold disabled:opacity-40"
              >
                {saving ? 'Salvando...' : 'Salvar'}
              </button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {/* Sub-tabs inside Drawer (Preview / History for hooks) */}
          <div className="flex items-center gap-2 border-b border-white/[0.08] pb-2.5 text-xs">
            <button
              type="button"
              onClick={() => setDrawerTab('edit')}
              className={`px-3 py-1 rounded-lg ${drawerTab === 'edit' ? 'bg-white/[0.1] text-white' : 'text-white/50'}`}
            >
              Editar
            </button>
            {(activeTab === 'skills' || activeTab === 'rules') && (
              <button
                type="button"
                onClick={() => setDrawerTab('preview')}
                className={`px-3 py-1 rounded-lg ${drawerTab === 'preview' ? 'bg-white/[0.1] text-white' : 'text-white/50'}`}
              >
                Visualização
              </button>
            )}
            {versions.length > 0 && (
              <button
                type="button"
                onClick={() => setDrawerTab('history')}
                className={`px-3 py-1 rounded-lg flex items-center gap-1 ${
                  drawerTab === 'history' ? 'bg-white/[0.1] text-white' : 'text-white/50'
                }`}
              >
                <History className="w-3.5 h-3.5" /> Histórico de versões ({versions.length})
              </button>
            )}
          </div>

          {drawerTab === 'history' ? (
            <div className="space-y-3">
              {versions.map((v) => (
                <div key={v.id} className="rounded-xl bg-[#141414] border border-white/[0.08] p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">Versão v{v.version}</span>
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          const p = JSON.parse(v.payload_json);
                          if (p.hooksJson) setFHooksJson(p.hooksJson);
                          if (p.instructions) setFInstructions(p.instructions);
                          if (p.content) setFInstructions(p.content);
                          setDrawerTab('edit');
                        } catch {}
                      }}
                      className="text-[#49b0ff] hover:underline"
                    >
                      Carregar versão
                    </button>
                  </div>
                  <pre className="text-[11px] font-mono text-white/65 overflow-x-auto max-h-36">{v.payload_json}</pre>
                </div>
              ))}
            </div>
          ) : drawerTab === 'preview' ? (
            <MarkdownRenderer content={fInstructions || '_Sem conteúdo_'} />
          ) : (
            <div className="space-y-4 text-xs">
              <div>
                <label className="block text-white/60 mb-1">Nome</label>
                <input
                  disabled={editingItem?.readOnly}
                  value={fName}
                  onChange={(e) => setFName(e.target.value)}
                  placeholder="ex: pix-bacen-compliance"
                  className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
                />
              </div>

              <div>
                <label className="block text-white/60 mb-1">Descrição (Opcional)</label>
                <input
                  disabled={editingItem?.readOnly}
                  value={fDesc}
                  onChange={(e) => setFDesc(e.target.value)}
                  placeholder="Quando o Shark deve utilizar este item"
                  className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
                />
              </div>

              {activeTab === 'skills' && (
                <>
                  <label className="flex items-center gap-2 text-white/85 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={editingItem?.readOnly}
                      checked={fAutoUse}
                      onChange={(e) => setFAutoUse(e.target.checked)}
                    />
                    Permitir que o Shark use esta skill automaticamente
                  </label>
                  <div>
                    <label className="block text-white/60 mb-1">Instruções (Markdown)</label>
                    <textarea
                      disabled={editingItem?.readOnly}
                      value={fInstructions}
                      onChange={(e) => setFInstructions(e.target.value)}
                      rows={11}
                      className="w-full rounded-lg bg-[#141414] border border-white/[0.08] p-3 font-mono text-white"
                    />
                  </div>
                </>
              )}

              {activeTab === 'rules' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-white/60 mb-1">Gatilho</label>
                      <select
                        disabled={editingItem?.readOnly}
                        value={fTrigger}
                        onChange={(e) => setFTrigger(e.target.value as any)}
                        className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
                      >
                        <option value="always">Sempre ativa</option>
                        <option value="glob">Glob (por arquivo)</option>
                      </select>
                    </div>
                    {fTrigger === 'glob' && (
                      <div>
                        <label className="block text-white/60 mb-1">Padrão Glob</label>
                        <input
                          disabled={editingItem?.readOnly}
                          value={fGlob}
                          onChange={(e) => setFGlob(e.target.value)}
                          placeholder="src/**/*.java"
                          className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-white/60 mb-1">Conteúdo da Regra (Markdown)</label>
                    <textarea
                      disabled={editingItem?.readOnly}
                      value={fInstructions}
                      onChange={(e) => setFInstructions(e.target.value)}
                      rows={10}
                      className="w-full rounded-lg bg-[#141414] border border-white/[0.08] p-3 font-mono text-white"
                    />
                  </div>
                </>
              )}

              {activeTab === 'hooks' && (
                <div>
                  <label className="block text-white/60 mb-1">Editor `hooks.json`</label>
                  <textarea
                    disabled={editingItem?.readOnly}
                    value={fHooksJson}
                    onChange={(e) => setFHooksJson(e.target.value)}
                    rows={16}
                    className="w-full rounded-lg bg-[#111111] border border-white/[0.08] p-3 font-mono text-white"
                  />
                </div>
              )}

              {activeTab === 'mcps' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-white">Configuração MCP</span>
                    <button
                      type="button"
                      onClick={() => setShowJsonImport((v) => !v)}
                      className="text-[#49b0ff] hover:underline"
                    >
                      {showJsonImport ? 'Fechar Importar JSON' : 'Importar JSON'}
                    </button>
                  </div>

                  {showJsonImport && (
                    <div className="rounded-xl bg-[#141414] border border-white/[0.08] p-3 space-y-2">
                      <textarea
                        value={fMcpJsonImport}
                        onChange={(e) => setFMcpJsonImport(e.target.value)}
                        rows={5}
                        placeholder='{"mcpServers":{"docs":{"command":"npx","args":["-y","..."]}}}'
                        className="w-full rounded-lg bg-[#0f0f0f] border border-white/[0.08] p-2 font-mono text-[11px] text-white"
                      />
                      <button
                        type="button"
                        onClick={handleImportMcpJson}
                        className="h-7 px-3 rounded-lg bg-[#49b0ff] text-[#0f0f0f] font-semibold"
                      >
                        Aplicar JSON
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-white/60 mb-1">Transporte</label>
                      <select
                        value={fMcpTransport}
                        onChange={(e) => setFMcpTransport(e.target.value as any)}
                        className="w-full h-9 px-2.5 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
                      >
                        <option value="stdio">STDIO</option>
                        <option value="sse">SSE</option>
                        <option value="http">HTTP</option>
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-white/60 mb-1">Comando / URL</label>
                      <input
                        value={fMcpCommand}
                        onChange={(e) => setFMcpCommand(e.target.value)}
                        placeholder="npx"
                        className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-white/60">Argumentos</span>
                      <button
                        type="button"
                        onClick={() => setFMcpArgs((a) => [...a, ''])}
                        className="text-[#49b0ff]"
                      >
                        + Arg
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {fMcpArgs.map((arg, idx) => (
                        <input
                          key={idx}
                          value={arg}
                          onChange={(e) =>
                            setFMcpArgs((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))
                          }
                          className="w-full h-8 px-2.5 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
                        />
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </ResizableDrawer>
    </div>
  );
}

export default function CustomizePage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-white/45">Carregando Personalizações...</div>}>
      <CustomizeInner />
    </Suspense>
  );
}
