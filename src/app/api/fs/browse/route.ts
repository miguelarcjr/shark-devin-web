import path from 'node:path';
import { NextResponse } from 'next/server';
import { detectDefaultBranch, isGitRepository } from '@/kernel/git-utils';
import { detectRepoLanguage } from '@/kernel/language-adapter';
import {
  getUserHomeDir,
  isExistingDirectory,
  listAvailableDrives,
  listSubdirectories
} from '@/kernel/fs-browser';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SKIP_DIRS = new Set(['$RECYCLE.BIN', 'System Volume Information', 'node_modules', '.git']);

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const rawPath = url.searchParams.get('path')?.trim() || '';

    const defaultParent = path.dirname(process.cwd());
    const home = getUserHomeDir();
    const fallbackPath = isExistingDirectory(defaultParent)
      ? defaultParent
      : home && isExistingDirectory(home)
        ? home
        : process.cwd();
    const targetPath =
      rawPath && isExistingDirectory(path.resolve(rawPath)) ? path.resolve(rawPath) : path.resolve(fallbackPath);

    const drives = listAvailableDrives();
    const quickRaw = [
      { label: 'Projetos', path: defaultParent },
      ...(home ? [{ label: 'Home', path: home }] : [])
    ];
    const seenQuick = new Set<string>();
    const quickPaths = quickRaw.filter((item) => {
      const resolved = path.resolve(item.path);
      if (seenQuick.has(resolved) || !isExistingDirectory(resolved)) return false;
      seenQuick.add(resolved);
      item.path = resolved;
      return true;
    });

    const entries = listSubdirectories(targetPath, SKIP_DIRS);
    const rawParent = path.dirname(targetPath);
    const parentPath = rawParent && rawParent !== targetPath ? rawParent : null;

    const currentIsGit = await isGitRepository(targetPath).catch(() => false);
    const currentName = path.basename(targetPath) || targetPath;
    const detectedBranch = currentIsGit ? await detectDefaultBranch(targetPath).catch(() => '') : '';
    const detectedLanguage = detectRepoLanguage(targetPath);

    return NextResponse.json({
      currentPath: targetPath,
      parentPath,
      drives,
      quickPaths,
      currentIsGit,
      currentName,
      detectedBranch,
      detectedLanguage,
      entries
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar diretórios' }, { status: 500 });
  }
}
