import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const kind = url.searchParams.get('kind') || undefined;
    const scopeParam = url.searchParams.get('scope');
    const scope = scopeParam === 'global' || scopeParam === 'repo' ? scopeParam : undefined;
    const repoId = url.searchParams.get('repoId') || undefined;

    const kernel = getKernel();
    const items = kernel.policyResolver.listMergedCustomizations({ kind, scope, repoId });
    return NextResponse.json({ items });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar personalizações' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const kind = body.kind;
    if (!['skill', 'mcp', 'hook', 'rule'].includes(kind)) {
      return NextResponse.json({ error: 'kind inválido (skill|mcp|hook|rule)' }, { status: 400 });
    }
    const scope: 'global' | 'repo' = body.scope === 'repo' ? 'repo' : 'global';
    const name = String(body.name || '').trim();
    if (!name) {
      return NextResponse.json({ error: 'Nome é obrigatório' }, { status: 400 });
    }

    const kernel = getKernel();
    const item = kernel.db.createCustomization({
      kind,
      scope,
      repo_id: scope === 'repo' ? (body.repoId ? String(body.repoId) : null) : null,
      name,
      description: String(body.description || ''),
      trigger_type: ['always', 'glob', 'auto', 'manual'].includes(body.triggerType) ? body.triggerType : 'always',
      glob_pattern: body.globPattern ? String(body.globPattern) : null,
      payload: body.payload ?? {},
      enabled: body.enabled !== false
    });
    return NextResponse.json({ item }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao criar personalização' }, { status: 500 });
  }
}
