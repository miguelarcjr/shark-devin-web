import { PlatformDB } from './db';
import { LspManager } from './lsp-client';
import { DeepWikiEngine } from './deepwiki';
import { PolicyResolver } from './policy-resolver';
import { ScopedTerminalRunner } from './terminal-guard';
import { SelfAuditEngine } from './self-audit';
import { SessionOrchestrator } from './orchestrator';
import { getEffectiveAiProviderSettings } from './provider-factory';

export interface ActiveModelInfo {
  provider: string;
  model: string;
  baseUrl?: string;
  configured: boolean;
}

export class SharkKernel {
  readonly db: PlatformDB;
  readonly lspManager: LspManager;
  readonly policyResolver: PolicyResolver;
  readonly terminalRunner: ScopedTerminalRunner;
  readonly deepWiki: DeepWikiEngine;
  readonly selfAudit: SelfAuditEngine;
  readonly orchestrator: SessionOrchestrator;

  constructor() {
    this.db = new PlatformDB();
    this.lspManager = new LspManager();
    this.policyResolver = new PolicyResolver(this.db);
    this.terminalRunner = new ScopedTerminalRunner();
    this.deepWiki = new DeepWikiEngine(this.db);
    this.selfAudit = new SelfAuditEngine(this.db, this.policyResolver);
    this.orchestrator = new SessionOrchestrator(
      this.db,
      this.policyResolver,
      this.terminalRunner
    );
  }

  getActiveModelInfo(): ActiveModelInfo {
    try {
      const effective = getEffectiveAiProviderSettings(this.db);
      if (effective.provider === 'stackspot') {
        const ss = effective.stackspot;
        const configured = Boolean(ss.realm && ss.agentId && effective.stackspotAuth.configured);
        return {
          provider: 'stackspot',
          model: ss.agentId || 'stackspot-agent',
          configured
        };
      }
      return {
        provider: 'openai-compatible',
        model: effective.openaiConfigured ? 'configured' : 'unconfigured',
        configured: effective.openaiConfigured
      };
    } catch {
      return { provider: 'unconfigured', model: 'Configure ~/.sharkrc', configured: false };
    }
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __sharkKernel: SharkKernel | undefined;
}

export function getKernel(): SharkKernel {
  if (!globalThis.__sharkKernel) {
    globalThis.__sharkKernel = new SharkKernel();
  }
  return globalThis.__sharkKernel;
}
