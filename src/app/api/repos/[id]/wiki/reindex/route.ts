import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const incremental = body.incremental !== false;

    const kernel = getKernel();
    const repo = kernel.db.getRepository(id);
    if (!repo) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    const result = await kernel.deepWiki.indexRepository(repo, { incremental });
    const pages = kernel.db.listWikiPages(repo.id, repo.default_branch);

    return NextResponse.json({ ok: true, result, pagesCount: pages.length });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao indexar DeepWiki' }, { status: 500 });
  }
}
