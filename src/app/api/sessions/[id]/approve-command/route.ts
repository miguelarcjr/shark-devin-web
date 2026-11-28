import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const approvalId = String(body.approvalId || '');
    const approved = Boolean(body.approved);

    const kernel = getKernel();
    const session = kernel.db.getSession(id);
    if (!session) return NextResponse.json({ error: 'Sessão não encontrada' }, { status: 404 });

    const ok = kernel.terminalRunner.resolveApproval(approvalId, approved);
    if (!ok) {
      return NextResponse.json({ error: 'Solicitação de aprovação expirada ou não encontrada' }, { status: 404 });
    }
    return NextResponse.json({ ok: true, approvalId, approved });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao aprovar comando' }, { status: 500 });
  }
}
