'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  FolderGit2,
  GitBranch,
  Loader2,
  Plus,
  RefreshCw,
  Search
} from 'lucide-react';
import type { RepoItem } from '@/lib/types';

export default function WikiDirectoryPage() {
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [reindexingId, setReindexingId] = useState<string | null>(null);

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

  const handleReindex = async (e: React.MouseEvent, repoId: string, incremental: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setReindexingId(repoId);
    try {
      await fetch(`/api/repos/${encodeURIComponent(repoId)}/wiki/reindex`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incremental })
      });
      await load();
    } finally {
      setReindexingId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter(
      (r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.language.includes(q)
    );
  }, [repos, query]);

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[1040px] mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
              <BookOpen className="w-6 h-6 text-[#49b0ff]" />
              DeepWiki
            </h1>
            <p className="text-xs text-white/55 mt-1">
              Documentação arquitetural gerada via Map-Reduce + índice AST de símbolos e sincronização incremental via git diff.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="h-9 px-3 rounded-xl bg-[#1f1f1f] hover:bg-[#272727] border border-white/[0.08] text-xs text-white flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Recarregar
            </button>
            <Link
              href="/settings/repositories"
              className="h-9 px-3.5 rounded-xl bg-[#49b0ff] hover:bg-[#66beff] text-[#0f0f0f] text-xs font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar wiki
            </Link>
          </div>
        </div>

        {/* Search */}
        <div className="relative max-w-[420px]">
          <Search className="w-4 h-4 text-white/40 absolute left-3 top-2.5" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar wikis por nome ou linguagem..."
            className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#191919] border border-white/[0.08] text-sm text-white placeholder:text-white/40 focus:outline-none focus:border-[#49b0ff]/50"
          />
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-white/45">Carregando repositórios indexados...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl bg-[#191919] border border-dashed border-white/[0.1] p-10 text-center space-y-3">
            <div className="text-sm font-medium text-white">Nenhuma wiki indexada ainda</div>
            <div className="text-xs text-white/50">
              Cadastre um repositório local ou clone uma URL Git para gerar automaticamente a Nota do Repositório L0 e páginas L1.
            </div>
            <Link
              href="/settings/repositories"
              className="inline-flex items-center gap-1.5 h-8 px-4 rounded-lg bg-[#49b0ff] text-[#0f0f0f] text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> Cadastrar Repositório
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((repo) => (
              <Link
                key={repo.id}
                href={`/wiki/${repo.id}`}
                className="group rounded-2xl bg-[#191919] hover:bg-[#1f1f1f] border border-white/[0.08] hover:border-white/[0.16] p-4 flex flex-col justify-between gap-4 transition-all"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <FolderGit2 className="w-4 h-4 text-[#49b0ff] shrink-0" />
                      <span className="text-sm font-semibold text-white truncate">{repo.name}</span>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono uppercase text-white/70 shrink-0">
                      {repo.language}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-white/50 flex-wrap">
                    <span className="flex items-center gap-1">
                      <GitBranch className="w-3 h-3" /> {repo.default_branch}
                    </span>
                    <span>•</span>
                    <span>{repo.pagesCount ?? 0} páginas</span>
                    {(repo.commitsBehindWiki ?? 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[#f58e3a]/15 text-[#f58e3a] font-medium">
                        {repo.commitsBehindWiki} commits novos
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] font-mono text-white/40 truncate">{repo.local_path}</div>
                </div>

                <div className="pt-3 border-t border-white/[0.06] flex items-center justify-between">
                  <span className="text-xs text-[#49b0ff] group-hover:underline">Abrir Nota & Arquitetura →</span>
                  <button
                    type="button"
                    disabled={reindexingId === repo.id}
                    onClick={(e) => void handleReindex(e, repo.id, (repo.pagesCount ?? 0) > 0)}
                    className="h-7 px-2.5 rounded-lg bg-[#141414] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] text-white/80 flex items-center gap-1"
                  >
                    {reindexingId === repo.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3 h-3" />
                    )}
                    {(repo.commitsBehindWiki ?? 0) > 0 ? 'Atualizar' : 'Sync'}
                  </button>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
