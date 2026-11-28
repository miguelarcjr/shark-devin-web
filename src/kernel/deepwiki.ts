import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  SharkAgent,
  defineHook,
  defineTool,
  SharkTracer,
  zodToStrictJsonSchema,
  type AIProvider,
  type ToolDefinition
} from 'shark-sdk';
import { createPlatformProvider, isStackSpotProvider } from './provider-factory';
import type { PlatformDB, RepositoryRecord, WikiSymbolRecord } from './db';
import { getDiffFilesBetween, getHeadSha } from './git-utils';
import {
  extractRepoSymbols,
  getLanguageDisplayName,
  listFilteredRepoFiles,
  normalizeRepoRelativePath,
  validateCitationsInText,
  type AstSymbolInfo
} from './language-adapter';

export interface UsageTotals {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
}

export function emptyUsage(): UsageTotals {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, llmCalls: 0, toolCalls: 0, durationMs: 0 };
}

export function addUsage(acc: UsageTotals, raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const u = raw as Record<string, unknown>;
  const inTok = Number(u.inputTokens ?? 0) || 0;
  const outTok = Number(u.outputTokens ?? 0) || 0;
  const totTok = Number(u.totalTokens ?? inTok + outTok) || 0;
  acc.inputTokens += inTok;
  acc.outputTokens += outTok;
  acc.totalTokens += totTok;
  acc.llmCalls += Number(u.llmCalls ?? 0) || 0;
  acc.toolCalls += Number(u.toolCalls ?? 0) || 0;
  acc.durationMs += Number(u.durationMs ?? 0) || 0;
}

export { createPlatformProvider };

export async function runStructuredTurn<T>(opts: {
  name: string;
  systemPrompt: string;
  prompt: string;
  provider: AIProvider;
  tracer: SharkTracer;
  submitToolName: string;
  schema: z.ZodType<T, z.ZodTypeDef, any>;
  tools?: ToolDefinition<any>[];
  maxIterations?: number;
  timeoutMs?: number;
  fallback: T;
  signal?: AbortSignal;
}): Promise<{ data: T; usage: UsageTotals; toolCalls: Array<{ name: string; details?: unknown }> }> {
  let captured: T | null = null;
  const usage = emptyUsage();
  const toolCalls: Array<{ name: string; details?: unknown }> = [];

  const submitTool = defineTool({
    name: opts.submitToolName,
    description: `Submits the required structured output for ${opts.name}.`,
    schema: opts.schema,
    execute: async (args) => {
      captured = args;
      return 'Structured output recorded. Finish immediately.';
    }
  });

  const earlyExitHook = defineHook({
    name: `early-exit-${opts.name}`,
    PostInvocation: [
      {
        type: 'function',
        handler: async () => (captured !== null ? { terminationBehavior: 'terminate' } : {})
      }
    ]
  });

  let effectiveSystemPrompt = opts.systemPrompt;
  if (isStackSpotProvider(opts.provider) && opts.submitToolName !== 'submit_wiki_page') {
    const strictPayloadSchema = JSON.stringify(zodToStrictJsonSchema(opts.schema));
    effectiveSystemPrompt = `${opts.systemPrompt}\n\n[STACKSPOT STRUCTURED SUBMIT PROTOCOL]\nTo invoke \`${opts.submitToolName}\`, use action type \`tool_call\` with args \`{ "name": "${opts.submitToolName}", "arguments": "<valid JSON string>" }\`.\nThe JSON inside \`arguments\` MUST match this schema:\n${strictPayloadSchema}`;
  }

  const agent = new SharkAgent({
    name: opts.name,
    systemPrompt: effectiveSystemPrompt,
    provider: opts.provider,
    tools: [...(opts.tools ?? []), submitTool],
    hooks: [earlyExitHook],
    loadDiskHooks: false,
    autoApprove: true,
    skipMemorySnapshot: true,
    tracer: opts.tracer,
    maxIterations: opts.maxIterations ?? ((opts.tools?.length ?? 0) > 0 ? 12 : 6)
  });

  const abortCtrl = new AbortController();
  const onParentAbort = () => abortCtrl.abort(opts.signal?.reason);
  opts.signal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => abortCtrl.abort(new Error(`TIMEOUT:${opts.name}`)), opts.timeoutMs ?? 180_000);
  let lastSummary = '';

  try {
    for await (const ev of agent.stream(opts.prompt, { signal: abortCtrl.signal })) {
      if (ev.type === 'tool_progress' && ev.status === 'running') {
        toolCalls.push({ name: ev.toolName, details: ev.details });
      }
      if (ev.type === 'turn_completed') {
        lastSummary = ev.summary || '';
        addUsage(usage, ev.usage);
      }
      if (ev.type === 'turn_interrupted' && captured !== null) {
        return { data: captured, usage, toolCalls };
      }
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onParentAbort);
  }

  if (captured !== null) {
    return { data: captured, usage, toolCalls };
  }

  const match = lastSummary.match(/\{[\s\S]*\}/);
  if (match) {
    try {
      const checked = opts.schema.safeParse(JSON.parse(match[0]));
      if (checked.success) return { data: checked.data, usage, toolCalls };
    } catch {}
  }

  return { data: opts.fallback, usage, toolCalls };
}

const OutlineSchema = z.object({
  pages: z
    .array(
      z.object({
        slug: z.string(),
        title: z.string(),
        summary: z.string(),
        scopeFiles: z.array(z.string()).min(1)
      })
    )
    .min(1)
    .max(6)
});

const WikiPageSchema = z.object({
  contentMarkdown: z.string(),
  coveredSymbols: z.array(z.string())
});

const RepoNoteSchema = z.object({
  purpose: z.string(),
  keyTechnologies: z.string(),
  topLevelStructure: z.array(z.string()).min(2),
  keyConcepts: z.array(z.string()).min(3)
});

function buildRepoNoteMarkdown(repoSlug: string, data: z.infer<typeof RepoNoteSchema>): string {
  return [
    `# Nota do repositório (${repoSlug})`,
    '',
    'Nota estruturada L0 usada pelo Arquiteto para desambiguar repositórios e domínios.',
    '',
    '## Purpose',
    data.purpose,
    '',
    '## Key Technologies',
    data.keyTechnologies,
    '',
    '## Top-Level Structure',
    ...data.topLevelStructure.map((item) => `- ${item}`),
    '',
    '## Key Concepts',
    ...data.keyConcepts.map((item) => `- ${item}`)
  ].join('\n');
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/\.md$/, '')
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'overview'
  );
}

export class DeepWikiEngine {
  constructor(private readonly db: PlatformDB) {}

  async indexRepository(
    repo: RepositoryRecord,
    opts?: { incremental?: boolean; onStage?: (msg: string) => void }
  ): Promise<{ pagesWritten: number; symbolsCount: number; verifiedCitations: number; invalidCitations: number; tokens: number; sha: string }> {
    const repoDir = repo.local_path;
    const headSha = await getHeadSha(repoDir);
    const astSymbols = extractRepoSymbols(repo.slug, repoDir, repo.language);
    const filteredFiles = listFilteredRepoFiles(repoDir);
    const langDisplay = getLanguageDisplayName(repo.language);
    const provider = createPlatformProvider({ db: this.db, role: 'worker' });
    const tracer = new SharkTracer({ exporters: [] });
    const usage = emptyUsage();

    const existingPages = this.db.listWikiPages(repo.id, repo.default_branch).filter((p) => p.slug !== 'repo-note');
    let targetPagePlans: Array<{ slug: string; title: string; summary: string; scopeFiles: string[]; orderIndex: number }> = [];

    if (opts?.incremental && repo.wiki_synced_sha && existingPages.length > 0 && headSha !== repo.wiki_synced_sha) {
      opts.onStage?.(`Comparando diff incremental ${repo.wiki_synced_sha.slice(0, 7)}..${headSha.slice(0, 7)}`);
      const changedFiles = await getDiffFilesBetween(repoDir, repo.wiki_synced_sha, headSha);
      if (changedFiles.length === 0) {
        this.db.updateRepository(repo.id, { wiki_synced_sha: headSha, wiki_synced_at: new Date().toISOString() });
        return { pagesWritten: 0, symbolsCount: astSymbols.length, verifiedCitations: 0, invalidCitations: 0, tokens: 0, sha: headSha };
      }

      targetPagePlans = existingPages
        .filter((p) => {
          const scope: string[] = JSON.parse(p.scope_files_json || '[]');
          return scope.some((sf) => changedFiles.includes(sf)) || changedFiles.some((cf) => cf.endsWith('package.json') || cf.endsWith('pom.xml') || cf.endsWith('go.mod'));
        })
        .map((p) => ({
          slug: p.slug,
          title: p.title,
          summary: `Incremental update after commits touching ${changedFiles.slice(0, 5).join(', ')}`,
          scopeFiles: JSON.parse(p.scope_files_json || '[]'),
          orderIndex: p.order_index
        }));

      if (targetPagePlans.length === 0) {
        // Still update synced SHA cleanly if only non-indexed files changed
        this.db.updateRepository(repo.id, { wiki_synced_sha: headSha, wiki_synced_at: new Date().toISOString() });
        return { pagesWritten: 0, symbolsCount: astSymbols.length, verifiedCitations: 0, invalidCitations: 0, tokens: 0, sha: headSha };
      }
    } else {
      opts?.onStage?.(`Planejando outline DeepWiki para ${repo.slug} (${langDisplay})`);
      const readme = fs.existsSync(path.join(repoDir, 'README.md'))
        ? fs.readFileSync(path.join(repoDir, 'README.md'), 'utf-8').slice(0, 4000)
        : '';
      const manifestName = ['package.json', 'pom.xml', 'build.gradle', 'go.mod', 'pyproject.toml'].find((m) =>
        fs.existsSync(path.join(repoDir, m))
      );
      const manifest = manifestName ? fs.readFileSync(path.join(repoDir, manifestName), 'utf-8').slice(0, 3000) : '';

      const outlineRes = await runStructuredTurn({
        name: `wiki-outline-${repo.slug}`,
        systemPrompt: `You are a DeepWiki Outline Planner.
Partition repository "${repo.slug}" (${langDisplay}) into 2-4 cohesive documentation pages without duplicating content.
Assign exact \`scopeFiles\` from the file tree to each page. Use clean slugs like "overview", "api-layer", "core-domain", "testing".
Call \`submit_wiki_outline\`.`,
        prompt: [
          `Repository: ${repo.slug} (${langDisplay})`,
          `File Tree:\n${filteredFiles.slice(0, 120).map((f) => `- ${f}`).join('\n')}`,
          manifestName ? `${manifestName}:\n${manifest}` : '',
          readme ? `README.md:\n${readme}` : '',
          `L2 Symbols:\n${astSymbols.slice(0, 80).map((s) => `- ${s.id}: ${s.signature}`).join('\n')}`
        ]
          .filter(Boolean)
          .join('\n\n'),
        provider,
        tracer,
        submitToolName: 'submit_wiki_outline',
        schema: OutlineSchema,
        maxIterations: 5,
        fallback: {
          pages: [
            {
              slug: 'overview',
              title: `${repo.name} Overview`,
              summary: `Architecture, core modules, symbols, and tests of ${repo.slug}.`,
              scopeFiles: filteredFiles.slice(0, 30)
            }
          ]
        }
      });
      addUsage(usage, outlineRes.usage);
      targetPagePlans = outlineRes.data.pages.map((p, idx) => ({
        slug: sanitizeSlug(p.slug),
        title: p.title,
        summary: p.summary,
        scopeFiles: p.scopeFiles,
        orderIndex: idx + 1
      }));
    }

    opts?.onStage?.(`Gerando ${targetPagePlans.length} página(s) L1 com Map Workers paralelos`);
    const writtenPages = await Promise.all(
      targetPagePlans.map(async (pagePlan) => {
        const readCodeTool = defineTool({
          name: 'code_slice',
          description: 'Reads a file inside this repository with 1-based line numbers so citations are exact.',
          schema: z.object({
            path: z.string(),
            startLine: z.number().int().min(1).optional(),
            endLine: z.number().int().min(1).optional()
          }),
          execute: async ({ path: relPath, startLine, endLine }) => {
            const clean = normalizeRepoRelativePath(repo.slug, relPath);
            const full = path.resolve(repoDir, clean);
            if (!fs.existsSync(full)) return `File not found: ${clean}`;
            const lines = fs.readFileSync(full, 'utf-8').split(/\r?\n/);
            const s = Math.max(1, startLine ?? 1);
            const e = Math.min(lines.length, endLine ?? lines.length);
            return lines.slice(s - 1, e).map((l, idx) => `${s + idx}: ${l}`).join('\n');
          }
        });

        const pageRes = await runStructuredTurn({
          name: `wiki-writer-${repo.slug}-${pagePlan.slug}`,
          systemPrompt: `You are a Read-Only DeepWiki Page Writer for "${repo.slug}".
1. Read your assigned \`scopeFiles\` using \`code_slice\` to verify real implementation details and exact line numbers.
2. Write well-structured documentation in Portuguese (technical terms in English as appropriate).
3. Include at least one valid \`\`\`mermaid\`\`\` flowchart or sequence diagram anchored in real components when helpful.
4. Every technical claim MUST cite exact source lines using format \`${repo.slug}/<path>:L<start>-L<end>\` AND canonical symbols \`${repo.slug}/<path>#<Symbol>\`.
5. Call \`submit_wiki_page\`.`,
          prompt: [
            `Page Title: ${pagePlan.title}`,
            `Page Summary: ${pagePlan.summary}`,
            `Assigned Scope Files:\n${pagePlan.scopeFiles.map((f) => `- ${f}`).join('\n')}`,
            `L2 Symbols:\n${astSymbols.slice(0, 60).map((s) => `- ${s.id} (line ${s.line}): ${s.signature}`).join('\n')}`
          ].join('\n\n'),
          provider,
          tracer,
          submitToolName: 'submit_wiki_page',
          schema: WikiPageSchema,
          tools: [readCodeTool],
          maxIterations: 8,
          fallback: {
            contentMarkdown: `# ${pagePlan.title}\n\n${astSymbols
              .slice(0, 30)
              .map((s) => `- \`${s.id}\` (\`${repo.slug}/${s.path}:L${s.line}\`): \`${s.signature}\``)
              .join('\n')}`,
            coveredSymbols: astSymbols.map((s) => s.id)
          }
        });
        addUsage(usage, pageRes.usage);

        const grounding = validateCitationsInText({ [repo.slug]: repoDir }, pageRes.data.contentMarkdown, repo.slug);
        this.db.upsertWikiPage({
          repo_id: repo.id,
          branch: repo.default_branch,
          slug: pagePlan.slug,
          title: pagePlan.title,
          parent_slug: null,
          order_index: pagePlan.orderIndex,
          scope_files_json: JSON.stringify(pagePlan.scopeFiles),
          covered_symbols_json: JSON.stringify(pageRes.data.coveredSymbols),
          relevant_files_json: JSON.stringify(pagePlan.scopeFiles),
          content_md: pageRes.data.contentMarkdown,
          grounding_json: JSON.stringify(grounding),
          last_synced_sha: headSha
        });

        return {
          ...pagePlan,
          contentMarkdown: pageRes.data.contentMarkdown,
          coveredSymbols: pageRes.data.coveredSymbols,
          grounding
        };
      })
    );

    opts?.onStage?.(`Reduzindo Nota do Repositório L0 e validando grounding`);
    const allPagesAfter = this.db.listWikiPages(repo.id, repo.default_branch).filter((p) => p.slug !== 'repo-note');
    const reduceRes = await runStructuredTurn({
      name: `wiki-reduce-${repo.slug}`,
      systemPrompt: `You are the Reduce stage of DeepWiki.
Synthesize the exact 4-section L0 Repo Note (\`purpose\`, \`keyTechnologies\`, \`topLevelStructure\`, \`keyConcepts\`) so an architect agent can disambiguate "${repo.slug}" in ~300 tokens.
Call \`submit_repo_note\`.`,
      prompt: [
        `Repository: ${repo.slug} (${langDisplay})`,
        `File Tree:\n${filteredFiles.slice(0, 60).map((f) => `- ${f}`).join('\n')}`,
        `L1 Pages:\n${allPagesAfter.map((p) => `## ${p.title}\n${p.content_md.slice(0, 1500)}`).join('\n\n')}`,
        `L2 Symbols:\n${astSymbols.slice(0, 50).map((s) => `- ${s.id}: ${s.signature}`).join('\n')}`
      ].join('\n\n'),
      provider,
      tracer,
      submitToolName: 'submit_repo_note',
      schema: RepoNoteSchema,
      maxIterations: 4,
      fallback: {
        purpose: `${repo.name} (${langDisplay}) repository`,
        keyTechnologies: langDisplay,
        topLevelStructure: filteredFiles.slice(0, 8),
        keyConcepts: astSymbols.map((s) => `${s.name}: ${s.kind} in ${s.path}`).slice(0, 8)
      }
    });
    addUsage(usage, reduceRes.usage);

    const noteMd = buildRepoNoteMarkdown(repo.slug, reduceRes.data);
    this.db.upsertWikiPage({
      repo_id: repo.id,
      branch: repo.default_branch,
      slug: 'repo-note',
      title: 'Nota do repositório',
      parent_slug: null,
      order_index: 0,
      scope_files_json: JSON.stringify(filteredFiles.slice(0, 20)),
      covered_symbols_json: JSON.stringify([]),
      relevant_files_json: JSON.stringify([]),
      content_md: noteMd,
      grounding_json: JSON.stringify({ verified: 0, invalid: 0, validCitations: [], invalidCitations: [] }),
      last_synced_sha: headSha
    });

    const symbolRecords: WikiSymbolRecord[] = astSymbols.map((sym: AstSymbolInfo) => {
      const pages = allPagesAfter
        .filter((p) => p.covered_symbols_json.includes(sym.id) || p.content_md.includes(sym.name))
        .map((p) => `${repo.slug}/${p.slug}`);
      return {
        id: sym.id,
        repo_id: repo.id,
        path: sym.path,
        name: sym.name,
        kind: sym.kind,
        signature: sym.signature,
        line: sym.line,
        wiki_pages_json: JSON.stringify(pages)
      };
    });
    this.db.replaceRepoWikiSymbols(repo.id, symbolRecords);
    this.db.updateRepository(repo.id, { wiki_synced_sha: headSha, wiki_synced_at: new Date().toISOString() });

    const verifiedCitations = writtenPages.reduce((s, p) => s + p.grounding.verified, 0);
    const invalidCitations = writtenPages.reduce((s, p) => s + p.grounding.invalid, 0);

    return {
      pagesWritten: writtenPages.length + 1,
      symbolsCount: symbolRecords.length,
      verifiedCitations,
      invalidCitations,
      tokens: usage.totalTokens,
      sha: headSha
    };
  }
}
