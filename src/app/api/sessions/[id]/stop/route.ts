import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const kernel = getKernel();
    const stopped = kernel.orchestrator.stopSession(id);
    return NextResponse.json({ ok: true, stopped });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao interromper sessão' }, { status: 500 });
  }
}
