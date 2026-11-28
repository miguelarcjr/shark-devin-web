import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { SESSIONS_DATA_DIR } from '@/kernel/paths';
import { createPullRequest, pushSharkBranch } from '@/kernel/git-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const kernel = getKernel();
    const session = kernel.db.getSession(id);
    if (!session || !session.branch_name) {
      return NextResponse.json({ error: 'Sessão ou branch não encontrada' }, { status: 404 });
    }

    const repos = kernel.db.listRepositories();
    const selectedSlugs: string[] = JSON.parse(session.selected_repos_json || '[]');
    const targetRepo = body.repo ? repos.find((r) => r.slug === body.repo || r.id === body.repo) : null;
    const candidateRepos = targetRepo
      ? [targetRepo]
      : repos.filter((r) => selectedSlugs.includes(r.slug) || fs.existsSync(path.join(SESSIONS_DATA_DIR, id, r.slug)));

    const created: Array<{ repo: string; prUrl: string }> = [];
    for (const r of candidateRepos) {
      const wtDir = path.join(SESSIONS_DATA_DIR, id, r.slug);
      if (!fs.existsSync(wtDir)) continue;
      await pushSharkBranch(wtDir, session.branch_name);
      const prUrl = await createPullRequest({
        wtDir,
        baseBranch: r.default_branch,
        headBranch: session.branch_name,
        title: String(body.title || session.title),
        body: String(body.body || `Gerado pela sessão ${id} (branch \`${session.branch_name}\` sobre \`${r.default_branch}\`).`)
      });
      created.push({ repo: r.slug, prUrl });
    }

    return NextResponse.json({ ok: true, created });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao criar Pull Request via gh CLI' }, { status: 500 });
  }
}
