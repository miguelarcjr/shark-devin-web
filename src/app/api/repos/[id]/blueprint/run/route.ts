import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { classifyTerminalCommand } from '@/kernel/terminal-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const execAsync = promisify(exec);

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const command = String(body.command || '').trim();
    if (!command) return NextResponse.json({ error: 'Comando vazio' }, { status: 400 });

    const kernel = getKernel();
    const repo = kernel.db.getRepository(id);
    if (!repo) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    const cls = classifyTerminalCommand({
      command,
      cwd: repo.local_path,
      worktreeRoot: repo.local_path,
      protectedBranches: [repo.default_branch, 'main', 'master', 'develop'],
      blueprintCommands: [command]
    });
    if (cls.decision === 'block') {
      return NextResponse.json({ ok: false, error: cls.reason, output: `[BLOCKED L1] ${cls.reason}` }, { status: 403 });
    }

    const secretEnv = kernel.db.getDecryptedSecretEnv(repo.id);
    const start = Date.now();
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd: repo.local_path,
        env: { ...process.env, ...secretEnv },
        timeout: 120_000,
        maxBuffer: 8 * 1024 * 1024
      });
      return NextResponse.json({
        ok: true,
        durationMs: Date.now() - start,
        output: [stdout, stderr].filter(Boolean).join('\n').trim() || 'Comando concluído com sucesso.'
      });
    } catch (err: any) {
      return NextResponse.json({
        ok: false,
        durationMs: Date.now() - start,
        output: [err?.stdout, err?.stderr, err?.message].filter(Boolean).join('\n').trim()
      });
    }
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao executar Blueprint command' }, { status: 500 });
  }
}
