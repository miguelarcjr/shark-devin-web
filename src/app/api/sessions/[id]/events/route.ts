import { getKernel } from '@/kernel/kernel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const url = new URL(req.url);
  const afterSeq = Math.max(0, Number(url.searchParams.get('afterSeq') || 0));

  const kernel = getKernel();
  const session = kernel.db.getSession(id);
  if (!session) {
    return new Response(JSON.stringify({ error: 'Sessão não encontrada' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;

      const sendEvent = (eventType: string, data: unknown, seq?: number | null) => {
        if (closed) return;
        try {
          const payload = JSON.stringify({ seq: seq ?? null, eventType, data });
          controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
        } catch {
          cleanup();
        }
      };

      // Replay persisted events after afterSeq
      const existingEvents = kernel.db.listSessionEvents(id, afterSeq);
      for (const ev of existingEvents) {
        let parsed: unknown = {};
        try {
          parsed = JSON.parse(ev.payload_json);
        } catch {}
        sendEvent(ev.event_type, parsed, ev.seq);
      }

      // Keep subscribed across multiple turns until client aborts/closes
      const unsubscribe = kernel.orchestrator.subscribe(id, (ev) => {
        sendEvent(ev.type, ev);
      });

      const heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`: keepalive ${Date.now()}\n\n`));
        } catch {
          cleanup();
        }
      }, 15_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
      };

      req.signal.addEventListener('abort', () => {
        cleanup();
      });
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    }
  });
}
