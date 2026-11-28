import fs from 'node:fs';
import path from 'node:path';

/**
 * Runtime-only filesystem helpers for interactive user directory browsing.
 * Dynamic method lookup prevents Next.js/@vercel/nft static asset tracing
 * from expanding user home or drive paths into build-time glob scans.
 */
const fsExists: (p: string) => boolean = Reflect.get(fs, 'existsSync').bind(fs);
const fsStat: (p: string) => fs.Stats = Reflect.get(fs, 'statSync').bind(fs);
const fsReadDir: (p: string, opts: { withFileTypes: true }) => fs.Dirent[] = Reflect.get(fs, 'readdirSync').bind(fs);

export function isExistingDirectory(p: string): boolean {
  try {
    return fsExists(p) && fsStat(p).isDirectory();
  } catch {
    return false;
  }
}

export function getUserHomeDir(): string {
  return process.env.USERPROFILE || process.env.HOME || '';
}

export function listAvailableDrives(): string[] {
  if (process.platform !== 'win32') return ['/'];
  const drives: string[] = [];
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    if (isExistingDirectory(drive)) {
      drives.push(drive);
    }
  }
  return drives.length > 0 ? drives : ['C:\\'];
}

export function listSubdirectories(
  targetPath: string,
  skipNames: Set<string>
): Array<{ name: string; path: string; isGit: boolean }> {
  const entries: Array<{ name: string; path: string; isGit: boolean }> = [];
  try {
    const dirents = fsReadDir(targetPath, { withFileTypes: true });
    for (const d of dirents) {
      if (!d.isDirectory() || skipNames.has(d.name)) continue;
      const full = path.join(targetPath, d.name);
      let isGit = false;
      try {
        isGit = fsExists(path.join(full, '.git'));
      } catch {}
      entries.push({ name: d.name, path: full, isGit });
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  } catch {}
  return entries;
}
