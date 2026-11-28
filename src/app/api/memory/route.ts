import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const kernel = getKernel();
    const files = kernel.db.listMemoryFiles();
    return NextResponse.json({ files });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar memória' }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const body = await req.json();
    const filePath = String(body.path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!filePath) return NextResponse.json({ error: 'Caminho do arquivo de memória é obrigatório' }, { status: 400 });
    const contentMd = String(body.contentMd ?? body.content_md ?? '');
    const repoId = body.repoId ? String(body.repoId) : null;

    const kernel = getKernel();
    const file = kernel.db.upsertMemoryFile(filePath, contentMd, repoId);
    return NextResponse.json({ file });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao salvar memória' }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const url = new URL(req.url);
    const filePath = url.searchParams.get('path');
    if (!filePath || filePath === 'MEMORY.md') {
      return NextResponse.json({ error: 'Não é possível remover MEMORY.md raiz' }, { status: 400 });
    }
    const kernel = getKernel();
    kernel.db.deleteMemoryFile(filePath);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao remover arquivo de memória' }, { status: 500 });
  }
}
