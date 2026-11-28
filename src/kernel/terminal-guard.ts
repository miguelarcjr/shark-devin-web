import path from 'node:path';
import { ProcessManager } from 'shark-sdk/tools';
import { newId } from './crypto';

export type GuardDecision = 'allow' | 'require_approval' | 'block';

export interface CommandClassification {
  decision: GuardDecision;
  reason: string;
}

export interface PendingApproval {
  approvalId: string;
  sessionId: string;
  repo: string;
  command: string;
  cwd: string;
  reason: string;
  resolve: (approved: boolean) => void;
}

const BLOCK_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\bgit\s+push\s+.*(--force|-f\b|--force-with-lease)/i, reason: 'Force-push bloqueado pelos Guardrails L1.' },
  { re: /\bgit\s+reset\s+--hard\b/i, reason: 'git reset --hard bloqueado para preservar histórico do worktree.' },
  { re: /\bgit\s+(checkout|switch)\s+(main|master|develop)\b/i, reason: 'Invariante Git L1: proibido alterar para branch principal (use apenas shark/*).' },
  { re: /\bgit\s+merge\b.*\b(main|master|develop)\b/i, reason: 'Invariante Git L1: merge na branch principal é proibido.' },
  { re: /\brm\s+-rf\s+[\/\\](?:\s|$|\*)/i, reason: 'Comando destrutivo na raiz bloqueado.' },
  { re: /\b(format|mkfs|shutdown|reboot)\b/i, reason: 'Comando administrativo destrutivo bloqueado.' }
];

const SAFE_PREFIXES = [
  /^npm\s+(test|run\s+(test|build|lint|typecheck|check)|ci|install)\b/i,
  /^npx\s+(tsc|vitest|jest|eslint|prettier|nest)\b/i,
  /^pnpm\s+(test|build|lint|typecheck|install)\b/i,
  /^yarn\s+(test|build|lint|install)\b/i,
  /^node\s+--test\b/i,
  /^javac?\b/i,
  /^mvn\s+(test|compile|test-compile|verify|package)\b/i,
  /^(\.\/)?mvnw\s+(test|compile|test-compile|verify)\b/i,
  /^gradle\s+(test|build|check|compileJava)\b/i,
  /^(\.\/)?gradlew\s+(test|build|check|compileJava)\b/i,
  /^go\s+(test|vet|build|fmt)\b/i,
  /^pytest\b/i,
  /^git\s+(status|diff|log|show|branch)\b/i
];

export function classifyTerminalCommand(opts: {
  command: string;
  cwd: string;
  worktreeRoot: string;
  protectedBranches?: string[];
  blueprintCommands?: string[];
}): CommandClassification {
  const cmd = opts.command.trim();
  if (!cmd) return { decision: 'block', reason: 'Comando vazio.' };

  const resolvedCwd = path.resolve(opts.cwd);
  const resolvedRoot = path.resolve(opts.worktreeRoot);
  const relCwd = path.relative(resolvedRoot, resolvedCwd);
  if (relCwd.startsWith('..') || path.isAbsolute(relCwd)) {
    return { decision: 'block', reason: `Diretório "${opts.cwd}" está fora do worktree isolado.` };
  }

  // Check path traversal outside worktree inside command text
  if (/(?:^|\s)\.\.[/\\]\.\.[/\\]/.test(cmd) || /[A-Za-z]:\\(Windows|Users|Program Files)/i.test(cmd)) {
    return { decision: 'block', reason: 'Acesso a caminhos do host fora do worktree bloqueado pelos Guardrails L1.' };
  }

  for (const pat of BLOCK_PATTERNS) {
    if (pat.re.test(cmd)) {
      return { decision: 'block', reason: pat.reason };
    }
  }

  for (const branch of opts.protectedBranches ?? []) {
    const clean = branch.trim();
    if (!clean) continue;
    if (new RegExp(`\\bgit\\s+(checkout|switch|push\\s+origin)\\s+${clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(cmd)) {
      return { decision: 'block', reason: `Invariante Git L1: operação direta na branch protegida "${clean}" bloqueada.` };
    }
  }

  // Chained commands with && / ; / | require checking each segment if not exact blueprint match
  if (opts.blueprintCommands?.some((b) => b.trim() && b.trim() === cmd)) {
    return { decision: 'allow', reason: 'Comando pré-aprovado pelo Blueprint do repositório.' };
  }

  // Disallow silent chaining of an unsafe command after a safe prefix
  const segments = cmd.split(/&&|\|\||;/).map((s) => s.trim()).filter(Boolean);
  if (segments.length > 0 && segments.every((seg) => SAFE_PREFIXES.some((re) => re.test(seg)))) {
    return { decision: 'allow', reason: 'Comando seguro dentro do perfil Padrão.' };
  }

  return {
    decision: 'require_approval',
    reason: 'Comando fora da allowlist padrão do worktree. Aprovação humana necessária.'
  };
}

export class ScopedTerminalRunner {
  private pendingApprovals = new Map<string, PendingApproval>();

  async requestApproval(opts: {
    sessionId: string;
    repo: string;
    command: string;
    cwd: string;
    reason: string;
    emitApprovalRequest: (req: { approvalId: string; repo: string; command: string; cwd: string; reason: string }) => void;
    timeoutMs?: number;
  }): Promise<boolean> {
    const approvalId = newId('appr');
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        this.pendingApprovals.delete(approvalId);
        resolve(false);
      }, opts.timeoutMs ?? 300_000);

      this.pendingApprovals.set(approvalId, {
        approvalId,
        sessionId: opts.sessionId,
        repo: opts.repo,
        command: opts.command,
        cwd: opts.cwd,
        reason: opts.reason,
        resolve: (ok) => {
          clearTimeout(timer);
          this.pendingApprovals.delete(approvalId);
          resolve(ok);
        }
      });

      opts.emitApprovalRequest({
        approvalId,
        repo: opts.repo,
        command: opts.command,
        cwd: opts.cwd,
        reason: opts.reason
      });
    });
  }

  resolveApproval(approvalId: string, approved: boolean): boolean {
    const item = this.pendingApprovals.get(approvalId);
    if (!item) return false;
    item.resolve(approved);
    return true;
  }

  listPendingForSession(sessionId: string): Array<Omit<PendingApproval, 'resolve'>> {
    return Array.from(this.pendingApprovals.values())
      .filter((a) => a.sessionId === sessionId)
      .map(({ resolve: _r, ...rest }) => rest);
  }

  async runCommand(opts: {
    sessionId: string;
    command: string;
    cwd: string;
    env?: NodeJS.ProcessEnv;
    background?: boolean;
    timeoutSeconds?: number;
    onOutputLine?: (line: string) => void;
  }): Promise<{ ok: boolean; output: string; processId?: string }> {
    const manager = ProcessManager.getInstance();
    const proc = await manager.spawn(opts.command, {
      sessionId: opts.sessionId,
      cwd: opts.cwd,
      env: opts.env,
      notifyOnComplete: true
    });

    let lastLineIdx = 0;
    const drainLogs = async () => {
      const res = await manager.getLogs(proc.id, { offset: lastLineIdx });
      if (res.lines.length > 0) {
        lastLineIdx += res.lines.length;
        for (const l of res.lines) opts.onOutputLine?.(l);
      }
    };

    if (opts.background) {
      await new Promise((r) => setTimeout(r, 600));
      await drainLogs();
      const logs = await manager.getLogs(proc.id, { lines: 25 });
      return {
        ok: true,
        processId: proc.id,
        output: `[Process '${proc.id}' started in background (PID: ${proc.pid})]\n${logs.lines.join('\n')}`
      };
    }

    const timeoutMs = (opts.timeoutSeconds ?? 45) * 1000;
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      await drainLogs();
      const cur = manager.get(proc.id);
      if (!cur || cur.status !== 'running') {
        await drainLogs();
        const logs = await manager.getLogs(proc.id);
        const ok = cur?.status === 'completed' && (cur.exitCode ?? 0) === 0;
        return { ok, output: logs.lines.join('\n').trim() || 'Command completed with no output.' };
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    await drainLogs();
    const logs = await manager.getLogs(proc.id, { lines: 25 });
    return {
      ok: true,
      processId: proc.id,
      output: `[Command promoted to background as '${proc.id}' (PID: ${proc.pid})]\n${logs.lines.join('\n')}`
    };
  }
}
