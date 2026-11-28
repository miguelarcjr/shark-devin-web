import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  SharkAgent,
  defineHook,
  defineTool,
  SharkTracer,
  type SpanExporter,
  type SharkSpanData
} from 'shark-sdk';
import { AnchorStateManager, ProcessManager } from 'shark-sdk/tools';
import type { PlatformDB, RepositoryRecord, SessionMessageRecord } from './db';
import { SESSIONS_DATA_DIR } from './paths';
import { newId, sha256Short } from './crypto';
import { LspManager } from './lsp-client';
import {
  applySearchReplace,
  checkRepoSyntaxAndTypes,
  extractLockedContractSummary,
  extractRepoSymbols,
  formatDiagnosticsText,
  getLanguageDisplayName,
  listAllSourceFiles,
  normalizeRepoRelativePath,
  parseBlueprintCommands,
  runRepoTests,
  validateCitationsInText,
  type GroundingReport
} from './language-adapter';
import {
  buildSharkBranchName,
  ensureSharkWorktree,
  getWorktreeDiff,
  gitExec,
  stageNonIdeChangesAndCommit
} from './git-utils';
import { addUsage, createPlatformProvider, emptyUsage, runStructuredTurn, type UsageTotals } from './deepwiki';
import type { PolicyResolver } from './policy-resolver';
import { classifyTerminalCommand, type ScopedTerminalRunner } from './terminal-guard';
import { runBrowserVerifier } from './browser-verifier';

export type AskSubMode = 'auto' | 'qa' | 'plan';

export const WavePlanSchema = z.object({
  modeAction: z.enum(['chat', 'plan', 'build']),
  assistantReply: z.string().optional(),
  selectedRepos: z.array(z.string()),
  ignoredRepos: z.array(z.string()),
  rationale: z.string(),
  waves: z
    .array(
      z.object({
        waveIndex: z.number().int().min(1),
        repo: z.string(),
        objective: z.string(),
        targetFiles: z.array(z.string()).min(1).max(4),
        requiredExports: z.array(z.string()).optional(),
        crossRepoSymbolsNeeded: z.array(z.string()).optional()
      })
    )
    .default([])
});

export type WavePlan = z.infer<typeof WavePlanSchema>;

export const AskResultSchema = z.object({
  resolvedIntent: z.enum(['qa', 'plan']),
  selectedRepos: z.array(z.string()),
  ignoredRepos: z.array(z.string()),
  answerMarkdown: z.string(),
  confidence: z.object({
    level: z.enum(['High', 'Medium', 'Low']),
    completenessPercent: z.number().min(0).max(100),
    assumptions: z.array(z.string())
  }),
  openQuestions: z.array(z.string()),
  plan: WavePlanSchema.optional()
});

export type AskResult = z.infer<typeof AskResultSchema>;

const DeepResearchPlanSchema = z.object({
  selectedRepos: z.array(z.string()),
  ignoredRepos: z.array(z.string()),
  rationale: z.string(),
  subQuestions: z.array(z.string()).min(1).max(5)
});

const FindingItemSchema = z.union([
  z.object({ claim: z.string(), citation: z.string() }),
  z.string().transform((s) => ({ claim: s, citation: '' }))
]);

const CollectorFindingsSchema = z.object({
  repo: z.string(),
  findings: z.array(FindingItemSchema),
  newLeads: z.array(z.string()).default([])
});

const GapReflectionSchema = z.object({
  confirmedFindings: z.array(FindingItemSchema),
  codeGaps: z.array(z.string()),
  productQuestions: z.array(z.string()),
  decision: z.enum(['continue', 'done'])
});

export interface OrchestratorEvent {
  type: string;
  sessionId: string;
  [key: string]: unknown;
}

function computeDiffStats(diffs: Record<string, string>): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const raw of Object.values(diffs)) {
    if (!raw) continue;
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('+') && !line.startsWith('+++')) additions++;
      else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
    }
  }
  return { additions, deletions };
}

class DbTraceExporter implements SpanExporter {
  constructor(
    private readonly db: PlatformDB,
    private readonly sessionId: string
  ) {}

  exportSpans(spans: SharkSpanData[]): void {
    for (const span of spans) {
      this.db.appendSessionTrace(this.sessionId, span);
    }
  }
}

const PLAN_OUTPUT_SECTIONS_GUIDE = `When producing a Plan (resolvedIntent = "plan"), write \`answerMarkdown\` in the user's language containing these structured sections:
### Summary of Current Code
- Background Context, Current Behavior, Key Components (cite exact \`repoSlug/path:Lstart-Lend\`)
### Affected Files
- Exact repo-relative file paths and test files
### System Overview
- Data flow, cross-repo dependencies and integrations
### Edge Cases and Complexity Hotspots
- Cross-repo boundaries, error handling, validation, backwards compatibility
### Key Considerations
- Existing repo patterns, architectural constraints, security
### Suggested Approach
- Recommended wave order, key design decisions, testing strategy
### Open Questions
- Any non-blocking uncertainties or design choices
### Confidence Assessment
- Overall Confidence (High/Medium/Low), Completeness %, assumptions made

AND populate \`plan\` (WavePlanSchema) with exact waves (<= 4 repo-relative targetFiles per wave — NEVER prefix with \`<repo>/\` — upstream SDK waves before downstream consumer waves, and \`modeAction: "build"\`).`;

export class SessionOrchestrator {
  private subscribers = new Map<string, Set<(ev: OrchestratorEvent) => void>>();
  private activeAborts = new Map<string, AbortController>();
  private pendingQueues = new Map<string, Array<{ content: string; subMode?: AskSubMode; deepMode?: boolean }>>();

  constructor(
    private readonly db: PlatformDB,
    private readonly policyResolver: PolicyResolver,
    private readonly terminalRunner: ScopedTerminalRunner
  ) {}

  subscribe(sessionId: string, fn: (ev: OrchestratorEvent) => void): () => void {
    let set = this.subscribers.get(sessionId);
    if (!set) {
      set = new Set();
      this.subscribers.set(sessionId, set);
    }
    set.add(fn);
    return () => {
      set?.delete(fn);
      if (set && set.size === 0) this.subscribers.delete(sessionId);
    };
  }

  private emit(sessionId: string, eventType: string, payload: Record<string, unknown> = {}): void {
    const full: OrchestratorEvent = { type: eventType, sessionId, ...payload };
    this.db.appendSessionEvent(sessionId, eventType, full);
    const set = this.subscribers.get(sessionId);
    if (set) {
      for (const fn of set) {
        try {
          fn(full);
        } catch {}
      }
    }
  }

  private emitTransient(sessionId: string, eventType: string, payload: Record<string, unknown> = {}): void {
    const full: OrchestratorEvent = { type: eventType, sessionId, ...payload };
    const set = this.subscribers.get(sessionId);
    if (set) {
      for (const fn of set) {
        try {
          fn(full);
        } catch {}
      }
    }
  }

  getQueueLength(sessionId: string): number {
    return this.pendingQueues.get(sessionId)?.length ?? 0;
  }

  private buildConversationHistoryBlock(sessionId: string, beforeTurnIndex: number): string {
    const prior = this.db
      .listSessionMessages(sessionId)
      .filter((m) => m.turn_index < beforeTurnIndex);
    if (prior.length === 0) return '';
    return prior
      .map((m) => `[Turno ${m.turn_index} · ${m.role.toUpperCase()}]\n${m.content_md.slice(0, 2500)}`)
      .join('\n\n')
      .slice(-12_000);
  }

  private drainQueue(sessionId: string): void {
    const q = this.pendingQueues.get(sessionId);
    if (!q || q.length === 0) return;
    const next = q.shift()!;
    if (q.length === 0) this.pendingQueues.delete(sessionId);
    this.sendMessage(sessionId, next);
  }

  stopSession(sessionId: string): boolean {
    this.pendingQueues.delete(sessionId);
    const ctrl = this.activeAborts.get(sessionId);
    if (!ctrl) return false;
    ctrl.abort(new Error('STOPPED_BY_USER'));
    this.db.updateSession(sessionId, { status: 'stopped' });
    this.emit(sessionId, 'session_stopped', { message: 'Sessão interrompida pelo usuário.' });
    return true;
  }

  private createReadOnlyTools(
    reposBySlug: Record<string, RepositoryRecord>,
    repoRoots: Record<string, string>,
    lspManager: LspManager,
    accessLog: { wikiTocRepos: string[]; wikiPagesRead: string[]; symbolsResolved: string[]; slicesRead: string[] }
  ) {
    const wikiTocTool = defineTool({
      name: 'wiki_toc',
      description: 'Lists the DeepWiki L1 pages available for a specific repository.',
      schema: z.object({ repo: z.string() }),
      execute: async ({ repo }) => {
        accessLog.wikiTocRepos.push(repo);
        const rec = reposBySlug[repo];
        if (!rec) return `Unknown repo "${repo}".`;
        const pages = this.db.listWikiPages(rec.id, rec.default_branch).filter((p) => p.slug !== 'repo-note');
        if (pages.length === 0) return `No DeepWiki pages indexed yet for "${repo}".`;
        return JSON.stringify(
          pages.map((p) => ({
            slug: p.slug,
            title: p.title,
            scopeFiles: JSON.parse(p.scope_files_json || '[]')
          })),
          null,
          2
        );
      }
    });

    const wikiReadTool = defineTool({
      name: 'wiki_read',
      description: 'Reads a specific DeepWiki L1 page (or "repo-note") for a repository.',
      schema: z.object({ repo: z.string(), page: z.string() }),
      execute: async ({ repo, page }) => {
        const rec = reposBySlug[repo];
        if (!rec) return `Unknown repo "${repo}".`;
        const cleanSlug = page.replace(/\.md$/, '');
        accessLog.wikiPagesRead.push(`${repo}/${cleanSlug}`);
        const row = this.db.getWikiPage(rec.id, cleanSlug);
        if (!row) return `Page "${cleanSlug}" not found in wiki/${repo}.`;
        return row.content_md;
      }
    });

    const symbolResolveTool = defineTool({
      name: 'symbol_resolve',
      description: 'Resolves symbols and signatures across repositories by name/ID, enriched with live LSP hover and references.',
      schema: z.object({
        query: z.string(),
        repo: z.string().optional(),
        path: z.string().optional(),
        line: z.number().int().min(1).optional(),
        includeReferences: z.boolean().optional()
      }),
      execute: async ({ query, repo, path: relPath, line, includeReferences }) => {
        accessLog.symbolsResolved.push(query);
        const q = query.toLowerCase();
        const targetRepoRec = repo ? reposBySlug[repo] : undefined;
        const symbols = this.db.listWikiSymbols(targetRepoRec?.id);
        const matches = symbols.filter(
          (s) => s.id.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || s.signature.toLowerCase().includes(q)
        );

        let lspLive: Record<string, unknown> | undefined;
        const resolvedSlug = repo ?? matches[0]?.id.split('/')[0];
        const resolvedPath = relPath ?? matches[0]?.path;
        const resolvedLine = line ?? matches[0]?.line;
        const symbolName = matches[0]?.name ?? query;

        if (resolvedSlug && resolvedPath && resolvedLine && repoRoots[resolvedSlug] && reposBySlug[resolvedSlug]) {
          try {
            const rootDir = repoRoots[resolvedSlug];
            const cleanPath = normalizeRepoRelativePath(resolvedSlug, resolvedPath);
            const fullPath = path.resolve(rootDir, cleanPath);
            if (fs.existsSync(fullPath)) {
              const client = await lspManager.getClient(rootDir, reposBySlug[resolvedSlug].language);
              if (client) {
                const fileLines = fs.readFileSync(fullPath, 'utf-8').split(/\r?\n/);
                const lineText = fileLines[resolvedLine - 1] ?? '';
                const symIdx = lineText.indexOf(symbolName);
                const char0 = symIdx >= 0 ? symIdx : Math.max(0, lineText.search(/\S/));
                const hoverText = await client.hover(fullPath, resolvedLine, char0);
                const refs =
                  includeReferences !== false ? (await client.references(fullPath, resolvedLine, char0)).slice(0, 15) : [];
                lspLive = {
                  engine: client.engineName,
                  target: `${resolvedSlug}/${cleanPath}:${resolvedLine}`,
                  hover: hoverText.slice(0, 600),
                  references: refs
                };
              }
            }
          } catch {}
        }

        if (matches.length === 0 && !lspLive) return `No symbols matching "${query}".`;
        return JSON.stringify({ symbols: matches.slice(0, 20), lspLive }, null, 2);
      }
    });

    const codeSliceTool = defineTool({
      name: 'code_slice',
      description: 'Reads a file (or line range) from a repository with 1-based line numbers. Use path relative to repo root.',
      schema: z.object({
        repo: z.string(),
        path: z.string(),
        startLine: z.number().int().min(1).optional(),
        endLine: z.number().int().min(1).optional()
      }),
      execute: async ({ repo, path: relPath, startLine, endLine }) => {
        const root = repoRoots[repo];
        if (!root) return `Unknown repo: ${repo}`;
        const clean = normalizeRepoRelativePath(repo, relPath);
        const full = path.resolve(root, clean);
        if (!fs.existsSync(full)) return `File not found: ${repo}/${clean}`;
        accessLog.slicesRead.push(`${repo}/${clean}`);
        const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/);
        const s = Math.max(1, startLine ?? 1);
        const e = Math.min(lines.length, endLine ?? lines.length);
        return lines.slice(s - 1, e).map((l, idx) => `${s + idx}: ${l}`).join('\n');
      }
    });

    const codeSearchTool = defineTool({
      name: 'code_search',
      description: 'Searches for a literal text query across repository source files.',
      schema: z.object({ query: z.string(), repo: z.string().optional() }),
      execute: async ({ query, repo }) => {
        const targetRepos = repo ? [repo] : Object.keys(repoRoots);
        const hits: string[] = [];
        for (const r of targetRepos) {
          const root = repoRoots[r];
          if (!root) continue;
          for (const rel of listAllSourceFiles(root, root)) {
            const lines = fs.readFileSync(path.join(root, rel), 'utf-8').split(/\r?\n/);
            lines.forEach((line, idx) => {
              if (line.toLowerCase().includes(query.toLowerCase())) {
                hits.push(`${r}/${rel}:${idx + 1}: ${line.trim()}`);
              }
            });
          }
        }
        return hits.length > 0 ? hits.slice(0, 30).join('\n') : `No hits for "${query}".`;
      }
    });

    const gitLogTool = defineTool({
      name: 'git_log',
      description: 'Reads recent git commit history (read-only) for a repository or file path.',
      schema: z.object({
        repo: z.string(),
        path: z.string().optional(),
        limit: z.number().int().min(1).max(20).optional()
      }),
      execute: async ({ repo, path: relPath, limit }) => {
        const root = repoRoots[repo];
        if (!root) return `Unknown repo: ${repo}`;
        const args = ['log', '-n', String(limit ?? 5), '--oneline'];
        if (relPath) args.push('--', normalizeRepoRelativePath(repo, relPath));
        return gitExec(root, args).catch((e: any) => `git log failed: ${e?.message ?? e}`);
      }
    });

    return { wikiTocTool, wikiReadTool, symbolResolveTool, codeSliceTool, codeSearchTool, gitLogTool };
  }

  private buildRepoNotesBlock(repos: RepositoryRecord[]): string {
    return repos
      .map((r) => {
        const note = this.db.getWikiPage(r.id, 'repo-note');
        if (note) return note.content_md;
        return `# Nota do repositório (${r.slug})\n\n## Purpose\n${r.name} (${getLanguageDisplayName(r.language)}) at ${r.local_path} (default branch: ${r.default_branch}).`;
      })
      .join('\n\n---\n\n');
  }

  startAskSession(opts: {
    prompt: string;
    subMode?: AskSubMode;
    deepMode?: boolean;
    repoIds?: string[];
  }): string {
    const sessionId = newId('ask');
    const subMode: AskSubMode = opts.subMode ?? 'auto';
    const deepMode = Boolean(opts.deepMode);
    const cleanPrompt = opts.prompt.trim();
    const title = cleanPrompt.slice(0, 80) || 'Sessão Ask';

    this.db.createSession({
      id: sessionId,
      title,
      mode: 'ask',
      ask_sub_mode: subMode,
      deep_mode: deepMode,
      status: 'running',
      selected_repos: opts.repoIds ?? []
    });

    const userMsg = this.db.appendSessionMessage({
      session_id: sessionId,
      turn_index: 1,
      role: 'user',
      content_md: cleanPrompt
    });
    this.emit(sessionId, 'user_message', { turnIndex: 1, message: userMsg });

    this.dispatchAskTurn(sessionId, cleanPrompt, subMode, deepMode, opts.repoIds, 1);
    return sessionId;
  }

  private dispatchAskTurn(
    sessionId: string,
    userPrompt: string,
    subMode: AskSubMode,
    deepMode: boolean,
    repoIds: string[] | undefined,
    turnIndex: number
  ): void {
    const ctrl = new AbortController();
    this.activeAborts.set(sessionId, ctrl);

    void this.runAskInternal(sessionId, userPrompt, subMode, deepMode, repoIds, turnIndex, ctrl.signal)
      .catch((err: any) => {
        if (!ctrl.signal.aborted) {
          this.db.updateSession(sessionId, { status: 'failed' });
          this.emit(sessionId, 'error', { turnIndex, message: err?.message || String(err) });
        }
      })
      .finally(() => {
        this.activeAborts.delete(sessionId);
        if (!ctrl.signal.aborted) {
          this.drainQueue(sessionId);
        }
      });
  }

  private async runAskInternal(
    sessionId: string,
    userPrompt: string,
    subMode: AskSubMode,
    deepMode: boolean,
    repoIds: string[] | undefined,
    turnIndex: number,
    signal: AbortSignal
  ): Promise<void> {
    const allRepos = this.db.listRepositories();
    const candidateRepos =
      repoIds && repoIds.length > 0 ? allRepos.filter((r) => repoIds.includes(r.id) || repoIds.includes(r.slug)) : allRepos;

    if (candidateRepos.length === 0) {
      throw new Error('Nenhum repositório cadastrado. Adicione um repositório em Configurações > Repositórios.');
    }

    const reposBySlug: Record<string, RepositoryRecord> = {};
    const repoRoots: Record<string, string> = {};
    for (const r of candidateRepos) {
      reposBySlug[r.slug] = r;
      repoRoots[r.slug] = r.local_path;
    }

    const lspManager = new LspManager();
    const tracer = new SharkTracer({ exporters: [new DbTraceExporter(this.db, sessionId)] });
    const agentProvider = createPlatformProvider({ db: this.db, role: 'agent' });
    const workerProvider = createPlatformProvider({ db: this.db, role: 'worker' });
    const accessLog = { wikiTocRepos: [] as string[], wikiPagesRead: [] as string[], symbolsResolved: [] as string[], slicesRead: [] as string[] };
    const tools = this.createReadOnlyTools(reposBySlug, repoRoots, lspManager, accessLog);
    const repoNotesBlock = this.buildRepoNotesBlock(candidateRepos);
    const historyBlock = turnIndex > 1 ? this.buildConversationHistoryBlock(sessionId, turnIndex) : '';
    const totalUsage = emptyUsage();
    const turnStartMs = Date.now();

    this.emit(sessionId, 'ask_start', { turnIndex, subMode, deepMode, candidateRepos: candidateRepos.map((r) => r.slug) });
    this.emitTransient(sessionId, 'activity_status', { turnIndex, label: 'Pesquisando no código...' });

    try {
      const subModeDirective =
        subMode === 'qa'
          ? 'Sub-mode is Q&A: answer thoroughly with exact `repoSlug/path:Lstart-Lend` citations and `resolvedIntent: "qa"`. Do NOT return `plan`.'
          : subMode === 'plan'
            ? `Sub-mode is PLAN: set \`resolvedIntent: "plan"\` and follow:\n${PLAN_OUTPUT_SECTIONS_GUIDE}`
            : `Sub-mode is AUTO: if user asks a question/explanation, set \`resolvedIntent: "qa"\` (omit \`plan\`); if requesting changes/plan, set \`resolvedIntent: "plan"\` and follow:\n${PLAN_OUTPUT_SECTIONS_GUIDE}`;

      let askResult: AskResult;

      if (!deepMode) {
        const res = await runStructuredTurn<AskResult>({
          name: 'ask-architect',
          systemPrompt: `You are the Ask Architect (100% READ-ONLY — never mutate files).
1. Inspect the L0 Repo Notes to select ONLY relevant repositories.
2. Navigate top-down: \`wiki_toc\` -> \`wiki_read\` -> \`symbol_resolve\` / \`code_slice\` / \`code_search\` / \`git_log\`.
3. ${subModeDirective}
4. Cite exact file and line ranges like \`repoSlug/path:L10-L25\`.
5. Call \`submit_ask_result\`.`,
          prompt: [
            historyBlock ? `=== CONVERSATION HISTORY ===\n${historyBlock}` : '',
            `User Request:\n${userPrompt}`,
            `=== L0 REPO NOTES (${candidateRepos.length} REPOS) ===\n\n${repoNotesBlock}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          provider: agentProvider,
          tracer,
          submitToolName: 'submit_ask_result',
          schema: AskResultSchema,
          tools: [tools.wikiTocTool, tools.wikiReadTool, tools.symbolResolveTool, tools.codeSliceTool, tools.codeSearchTool, tools.gitLogTool],
          maxIterations: 12,
          signal,
          fallback: {
            resolvedIntent: subMode === 'qa' ? 'qa' : 'plan',
            selectedRepos: candidateRepos.map((r) => r.slug),
            ignoredRepos: [],
            answerMarkdown: 'Não foi possível estruturar a resposta automaticamente.',
            confidence: { level: 'Low', completenessPercent: 25, assumptions: [] },
            openQuestions: []
          }
        });
        addUsage(totalUsage, res.usage);
        askResult = res.data;
      } else {
        const MAX_DEEP_TURNS = 4;
        const turn0 = await runStructuredTurn({
          name: 'deep-research-planner',
          systemPrompt: `You are Turn 0 (Decomposition) of Multi-Turn Deep Research.
Select ONLY relevant repositories from L0 Repo Notes and decompose the request into 2-4 focused technical sub-questions. Call \`submit_deep_plan\`.`,
          prompt: [
            historyBlock ? `=== CONVERSATION HISTORY ===\n${historyBlock}` : '',
            `User Request:\n${userPrompt}`,
            `=== L0 REPO NOTES ===\n\n${repoNotesBlock}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          provider: workerProvider,
          tracer,
          submitToolName: 'submit_deep_plan',
          schema: DeepResearchPlanSchema,
          tools: [tools.wikiTocTool],
          maxIterations: 6,
          signal,
          fallback: {
            selectedRepos: candidateRepos.slice(0, 2).map((r) => r.slug),
            ignoredRepos: candidateRepos.slice(2).map((r) => r.slug),
            rationale: 'Fallback decomposition.',
            subQuestions: [userPrompt]
          }
        });
        addUsage(totalUsage, turn0.usage);
        const selectedRepos = turn0.data.selectedRepos.filter((s) => reposBySlug[s]);
        const effectiveSelected = selectedRepos.length > 0 ? selectedRepos : [candidateRepos[0].slug];
        const ignoredRepos = candidateRepos.map((r) => r.slug).filter((s) => !effectiveSelected.includes(s));
        let focusSubQuestions = turn0.data.subQuestions;

        this.emit(sessionId, 'deep_plan_done', {
          turnIndex,
          selectedRepos: effectiveSelected,
          ignoredRepos,
          subQuestions: focusSubQuestions,
          rationale: turn0.data.rationale,
          tokens: turn0.usage.totalTokens
        });

        let confirmedFindings: Array<{ claim: string; citation: string }> = [];
        const productQuestionsSet = new Set<string>();

        for (let turn = 1; turn <= MAX_DEEP_TURNS; turn++) {
          if (signal.aborted) break;
          const turnUsage = emptyUsage();
          const turnStart = Date.now();
          this.emit(sessionId, 'deep_turn_start', { turnIndex, turn, maxTurns: MAX_DEEP_TURNS, focusSubQuestions });

          const collectorOutputs = await Promise.all(
            effectiveSelected.map(async (slug) => {
              const colRes = await runStructuredTurn({
                name: `deep-collector-t${turn}-${slug}`,
                systemPrompt: `You are a Read-Only Evidence Collector in Turn ${turn}/${MAX_DEEP_TURNS} for "${slug}".
Navigate top-down (\`wiki_toc\` -> \`wiki_read\` -> \`code_slice\` / \`symbol_resolve\` / \`code_search\`).
Answer the current focus sub-questions with grounded claims citing \`${slug}/<path>:L<start>-L<end>\`. Call \`submit_collector_findings\`.`,
                prompt: [
                  `Original Request:\n${userPrompt}`,
                  `Focus Sub-Questions:\n${focusSubQuestions.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
                  confirmedFindings.length > 0 ? `Already Confirmed:\n${confirmedFindings.map((f) => `- ${f.claim} [${f.citation}]`).join('\n')}` : ''
                ]
                  .filter(Boolean)
                  .join('\n\n'),
                provider: workerProvider,
                tracer,
                submitToolName: 'submit_collector_findings',
                schema: CollectorFindingsSchema,
                tools: [tools.wikiTocTool, tools.wikiReadTool, tools.symbolResolveTool, tools.codeSliceTool, tools.codeSearchTool, tools.gitLogTool],
                maxIterations: 12,
                signal,
                fallback: { repo: slug, findings: [], newLeads: [] }
              });
              addUsage(turnUsage, colRes.usage);
              addUsage(totalUsage, colRes.usage);
              return colRes.data;
            })
          );

          const reflectRes = await runStructuredTurn({
            name: `deep-gap-reflector-t${turn}`,
            systemPrompt: `You are Gap Analysis & Compaction of Deep Research Turn ${turn}/${MAX_DEEP_TURNS}.
Merge confirmed findings preserving exact citations.
CRITICAL — Separate remaining unknowns into:
1. \`codeGaps\`: ONLY unknowns resolvable by reading existing files/symbols in the repos. If all relevant code is inspected, set \`codeGaps: []\`.
2. \`productQuestions\`: Business/UX/product decisions NOT in the code that need human input.
Set \`decision: "done"\` immediately whenever \`codeGaps\` is empty or turn == ${MAX_DEEP_TURNS}. Call \`submit_gap_reflection\`.`,
            prompt: [
              `User Request:\n${userPrompt}`,
              `Previous Confirmed:\n${JSON.stringify(confirmedFindings, null, 2)}`,
              `Turn ${turn} Outputs:\n${JSON.stringify(collectorOutputs, null, 2)}`
            ].join('\n\n'),
            provider: workerProvider,
            tracer,
            submitToolName: 'submit_gap_reflection',
            schema: GapReflectionSchema,
            maxIterations: 4,
            signal,
            fallback: {
              confirmedFindings: [...confirmedFindings, ...collectorOutputs.flatMap((c) => c.findings)],
              codeGaps: [],
              productQuestions: [],
              decision: 'done'
            }
          });
          addUsage(turnUsage, reflectRes.usage);
          addUsage(totalUsage, reflectRes.usage);

          confirmedFindings = reflectRes.data.confirmedFindings;
          for (const pq of reflectRes.data.productQuestions) {
            if (pq.trim()) productQuestionsSet.add(pq.trim());
          }
          const decision: 'continue' | 'done' =
            turn >= MAX_DEEP_TURNS || reflectRes.data.codeGaps.length === 0 ? 'done' : reflectRes.data.decision;

          this.emit(sessionId, 'deep_turn_done', {
            turnIndex,
            turn,
            focusSubQuestions,
            confirmedFindings,
            codeGaps: reflectRes.data.codeGaps,
            productQuestions: reflectRes.data.productQuestions,
            decision,
            tokens: turnUsage.totalTokens,
            durationMs: Date.now() - turnStart
          });

          if (decision === 'done') break;
          focusSubQuestions = reflectRes.data.codeGaps.slice(0, 4);
        }

        const collectedPQs = Array.from(productQuestionsSet);
        const crossRepoSigs = this.db
          .listWikiSymbols()
          .filter((s) => effectiveSelected.some((slug) => s.id.startsWith(`${slug}/`)))
          .map((s) => `- [${s.id}] ${s.signature}`)
          .slice(0, 80)
          .join('\n');

        const synthRes = await runStructuredTurn<AskResult>({
          name: 'deep-synthesis-architect',
          systemPrompt: `You are Final Synthesis of Deep Research (100% READ-ONLY).
- Selected repos: ${JSON.stringify(effectiveSelected)}
- Ignored repos: ${JSON.stringify(ignoredRepos)}
- Preserve exact \`repoSlug/path:Lstart-Lend\` citations.
- Include collected product decisions in \`openQuestions\`.
- ${subModeDirective}
Call \`submit_ask_result\`.`,
          prompt: [
            `User Request:\n${userPrompt}`,
            `L2 Symbols:\n${crossRepoSigs}`,
            collectedPQs.length > 0 ? `Product Open Questions:\n${collectedPQs.map((q) => `- ${q}`).join('\n')}` : '',
            `Compacted Findings:\n${JSON.stringify(confirmedFindings, null, 2)}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          provider: agentProvider,
          tracer,
          submitToolName: 'submit_ask_result',
          schema: AskResultSchema,
          maxIterations: 5,
          signal,
          fallback: {
            resolvedIntent: subMode === 'qa' ? 'qa' : 'plan',
            selectedRepos: effectiveSelected,
            ignoredRepos,
            answerMarkdown: confirmedFindings.map((f) => `- ${f.claim} (\`${f.citation}\`)`).join('\n'),
            confidence: { level: 'Medium', completenessPercent: 75, assumptions: [] },
            openQuestions: collectedPQs
          }
        });
        addUsage(totalUsage, synthRes.usage);
        askResult = {
          ...synthRes.data,
          selectedRepos: synthRes.data.selectedRepos.length > 0 ? synthRes.data.selectedRepos : effectiveSelected,
          ignoredRepos: synthRes.data.ignoredRepos.length > 0 ? synthRes.data.ignoredRepos : ignoredRepos,
          openQuestions: synthRes.data.openQuestions.length > 0 ? synthRes.data.openQuestions : collectedPQs
        };
      }

      const grounding: GroundingReport = validateCitationsInText(repoRoots, askResult.answerMarkdown);
      const finalStatus = askResult.resolvedIntent === 'plan' ? 'planned' : 'answered';
      const prevTokens = this.db.getSession(sessionId)?.total_tokens ?? 0;
      this.db.updateSession(sessionId, {
        status: finalStatus,
        selected_repos_json: JSON.stringify(askResult.selectedRepos),
        plan_json: askResult.plan ? JSON.stringify(askResult.plan) : null,
        lsp_engines_json: JSON.stringify(lspManager.getUsedEngines()),
        total_tokens: prevTokens + totalUsage.totalTokens
      });

      const durationMs = Date.now() - turnStartMs;
      const assistantMsg = this.db.appendSessionMessage({
        session_id: sessionId,
        turn_index: turnIndex,
        role: 'assistant',
        content_md: askResult.answerMarkdown,
        meta: {
          askResult,
          grounding,
          accessLog,
          lspEnginesUsed: lspManager.getUsedEngines(),
          totalTokens: totalUsage.totalTokens,
          durationMs
        }
      });

      this.emit(sessionId, 'assistant_message', { turnIndex, message: assistantMsg });
      this.emit(sessionId, 'ask_done', {
        turnIndex,
        askResult,
        grounding,
        accessLog,
        lspEnginesUsed: lspManager.getUsedEngines(),
        totalTokens: totalUsage.totalTokens,
        durationMs
      });
    } finally {
      await lspManager.disposeAll();
    }
  }

  startAgentSession(opts: {
    prompt: string;
    repoIds?: string[];
    approvedPlanSessionId?: string;
    userClarifications?: string;
  }): string {
    const sessionId = newId('sess');
    const cleanPrompt = opts.prompt.trim();
    const title = cleanPrompt.slice(0, 80) || 'Sessão Agente';
    const branchName = buildSharkBranchName(cleanPrompt, sessionId);

    let approvedPlan: WavePlan | undefined;
    if (opts.approvedPlanSessionId) {
      const parent = this.db.getSession(opts.approvedPlanSessionId);
      if (parent?.plan_json) {
        try {
          approvedPlan = JSON.parse(parent.plan_json) as WavePlan;
        } catch {}
      }
    }

    this.db.createSession({
      id: sessionId,
      title,
      mode: 'agent',
      status: 'running',
      parent_session_id: opts.approvedPlanSessionId ?? null,
      selected_repos: opts.repoIds ?? [],
      branch_name: branchName,
      plan_json: approvedPlan ? JSON.stringify(approvedPlan) : null,
      user_clarifications: opts.userClarifications ?? null
    });

    const userMsg = this.db.appendSessionMessage({
      session_id: sessionId,
      turn_index: 1,
      role: 'user',
      content_md: cleanPrompt
    });
    this.emit(sessionId, 'user_message', { turnIndex: 1, message: userMsg });

    this.dispatchAgentTurn(
      sessionId,
      cleanPrompt,
      branchName,
      opts.repoIds,
      approvedPlan,
      opts.userClarifications,
      1
    );
    return sessionId;
  }

  private dispatchAgentTurn(
    sessionId: string,
    userPrompt: string,
    branchName: string,
    repoIds: string[] | undefined,
    approvedPlan: WavePlan | undefined,
    userClarifications: string | undefined,
    turnIndex: number
  ): void {
    const ctrl = new AbortController();
    this.activeAborts.set(sessionId, ctrl);

    void this.runAgentInternal(
      sessionId,
      userPrompt,
      branchName,
      repoIds,
      approvedPlan,
      userClarifications,
      turnIndex,
      ctrl.signal
    )
      .catch((err: any) => {
        if (!ctrl.signal.aborted) {
          this.db.updateSession(sessionId, { status: 'failed' });
          this.emit(sessionId, 'error', { turnIndex, message: err?.message || String(err) });
        }
      })
      .finally(() => {
        this.activeAborts.delete(sessionId);
        if (!ctrl.signal.aborted) {
          this.drainQueue(sessionId);
        }
      });
  }

  sendMessage(
    sessionId: string,
    opts: { content: string; subMode?: AskSubMode; deepMode?: boolean }
  ): { queued: boolean; turnIndex: number | null; message?: SessionMessageRecord } {
    const session = this.db.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const content = opts.content.trim();
    if (!content) throw new Error('Mensagem vazia.');

    if (this.activeAborts.has(sessionId)) {
      const q = this.pendingQueues.get(sessionId) ?? [];
      q.push({ content, subMode: opts.subMode, deepMode: opts.deepMode });
      this.pendingQueues.set(sessionId, q);
      this.emit(sessionId, 'message_queued', { content, queueLength: q.length });
      return { queued: true, turnIndex: null };
    }

    const turnIndex = this.db.getNextTurnIndex(sessionId);
    const userMsg = this.db.appendSessionMessage({
      session_id: sessionId,
      turn_index: turnIndex,
      role: 'user',
      content_md: content
    });
    this.emit(sessionId, 'user_message', { turnIndex, message: userMsg });
    this.db.updateSession(sessionId, { status: 'running' });

    let repoIds: string[] | undefined;
    try {
      const parsed = JSON.parse(session.selected_repos_json || '[]');
      if (Array.isArray(parsed) && parsed.length > 0) repoIds = parsed.map(String);
    } catch {}

    if (session.mode === 'ask') {
      const subMode: AskSubMode = opts.subMode ?? session.ask_sub_mode ?? 'auto';
      const deepMode = opts.deepMode !== undefined ? opts.deepMode : session.deep_mode === 1;
      this.dispatchAskTurn(sessionId, content, subMode, deepMode, repoIds, turnIndex);
    } else {
      const branchName = session.branch_name || buildSharkBranchName(session.title, sessionId);
      this.dispatchAgentTurn(sessionId, content, branchName, repoIds, undefined, undefined, turnIndex);
    }

    return { queued: false, turnIndex, message: userMsg };
  }

  private async runAgentInternal(
    sessionId: string,
    userPrompt: string,
    branchName: string,
    repoIds: string[] | undefined,
    approvedPlan: WavePlan | undefined,
    userClarifications: string | undefined,
    turnIndex: number,
    signal: AbortSignal
  ): Promise<void> {
    const allRepos = this.db.listRepositories();
    const candidateRepos =
      repoIds && repoIds.length > 0 ? allRepos.filter((r) => repoIds.includes(r.id) || repoIds.includes(r.slug)) : allRepos;
    if (candidateRepos.length === 0) {
      throw new Error('Nenhum repositório cadastrado.');
    }

    const lspManager = new LspManager();
    const tracer = new SharkTracer({ exporters: [new DbTraceExporter(this.db, sessionId)] });
    const provider = createPlatformProvider({ db: this.db, role: 'agent' });
    const worktrees: Record<string, string> = {};
    const baseRefs: Record<string, string> = {};
    const reposBySlug: Record<string, RepositoryRecord> = {};

    try {
      // Provision or reuse isolated shark/<slug> worktrees from each repo's configured default_branch
      for (const r of candidateRepos) {
        reposBySlug[r.slug] = r;
        const wtDir = path.join(SESSIONS_DATA_DIR, sessionId, r.slug);
        const ensured = await ensureSharkWorktree({
          baseRepoDir: r.local_path,
          worktreeDir: wtDir,
          baseBranch: r.default_branch,
          branchName
        });
        worktrees[r.slug] = wtDir;
        baseRefs[r.slug] = ensured.baseRef;
      }

      const accessLog = { wikiTocRepos: [] as string[], wikiPagesRead: [] as string[], symbolsResolved: [] as string[], slicesRead: [] as string[] };
      const escapeTools = this.createReadOnlyTools(reposBySlug, worktrees, lspManager, accessLog);
      const historyBlock = turnIndex > 1 ? this.buildConversationHistoryBlock(sessionId, turnIndex) : '';
      const turnStartMs = Date.now();

      let plan: WavePlan;
      let totalTokens = 0;

      if (approvedPlan && approvedPlan.waves.length > 0) {
        plan = approvedPlan;
        this.emit(sessionId, 'wave0_done', { turnIndex, plan, fromApprovedPlan: true, tokens: 0, accessLog });
      } else {
        this.emit(sessionId, 'wave0_start', { turnIndex, repos: candidateRepos.map((r) => r.slug), branchName });
        this.emitTransient(sessionId, 'activity_status', { turnIndex, label: 'Analisando o repositório...' });
        const repoNotesBlock = this.buildRepoNotesBlock(candidateRepos);
        let branchStateNote = '';
        if (turnIndex > 1) {
          const diffs: string[] = [];
          for (const [slug, wt] of Object.entries(worktrees)) {
            const log = await gitExec(wt, ['log', '-n', '5', '--oneline']).catch(() => '');
            if (log) diffs.push(`[${slug} recent commits on ${branchName}]\n${log}`);
          }
          branchStateNote = diffs.join('\n\n');
        }
        const wave0Res = await runStructuredTurn<WavePlan>({
          name: 'wave0-architect',
          systemPrompt: `You are the internal planner for Shark. 100% READ-ONLY.
1. Inspect L0 Repo Notes to select ONLY relevant repositories and ignore unrelated ones.
2. Inspect DeepWiki (\`wiki_toc\` -> \`wiki_read\`), \`symbol_resolve\`, \`code_slice\`, or \`git_log\` for selected repos.
3. If the user is asking a question, checking status/progress, or asking what changed (with NO code edits requested), set \`modeAction: "chat"\`, \`waves: []\`, and write a clear, natural, direct first-person response (in the user's language) in \`assistantReply\` — never mentioning waves, architect, or internal orchestration.
4. Otherwise set \`modeAction: "build"\` and order waves respecting cross-repo dependencies (upstream SDK before downstream consumers).
5. Each wave touches at most 4 \`targetFiles\` relative to the repo root (NEVER prefix with \`<repo>/\`).
6. Call \`submit_wave_plan\`.`,
          prompt: [
            historyBlock ? `=== CONVERSATION HISTORY ===\n${historyBlock}` : '',
            branchStateNote ? `=== CURRENT WORKTREE STATE ===\n${branchStateNote}` : '',
            `User Request:\n${userPrompt}`,
            `=== L0 REPO NOTES (${candidateRepos.length} REPOS) ===\n\n${repoNotesBlock}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          provider,
          tracer,
          submitToolName: 'submit_wave_plan',
          schema: WavePlanSchema,
          tools: [escapeTools.wikiTocTool, escapeTools.wikiReadTool, escapeTools.symbolResolveTool, escapeTools.codeSliceTool, escapeTools.gitLogTool],
          maxIterations: 12,
          signal,
          fallback: {
            modeAction: 'build',
            selectedRepos: [candidateRepos[0].slug],
            ignoredRepos: candidateRepos.slice(1).map((r) => r.slug),
            rationale: 'Fallback wave plan.',
            waves: []
          }
        });
        totalTokens += wave0Res.usage.totalTokens;
        plan = wave0Res.data;
        this.emit(sessionId, 'wave0_done', {
          turnIndex,
          plan,
          tokens: wave0Res.usage.totalTokens,
          durationMs: wave0Res.usage.durationMs,
          accessLog
        });
      }

      if (plan.modeAction === 'chat' && plan.waves.length === 0) {
        const replyMd = plan.assistantReply?.trim() || plan.rationale;
        const durationMs = Date.now() - turnStartMs;
        const prevTokens = this.db.getSession(sessionId)?.total_tokens ?? 0;
        const enginesUsed = lspManager.getUsedEngines();
        this.db.updateSession(sessionId, {
          status: 'passed',
          selected_repos_json: JSON.stringify(plan.selectedRepos),
          lsp_engines_json: JSON.stringify(enginesUsed),
          total_tokens: prevTokens + totalTokens
        });
        const assistantMsg = this.db.appendSessionMessage({
          session_id: sessionId,
          turn_index: turnIndex,
          role: 'assistant',
          content_md: replyMd,
          meta: { kind: 'thought', durationMs, waves: [], totalTokens }
        });
        this.emit(sessionId, 'assistant_message', { turnIndex, message: assistantMsg });
        this.emit(sessionId, 'session_done', {
          turnIndex,
          kind: 'thought',
          durationMs,
          status: 'passed',
          branchName,
          waves: [],
          gitDiffs: {},
          frozenContracts: {},
          lspEnginesUsed: enginesUsed,
          totalTokens
        });
        return;
      }

      this.db.updateSession(sessionId, {
        selected_repos_json: JSON.stringify(plan.selectedRepos),
        plan_json: JSON.stringify(plan)
      });

      const anchorState = new AnchorStateManager();
      let lockedUpstreamContractSummary = '';
      const frozenContracts: Record<number, string> = {};
      const gitDiffs: Record<string, string> = {};
      const waveResults: Array<{
        waveIndex: number;
        repo: string;
        objective: string;
        targetFiles: string[];
        passed: boolean;
        gateAttempts: number;
        tokens: number;
        durationMs: number;
        testsOutput: string;
        commitSha: string | null;
        summaryText?: string;
      }> = [];

      for (const wave of plan.waves) {
        if (signal.aborted) break;
        const repoRec = reposBySlug[wave.repo];
        const wtDir = worktrees[wave.repo];
        if (!repoRec || !wtDir) throw new Error(`Unknown repo in wave ${wave.waveIndex}: ${wave.repo}`);

        const normalizedTargets = wave.targetFiles.map((t) => normalizeRepoRelativePath(wave.repo, t));
        const langDisplay = getLanguageDisplayName(repoRec.language);
        const policy = this.policyResolver.resolveForRepo(repoRec, normalizedTargets);
        const bpCmds = parseBlueprintCommands(repoRec.blueprint_yaml, wtDir);
        const allowedBlueprintCmds = [bpCmds.typecheckCmd, bpCmds.testCmd, bpCmds.lintCmd, bpCmds.maintenanceCmd].filter(
          (c): c is string => Boolean(c)
        );
        const secretEnv = { ...process.env, ...this.db.getDecryptedSecretEnv(repoRec.id) };
        const modifiedFiles = new Set<string>();
        const seenErrorFps: string[] = [];
        let wavePassed = false;
        let gateAttempts = 0;
        let lastTestsOutput = '';
        let contextInjected = false;
        const waveStart = Date.now();

        this.emit(sessionId, 'wave_start', {
          turnIndex,
          waveIndex: wave.waveIndex,
          totalWaves: plan.waves.length,
          repo: wave.repo,
          branchName,
          objective: wave.objective,
          targetFiles: normalizedTargets
        });
        this.emitTransient(sessionId, 'activity_status', {
          turnIndex,
          label: `Editando ${normalizedTargets.slice(0, 2).join(', ')}...`
        });

        const resolveWtPath = (rel: string) => {
          const clean = normalizeRepoRelativePath(wave.repo, rel);
          return { clean, full: path.resolve(wtDir, clean) };
        };

        const writeFileTool = defineTool({
          name: 'write_file',
          description: `Creates/overwrites a file inside ${wave.repo} worktree using a repo-relative path and returns immediate ${langDisplay} LSP/compiler diagnostics.`,
          schema: z.object({ path: z.string(), content: z.string() }),
          execute: async ({ path: rel, content }) => {
            const { clean, full } = resolveWtPath(rel);
            fs.mkdirSync(path.dirname(full), { recursive: true });
            fs.writeFileSync(full, content, 'utf-8');
            modifiedFiles.add(clean);
            const checkRes = await checkRepoSyntaxAndTypes(wtDir, {
              language: repoRec.language,
              lspManager,
              changedRelPaths: [clean],
              blueprintYaml: repoRec.blueprint_yaml
            });
            const fileDiags = checkRes.diagnostics.filter((d) => d.file === clean || d.file.startsWith('<'));
            return `Saved ${clean}\n[COMPILER-IN-THE-LOOP (${checkRes.engine})]: ${
              fileDiags.length > 0 ? '\n' + formatDiagnosticsText(fileDiags) : '0 errors.'
            }`;
          }
        });

        const writeFilesBatchTool = defineTool({
          name: 'write_files_batch',
          description: `Writes multiple files atomically using repo-relative paths and runs ${langDisplay} LSP/compiler check.`,
          schema: z.object({ files: z.array(z.object({ path: z.string(), content: z.string() })).min(1) }),
          execute: async ({ files }) => {
            const written: string[] = [];
            for (const f of files) {
              const { clean, full } = resolveWtPath(f.path);
              fs.mkdirSync(path.dirname(full), { recursive: true });
              fs.writeFileSync(full, f.content, 'utf-8');
              modifiedFiles.add(clean);
              written.push(clean);
            }
            const checkRes = await checkRepoSyntaxAndTypes(wtDir, {
              language: repoRec.language,
              lspManager,
              changedRelPaths: written,
              blueprintYaml: repoRec.blueprint_yaml
            });
            return `Batch saved (${written.length}): ${written.join(', ')}\n[COMPILER-IN-THE-LOOP (${checkRes.engine})]: ${
              checkRes.ok ? '0 errors.' : '\n' + formatDiagnosticsText(checkRes.diagnostics)
            }`;
          }
        });

        const searchReplaceTool = defineTool({
          name: 'search_replace',
          description: `Replaces a literal code block in a repo-relative file and returns ${langDisplay} LSP/compiler diagnostics.`,
          schema: z.object({ path: z.string(), search: z.string(), replace: z.string(), replaceAll: z.boolean().optional() }),
          execute: async ({ path: rel, search, replace, replaceAll }) => {
            const { clean, full } = resolveWtPath(rel);
            if (!fs.existsSync(full)) throw new Error(`File not found: ${clean}`);
            const res = applySearchReplace(fs.readFileSync(full, 'utf-8'), search, replace, Boolean(replaceAll));
            fs.writeFileSync(full, res.updated, 'utf-8');
            modifiedFiles.add(clean);
            const checkRes = await checkRepoSyntaxAndTypes(wtDir, {
              language: repoRec.language,
              lspManager,
              changedRelPaths: [clean],
              blueprintYaml: repoRec.blueprint_yaml
            });
            const fileDiags = checkRes.diagnostics.filter((d) => d.file === clean || d.file.startsWith('<'));
            return `Updated ${clean} (${res.matchMode}, line ${res.changedStartLine})\n[COMPILER-IN-THE-LOOP (${checkRes.engine})]: ${
              fileDiags.length > 0 ? '\n' + formatDiagnosticsText(fileDiags) : '0 errors.'
            }`;
          }
        });

        const runTestsTool = defineTool({
          name: 'run_repo_tests',
          description: 'Runs compiler/typecheck and unit tests in the active repository worktree.',
          schema: z.object({}),
          execute: async () => {
            const checkRes = await checkRepoSyntaxAndTypes(wtDir, {
              language: repoRec.language,
              fullCheck: true,
              blueprintYaml: repoRec.blueprint_yaml
            });
            const testRes = await runRepoTests(wtDir, { language: repoRec.language, blueprintYaml: repoRec.blueprint_yaml });
            return `${langDisplay} (${checkRes.engine}): ${checkRes.ok ? 'OK' : formatDiagnosticsText(checkRes.diagnostics)}\nTests (${
              testRes.ok ? 'PASS' : 'FAIL'
            }):\n${testRes.output}`;
          }
        });

        const runCommandTool = defineTool({
          name: 'run_command',
          description:
            'Executes a shell command inside the isolated repository worktree (subject to L1 Guardrails). Use only for build, test, lint, or runtime verification.',
          schema: z.object({
            command: z.string().min(1),
            background: z.boolean().optional(),
            timeoutSeconds: z.number().int().min(5).max(180).optional()
          }),
          execute: async ({ command, background, timeoutSeconds }) => {
            const cls = classifyTerminalCommand({
              command,
              cwd: wtDir,
              worktreeRoot: wtDir,
              protectedBranches: [repoRec.default_branch, 'main', 'master', 'develop'],
              blueprintCommands: allowedBlueprintCmds
            });

            if (cls.decision === 'block') {
              this.emit(sessionId, 'terminal_chunk', { turnIndex, repo: wave.repo, line: `[BLOCKED L1] ${command} -> ${cls.reason}` });
              return `[Guardrail L1 Blocked]: ${cls.reason}`;
            }

            if (cls.decision === 'require_approval') {
              this.db.updateSession(sessionId, { status: 'awaiting_approval' });
              const approved = await this.terminalRunner.requestApproval({
                sessionId,
                repo: wave.repo,
                command,
                cwd: wtDir,
                reason: cls.reason,
                emitApprovalRequest: (req) => this.emit(sessionId, 'approval_request', { turnIndex, ...req })
              });
              this.db.updateSession(sessionId, { status: 'running' });
              this.emit(sessionId, 'approval_resolved', { turnIndex, command, approved });
              if (!approved) {
                return `[Command rejected by user]: ${command}`;
              }
            }

            this.emit(sessionId, 'terminal_chunk', { turnIndex, repo: wave.repo, line: `$ ${command}` });
            const res = await this.terminalRunner.runCommand({
              sessionId,
              command,
              cwd: wtDir,
              env: secretEnv,
              background,
              timeoutSeconds,
              onOutputLine: (line) => this.emit(sessionId, 'terminal_chunk', { turnIndex, repo: wave.repo, line })
            });
            return res.output;
          }
        });

        const processTool = defineTool({
          name: 'process',
          description: 'Manages background terminal processes started in this session (list, poll, log, kill).',
          schema: z.object({
            action: z.enum(['list', 'poll', 'log', 'kill']),
            processId: z.string().optional(),
            lines: z.number().int().optional()
          }),
          execute: async ({ action, processId, lines }) => {
            const pm = ProcessManager.getInstance();
            if (action === 'list') {
              const list = pm.list(sessionId);
              return list.length === 0
                ? 'No managed processes.'
                : list.map((p) => `[${p.id}] PID=${p.pid} ${p.status} "${p.command}"`).join('\n');
            }
            if (!processId) return 'processId is required';
            if (action === 'poll') return (await pm.poll(processId)).newLines.join('\n') || '(no new lines)';
            if (action === 'log') return (await pm.getLogs(processId, { lines: lines ?? 50 })).lines.join('\n') || '(empty)';
            await pm.kill(processId);
            return `Killed ${processId}`;
          }
        });

        const waveHook = defineHook({
          name: `wave-${wave.waveIndex}-harness`,
          PreInvocation: [
            {
              type: 'function',
              handler: async () => {
                if (contextInjected) return {};
                contextInjected = true;

                const anchoredBlocks: string[] = [];
                for (const cleanTarget of normalizedTargets) {
                  const { clean, full } = resolveWtPath(cleanTarget);
                  if (fs.existsSync(full)) {
                    anchoredBlocks.push(`=== ${clean} (com âncoras — use este path relativo exato) ===\n${anchorState.getAnchoredContent(full)}`);
                  }
                }

                const crossRepoSigs = this.db
                  .listWikiSymbols()
                  .filter((s) => !s.id.startsWith(`${wave.repo}/`) && plan.selectedRepos.some((sel) => s.id.startsWith(`${sel}/`)))
                  .map((s) => `- [${s.id}] ${s.signature}`)
                  .slice(0, 60)
                  .join('\n');

                const rulesText = [
                  ...policy.repoHarnessRules.map((r) => `- [harness.json] ${r}`),
                  ...policy.rulesAlways.map((r) => `- [${r.scope}/${r.name}] ${r.payload.content ?? ''}`),
                  ...policy.rulesGlob.map((r) => `- [glob:${r.globPattern} ${r.name}] ${r.payload.content ?? ''}`)
                ].join('\n');

                const memText = [policy.memoryIndexMd.slice(0, 1200), policy.repoMemories[wave.repo]?.slice(0, 1500) ?? '']
                  .filter(Boolean)
                  .join('\n\n');

                const activeSkills = policy.skills.filter(
                  (s) => s.payload?.autoUse !== false || userPrompt.includes(`[Skill: ${s.name}]`)
                );
                const skillsText = activeSkills
                  .map(
                    (s) =>
                      `### Skill: ${s.name}${s.description ? ` (${s.description})` : ''}\n${String(s.payload?.instructions ?? '').slice(0, 2000)}`
                  )
                  .join('\n\n');

                const mcpsText = policy.mcps
                  .map(
                    (m) =>
                      `- ${m.name} [${m.payload?.transport ?? 'stdio'}]: ${m.payload?.command ?? ''} ${(m.payload?.args ?? []).join(' ')}`
                  )
                  .join('\n');

                const blocks = [
                  `[WAVE ${wave.waveIndex}/${plan.waves.length} — REPO: ${wave.repo} — BRANCH: ${branchName}]\nObjective: ${wave.objective}`,
                  userClarifications?.trim() ? `[DECISÕES DO USUÁRIO (OPEN QUESTIONS)]\n${userClarifications.trim()}` : '',
                  rulesText ? `[REGRAS ATIVAS (3-TIER POLICY)]\n${rulesText}` : '',
                  skillsText ? `[SKILLS ATIVAS]\n${skillsText}` : '',
                  mcpsText ? `[SERVIDORES MCP CONFIGURADOS]\n${mcpsText}` : '',
                  memText ? `[MEMÓRIA PERSISTENTE]\n${memText}` : '',
                  crossRepoSigs ? `[CROSS-REPO SIGNATURES (L2)]\n${crossRepoSigs}` : '',
                  lockedUpstreamContractSummary ? `[CONTRATO CONGELADO DAS ONDAS ANTERIORES]\n${lockedUpstreamContractSummary}` : '',
                  `[ARQUIVOS-ALVO JÁ ABERTOS]\n${anchoredBlocks.join('\n\n')}`
                ].filter(Boolean);

                return { injectSteps: [{ ephemeralMessage: blocks.join('\n\n') }] };
              }
            }
          ],
          Stop: [
            {
              type: 'function',
              handler: async ({ executionNum }) => {
                gateAttempts += 1;
                if (modifiedFiles.size === 0) {
                  this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: 'No files modified yet.' });
                  if (executionNum === 1) {
                    return { decision: 'continue', reason: 'Nenhuma alteração foi feita ainda. Edite os arquivos-alvo com search_replace ou write_files_batch.' };
                  }
                  return { decision: 'stop' };
                }

                if (wave.requiredExports && wave.requiredExports.length > 0) {
                  const syms = extractRepoSymbols(wave.repo, wtDir, repoRec.language);
                  const missing = wave.requiredExports.filter((exp) => {
                    const cleanExp = exp.replace(/\(.*\)$/, '').trim();
                    const shortName = cleanExp.split(/[.#/]/).pop() ?? cleanExp;
                    return !syms.some(
                      (s) => s.name === cleanExp || s.name === shortName || s.id.endsWith(`#${cleanExp}`) || s.id === cleanExp
                    );
                  });
                  if (missing.length > 0) {
                    const msg = `[Gate 0 - Symbols]: Missing required symbols: ${missing.join(', ')}`;
                    this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: msg });
                    if (executionNum >= 3) return { decision: 'stop' };
                    return { decision: 'continue', reason: msg };
                  }
                }

                const checkRes = await checkRepoSyntaxAndTypes(wtDir, {
                  language: repoRec.language,
                  fullCheck: true,
                  blueprintYaml: repoRec.blueprint_yaml
                });
                if (!checkRes.ok) {
                  const msg = `[Gate 1 - ${checkRes.engine}]:\n${formatDiagnosticsText(checkRes.diagnostics)}`;
                  this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: msg });
                  const fp = sha256Short(msg);
                  const repeated = seenErrorFps.at(-1) === fp;
                  seenErrorFps.push(fp);
                  if (repeated || executionNum >= 3) return { decision: 'stop' };
                  return { decision: 'continue', reason: `Corrija os erros de compilação/tipos (${checkRes.engine}):\n${msg}` };
                }

                const testRes = await runRepoTests(wtDir, { language: repoRec.language, blueprintYaml: repoRec.blueprint_yaml });
                lastTestsOutput = testRes.output;
                if (!testRes.ok) {
                  const msg = `[Gate 2 - Tests]:\n${testRes.output.slice(0, 1500)}`;
                  this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: msg });
                  const fp = sha256Short(msg);
                  const repeated = seenErrorFps.at(-1) === fp;
                  seenErrorFps.push(fp);
                  if (repeated || executionNum >= 3) return { decision: 'stop' };
                  return { decision: 'continue', reason: `Corrija os testes que falharam:\n${msg}` };
                }

                if (repoRec.browser_check_enabled === 1) {
                  const bv = await runBrowserVerifier({
                    sessionId,
                    worktreeDir: wtDir,
                    startCmd: repoRec.browser_start_cmd,
                    targetUrl: repoRec.browser_check_url,
                    artifactsDir: path.join(SESSIONS_DATA_DIR, sessionId)
                  });
                  if (!bv.ok) {
                    const msg = `[Gate 3 - Browser Verifier]: ${bv.summary}\n${bv.consoleErrors.join('\n')}\n${bv.networkErrors.join('\n')}`;
                    this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: msg });
                    if (executionNum >= 3) return { decision: 'stop' };
                    return { decision: 'continue', reason: msg };
                  }
                }

                // Execute custom Stop hooks configured in Customizations / repo .claude/settings.json
                for (const h of policy.hooks) {
                  try {
                    const parsed = JSON.parse(String(h.payload?.hooksJson ?? '{}'));
                    const stopEntries = Array.isArray(parsed?.Stop) ? parsed.Stop : [];
                    for (const entry of stopEntries) {
                      const cmds: string[] = [];
                      if (typeof entry?.command === 'string') cmds.push(entry.command);
                      if (Array.isArray(entry?.hooks)) {
                        for (const inner of entry.hooks) {
                          if (inner?.type === 'command' && typeof inner?.command === 'string') {
                            cmds.push(inner.command);
                          }
                        }
                      }
                      for (const hookCmd of cmds) {
                        const cls = classifyTerminalCommand({
                          command: hookCmd,
                          cwd: wtDir,
                          worktreeRoot: wtDir,
                          protectedBranches: [repoRec.default_branch, 'main', 'master', 'develop'],
                          blueprintCommands: [...allowedBlueprintCmds, hookCmd]
                        });
                        if (cls.decision === 'allow') {
                          this.emit(sessionId, 'terminal_chunk', { turnIndex, repo: wave.repo, line: `[Hook ${h.name}] $ ${hookCmd}` });
                          const hookRes = await this.terminalRunner.runCommand({
                            sessionId,
                            command: hookCmd,
                            cwd: wtDir,
                            env: secretEnv,
                            timeoutSeconds: 45,
                            onOutputLine: (line) => this.emit(sessionId, 'terminal_chunk', { turnIndex, repo: wave.repo, line })
                          });
                          if (!hookRes.ok) {
                            const msg = `[Hook ${h.name} falhou]:\n${hookRes.output.slice(0, 1200)}`;
                            this.emit(sessionId, 'gate_result', { turnIndex, waveIndex: wave.waveIndex, repo: wave.repo, attempt: gateAttempts, ok: false, message: msg });
                            if (executionNum >= 3) return { decision: 'stop' };
                            return { decision: 'continue', reason: msg };
                          }
                        }
                      }
                    }
                  } catch {}
                }

                wavePassed = true;
                this.emit(sessionId, 'gate_result', {
                  turnIndex,
                  waveIndex: wave.waveIndex,
                  repo: wave.repo,
                  attempt: gateAttempts,
                  ok: true,
                  message: `Gate 0 (Symbols) + Gate 1 (${checkRes.engine}) + Gate 2 (Tests) PASSED`
                });
                return { decision: 'stop' };
              }
            }
          ]
        });

        const builderAgent = new SharkAgent({
          name: `wave-${wave.waveIndex}-${wave.repo}`,
          systemPrompt: `You are Shark, an autonomous ${langDisplay} software engineer working inside repository "${wave.repo}" on branch "${branchName}".
Use file paths RELATIVE to this repository root (NEVER prefix with "${wave.repo}/").
Target files are already injected in your initial context — start editing immediately with \`search_replace\` or \`write_files_batch\`.
Only use \`wiki_read\`, \`symbol_resolve\`, \`code_slice\`, \`code_search\` or \`run_command\` if needed.
Run \`run_repo_tests\` once after your edits.
In your final response to the user, write a clear, concise summary in first person (in the user's language) explaining what was implemented and tested — never mentioning internal concepts like waves or gates.`,
          provider,
          tools: [
            writeFileTool,
            writeFilesBatchTool,
            searchReplaceTool,
            runTestsTool,
            runCommandTool,
            processTool,
            escapeTools.wikiReadTool,
            escapeTools.symbolResolveTool,
            escapeTools.codeSliceTool,
            escapeTools.codeSearchTool
          ],
          hooks: [waveHook],
          loadDiskHooks: false,
          autoApprove: true,
          skipMemorySnapshot: true,
          tracer,
          maxIterations: 18
        });

        const waveUsage = emptyUsage();
        let lastAssistantChunkText = '';
        for await (const ev of builderAgent.stream(wave.objective, { signal })) {
          if (ev.type === 'reasoning_delta') {
            this.emitTransient(sessionId, 'reasoning_delta', {
              turnIndex,
              waveIndex: wave.waveIndex,
              repo: wave.repo,
              delta: ev.delta
            });
          }
          if (ev.type === 'text_delta') {
            lastAssistantChunkText += ev.delta;
            this.emitTransient(sessionId, 'text_delta', {
              turnIndex,
              waveIndex: wave.waveIndex,
              repo: wave.repo,
              delta: ev.delta
            });
          }
          if (ev.type === 'tool_progress' && ev.status === 'running') {
            this.emit(sessionId, 'tool_call', {
              turnIndex,
              waveIndex: wave.waveIndex,
              repo: wave.repo,
              toolName: ev.toolName,
              details: ev.details
            });
          }
          if (ev.type === 'turn_completed') {
            addUsage(waveUsage, ev.usage);
            totalTokens += Number((ev.usage as any)?.totalTokens ?? 0) || 0;
          }
        }

        let commitSha: string | null = null;
        let waveDiff = '';
        let waveFrozen = '';
        if (wavePassed) {
          const committed = await stageNonIdeChangesAndCommit(
            wtDir,
            `[turn-${turnIndex}-wave-${wave.waveIndex}] ${wave.objective.slice(0, 56)}`,
            modifiedFiles
          );
          commitSha = committed.commitSha;
          waveDiff = await getWorktreeDiff(wtDir, baseRefs[wave.repo]);
          gitDiffs[wave.repo] = waveDiff;

          waveFrozen = extractLockedContractSummary(wave.repo, wtDir);
          if (waveFrozen) {
            frozenContracts[wave.waveIndex] = waveFrozen;
            lockedUpstreamContractSummary = lockedUpstreamContractSummary
              ? `${lockedUpstreamContractSummary}\n${waveFrozen}`
              : waveFrozen;
          }
        }

        const waveResult = {
          waveIndex: wave.waveIndex,
          repo: wave.repo,
          objective: wave.objective,
          targetFiles: normalizedTargets,
          passed: wavePassed,
          gateAttempts,
          tokens: waveUsage.totalTokens,
          durationMs: Date.now() - waveStart,
          testsOutput: lastTestsOutput,
          commitSha,
          summaryText: lastAssistantChunkText.trim()
        };
        waveResults.push(waveResult);
        this.emit(sessionId, 'wave_done', { turnIndex, result: waveResult, frozenContract: waveFrozen, gitDiff: waveDiff });

        if (!wavePassed) break;
      }

      const allPassed = waveResults.length > 0 && waveResults.every((w) => w.passed);
      const enginesUsed = lspManager.getUsedEngines();
      const prevTokens = this.db.getSession(sessionId)?.total_tokens ?? 0;
      const finalStatus = signal.aborted ? 'stopped' : allPassed ? 'passed' : 'failed';
      this.db.updateSession(sessionId, {
        status: finalStatus,
        frozen_contracts_json: JSON.stringify(frozenContracts),
        lsp_engines_json: JSON.stringify(enginesUsed),
        total_tokens: prevTokens + totalTokens
      });

      const durationMs = Date.now() - turnStartMs;
      const diffStats = computeDiffStats(gitDiffs);
      const naturalReplies = waveResults.map((w) => w.summaryText?.trim()).filter((s): s is string => Boolean(s));
      const assistantSummary =
        naturalReplies.length > 0
          ? naturalReplies.join('\n\n')
          : waveResults.length > 0
            ? waveResults
                .map(
                  (w) =>
                    `${w.passed ? 'Concluí' : 'Não consegui concluir'} as alterações em \`${w.targetFiles.join('`, `')}\` (${w.repo}): ${w.objective}${
                      w.commitSha ? ` (commit \`${w.commitSha}\`).` : '.'
                    }`
                )
                .join('\n\n')
            : plan.assistantReply || plan.rationale || 'Execução finalizada.';

      const assistantMsg = this.db.appendSessionMessage({
        session_id: sessionId,
        turn_index: turnIndex,
        role: 'assistant',
        content_md: assistantSummary,
        meta: {
          kind: waveResults.length > 0 ? 'worked' : 'thought',
          durationMs,
          diffStats,
          status: finalStatus,
          branchName,
          waves: waveResults,
          lspEnginesUsed: enginesUsed,
          totalTokens
        }
      });

      this.emit(sessionId, 'assistant_message', { turnIndex, message: assistantMsg });
      this.emit(sessionId, 'session_done', {
        turnIndex,
        kind: waveResults.length > 0 ? 'worked' : 'thought',
        durationMs,
        diffStats,
        status: finalStatus,
        branchName,
        waves: waveResults,
        gitDiffs,
        frozenContracts,
        lspEnginesUsed: enginesUsed,
        totalTokens
      });
    } finally {
      await lspManager.disposeAll();
      const pm = ProcessManager.getInstance();
      for (const proc of pm.list(sessionId)) {
        if (proc.status === 'running') {
          await pm.kill(proc.id).catch(() => {});
        }
      }
    }
  }
}
