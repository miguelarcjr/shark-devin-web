import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { countCommitsBetween, isGitRepository, listBranches } from '@/kernel/git-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    const branch = url.searchParams.get('branch') || undefined;

    const kernel = getKernel();
    const repo = kernel.db.getRepository(id);
    if (!repo) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    const targetBranch = branch || repo.default_branch;
    const pages = kernel.db.listWikiPages(repo.id, targetBranch);
    const symbols = kernel.db.listWikiSymbols(repo.id);
    const isGit = await isGitRepository(repo.local_path);
    const branches = isGit ? await listBranches(repo.local_path) : [repo.default_branch];
    const commitsBehindWiki = isGit ? await countCommitsBetween(repo.local_path, repo.wiki_synced_sha, 'HEAD') : 0;

    return NextResponse.json({
      repo,
      branch: targetBranch,
      branches,
      commitsBehindWiki,
      pages,
      symbols
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao carregar DeepWiki' }, { status: 500 });
  }
}
