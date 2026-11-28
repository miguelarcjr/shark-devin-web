import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { LspManager } from '@/kernel/lsp-client';
import {
  getEffectiveAiProviderSettings,
  saveAiProviderCredentials,
  type AiProviderSettings
} from '@/kernel/provider-factory';
import { getStackSpotAgentTemplates } from '@/kernel/stackspot-schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function buildAiProviderPayload(effective: ReturnType<typeof getEffectiveAiProviderSettings>) {
  return {
    provider: effective.provider,
    openaiConfigured: effective.openaiConfigured,
    openaiCompatible: effective.openaiCompatibleConfig,
    stackspot: {
      ...effective.stackspot,
      authStatus: effective.stackspotAuth
    }
  };
}

export async function GET() {
  try {
    const kernel = getKernel();
    const deepwiki = kernel.db.getSetting('deepwiki', { effort: 'low', autoUpdate: 'on_use', language: 'pt-BR' });
    const activeModel = kernel.getActiveModelInfo();
    const lspAvailability = LspManager.probeAvailableLanguages();
    const effective = getEffectiveAiProviderSettings(kernel.db);
    const stackspotTemplates = getStackSpotAgentTemplates();

    return NextResponse.json({
      deepwiki,
      activeModel,
      lspAvailability,
      aiProvider: buildAiProviderPayload(effective),
      stackspotTemplates
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao carregar configurações' }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const kernel = getKernel();

    if (body.deepwiki && typeof body.deepwiki === 'object') {
      const prev = kernel.db.getSetting('deepwiki', { effort: 'low', autoUpdate: 'on_use', language: 'pt-BR' });
      kernel.db.setSetting('deepwiki', { ...prev, ...body.deepwiki });
    }

    if (body.aiProvider && typeof body.aiProvider === 'object') {
      const prev = kernel.db.getSetting<Partial<AiProviderSettings>>('ai_provider', {});
      const incoming = body.aiProvider as Record<string, any>;

      const provider: 'openai-compatible' | 'stackspot' =
        incoming.provider === 'stackspot' || incoming.provider === 'openai-compatible'
          ? incoming.provider
          : prev.provider === 'stackspot'
            ? 'stackspot'
            : 'openai-compatible';

      const prevSs = (prev.stackspot ?? {}) as Record<string, any>;
      const inSs = (incoming.stackspot ?? {}) as Record<string, any>;
      const prevOpenAi = (prev.openaiCompatible ?? {}) as Record<string, any>;
      const inOpenAi = (incoming.openaiCompatible ?? {}) as Record<string, any>;

      const cleanStr = (v: unknown, fallback = ''): string =>
        typeof v === 'string' ? v.trim() : typeof fallback === 'string' ? fallback.trim() : '';

      const rawConcurrency = inSs.maxConcurrency ?? prevSs.maxConcurrency ?? 2;
      const numConcurrency = Number(rawConcurrency);
      const maxConcurrency = Number.isFinite(numConcurrency)
        ? Math.max(1, Math.min(6, Math.round(numConcurrency)))
        : 2;

      const nextAiProvider: AiProviderSettings = {
        provider,
        stackspot: {
          realm: cleanStr(inSs.realm, prevSs.realm),
          agentId: cleanStr(inSs.agentId, prevSs.agentId),
          workerAgentId: cleanStr(inSs.workerAgentId, prevSs.workerAgentId),
          agentVersion: cleanStr(inSs.agentVersion, prevSs.agentVersion),
          workerAgentVersion: cleanStr(inSs.workerAgentVersion, prevSs.workerAgentVersion),
          useServerConversation:
            typeof inSs.useServerConversation === 'boolean'
              ? inSs.useServerConversation
              : Boolean(prevSs.useServerConversation),
          maxConcurrency
        },
        openaiCompatible: {
          baseURL: cleanStr(inOpenAi.baseURL, prevOpenAi.baseURL),
          model: cleanStr(inOpenAi.model, prevOpenAi.model)
        }
      };

      kernel.db.setSetting('ai_provider', nextAiProvider);

      if (incoming.stackspotCredentials || incoming.openaiCredentials) {
        saveAiProviderCredentials(kernel.db, {
          stackspot: incoming.stackspotCredentials,
          openaiCompatible: incoming.openaiCredentials
        });
      }
    }

    const deepwiki = kernel.db.getSetting('deepwiki', { effort: 'low', autoUpdate: 'on_use', language: 'pt-BR' });
    const activeModel = kernel.getActiveModelInfo();
    const effective = getEffectiveAiProviderSettings(kernel.db);

    return NextResponse.json({
      deepwiki,
      activeModel,
      aiProvider: buildAiProviderPayload(effective)
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao atualizar configurações' }, { status: 500 });
  }
}
