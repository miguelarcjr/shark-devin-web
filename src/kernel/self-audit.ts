import { z } from 'zod';
import { SharkTracer } from 'shark-sdk';
import type { AuditProposalRecord, PlatformDB } from './db';
import { createPlatformProvider, runStructuredTurn } from './deepwiki';
import type { PolicyResolver } from './policy-resolver';

const AuditProposalSchema = z.object({
  summary: z.string(),
  findings: z.array(
    z.object({
      severity: z.enum(['low', 'medium', 'high']),
      evidence: z.string(),
      rootCause: z.string()
    })
  ),
  proposedChanges: z.array(
    z.object({
      targetLayer: z.enum(['L2-repo-harness', 'L1-engine-invariant', 'wave0-architect']),
      repo: z.string().optional(),
      action: z.enum(['add_hook', 'add_rule', 'prune_rule', 'adjust_budget', 'no_change']),
      name: z.string().default('auto-audit-item'),
      globPattern: z.string().optional(),
      proposalDiff: z.string(),
      expectedImpact: z.string()
    })
  )
});

export class SelfAuditEngine {
  constructor(
    private readonly db: PlatformDB,
    private readonly policyResolver: PolicyResolver
  ) {}

  async runAudit(sessionId: string): Promise<{ proposal: AuditProposalRecord; tokens: number }> {
    const session = this.db.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);

    const events = this.db.listSessionEvents(sessionId);
    const traces = this.db.listSessionTraces(sessionId);
    const selectedSlugs: string[] = JSON.parse(session.selected_repos_json || '[]');
    const repos = this.db.listRepositories().filter((r) => selectedSlugs.includes(r.slug));
    const currentPolicies: Record<string, unknown> = {};
    for (const r of repos) {
      currentPolicies[r.slug] = this.policyResolver.resolveForRepo(r);
    }

    const rawTracesText = traces
      .map((t) => t.span_json)
      .join('\n')
      .slice(0, 45_000);

    const provider = createPlatformProvider({ db: this.db, role: 'worker' });
    const tracer = new SharkTracer({ exporters: [] });

    const res = await runStructuredTurn({
      name: `self-audit-${sessionId}`,
      systemPrompt: `You are an On-Demand Harness Self-Auditor (Meta-Harness + AutoHarness).
Inspect the raw session telemetry, events, and current L2 policies below.
1. Identify wasted turns, redundant reads, gate retries, path issues, or missing deterministic checks.
2. Prefer proposing deterministic hooks/gates over prose rules (avoid rule bloat).
3. Never mutate files directly — emit a structured Proposal-as-Diff via \`submit_audit_proposal\`.`,
      prompt: [
        `=== SESSION ===\n${JSON.stringify(session, null, 2)}`,
        `=== SESSION EVENTS (${events.length}) ===\n${JSON.stringify(events.slice(0, 60), null, 2).slice(0, 18_000)}`,
        `=== CURRENT POLICIES ===\n${JSON.stringify(currentPolicies, null, 2).slice(0, 12_000)}`,
        `=== RAW TRACES ===\n${rawTracesText}`
      ].join('\n\n'),
      provider,
      tracer,
      submitToolName: 'submit_audit_proposal',
      schema: AuditProposalSchema,
      fallback: {
        summary: 'Execução limpa observada; nenhuma mutação urgente de perfil L2 necessária.',
        findings: [],
        proposedChanges: [
          {
            targetLayer: 'L2-repo-harness',
            action: 'no_change',
            name: 'no-change',
            proposalDiff: '# Nenhuma alteração necessária',
            expectedImpact: 'Manter orçamento L2 enxuto.'
          }
        ]
      }
    });

    const record = this.db.createAuditProposal({
      session_id: sessionId,
      summary: res.data.summary,
      findings: res.data.findings,
      proposedChanges: res.data.proposedChanges
    });

    return { proposal: record, tokens: res.usage.totalTokens };
  }

  applyProposal(proposalId: string, decision: 'approved' | 'rejected'): AuditProposalRecord {
    const proposal = this.db.getAuditProposal(proposalId);
    if (!proposal) throw new Error(`Audit proposal not found: ${proposalId}`);

    if (decision === 'rejected') {
      return this.db.updateAuditProposalStatus(proposalId, 'rejected')!;
    }

    const changes: Array<{
      targetLayer: string;
      repo?: string;
      action: string;
      name?: string;
      globPattern?: string;
      proposalDiff: string;
      expectedImpact: string;
    }> = JSON.parse(proposal.proposed_changes_json || '[]');

    for (const ch of changes) {
      if (ch.action === 'no_change') continue;
      const repo = ch.repo ? this.db.getRepository(ch.repo) : null;
      const scope = repo ? 'repo' : 'global';
      if (ch.action === 'add_rule') {
        this.db.createCustomization({
          kind: 'rule',
          scope,
          repo_id: repo?.id ?? null,
          name: ch.name || 'audit-rule',
          description: ch.expectedImpact,
          trigger_type: ch.globPattern ? 'glob' : 'always',
          glob_pattern: ch.globPattern ?? null,
          payload: { content: ch.proposalDiff }
        });
      } else if (ch.action === 'add_hook') {
        this.db.createCustomization({
          kind: 'hook',
          scope,
          repo_id: repo?.id ?? null,
          name: ch.name || 'audit-hook',
          description: ch.expectedImpact,
          trigger_type: 'always',
          payload: { hooksJson: ch.proposalDiff }
        });
      }
    }

    return this.db.updateAuditProposalStatus(proposalId, 'approved')!;
  }
}
