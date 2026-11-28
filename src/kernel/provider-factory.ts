import {
  StackSpotProvider,
  createProviderFromConfig,
  getStackSpotAuthStatus,
  loadSharkConfig,
  type AIProvider,
  type ChatOptions,
  type CompletePromptOptions,
  type StackSpotAuthStatus
} from 'shark-sdk';
import { decryptSecretValue, encryptSecretValue } from './crypto';
import type { PlatformDB } from './db';

export interface StackSpotProviderSettings {
  realm: string;
  agentId: string;
  workerAgentId: string;
  agentVersion: string;
  workerAgentVersion: string;
  useServerConversation: boolean;
  maxConcurrency: number;
}

export interface OpenAICompatibleDbSettings {
  baseURL: string;
  model: string;
}

export interface AiProviderSettings {
  provider: 'openai-compatible' | 'stackspot';
  stackspot: StackSpotProviderSettings;
  openaiCompatible?: OpenAICompatibleDbSettings;
}

interface StoredAiProviderCredentials {
  stackspot?: {
    clientIdEnc?: string;
    clientKeyEnc?: string;
  };
  openaiCompatible?: {
    apiKeyEnc?: string;
  };
}

export interface EffectiveStackSpotAuthStatus extends StackSpotAuthStatus {
  hasSavedCredentials: boolean;
  maskedClientId: string;
  hasSavedClientId: boolean;
  hasSavedClientKey: boolean;
}

export interface EffectiveAiProviderSettings extends AiProviderSettings {
  openaiConfigured: boolean;
  openaiCompatibleConfig: {
    baseURL: string;
    model: string;
    hasSavedApiKey: boolean;
    hasSharkRcFallback: boolean;
  };
  stackspotAuth: EffectiveStackSpotAuthStatus;
}

const CREDENTIALS_SETTING_KEY = 'ai_provider_credentials';

function clampConcurrency(value: unknown, fallback = 2): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(6, Math.round(num)));
}

function pickNonEmptyString(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return '';
}

export function maskCredentialValue(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.length >= 8) {
    return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
  }
  return '••••';
}

function tryDecrypt(enc: string | undefined, keyPath: string): string | undefined {
  if (!enc) return undefined;
  try {
    return decryptSecretValue(enc, keyPath);
  } catch {
    return undefined;
  }
}

export function saveAiProviderCredentials(
  db: PlatformDB,
  input: {
    stackspot?: { clientId?: string; clientKey?: string; clear?: boolean };
    openaiCompatible?: { apiKey?: string; clear?: boolean };
  }
): void {
  const current = db.getSetting<StoredAiProviderCredentials>(CREDENTIALS_SETTING_KEY, {});
  const next: StoredAiProviderCredentials = {
    stackspot: { ...(current.stackspot ?? {}) },
    openaiCompatible: { ...(current.openaiCompatible ?? {}) }
  };

  if (input.stackspot) {
    if (input.stackspot.clear) {
      next.stackspot = {};
    } else {
      const cid = typeof input.stackspot.clientId === 'string' ? input.stackspot.clientId.trim() : '';
      const ckey = typeof input.stackspot.clientKey === 'string' ? input.stackspot.clientKey.trim() : '';
      if (cid) {
        next.stackspot!.clientIdEnc = encryptSecretValue(cid, db.secretKeyPath);
      }
      if (ckey) {
        next.stackspot!.clientKeyEnc = encryptSecretValue(ckey, db.secretKeyPath);
      }
    }
  }

  if (input.openaiCompatible) {
    if (input.openaiCompatible.clear) {
      next.openaiCompatible = {};
    } else {
      const key = typeof input.openaiCompatible.apiKey === 'string' ? input.openaiCompatible.apiKey.trim() : '';
      if (key) {
        next.openaiCompatible!.apiKeyEnc = encryptSecretValue(key, db.secretKeyPath);
      }
    }
  }

  db.setSetting(CREDENTIALS_SETTING_KEY, next);
}

export function getDecryptedAiProviderCredentials(db?: PlatformDB): {
  stackspot: { clientId?: string; clientKey?: string };
  openaiCompatible: { apiKey?: string };
} {
  if (!db) {
    return { stackspot: {}, openaiCompatible: {} };
  }
  const stored = db.getSetting<StoredAiProviderCredentials>(CREDENTIALS_SETTING_KEY, {});
  return {
    stackspot: {
      clientId: tryDecrypt(stored.stackspot?.clientIdEnc, db.secretKeyPath),
      clientKey: tryDecrypt(stored.stackspot?.clientKeyEnc, db.secretKeyPath)
    },
    openaiCompatible: {
      apiKey: tryDecrypt(stored.openaiCompatible?.apiKeyEnc, db.secretKeyPath)
    }
  };
}

export function getEffectiveAiProviderSettings(db?: PlatformDB): EffectiveAiProviderSettings {
  const cfg = loadSharkConfig(process.cwd()) as Record<string, any>;
  const saved = db?.getSetting<Partial<AiProviderSettings> | null>('ai_provider', null) ?? null;
  const decrypted = getDecryptedAiProviderCredentials(db);

  const dbBaseURL = pickNonEmptyString(saved?.openaiCompatible?.baseURL);
  const dbModel = pickNonEmptyString(saved?.openaiCompatible?.model);
  const hasSavedApiKey = Boolean(decrypted.openaiCompatible.apiKey);
  const hasSharkRcOpenAi = Boolean(cfg['openai-compatible']?.baseURL || cfg['openai-compatible']?.model);
  const openaiConfigured = hasSharkRcOpenAi || Boolean(dbBaseURL && dbModel && hasSavedApiKey);

  const savedProvider = saved?.provider;
  const cfgProvider = cfg.provider;

  const provider: 'openai-compatible' | 'stackspot' =
    savedProvider === 'stackspot' || savedProvider === 'openai-compatible'
      ? savedProvider
      : cfgProvider === 'stackspot' || cfgProvider === 'openai-compatible'
        ? cfgProvider
        : openaiConfigured
          ? 'openai-compatible'
          : 'stackspot';

  const savedSs = (saved?.stackspot ?? {}) as Partial<StackSpotProviderSettings>;
  const cfgSs = (cfg.stackspot ?? {}) as Record<string, any>;
  const cfgAgents = (cfg.agents ?? {}) as Record<string, any>;
  const cfgVersions = (cfg.agentVersions ?? {}) as Record<string, any>;

  const realm = pickNonEmptyString(savedSs.realm, cfgSs.realm, cfg.activeRealm, process.env.STACKSPOT_REALM);
  const agentId = pickNonEmptyString(
    savedSs.agentId,
    cfgSs.agentId,
    cfgAgents.dev,
    process.env.STACKSPOT_DEV_AGENT_ID
  );
  const workerAgentId = pickNonEmptyString(
    savedSs.workerAgentId,
    cfgSs.workerAgentId,
    cfgSs.subagentId,
    cfgAgents.subagent,
    process.env.STACKSPOT_SUBAGENT_ID
  );
  const agentVersion = pickNonEmptyString(
    savedSs.agentVersion,
    cfgSs.agentVersion,
    cfgVersions.dev,
    process.env.STACKSPOT_DEV_AGENT_VERSION
  );
  const workerAgentVersion = pickNonEmptyString(
    savedSs.workerAgentVersion,
    cfgSs.workerAgentVersion,
    cfgSs.subagentVersion,
    cfgVersions.subagent,
    process.env.STACKSPOT_SUBAGENT_VERSION
  );

  const useServerConversation =
    typeof savedSs.useServerConversation === 'boolean'
      ? savedSs.useServerConversation
      : typeof cfgSs.useServerConversation === 'boolean'
        ? cfgSs.useServerConversation
        : false;

  const maxConcurrency = clampConcurrency(savedSs.maxConcurrency ?? cfgSs.maxConcurrency, 2);
  const baseAuth = getStackSpotAuthStatus(realm || undefined);

  const hasSavedClientId = Boolean(decrypted.stackspot.clientId);
  const hasSavedClientKey = Boolean(decrypted.stackspot.clientKey);
  const hasDbClientCreds = hasSavedClientId && hasSavedClientKey;
  const hasCfgClientCreds = Boolean(cfgSs.clientId && cfgSs.clientKey);

  const stackspotAuth: EffectiveStackSpotAuthStatus = {
    ...baseAuth,
    configured: baseAuth.configured || hasDbClientCreds || hasCfgClientCreds,
    hasClientCredentials: baseAuth.hasClientCredentials || hasDbClientCreds || hasCfgClientCreds,
    hasSavedCredentials: hasDbClientCreds,
    hasSavedClientId,
    hasSavedClientKey,
    maskedClientId: decrypted.stackspot.clientId ? maskCredentialValue(decrypted.stackspot.clientId) : ''
  };

  return {
    provider,
    openaiConfigured,
    openaiCompatible: saved?.openaiCompatible,
    openaiCompatibleConfig: {
      baseURL: dbBaseURL,
      model: dbModel,
      hasSavedApiKey,
      hasSharkRcFallback: hasSharkRcOpenAi
    },
    stackspotAuth,
    stackspot: {
      realm,
      agentId,
      workerAgentId,
      agentVersion,
      workerAgentVersion,
      useServerConversation,
      maxConcurrency
    }
  };
}

export function createConcurrencyLimitedProvider(inner: AIProvider, maxConcurrency: number): AIProvider {
  const limit = clampConcurrency(maxConcurrency, 2);
  let active = 0;
  const waiters: Array<() => void> = [];

  const acquire = (signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason || new Error('Aborted'));
    }
    if (active < limit) {
      active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = waiters.indexOf(grant);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(signal?.reason || new Error('Aborted'));
      };
      const grant = () => {
        signal?.removeEventListener('abort', onAbort);
        active++;
        resolve();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      waiters.push(grant);
    });
  };

  const release = () => {
    active = Math.max(0, active - 1);
    const next = waiters.shift();
    if (next) next();
  };

  const wrapped: AIProvider = {
    async streamChat(prompt: string, options: ChatOptions) {
      await acquire(options.signal);
      try {
        return await inner.streamChat(prompt, options);
      } finally {
        release();
      }
    }
  };

  if (inner.completePrompt) {
    const rawComplete = inner.completePrompt.bind(inner);
    wrapped.completePrompt = async (prompt: string, options?: CompletePromptOptions) => {
      await acquire(options?.signal);
      try {
        return await rawComplete(prompt, options);
      } finally {
        release();
      }
    };
  }

  return wrapped;
}

const STACKSPOT_PROVIDER_TAG = Symbol.for('shark.devin.stackspotProvider');

export function isStackSpotProvider(provider: AIProvider): boolean {
  return Boolean((provider as any)?.[STACKSPOT_PROVIDER_TAG]);
}

export function tagAsStackSpotProvider<T extends AIProvider>(provider: T): T {
  (provider as any)[STACKSPOT_PROVIDER_TAG] = true;
  return provider;
}

export function createPlatformProvider(opts?: { db?: PlatformDB; role?: 'agent' | 'worker' }): AIProvider {
  const cfg = loadSharkConfig(process.cwd());
  const effective = getEffectiveAiProviderSettings(opts?.db);
  const decrypted = getDecryptedAiProviderCredentials(opts?.db);

  if (effective.provider === 'stackspot') {
    const ss = effective.stackspot;
    const isWorker = opts?.role === 'worker';
    const primaryAgentId = isWorker ? ss.workerAgentId || ss.agentId : ss.agentId;
    const primaryVersion = isWorker ? ss.workerAgentVersion || ss.agentVersion : ss.agentVersion;

    const stackspotProvider = new StackSpotProvider({
      realm: ss.realm || undefined,
      agentId: primaryAgentId || undefined,
      subagentId: (ss.workerAgentId || ss.agentId) || undefined,
      agentVersion: primaryVersion || undefined,
      subagentVersion: (ss.workerAgentVersion || ss.agentVersion) || undefined,
      clientId: decrypted.stackspot.clientId || cfg.stackspot?.clientId,
      clientKey: decrypted.stackspot.clientKey || cfg.stackspot?.clientKey,
      useServerConversation: ss.useServerConversation,
      idleTimeoutMs: 180_000,
      compactionTokenLimit: cfg.memory?.compactionTokenLimit
    });

    return tagAsStackSpotProvider(createConcurrencyLimitedProvider(stackspotProvider, ss.maxConcurrency));
  }

  const openaiCfg = { ...cfg, provider: 'openai-compatible' as const };
  const dbOpenAi = effective.openaiCompatibleConfig;
  const mergedOpenAi = {
    ...(openaiCfg['openai-compatible'] ?? {}),
    ...(dbOpenAi.baseURL ? { baseURL: dbOpenAi.baseURL } : {}),
    ...(dbOpenAi.model ? { model: dbOpenAi.model } : {}),
    ...(decrypted.openaiCompatible.apiKey ? { apiKey: decrypted.openaiCompatible.apiKey } : {})
  };

  openaiCfg['openai-compatible'] = {
    ...mergedOpenAi,
    idleTimeoutMs: Math.max(mergedOpenAi.idleTimeoutMs ?? 0, 180_000),
    timeoutMs: Math.max(
      mergedOpenAi.timeoutMs ?? (mergedOpenAi.timeoutMinutes ?? 5) * 60_000,
      240_000
    )
  };

  return createProviderFromConfig({
    projectRoot: process.cwd(),
    config: openaiCfg
  });
}
