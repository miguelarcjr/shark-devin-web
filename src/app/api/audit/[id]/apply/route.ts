import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const decision = body.decision === 'rejected' ? 'rejected' : 'approved';

    const kernel = getKernel();
    const proposal = kernel.selfAudit.applyProposal(id, decision);
    return NextResponse.json({ proposal });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao aplicar proposta de auditoria' }, { status: 500 });
  }
}
