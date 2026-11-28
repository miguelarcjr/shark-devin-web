import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const content = String(body.content || '').trim();
    if (!content) {
      return NextResponse.json({ error: 'Mensagem não pode ser vazia' }, { status: 400 });
    }
    const subMode =
      body.subMode && ['auto', 'qa', 'plan'].includes(body.subMode)
        ? (body.subMode as 'auto' | 'qa' | 'plan')
        : undefined;
    const deepMode = body.deepMode !== undefined ? Boolean(body.deepMode) : undefined;

    const kernel = getKernel();
    const res = kernel.orchestrator.sendMessage(id, { content, subMode, deepMode });
    return NextResponse.json({ ok: true, ...res }, { status: 201 });
  } catch (err: any) {
    const msg = err?.message || 'Erro ao enviar mensagem na sessão';
    const status = msg.includes('not found') ? 404 : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
