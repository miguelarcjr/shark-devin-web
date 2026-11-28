'use client';

import React, { useEffect, useState } from 'react';
import { BookOpen, Save } from 'lucide-react';

export default function DeepWikiSettingsPage() {
  const [effort, setEffort] = useState<'low' | 'medium' | 'high'>('low');
  const [autoUpdate, setAutoUpdate] = useState<'manual' | 'on_use' | 'weekly'>('on_use');
  const [language, setLanguage] = useState('pt-BR');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/settings', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.deepwiki) {
          setEffort(d.deepwiki.effort || 'low');
          setAutoUpdate(d.deepwiki.autoUpdate || 'on_use');
          setLanguage(d.deepwiki.language || 'pt-BR');
        }
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    await fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deepwiki: { effort, autoUpdate, language } })
    });
    setSavedMsg('Configurações salvas');
    setTimeout(() => setSavedMsg(null), 1800);
  };

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[720px] mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
            <BookOpen className="w-6 h-6 text-[#49b0ff]" />
            Configurações do DeepWiki
          </h1>
          <p className="text-xs text-white/55 mt-1">
            Controle o nível de esforço de indexação Map-Reduce e quando wikis com novos commits são sincronizadas.
          </p>
        </div>

        <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-4 text-xs">
          <div>
            <label className="block text-white/75 font-medium mb-1.5">Esforço de Indexação</label>
            <select
              value={effort}
              onChange={(e) => setEffort(e.target.value as any)}
              className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
            >
              <option value="low">Baixo (Recomendado — rápido e enxuto)</option>
              <option value="medium">Médio</option>
              <option value="high">Alto</option>
            </select>
          </div>

          <div>
            <label className="block text-white/75 font-medium mb-1.5">Atualização Automática</label>
            <select
              value={autoUpdate}
              onChange={(e) => setAutoUpdate(e.target.value as any)}
              className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
            >
              <option value="on_use">Sob demanda / ao detectar commits novos</option>
              <option value="manual">Somente manual</option>
              <option value="weekly">Semanal</option>
            </select>
          </div>

          <div>
            <label className="block text-white/75 font-medium mb-1.5">Idioma das Páginas</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full h-9 px-3 rounded-lg bg-[#141414] border border-white/[0.08] text-white"
            >
              <option value="pt-BR">Português (Brasil)</option>
              <option value="en">English</option>
            </select>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            {savedMsg && <span className="text-[#00ec7e]">{savedMsg}</span>}
            <button
              type="button"
              onClick={() => void handleSave()}
              className="h-9 px-4 rounded-xl bg-[#49b0ff] text-[#0f0f0f] font-semibold flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> Salvar Preferências
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
