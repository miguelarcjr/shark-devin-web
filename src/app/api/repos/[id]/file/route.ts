import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { SESSIONS_DATA_DIR } from '@/kernel/paths';
import { listFilteredRepoFiles } from '@/kernel/language-adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const url = new URL(req.url);
    const relPath = url.searchParams.get('path');
    const sessionId = url.searchParams.get('sessionId');
    const startLine = Number(url.searchParams.get('startLine') || 0);
    const endLine = Number(url.searchParams.get('endLine') || 0);

    const kernel = getKernel();
    const repo = kernel.db.getRepository(id);
    if (!repo) return NextResponse.json({ error: 'Repositório não encontrado' }, { status: 404 });

    let baseRoot = repo.local_path;
    if (sessionId) {
      const wtCandidate = path.join(SESSIONS_DATA_DIR, sessionId, repo.slug);
      if (fs.existsSync(wtCandidate)) {
        baseRoot = wtCandidate;
      }
    }

    if (!relPath) {
      const files = listFilteredRepoFiles(baseRoot).slice(0, 400);
      return NextResponse.json({ repo: repo.slug, root: baseRoot, files });
    }

    const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const stripped = clean.startsWith(`${repo.slug}/`) ? clean.slice(repo.slug.length + 1) : clean;
    const resolved = path.resolve(baseRoot, stripped);
    const relCheck = path.relative(path.resolve(baseRoot), resolved);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      return NextResponse.json({ error: 'Path traversal bloqueado' }, { status: 403 });
    }
    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      return NextResponse.json({ error: `Arquivo não encontrado: ${stripped}` }, { status: 404 });
    }

    const raw = fs.readFileSync(resolved, 'utf-8');
    const allLines = raw.split(/\r?\n/);
    const effectiveStart = startLine > 0 ? Math.max(1, startLine) : 1;
    const effectiveEnd = endLine > 0 ? Math.min(allLines.length, endLine) : allLines.length;

    return NextResponse.json({
      repo: repo.slug,
      path: stripped,
      totalLines: allLines.length,
      startLine: effectiveStart,
      endLine: effectiveEnd,
      content: allLines.slice(effectiveStart - 1, effectiveEnd).join('\n'),
      fullContent: raw
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao ler arquivo' }, { status: 500 });
  }
}
