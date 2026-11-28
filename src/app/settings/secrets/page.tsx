'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, ShieldCheck, Trash2, Upload } from 'lucide-react';
import type { RepoItem, SecretMetaItem } from '@/lib/types';

export default function SecretsSettingsPage() {
  const [secrets, setSecrets] = useState<SecretMetaItem[]>([]);
  const [repos, setRepos] = useState<RepoItem[]>([]);

  const [scope, setScope] = useState<'global' | 'repo'>('global');
  const [repoId, setRepoId] = useState('');
  const [keyName, setKeyName] = useState('');
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [bulkMode, setBulkMode] = useState(false);
  const [envText, setEnvText] = useState('');

  const load = useCallback(async () => {
    const [sRes, rRes] = await Promise.all([
      fetch('/api/secrets', { cache: 'no-store' }),
      fetch('/api/repos', { cache: 'no-store' })
    ]);
    if (sRes.ok) {
      const sd = await sRes.json();
      setSecrets(sd.secrets ?? []);
    }
    if (rRes.ok) {
      const rd = await rRes.json();
      setRepos(rd.repos ?? []);
      if (!repoId && rd.repos?.[0]) setRepoId(rd.repos[0].id);
    }
  }, [repoId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetch('/api/secrets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        bulkMode
          ? { scope, repoId: scope === 'repo' ? repoId : null, envText, note }
          : { scope, repoId: scope === 'repo' ? repoId : null, key: keyName.trim(), value, note }
      )
    });
    setKeyName('');
    setValue('');
    setNote('');
    setEnvText('');
    await load();
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/secrets/${encodeURIComponent(id)}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[920px] mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
              <KeyRound className="w-6 h-6 text-[#49b0ff]" />
              Segredos
            </h1>
            <p className="text-xs text-white/55 mt-1 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#00ec7e]" />
              Criptografados com AES-256-GCM em repouso. Nunca exibidos novamente pela API nem enviados ao LLM.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBulkMode((v) => !v)}
            className="h-8 px-3 rounded-xl bg-[#1f1f1f] border border-white/[0.09] text-xs text-white flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5 text-[#49b0ff]" />
            {bulkMode ? 'Modo Individual' : 'Importar .env em massa'}
          </button>
        </div>

        {/* Add Secret Form */}
        <form onSubmit={handleSave} className="rounded-2xl bg-[#191919] border border-white/[0.08] p-4 space-y-3 text-xs">
          <div className="flex items-center gap-3 flex-wrap">
            <select
              value={scope}
              onChange={(e) => setScope(e.target.value as 'global' | 'repo')}
              className="h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
            >
              <option value="global">Escopo Global</option>
              <option value="repo">Por Repositório</option>
            </select>

            {scope === 'repo' && (
              <select
                value={repoId}
                onChange={(e) => setRepoId(e.target.value)}
                className="h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
              >
                {repos.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.slug}
                  </option>
                ))}
              </select>
            )}

            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Nota (opcional)"
              className="flex-1 min-w-[160px] h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
            />
          </div>

          {bulkMode ? (
            <textarea
              required
              value={envText}
              onChange={(e) => setEnvText(e.target.value)}
              rows={5}
              placeholder={"DATABASE_URL=postgres://...\nAPI_TOKEN=secret"}
              className="w-full rounded-lg bg-[#141414] border border-white/[0.08] p-3 font-mono text-white"
            />
          ) : (
            <div className="grid grid-cols-12 gap-2.5">
              <input
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="NOME_DA_VARIAVEL"
                className="col-span-5 h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
              />
              <input
                required
                type="password"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder="Valor secreto"
                className="col-span-7 h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] font-mono text-white"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="h-8 px-4 rounded-lg bg-[#49b0ff] text-[#0f0f0f] font-semibold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Salvar Segredo
            </button>
          </div>
        </form>

        {/* Secrets Table */}
        <div className="rounded-2xl bg-[#191919] border border-white/[0.08] overflow-hidden">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#161616] text-white/55">
                <th className="py-3 px-4 font-medium">Chave</th>
                <th className="py-3 px-4 font-medium">Escopo</th>
                <th className="py-3 px-4 font-medium">Valor</th>
                <th className="py-3 px-4 font-medium">Nota</th>
                <th className="py-3 px-4 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody>
              {secrets.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-white/45">
                    Nenhum segredo salvo ainda.
                  </td>
                </tr>
              ) : (
                secrets.map((s) => (
                  <tr key={s.id} className="border-b border-white/[0.05] last:border-none">
                    <td className="py-3 px-4 font-mono text-white">{s.key}</td>
                    <td className="py-3 px-4 text-white/65">
                      {s.scope === 'global'
                        ? 'Global'
                        : repos.find((r) => r.id === s.repo_id)?.slug || s.repo_id}
                    </td>
                    <td className="py-3 px-4 font-mono text-white/45">{s.maskedValue}</td>
                    <td className="py-3 px-4 text-white/55">{s.note || '—'}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDelete(s.id)}
                        className="p-1.5 rounded-lg text-white/45 hover:text-[#f53b3a]"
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
    </div>
  );
}
