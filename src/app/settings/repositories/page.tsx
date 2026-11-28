'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUp,
  Check,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Globe,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react';
import type { RepoItem } from '@/lib/types';

interface BrowsePayload {
  currentPath: string;
  parentPath: string | null;
  drives: string[];
  quickPaths: Array<{ label: string; path: string }>;
  currentIsGit: boolean;
  currentName: string;
  detectedBranch: string;
  detectedLanguage: string;
  entries: Array<{ name: string; path: string; isGit: boolean }>;
}

export default function RepositoriesSettingsPage() {
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [sourceType, setSourceType] = useState<'local' | 'clone'>('local');
  const [localPath, setLocalPath] = useState('');
  const [localIsGit, setLocalIsGit] = useState<boolean | null>(null);
  const [gitUrl, setGitUrl] = useState('');
  const [name, setName] = useState('');
  const [defaultBranch, setDefaultBranch] = useState('');
  const [language, setLanguage] = useState('');
  const [autoIndex, setAutoIndex] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyRepoId, setBusyRepoId] = useState<string | null>(null);

  // Native OS picker & inline visual directory browser state
  const [pickingFolder, setPickingFolder] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [browseData, setBrowseData] = useState<BrowsePayload | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/repos', { cache: 'no-store' });
      if (res.ok) {
        const d = await res.json();
        setRepos(d.repos ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const applyDetectedMeta = useCallback(
    (meta: { isGit?: boolean; detectedBranch?: string; detectedLanguage?: string }) => {
      setLocalIsGit(typeof meta.isGit === 'boolean' ? meta.isGit : null);
      if (meta.detectedBranch && !defaultBranch.trim()) {
        setDefaultBranch(meta.detectedBranch);
      }
      if (meta.detectedLanguage && meta.detectedLanguage !== 'generic' && !language) {
        setLanguage(meta.detectedLanguage);
      }
    },
    [defaultBranch, language]
  );

  const browseDirectory = useCallback(async (dirPath?: string) => {
    setBrowsing(true);
    setFormError(null);
    try {
      const qs = dirPath ? `?path=${encodeURIComponent(dirPath)}` : '';
      const res = await fetch(`/api/fs/browse${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Falha ao listar pastas');
      }
      setBrowseData(data as BrowsePayload);
    } catch (err: any) {
      setFormError(err?.message || 'Erro ao navegar diretórios');
    } finally {
      setBrowsing(false);
    }
  }, []);

  const handleOpenNativePicker = async () => {
    if (pickingFolder) return;
    setPickingFolder(true);
    setFormError(null);
    try {
      const res = await fetch('/api/fs/pick-folder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialPath: localPath.trim() || undefined })
      });
      const data = await res.json();
      if (!res.ok && data?.error) {
        setFormError(data.error);
        return;
      }
      if (!data.cancelled && data.path) {
        setLocalPath(data.path);
        applyDetectedMeta({
          isGit: data.isGit,
          detectedBranch: data.detectedBranch,
          detectedLanguage: data.detectedLanguage
        });
        setBrowserOpen(false);
      }
    } catch (err: any) {
      setFormError(err?.message || 'Falha ao abrir seletor de pastas do sistema');
    } finally {
      setPickingFolder(false);
    }
  };

  const handleToggleBrowser = async () => {
    if (browserOpen) {
      setBrowserOpen(false);
      return;
    }
    setBrowserOpen(true);
    await browseDirectory(localPath.trim() || undefined);
  };

  const handleSelectBrowsedFolder = async (folderPath: string) => {
    setLocalPath(folderPath);
    setBrowserOpen(false);
    try {
      const res = await fetch(`/api/fs/browse?path=${encodeURIComponent(folderPath)}`, { cache: 'no-store' });
      if (res.ok) {
        const info = (await res.json()) as BrowsePayload;
        applyDetectedMeta({
          isGit: info.currentIsGit,
          detectedBranch: info.detectedBranch,
          detectedLanguage: info.detectedLanguage
        });
      }
    } catch {}
  };

  const handleAddRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceType,
          localPath: sourceType === 'local' ? localPath.trim() : undefined,
          gitUrl: sourceType === 'clone' ? gitUrl.trim() : undefined,
          name: name.trim() || undefined,
          defaultBranch: defaultBranch.trim() || undefined,
          language: language || undefined,
          autoIndex
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || 'Falha ao cadastrar repositório');
        setSubmitting(false);
        return;
      }
      setModalOpen(false);
      setBrowserOpen(false);
      setLocalPath('');
      setLocalIsGit(null);
      setGitUrl('');
      setName('');
      setDefaultBranch('');
      setLanguage('');
      await load();
    } catch (err: any) {
      setFormError(err?.message || 'Erro de rede');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReindex = async (repoId: string) => {
    setBusyRepoId(repoId);
    try {
      await fetch(`/api/repos/${encodeURIComponent(repoId)}/wiki/reindex`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incremental: false })
      });
      await load();
    } finally {
      setBusyRepoId(null);
    }
  };

  const handleDelete = async (repoId: string) => {
    await fetch(`/api/repos/${encodeURIComponent(repoId)}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[1000px] mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
              <FolderGit2 className="w-6 h-6 text-[#49b0ff]" />
              Repositórios
            </h1>
            <p className="text-xs text-white/55 mt-1">
              Conecte pastas locais do computador ou clone repositórios Git para trabalhar em worktrees isolados.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setBrowserOpen(false);
              setModalOpen(true);
            }}
            className="h-9 px-4 rounded-xl bg-[#49b0ff] hover:bg-[#66beff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Adicionar Repositório
          </button>
        </div>

        <div className="rounded-2xl bg-[#191919] border border-white/[0.08] overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#161616] text-white/55">
                <th className="py-3 px-4 font-medium">Nome / Caminho</th>
                <th className="py-3 px-4 font-medium">Linguagem</th>
                <th className="py-3 px-4 font-medium">Branch Base</th>
                <th className="py-3 px-4 font-medium">DeepWiki</th>
                <th className="py-3 px-4 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-white/45">
                    Carregando repositórios...
                  </td>
                </tr>
              ) : repos.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-white/45">
                    Nenhum repositório cadastrado. Clique em Adicionar Repositório acima.
                  </td>
                </tr>
              ) : (
                repos.map((r) => (
                  <tr key={r.id} className="border-b border-white/[0.05] last:border-none hover:bg-white/[0.02]">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-white">{r.name}</div>
                      <div className="text-[11px] font-mono text-white/45 truncate max-w-[340px]">{r.local_path}</div>
                    </td>
                    <td className="py-3 px-4">
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] font-mono text-[11px] uppercase text-white/80">
                        {r.language}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-white/80">
                      <span className="inline-flex items-center gap-1">
                        <GitBranch className="w-3 h-3 text-white/45" />
                        {r.default_branch}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <Link href={`/wiki/${r.id}`} className="text-[#49b0ff] hover:underline">
                        {r.pagesCount ?? 0} páginas
                      </Link>
                      {(r.commitsBehindWiki ?? 0) > 0 && (
                        <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#f58e3a]/15 text-[#f58e3a]">
                          +{r.commitsBehindWiki} commits
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2">
                      <Link
                        href="/settings/environment"
                        className="inline-flex items-center h-7 px-2.5 rounded-lg bg-[#141414] border border-white/[0.08] text-white/80 hover:text-white"
                      >
                        Blueprint
                      </Link>
                      <button
                        type="button"
                        disabled={busyRepoId === r.id}
                        onClick={() => void handleReindex(r.id)}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#141414] border border-white/[0.08] text-white/80 hover:text-white"
                      >
                        {busyRepoId === r.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        Indexar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(r.id)}
                        title="Remover"
                        className="inline-flex items-center justify-center h-7 w-7 rounded-lg text-white/45 hover:text-[#f53b3a] hover:bg-[#f53b3a]/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Hybrid Local-First Add Repository Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleAddRepo}
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${browserOpen ? 'max-w-[620px]' : 'max-w-[540px]'} rounded-2xl bg-[#1f1f1f] border border-white/[0.12] shadow-2xl overflow-hidden transition-all`}
          >
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Conectar Repositório</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="text-white/50 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
              {/* Source Switch: Pasta Local vs Clone Git URL */}
              <div className="grid grid-cols-2 p-1 rounded-xl bg-[#141414] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => setSourceType('local')}
                  className={`py-2 rounded-lg font-medium flex items-center justify-center gap-1.5 ${
                    sourceType === 'local' ? 'bg-[#2a2a2a] text-white' : 'text-white/55'
                  }`}
                >
                  <HardDrive className="w-3.5 h-3.5" /> Pasta Local Existente
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSourceType('clone');
                    setBrowserOpen(false);
                  }}
                  className={`py-2 rounded-lg font-medium flex items-center justify-center gap-1.5 ${
                    sourceType === 'clone' ? 'bg-[#2a2a2a] text-white' : 'text-white/55'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" /> Clonar via URL Git
                </button>
              </div>

              {sourceType === 'local' ? (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="repo-local-path" className="text-white/75 font-medium flex items-center gap-2">
                      <span>Pasta do repositório</span>
                      {localIsGit === true && (
                        <span className="px-1.5 py-0.5 rounded bg-[#00ec7e]/15 text-[#00ec7e] text-[10px] font-mono">
                          Git detectado
                        </span>
                      )}
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={pickingFolder}
                        onClick={() => void handleOpenNativePicker()}
                        className="h-8 px-3 rounded-lg bg-[#49b0ff]/15 hover:bg-[#49b0ff]/25 border border-[#49b0ff]/40 text-[#7ac5ff] font-medium inline-flex items-center gap-1.5 disabled:opacity-50 transition-colors"
                      >
                        {pickingFolder ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5" />
                        )}
                        {pickingFolder ? 'Aguardando janela...' : 'Escolher pasta...'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleBrowser()}
                        className={`h-8 px-3 rounded-lg border font-medium inline-flex items-center gap-1.5 transition-colors ${
                          browserOpen
                            ? 'bg-white/[0.1] border-white/[0.2] text-white'
                            : 'bg-[#141414] hover:bg-[#242424] border-white/[0.1] text-white/80'
                        }`}
                      >
                        <Folder className="w-3.5 h-3.5 text-white/70" />
                        {browserOpen ? 'Fechar navegador' : 'Navegar aqui'}
                      </button>
                    </div>
                  </div>

                  <input
                    id="repo-local-path"
                    name="localPath"
                    required
                    value={localPath}
                    onChange={(e) => {
                      setLocalPath(e.target.value);
                      setLocalIsGit(null);
                    }}
                    placeholder="Clique em Escolher pasta... ou Navegar aqui"
                    className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.09] focus:border-[#49b0ff] outline-none font-mono text-white placeholder:text-white/35"
                  />

                  {/* Inline Directory Browser */}
                  {browserOpen && (
                    <div className="rounded-xl bg-[#141414] border border-white/[0.1] overflow-hidden">
                      <div className="px-3 py-2 border-b border-white/[0.07] bg-[#171717] flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {browseData?.drives.map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => void browseDirectory(d)}
                              className={`px-2 py-0.5 rounded text-[11px] font-mono border transition-colors ${
                                browseData.currentPath.toUpperCase().startsWith(d.toUpperCase())
                                  ? 'bg-[#49b0ff]/15 text-[#7ac5ff] border-[#49b0ff]/40'
                                  : 'bg-[#141414] text-white/65 border-white/[0.08] hover:text-white'
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                          {browseData?.quickPaths.map((q) => (
                            <button
                              key={q.path}
                              type="button"
                              onClick={() => void browseDirectory(q.path)}
                              className="px-2 py-0.5 rounded text-[11px] bg-white/[0.05] hover:bg-white/[0.1] text-white/75 border border-white/[0.08]"
                            >
                              {q.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {browseData?.parentPath && (
                            <button
                              type="button"
                              onClick={() => void browseDirectory(browseData.parentPath!)}
                              className="px-2 py-1 rounded bg-white/[0.06] hover:bg-white/[0.12] text-white/80 inline-flex items-center gap-1 text-[11px]"
                            >
                              <ArrowUp className="w-3 h-3" />
                              Subir
                            </button>
                          )}
                          {browseData && (
                            <button
                              type="button"
                              onClick={() => void handleSelectBrowsedFolder(browseData.currentPath)}
                              className="px-2.5 py-1 rounded bg-[#00ec7e]/15 hover:bg-[#00ec7e]/25 border border-[#00ec7e]/35 text-[#00ec7e] font-medium inline-flex items-center gap-1 text-[11px]"
                            >
                              <Check className="w-3 h-3" />
                              Selecionar esta pasta
                            </button>
                          )}
                        </div>
                      </div>

                      {browseData && (
                        <div className="px-3 py-1.5 border-b border-white/[0.06] flex items-center justify-between gap-2 text-[11px] font-mono text-white/60">
                          <span className="truncate">{browseData.currentPath}</span>
                          {browseData.currentIsGit && (
                            <span className="shrink-0 text-[#00ec7e]">Git repo</span>
                          )}
                        </div>
                      )}

                      <div className="max-h-52 overflow-y-auto divide-y divide-white/[0.04]">
                        {browsing ? (
                          <div className="py-6 text-center text-white/50 flex items-center justify-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Carregando pastas...
                          </div>
                        ) : !browseData || browseData.entries.length === 0 ? (
                          <div className="py-6 text-center text-white/45">
                            Nenhuma subpasta visível neste diretório.
                          </div>
                        ) : (
                          browseData.entries.map((entry) => (
                            <div
                              key={entry.path}
                              className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.04] transition-colors"
                            >
                              <button
                                type="button"
                                onClick={() => void browseDirectory(entry.path)}
                                className="flex-1 min-w-0 text-left flex items-center gap-2"
                              >
                                {entry.isGit ? (
                                  <FolderGit2 className="w-4 h-4 text-[#00ec7e] shrink-0" />
                                ) : (
                                  <Folder className="w-4 h-4 text-[#49b0ff]/80 shrink-0" />
                                )}
                                <span className="truncate text-white/90 font-mono text-[11px]">{entry.name}</span>
                                {entry.isGit && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#00ec7e]/15 text-[#00ec7e] text-[10px] shrink-0">
                                    Git
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSelectBrowsedFolder(entry.path)}
                                className="px-2.5 py-1 rounded-md bg-white/[0.06] hover:bg-[#49b0ff]/20 hover:text-[#7ac5ff] text-white/75 text-[11px] shrink-0 transition-colors"
                              >
                                Usar
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <label htmlFor="repo-git-url" className="block text-white/65 mb-1">
                    URL do Repositório Git
                  </label>
                  <input
                    id="repo-git-url"
                    name="gitUrl"
                    required
                    value={gitUrl}
                    onChange={(e) => setGitUrl(e.target.value)}
                    placeholder="https://github.com/org/repo.git"
                    className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.09] font-mono text-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label htmlFor="repo-name" className="block text-white/65 mb-1">
                    Nome (opcional)
                  </label>
                  <input
                    id="repo-name"
                    name="repoName"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Auto"
                    className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.09] text-white"
                  />
                </div>
                <div>
                  <label htmlFor="repo-branch" className="block text-white/65 mb-1">
                    Branch base
                  </label>
                  <input
                    id="repo-branch"
                    name="defaultBranch"
                    value={defaultBranch}
                    onChange={(e) => setDefaultBranch(e.target.value)}
                    placeholder="Auto (main/develop)"
                    className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.09] font-mono text-white"
                  />
                </div>
                <div>
                  <label htmlFor="repo-language" className="block text-white/65 mb-1">
                    Linguagem
                  </label>
                  <select
                    id="repo-language"
                    name="language"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-lg bg-[#141414] border border-white/[0.09] text-white"
                  >
                    <option value="">Auto-detectar</option>
                    <option value="typescript">TypeScript</option>
                    <option value="java">Java</option>
                    <option value="go">Go</option>
                    <option value="python">Python</option>
                    <option value="generic">Outro</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center gap-2 text-white/80 cursor-pointer">
                <input
                  id="repo-auto-index"
                  name="autoIndex"
                  type="checkbox"
                  checked={autoIndex}
                  onChange={(e) => setAutoIndex(e.target.checked)}
                />
                Gerar DeepWiki (Map-Reduce L0/L1/L2) imediatamente ao cadastrar
              </label>

              {formError && (
                <div className="rounded-lg bg-[#f53b3a]/15 border border-[#f53b3a]/35 px-3 py-2 text-[#ffb4b4]">
                  {formError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-white/[0.08] bg-[#171717] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="h-8 px-3 rounded-lg bg-white/[0.08] text-xs text-white"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="h-8 px-4 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting ? 'Indexando...' : 'Conectar Repositório'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
