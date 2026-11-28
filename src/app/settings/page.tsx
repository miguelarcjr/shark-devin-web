'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  FolderGit2,
  KeyRound,
  Settings,
  Shield,
  Terminal,
  Trash2,
  XCircle
} from 'lucide-react';
import type { SettingsPayload, StackSpotAgentTemplateItem } from '@/lib/types';

export default function SettingsOverviewPage() {
  const [settings, setSettings] = useState<SettingsPayload | null>(null);
  const [provider, setProvider] = useState<'openai-compatible' | 'stackspot'>('openai-compatible');
  const [realm, setRealm] = useState('');
  const [agentId, setAgentId] = useState('');
  const [workerAgentId, setWorkerAgentId] = useState('');
  const [agentVersion, setAgentVersion] = useState('');
  const [workerAgentVersion, setWorkerAgentVersion] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(2);
  const [useServerConversation, setUseServerConversation] = useState(false);

  // StackSpot OAuth2 Client Credentials (write-only inputs; masked status returned from API)
  const [clientIdInput, setClientIdInput] = useState('');
  const [clientKeyInput, setClientKeyInput] = useState('');
  const [testingAuth, setTestingAuth] = useState(false);
  const [testAuthResult, setTestAuthResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Zero-~/.sharkrc OpenAI-Compatible onboarding fields
  const [showOpenAiForm, setShowOpenAiForm] = useState(false);
  const [openAiBaseUrl, setOpenAiBaseUrl] = useState('');
  const [openAiModel, setOpenAiModel] = useState('');
  const [openAiApiKeyInput, setOpenAiApiKeyInput] = useState('');

  const [savingAi, setSavingAi] = useState(false);
  const [savedAiNotice, setSavedAiNotice] = useState(false);
  const [saveAiError, setSaveAiError] = useState<string | null>(null);

  const [showPortalGuide, setShowPortalGuide] = useState(false);
  const [activeTemplateTab, setActiveTemplateTab] = useState<'agent' | 'worker'>('agent');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/settings', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SettingsPayload | null) => {
        if (!d) return;
        setSettings(d);
        if (d.aiProvider) {
          setProvider(d.aiProvider.provider);
          setRealm(d.aiProvider.stackspot.realm || '');
          setAgentId(d.aiProvider.stackspot.agentId || '');
          setWorkerAgentId(d.aiProvider.stackspot.workerAgentId || '');
          setAgentVersion(d.aiProvider.stackspot.agentVersion || '');
          setWorkerAgentVersion(d.aiProvider.stackspot.workerAgentVersion || '');
          setMaxConcurrency(d.aiProvider.stackspot.maxConcurrency || 2);
          setUseServerConversation(Boolean(d.aiProvider.stackspot.useServerConversation));

          if (d.aiProvider.openaiCompatible) {
            setOpenAiBaseUrl(d.aiProvider.openaiCompatible.baseURL || '');
            setOpenAiModel(d.aiProvider.openaiCompatible.model || '');
            if (!d.aiProvider.openaiConfigured) {
              setShowOpenAiForm(true);
            }
          }
          if (d.aiProvider.provider === 'stackspot') {
            setShowPortalGuide(true);
          }
        }
      })
      .catch(() => {});
  }, []);

  async function handleSaveAiSettings(e?: React.FormEvent) {
    e?.preventDefault();
    setSavingAi(true);
    setSaveAiError(null);
    setSavedAiNotice(false);
    try {
      const payload: Record<string, any> = {
        provider,
        stackspot: {
          realm,
          agentId,
          workerAgentId,
          agentVersion,
          workerAgentVersion,
          maxConcurrency,
          useServerConversation
        },
        openaiCompatible: {
          baseURL: openAiBaseUrl,
          model: openAiModel
        }
      };

      if (clientIdInput.trim() || clientKeyInput.trim()) {
        payload.stackspotCredentials = {
          ...(clientIdInput.trim() ? { clientId: clientIdInput.trim() } : {}),
          ...(clientKeyInput.trim() ? { clientKey: clientKeyInput.trim() } : {})
        };
      }
      if (openAiApiKeyInput.trim()) {
        payload.openaiCredentials = { apiKey: openAiApiKeyInput.trim() };
      }

      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aiProvider: payload })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Erro ao salvar provedor de IA');
      }
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              activeModel: data.activeModel ?? prev.activeModel,
              aiProvider: data.aiProvider ?? prev.aiProvider
            }
          : prev
      );
      setClientIdInput('');
      setClientKeyInput('');
      setOpenAiApiKeyInput('');
      setSavedAiNotice(true);
      setTimeout(() => setSavedAiNotice(false), 2500);
    } catch (err: any) {
      setSaveAiError(err?.message || 'Erro ao salvar configurações');
    } finally {
      setSavingAi(false);
    }
  }

  async function handleTestStackSpotAuth() {
    setTestingAuth(true);
    setTestAuthResult(null);
    try {
      const res = await fetch('/api/settings/test-stackspot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          realm: realm.trim() || undefined,
          clientId: clientIdInput.trim() || undefined,
          clientKey: clientKeyInput.trim() || undefined
        })
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setTestAuthResult({
          ok: false,
          message: data?.error || 'Falha ao autenticar no StackSpot.'
        });
        return;
      }
      const mins = data.expiresIn ? Math.max(1, Math.round(Number(data.expiresIn) / 60)) : null;
      setTestAuthResult({
        ok: true,
        message: mins ? `Autenticado com sucesso! Token válido por ~${mins} min.` : data.message || 'Autenticado com sucesso!'
      });
      // Refresh settings status so auth banner updates
      const refreshed = await fetch('/api/settings', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
      if (refreshed) setSettings(refreshed);
    } catch (err: any) {
      setTestAuthResult({ ok: false, message: err?.message || 'Erro ao testar autenticação StackSpot.' });
    } finally {
      setTestingAuth(false);
    }
  }

  async function handleClearStackSpotCredentials() {
    setSavingAi(true);
    setSaveAiError(null);
    setTestAuthResult(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiProvider: {
            provider,
            stackspotCredentials: { clear: true }
          }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao remover credenciais');
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              activeModel: data.activeModel ?? prev.activeModel,
              aiProvider: data.aiProvider ?? prev.aiProvider
            }
          : prev
      );
      setClientIdInput('');
      setClientKeyInput('');
    } catch (err: any) {
      setSaveAiError(err?.message || 'Erro ao remover credenciais');
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearOpenAiCredentials() {
    setSavingAi(true);
    setSaveAiError(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiProvider: {
            provider,
            openaiCompatible: { baseURL: '', model: '' },
            openaiCredentials: { clear: true }
          }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao limpar credenciais OpenAI');
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              activeModel: data.activeModel ?? prev.activeModel,
              aiProvider: data.aiProvider ?? prev.aiProvider
            }
          : prev
      );
      setOpenAiBaseUrl('');
      setOpenAiModel('');
      setOpenAiApiKeyInput('');
    } catch (err: any) {
      setSaveAiError(err?.message || 'Erro ao limpar credenciais OpenAI');
    } finally {
      setSavingAi(false);
    }
  }

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 2000);
    }
  }

  const stackspotAuth = settings?.aiProvider?.stackspot?.authStatus;
  const openAiInfo = settings?.aiProvider?.openaiCompatible;
  const activeTemplate: StackSpotAgentTemplateItem | undefined =
    activeTemplateTab === 'worker' ? settings?.stackspotTemplates?.worker : settings?.stackspotTemplates?.agent;

  const isSelectedConfigured =
    provider === 'stackspot'
      ? Boolean(realm.trim() && agentId.trim() && (stackspotAuth?.configured || (clientIdInput.trim() && clientKeyInput.trim())))
      : Boolean(settings?.aiProvider?.openaiConfigured ?? settings?.activeModel?.configured);

  const cards = [
    {
      href: '/settings/repositories',
      title: 'Repositórios',
      desc: 'Cadastre pastas locais existentes ou clone repositórios Git e configure a branch base.',
      icon: FolderGit2
    },
    {
      href: '/settings/environment',
      title: 'Ambiente & Blueprints',
      desc: 'Edite Blueprints YAML, teste comandos com ▸ Run e configure Gate 3 Browser.',
      icon: Terminal
    },
    {
      href: '/settings/secrets',
      title: 'Segredos',
      desc: 'Variáveis criptografadas com AES-256-GCM injetadas somente no runner isolado.',
      icon: KeyRound
    },
    {
      href: '/settings/deepwiki',
      title: 'DeepWiki',
      desc: 'Ajuste esforço de indexação Map-Reduce, idioma e política de atualização incremental.',
      icon: BookOpen
    }
  ];

  return (
    <div className="flex-1 h-full overflow-y-auto px-8 py-7">
      <div className="max-w-[960px] mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-white tracking-tight flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-[#49b0ff]" />
            Configurações da Plataforma
          </h1>
          <p className="text-xs text-white/55 mt-1">
            Ambiente Local-First · Workspace <span className="font-mono text-white/75">./data/platform.db</span>
          </p>
        </div>

        {/* AI Provider Switcher & StackSpot / OpenAI Config */}
        <form
          onSubmit={handleSaveAiSettings}
          className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Cpu className="w-4 h-4 text-[#49b0ff]" />
                Motor de IA & Provedor
              </div>
              <p className="text-xs text-white/50 mt-1">
                Configure tudo diretamente pela interface (criptografado com AES-256-GCM) ou via <span className="font-mono text-white/70">~/.sharkrc</span>.
              </p>
            </div>
            {isSelectedConfigured ? (
              <span className="px-2.5 py-0.5 rounded-full bg-[#00ec7e]/15 text-[#00ec7e] text-xs font-medium shrink-0">
                Conectado
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full bg-[#f58e3a]/15 text-[#f58e3a] text-xs font-medium shrink-0">
                Configuração pendente
              </span>
            )}
          </div>

          {/* Segmented Provider Switcher */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1 rounded-xl bg-[#141414] border border-white/[0.06]">
            <button
              type="button"
              onClick={() => setProvider('openai-compatible')}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors text-left flex items-center justify-between ${
                provider === 'openai-compatible'
                  ? 'bg-[#222222] text-white border border-[#49b0ff]/40'
                  : 'text-white/60 hover:text-white/85 border border-transparent'
              }`}
            >
              <span>OpenAI-Compatible</span>
              <span className="text-[11px] font-mono text-white/45">
                {openAiInfo?.hasSavedApiKey ? 'Configurado no App' : '~/.sharkrc'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setProvider('stackspot');
                setShowPortalGuide(true);
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors text-left flex items-center justify-between ${
                provider === 'stackspot'
                  ? 'bg-[#222222] text-white border border-[#49b0ff]/40'
                  : 'text-white/60 hover:text-white/85 border border-transparent'
              }`}
            >
              <span>StackSpot AI (Agentes Dedicados)</span>
              <span className="text-[11px] font-mono text-white/45">OAuth2</span>
            </button>
          </div>

          {provider === 'openai-compatible' ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-[#141414] border border-white/[0.06] p-3.5 text-xs text-white/70 flex flex-wrap items-center justify-between gap-3">
                <div>
                  {openAiInfo?.hasSharkRcFallback
                    ? 'Credenciais OpenAI-Compatible detectadas em ~/.sharkrc (opcionalmente sobrescreva abaixo sem editar arquivos).'
                    : openAiInfo?.baseURL && openAiInfo?.model && openAiInfo?.hasSavedApiKey
                      ? 'Provedor OpenAI-Compatible configurado localmente neste workspace.'
                      : 'Nenhum ~/.sharkrc OpenAI detectado. Preencha Base URL, Modelo e API Key abaixo para começar.'}
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowOpenAiForm((prev) => !prev)}
                    className="text-white/80 hover:text-white text-xs font-medium inline-flex items-center gap-1"
                  >
                    {showOpenAiForm ? 'Ocultar campos OpenAI' : 'Configurar sem ~/.sharkrc'}
                    {showOpenAiForm ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPortalGuide((prev) => !prev)}
                    className="text-[#49b0ff] hover:text-[#7ac5ff] text-xs font-medium inline-flex items-center gap-1"
                  >
                    {showPortalGuide ? 'Ocultar guia StackSpot' : 'Preparar agentes StackSpot'}
                    {showPortalGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              {showOpenAiForm && (
                <div className="rounded-xl bg-[#141414] border border-white/[0.06] p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-white/80">Base URL</span>
                      <input
                        id="openai-base-url"
                        name="openaiBaseUrl"
                        type="text"
                        value={openAiBaseUrl}
                        onChange={(e) => setOpenAiBaseUrl(e.target.value)}
                        placeholder="https://api.openai.com/v1"
                        className="w-full rounded-xl bg-[#191919] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-white/80">Modelo</span>
                      <input
                        id="openai-model"
                        name="openaiModel"
                        type="text"
                        value={openAiModel}
                        onChange={(e) => setOpenAiModel(e.target.value)}
                        placeholder="ex: gpt-4.1"
                        className="w-full rounded-xl bg-[#191919] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-white/80">API Key</span>
                      <input
                        id="openai-api-key"
                        name="openaiApiKey"
                        type="password"
                        value={openAiApiKeyInput}
                        onChange={(e) => setOpenAiApiKeyInput(e.target.value)}
                        placeholder={
                          openAiInfo?.hasSavedApiKey
                            ? 'Salva com AES-256-GCM (vazio = manter)'
                            : 'sk-...'
                        }
                        className="w-full rounded-xl bg-[#191919] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                      />
                    </label>
                  </div>
                  {(openAiInfo?.hasSavedApiKey || openAiInfo?.baseURL || openAiInfo?.model) && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleClearOpenAiCredentials}
                        className="text-[11px] text-white/55 hover:text-[#f53b3a] inline-flex items-center gap-1 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        Limpar override local OpenAI
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Agents & Realm */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">Realm StackSpot</span>
                  <input
                    id="stackspot-realm"
                    name="stackspotRealm"
                    type="text"
                    value={realm}
                    onChange={(e) => setRealm(e.target.value)}
                    placeholder="ex: zup ou stackspot-freemium"
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">Concorrência máxima (Worker)</span>
                  <input
                    id="stackspot-concurrency"
                    name="stackspotConcurrency"
                    type="number"
                    min={1}
                    max={6}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Math.max(1, Math.min(6, Number(e.target.value) || 2)))}
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">ID do Agente Principal (shark-devin-agent)</span>
                  <input
                    id="stackspot-agent-id"
                    name="stackspotAgentId"
                    type="text"
                    value={agentId}
                    onChange={(e) => setAgentId(e.target.value)}
                    placeholder="01..."
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                  />
                  <span className="block text-[11px] text-white/45">Usado em Ask, Plan, Wave 0 e Builder.</span>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">ID do Agente Worker (shark-devin-worker)</span>
                  <input
                    id="stackspot-worker-agent-id"
                    name="stackspotWorkerAgentId"
                    type="text"
                    value={workerAgentId}
                    onChange={(e) => setWorkerAgentId(e.target.value)}
                    placeholder="Opcional — usa o Principal se vazio"
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                  />
                  <span className="block text-[11px] text-white/45">Usado em DeepWiki, Deep Research e Self-Audit.</span>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">Versão do Principal (opcional)</span>
                  <input
                    id="stackspot-agent-version"
                    name="stackspotAgentVersion"
                    type="text"
                    value={agentVersion}
                    onChange={(e) => setAgentVersion(e.target.value)}
                    placeholder="Última publicada se vazio"
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-white/80">Versão do Worker (opcional)</span>
                  <input
                    id="stackspot-worker-version"
                    name="stackspotWorkerVersion"
                    type="text"
                    value={workerAgentVersion}
                    onChange={(e) => setWorkerAgentVersion(e.target.value)}
                    placeholder="Última publicada se vazio"
                    className="w-full rounded-xl bg-[#141414] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                  />
                </label>
              </div>

              {/* StackSpot OAuth2 Client Credentials */}
              <div className="rounded-xl bg-[#141414] border border-white/[0.06] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-white/90">
                    <KeyRound className="w-3.5 h-3.5 text-[#49b0ff]" />
                    Credenciais OAuth2 (Client Credentials)
                  </div>
                  {(stackspotAuth?.hasSavedClientId || stackspotAuth?.hasSavedClientKey) && (
                    <span className="text-[11px] font-mono text-[#00ec7e]">
                      Salvas com AES-256-GCM {stackspotAuth.maskedClientId ? `(${stackspotAuth.maskedClientId})` : ''}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-white/50">
                  Ideal para quem está começando sem <span className="font-mono text-white/75">~/.sharkrc</span> ou sem rodar <span className="font-mono text-white/75">shark login</span>. As chaves ficam isoladas dos segredos do terminal.
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-white/80">Client ID</span>
                    <input
                      id="stackspot-client-id"
                      name="stackspotClientId"
                      type="text"
                      value={clientIdInput}
                      onChange={(e) => setClientIdInput(e.target.value)}
                      placeholder={
                        stackspotAuth?.hasSavedClientId
                          ? `Salvo: ${stackspotAuth.maskedClientId || '••••'} (vazio = manter)`
                          : 'Cole o Client ID do portal StackSpot'
                      }
                      className="w-full rounded-xl bg-[#191919] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-white/80">Client Key (Secret)</span>
                    <input
                      id="stackspot-client-key"
                      name="stackspotClientKey"
                      type="password"
                      value={clientKeyInput}
                      onChange={(e) => setClientKeyInput(e.target.value)}
                      placeholder={
                        stackspotAuth?.hasSavedClientKey
                          ? 'Salva com AES-256-GCM (vazio = manter)'
                          : 'Cole o Client Key / Secret do portal StackSpot'
                      }
                      className="w-full rounded-xl bg-[#191919] border border-white/[0.1] focus:border-[#49b0ff] outline-none px-3 py-2 text-xs text-white font-mono placeholder:text-white/30"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={testingAuth}
                      onClick={handleTestStackSpotAuth}
                      className="px-3 py-1.5 rounded-lg bg-[#191919] hover:bg-[#242424] disabled:opacity-50 border border-white/[0.12] text-xs font-medium text-white/85 transition-colors"
                    >
                      {testingAuth ? 'Testando autenticação...' : 'Testar autenticação StackSpot'}
                    </button>
                    {(stackspotAuth?.hasSavedClientId || stackspotAuth?.hasSavedClientKey) && (
                      <button
                        type="button"
                        onClick={handleClearStackSpotCredentials}
                        className="px-2.5 py-1.5 rounded-lg bg-transparent hover:bg-[#f53b3a]/10 text-xs text-white/55 hover:text-[#f53b3a] inline-flex items-center gap-1 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remover credenciais salvas
                      </button>
                    )}
                  </div>
                  {testAuthResult && (
                    <span className={`text-xs ${testAuthResult.ok ? 'text-[#00ec7e]' : 'text-[#f53b3a]'}`}>
                      {testAuthResult.message}
                    </span>
                  )}
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-white/75 cursor-pointer select-none">
                <input
                  id="stackspot-server-conv"
                  name="stackspotServerConversation"
                  type="checkbox"
                  checked={useServerConversation}
                  onChange={(e) => setUseServerConversation(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-[#141414] accent-[#49b0ff]"
                />
                <span>
                  Usar histórico no servidor StackSpot (<span className="font-mono text-white/90">use_conversation</span>)
                  <span className="block text-[11px] text-white/45">
                    Desmarcado = histórico gerenciado localmente pelo Shark (recomendado para preservar tool-calling dinâmico).
                  </span>
                </span>
              </label>

              {/* Auth status banner (never exposes secrets) */}
              <div className="rounded-xl bg-[#141414] border border-white/[0.06] p-3.5 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-white/80">
                  {stackspotAuth?.configured ? (
                    <CheckCircle2 className="w-4 h-4 text-[#00ec7e] shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-[#f58e3a] shrink-0" />
                  )}
                  <span>
                    {stackspotAuth?.hasSavedCredentials
                      ? `Credenciais OAuth2 configuradas no Shark Devin (AES-256-GCM${stackspotAuth.realm ? ` · ${stackspotAuth.realm}` : ''}).`
                      : stackspotAuth?.configured
                        ? `Credenciais StackSpot detectadas${stackspotAuth.hasEnvToken ? ' via SHARK_ACCESS_TOKEN' : ` em ~/.shark-ai/credentials.json (${stackspotAuth.realm || realm || 'realm'})`}.`
                        : 'Preencha Client ID e Client Key acima (ou autentique via `shark login` / `SHARK_ACCESS_TOKEN`).'}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs">
              {saveAiError && <span className="text-[#f53b3a]">{saveAiError}</span>}
              {savedAiNotice && <span className="text-[#00ec7e]">Configurações de IA salvas com sucesso.</span>}
            </div>
            <button
              type="submit"
              disabled={savingAi}
              className="px-4 py-2 rounded-xl bg-[#49b0ff] hover:bg-[#38a3f5] disabled:opacity-50 text-[#0b1016] text-xs font-semibold transition-colors"
            >
              {savingAi ? 'Salvando...' : 'Salvar configurações de IA'}
            </button>
          </div>
        </form>

        {/* StackSpot Agent Setup: Output JSON Schema + System Prompt */}
        {showPortalGuide && settings?.stackspotTemplates && (
          <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Bot className="w-4 h-4 text-[#49b0ff]" />
                  Configuração dos Agentes no Portal StackSpot
                </div>
                <p className="text-xs text-white/50 mt-1">
                  Cadastre 2 agentes no portal StackSpot AI com Structured Output (Draft-07) usando os Schemas e System Prompts abaixo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPortalGuide(false)}
                className="text-xs text-white/45 hover:text-white/80"
              >
                Recolher
              </button>
            </div>

            {/* Agent / Worker Tabs */}
            <div className="flex flex-wrap gap-2">
              {(['agent', 'worker'] as const).map((tabKey) => {
                const tpl = settings.stackspotTemplates![tabKey];
                const isActive = activeTemplateTab === tabKey;
                return (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setActiveTemplateTab(tabKey)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                      isActive
                        ? 'bg-[#49b0ff]/15 text-[#49b0ff] border-[#49b0ff]/40'
                        : 'bg-[#141414] text-white/65 hover:text-white border-white/[0.06]'
                    }`}
                  >
                    {tabKey === 'agent' ? '1. Agente Principal' : '2. Agente Worker'} ({tpl.name})
                  </button>
                );
              })}
            </div>

            {activeTemplate && (
              <div className="space-y-4">
                <div className="rounded-xl bg-[#141414] border border-white/[0.06] p-3.5 space-y-2">
                  <div className="text-xs text-white/85">{activeTemplate.description}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeTemplate.usedIn.map((badge) => (
                      <span
                        key={badge}
                        className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[11px] text-white/65"
                      >
                        {badge}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Output JSON Schema Box */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white/90">JSON Schema de Saída (Output Schema)</span>
                      <span className="px-2 py-0.5 rounded-md bg-white/[0.05] border border-white/[0.08] text-[11px] font-mono text-[#00ec7e]">
                        {(activeTemplate.schemaCharCount ?? activeTemplate.schemaMinifiedJson.length).toLocaleString('pt-BR')} chars (minificado)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(`${activeTemplate.id}-schema-min`, activeTemplate.schemaMinifiedJson)}
                        className="px-2.5 py-1 rounded-lg bg-[#49b0ff]/15 hover:bg-[#49b0ff]/25 border border-[#49b0ff]/40 text-[11px] text-[#7ac5ff] font-medium inline-flex items-center gap-1.5 transition-colors"
                      >
                        {copiedKey === `${activeTemplate.id}-schema-min` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#00ec7e]" />
                            <span className="text-[#00ec7e]">Copiado!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#49b0ff]" />
                            <span>Copiar Schema (Minificado)</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(`${activeTemplate.id}-schema`, activeTemplate.schemaJson)}
                        className="px-2.5 py-1 rounded-lg bg-[#141414] hover:bg-[#222222] border border-white/[0.1] text-[11px] text-white/75 inline-flex items-center gap-1.5 transition-colors"
                      >
                        {copiedKey === `${activeTemplate.id}-schema` ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#00ec7e]" />
                            <span className="text-[#00ec7e]">Copiado!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-white/60" />
                            <span>Copiar Formatado</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-xl bg-[#111111] border border-white/[0.07] p-3 text-[11px] leading-relaxed font-mono text-white/80">
                    {activeTemplate.schemaJson}
                  </pre>
                </div>

                {/* System Prompt Box */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white/90">System Prompt do Agente</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(`${activeTemplate.id}-prompt`, activeTemplate.systemPrompt)}
                      className="px-2.5 py-1 rounded-lg bg-[#141414] hover:bg-[#222222] border border-white/[0.1] text-[11px] text-white/85 inline-flex items-center gap-1.5 transition-colors"
                    >
                      {copiedKey === `${activeTemplate.id}-prompt` ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#00ec7e]" />
                          <span className="text-[#00ec7e]">Copiado!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-[#49b0ff]" />
                          <span>Copiar Prompt</span>
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-xl bg-[#111111] border border-white/[0.07] p-3 text-[11px] leading-relaxed font-mono text-white/80">
                    {activeTemplate.systemPrompt}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}

        {/* LSP Engines & Guardrails */}
        <div className="rounded-2xl bg-[#191919] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Shield className="w-4 h-4 text-[#00ec7e]" />
            Motores LSP Headless & Guardrails L1
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {[
              { name: 'TypeScript (tsserver)', ok: settings?.lspAvailability?.typescript },
              { name: 'Java (Eclipse jdtls)', ok: settings?.lspAvailability?.java },
              { name: 'Go (gopls)', ok: settings?.lspAvailability?.go }
            ].map((item) => (
              <div
                key={item.name}
                className="rounded-xl bg-[#141414] border border-white/[0.06] p-3 flex items-center justify-between"
              >
                <span className="text-white/85">{item.name}</span>
                {item.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-[#00ec7e]" />
                ) : (
                  <XCircle className="w-4 h-4 text-white/30" />
                )}
              </div>
            ))}
          </div>
          <div className="text-[11px] text-white/50">
            Invariante Git L1 ativo: todas as sessões Agent operam exclusivamente em worktrees isolados na branch{' '}
            <span className="font-mono text-white/75">shark/&lt;slug&gt;</span> sem tocar na branch principal.
          </div>
        </div>

        {/* Quick Links */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <Link
                key={c.href}
                href={c.href}
                className="rounded-2xl bg-[#191919] hover:bg-[#1f1f1f] border border-white/[0.08] p-4 flex items-start gap-3 transition-colors"
              >
                <div className="w-9 h-9 rounded-xl bg-[#141414] border border-white/[0.08] flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 text-[#49b0ff]" />
                </div>
                <div>
                  <div className="text-sm font-semibold text-white">{c.title}</div>
                  <div className="text-xs text-white/55 mt-0.5">{c.desc}</div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    </div>
  );
}
