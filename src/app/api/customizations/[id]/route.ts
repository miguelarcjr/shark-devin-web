import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const item = kernel.db.getCustomization(id);
    if (!item) return NextResponse.json({ error: 'Personalização não encontrada' }, { status: 404 });
    const versions = kernel.db.listCustomizationVersions(id);
    return NextResponse.json({ item, versions });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao carregar personalização' }, { status: 500 });
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const kernel = getKernel();
    if (id.startsWith('repo:')) {
      return NextResponse.json({ error: 'Itens vindos do repositório são somente leitura nesta interface.' }, { status: 403 });
    }
    const existing = kernel.db.getCustomization(id);
    if (!existing) return NextResponse.json({ error: 'Personalização não encontrada' }, { status: 404 });

    const updated = kernel.db.updateCustomization(id, {
      name: body.name !== undefined ? String(body.name) : undefined,
      description: body.description !== undefined ? String(body.description) : undefined,
      trigger_type: body.triggerType,
      glob_pattern: body.globPattern !== undefined ? (body.globPattern ? String(body.globPattern) : null) : undefined,
      payload: body.payload,
      enabled: body.enabled
    });
    const versions = kernel.db.listCustomizationVersions(id);
    return NextResponse.json({ item: updated, versions });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao atualizar personalização' }, { status: 500 });
  }
}

export async function DELETE(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    if (id.startsWith('repo:')) {
      return NextResponse.json({ error: 'Itens vindos do repositório são somente leitura nesta interface.' }, { status: 403 });
    }
    const kernel = getKernel();
    kernel.db.deleteCustomization(id);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao remover personalização' }, { status: 500 });
  }
}
