import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit') || 50)));
    const kernel = getKernel();
    const sessions = kernel.db.listSessions(limit);
    return NextResponse.json({ sessions });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar sessões' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const prompt = String(body.prompt || '').trim();
    const mode: 'agent' | 'ask' = body.mode === 'ask' ? 'ask' : 'agent';
    const subMode = body.subMode && ['auto', 'qa', 'plan'].includes(body.subMode) ? body.subMode : 'auto';
    const deepMode = Boolean(body.deepMode);
    const repoIds = Array.isArray(body.repoIds) ? body.repoIds.map(String) : undefined;
    const approvedPlanSessionId = body.approvedPlanSessionId ? String(body.approvedPlanSessionId) : undefined;
    const userClarifications = body.userClarifications ? String(body.userClarifications) : undefined;

    if (!prompt && !approvedPlanSessionId) {
      return NextResponse.json({ error: 'Prompt é obrigatório' }, { status: 400 });
    }

    const kernel = getKernel();
    let effectivePrompt = prompt;
    if (!effectivePrompt && approvedPlanSessionId) {
      const parent = kernel.db.getSession(approvedPlanSessionId);
      effectivePrompt = parent?.title || 'Executar plano aprovado';
    }

    const sessionId =
      mode === 'ask'
        ? kernel.orchestrator.startAskSession({
            prompt: effectivePrompt,
            subMode,
            deepMode,
            repoIds
          })
        : kernel.orchestrator.startAgentSession({
            prompt: effectivePrompt,
            repoIds,
            approvedPlanSessionId,
            userClarifications
          });

    const session = kernel.db.getSession(sessionId);
    return NextResponse.json({ sessionId, session }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao iniciar sessão' }, { status: 500 });
  }
}
