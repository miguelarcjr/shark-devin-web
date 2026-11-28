import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { countCommitsBetween, isGitRepository, listBranches } from '@/kernel/git-utils';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const repo = kernel.db.getRepository(id);
    if (!repo) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    const isGit = await isGitRepository(repo.local_path);
    const branches = isGit ? await listBranches(repo.local_path) : [repo.default_branch];
    const commitsBehindWiki = isGit ? await countCommitsBetween(repo.local_path, repo.wiki_synced_sha, 'HEAD') : 0;

    return NextResponse.json({ repo, isGit, branches, commitsBehindWiki });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao carregar repositório' }, { status: 500 });
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const kernel = getKernel();
    const existing = kernel.db.getRepository(id);
    if (!existing) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    const patch: Record<string, unknown> = {};
    if (body.name !== undefined) patch.name = String(body.name);
    if (body.defaultBranch !== undefined) patch.default_branch = String(body.defaultBranch);
    if (body.default_branch !== undefined) patch.default_branch = String(body.default_branch);
    if (body.language !== undefined) patch.language = body.language;
    if (body.includedInEnv !== undefined) patch.included_in_env = body.includedInEnv ? 1 : 0;
    if (body.included_in_env !== undefined) patch.included_in_env = body.included_in_env ? 1 : 0;
    if (body.sortOrder !== undefined) patch.sort_order = Number(body.sortOrder);
    if (body.sort_order !== undefined) patch.sort_order = Number(body.sort_order);
    if (body.blueprintYaml !== undefined) patch.blueprint_yaml = String(body.blueprintYaml);
    if (body.blueprint_yaml !== undefined) patch.blueprint_yaml = String(body.blueprint_yaml);
    if (body.browserCheckEnabled !== undefined) patch.browser_check_enabled = body.browserCheckEnabled ? 1 : 0;
    if (body.browser_check_enabled !== undefined) patch.browser_check_enabled = body.browser_check_enabled ? 1 : 0;
    if (body.browserCheckUrl !== undefined) patch.browser_check_url = body.browserCheckUrl ? String(body.browserCheckUrl) : null;
    if (body.browser_check_url !== undefined) patch.browser_check_url = body.browser_check_url ? String(body.browser_check_url) : null;
    if (body.browserStartCmd !== undefined) patch.browser_start_cmd = body.browserStartCmd ? String(body.browserStartCmd) : null;
    if (body.browser_start_cmd !== undefined) patch.browser_start_cmd = body.browser_start_cmd ? String(body.browser_start_cmd) : null;

    const updated = kernel.db.updateRepository(existing.id, patch as any);
    return NextResponse.json({ repo: updated });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao atualizar repositório' }, { status: 500 });
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const existing = kernel.db.getRepository(id);
    if (!existing) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });
    kernel.db.deleteRepository(existing.id);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao remover repositório' }, { status: 500 });
  }
}
