import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const kernel = getKernel();
    const proposals = kernel.db.listAuditProposals();
    return NextResponse.json({ proposals });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar propostas de Self-Audit' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const sessionId = String(body.sessionId || '').trim();
    if (!sessionId) return NextResponse.json({ error: 'sessionId é obrigatório' }, { status: 400 });

    const kernel = getKernel();
    const res = await kernel.selfAudit.runAudit(sessionId);
    return NextResponse.json(res, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao executar Self-Audit' }, { status: 500 });
  }
}
