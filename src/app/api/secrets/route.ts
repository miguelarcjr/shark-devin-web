import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const kernel = getKernel();
    const secrets = kernel.db.listSecretsMeta();
    return NextResponse.json({ secrets });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar segredos' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const kernel = getKernel();
    const scope: 'global' | 'repo' = body.scope === 'repo' ? 'repo' : 'global';
    const repoId = scope === 'repo' ? (body.repoId ? String(body.repoId) : null) : null;

    // Support bulk .env paste OR single { key, value, note }
    if (typeof body.envText === 'string' && body.envText.trim()) {
      const saved = [];
      for (const rawLine of body.envText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = line.slice(0, eqIdx).trim();
        let value = line.slice(eqIdx + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        if (key) {
          saved.push(kernel.db.upsertSecret({ scope, repo_id: repoId, key, value, note: String(body.note || '') }));
        }
      }
      return NextResponse.json({ secrets: saved }, { status: 201 });
    }

    const key = String(body.key || '').trim();
    const value = String(body.value ?? '');
    if (!key) return NextResponse.json({ error: 'Chave do segredo é obrigatória' }, { status: 400 });

    const secret = kernel.db.upsertSecret({
      scope,
      repo_id: repoId,
      key,
      value,
      note: String(body.note || '')
    });
    return NextResponse.json({ secret }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao salvar segredo' }, { status: 500 });
  }
}
