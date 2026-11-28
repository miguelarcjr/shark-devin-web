import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { SESSIONS_DATA_DIR } from '@/kernel/paths';
import { getWorktreeDiff } from '@/kernel/git-utils';
import { listFilteredRepoFiles } from '@/kernel/language-adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const session = kernel.db.getSession(id);
    if (!session) return NextResponse.json({ error: 'Sessão não encontrada' }, { status: 404 });

    const events = kernel.db.listSessionEvents(id);
    const messages = kernel.db.listSessionMessages(id);
    const pendingApprovals = kernel.terminalRunner.listPendingForSession(id);
    const queueLength = kernel.orchestrator.getQueueLength(id);

    const selectedSlugs: string[] = (() => {
      try {
        return JSON.parse(session.selected_repos_json || '[]');
      } catch {
        return [];
      }
    })();

    const allRepos = kernel.db.listRepositories();
    const targetRepos =
      selectedSlugs.length > 0 ? allRepos.filter((r) => selectedSlugs.includes(r.slug) || selectedSlugs.includes(r.id)) : allRepos;

    const worktrees: Array<{
      repoId: string;
      repoSlug: string;
      defaultBranch: string;
      branchName: string | null;
      worktreeDir: string;
      exists: boolean;
      diff: string;
      files: string[];
    }> = [];

    if (session.mode === 'agent') {
      for (const r of targetRepos) {
        const wtDir = path.join(SESSIONS_DATA_DIR, id, r.slug);
        const exists = fs.existsSync(wtDir);
        if (exists) {
          const diff = await getWorktreeDiff(wtDir, r.default_branch);
          const files = listFilteredRepoFiles(wtDir).slice(0, 250);
          worktrees.push({
            repoId: r.id,
            repoSlug: r.slug,
            defaultBranch: r.default_branch,
            branchName: session.branch_name,
            worktreeDir: wtDir,
            exists: true,
            diff,
            files
          });
        }
      }
    }

    return NextResponse.json({
      session,
      messages,
      events,
      pendingApprovals,
      queueLength,
      worktrees
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao carregar sessão' }, { status: 500 });
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const session = kernel.db.getSession(id);
    if (!session) return NextResponse.json({ error: 'Sessão não encontrada' }, { status: 404 });
    kernel.orchestrator.stopSession(id);
    kernel.db.deleteSession(id);
    const wtRoot = path.join(SESSIONS_DATA_DIR, id);
    if (fs.existsSync(wtRoot)) {
      fs.rmSync(wtRoot, { recursive: true, force: true });
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao remover sessão' }, { status: 500 });
  }
}
