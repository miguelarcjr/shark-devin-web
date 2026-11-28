import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function gitExec(cwd: string, args: string[], timeoutMs = 60_000): Promise<string> {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024
  });
  return stdout.trim();
}

export function slugify(input: string, maxLen = 40): string {
  const cleaned = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
    .replace(/-+$/g, '');
  return cleaned || 'task';
}

export async function isGitRepository(dirPath: string): Promise<boolean> {
  if (!fs.existsSync(dirPath)) return false;
  try {
    const res = await gitExec(dirPath, ['rev-parse', '--is-inside-work-tree']);
    return res === 'true';
  } catch {
    return false;
  }
}

export async function listBranches(repoDir: string): Promise<string[]> {
  try {
    const out = await gitExec(repoDir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes/origin']);
    const set = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      const clean = line.trim().replace(/^origin\//, '');
      if (clean && clean !== 'HEAD') set.add(clean);
    }
    return Array.from(set).sort();
  } catch {
    return ['main'];
  }
}

export async function detectDefaultBranch(repoDir: string): Promise<string> {
  try {
    const sym = await gitExec(repoDir, ['symbolic-ref', 'refs/remotes/origin/HEAD']);
    if (sym) return sym.replace(/^refs\/remotes\/origin\//, '').trim();
  } catch {}
  try {
    const current = await gitExec(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current && current !== 'HEAD') return current;
  } catch {}
  const branches = await listBranches(repoDir);
  if (branches.includes('develop')) return 'develop';
  if (branches.includes('main')) return 'main';
  if (branches.includes('master')) return 'master';
  return branches[0] ?? 'main';
}

export async function getHeadSha(repoDir: string): Promise<string> {
  try {
    return await gitExec(repoDir, ['rev-parse', 'HEAD']);
  } catch {
    return 'HEAD';
  }
}

export async function countCommitsBetween(repoDir: string, fromSha: string | null | undefined, toSha = 'HEAD'): Promise<number> {
  if (!fromSha) return 0;
  try {
    const out = await gitExec(repoDir, ['rev-list', '--count', `${fromSha}..${toSha}`]);
    return Number(out) || 0;
  } catch {
    return 0;
  }
}

export async function getDiffFilesBetween(repoDir: string, fromSha: string, toSha = 'HEAD'): Promise<string[]> {
  try {
    const out = await gitExec(repoDir, ['diff', '--name-only', `${fromSha}..${toSha}`]);
    return out
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\\/g, '/'))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function cloneGitRepo(gitUrl: string, targetDir: string, preferredBranch?: string): Promise<{ defaultBranch: string }> {
  fs.mkdirSync(path.dirname(targetDir), { recursive: true });
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  const args = ['clone'];
  if (preferredBranch?.trim()) {
    args.push('--branch', preferredBranch.trim());
  }
  args.push(gitUrl, targetDir);
  await execFileAsync('git', args, { timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  const defaultBranch = preferredBranch?.trim() || (await detectDefaultBranch(targetDir));
  return { defaultBranch };
}

export function buildSharkBranchName(taskText: string, sessionId: string): string {
  const shortId = sessionId.slice(-4).toLowerCase().replace(/[^a-z0-9]/g, 'x');
  return `shark/${slugify(taskText, 36)}-${shortId}`;
}

export async function createSharkWorktree(opts: {
  baseRepoDir: string;
  worktreeDir: string;
  baseBranch: string;
  branchName: string;
}): Promise<{ branchName: string; baseRef: string }> {
  if (!opts.branchName.startsWith('shark/')) {
    throw new Error(`L1 Git Invariant violation: branch must start with "shark/", got "${opts.branchName}"`);
  }
  if (['main', 'master', 'develop'].includes(opts.branchName)) {
    throw new Error(`L1 Git Invariant violation: refusing to check out protected branch "${opts.branchName}"`);
  }

  fs.mkdirSync(path.dirname(opts.worktreeDir), { recursive: true });
  await gitExec(opts.baseRepoDir, ['worktree', 'prune']).catch(() => '');

  // Resolve baseRef cleanly (local branch, origin/<baseBranch>, or HEAD fallback)
  let baseRef = opts.baseBranch || 'HEAD';
  try {
    await gitExec(opts.baseRepoDir, ['rev-parse', '--verify', baseRef]);
  } catch {
    try {
      await gitExec(opts.baseRepoDir, ['rev-parse', '--verify', `origin/${opts.baseBranch}`]);
      baseRef = `origin/${opts.baseBranch}`;
    } catch {
      baseRef = 'HEAD';
    }
  }

  // Delete stale branch with exact same name if left over
  await gitExec(opts.baseRepoDir, ['branch', '-D', opts.branchName]).catch(() => '');
  await gitExec(opts.baseRepoDir, ['worktree', 'add', opts.worktreeDir, '-b', opts.branchName, baseRef]);
  return { branchName: opts.branchName, baseRef };
}

export async function ensureSharkWorktree(opts: {
  baseRepoDir: string;
  worktreeDir: string;
  baseBranch: string;
  branchName: string;
}): Promise<{ branchName: string; baseRef: string; reused: boolean }> {
  if (!opts.branchName.startsWith('shark/')) {
    throw new Error(`L1 Git Invariant violation: branch must start with "shark/", got "${opts.branchName}"`);
  }
  if (fs.existsSync(opts.worktreeDir) && (await isGitRepository(opts.worktreeDir))) {
    let baseRef = opts.baseBranch || 'HEAD';
    try {
      await gitExec(opts.baseRepoDir, ['rev-parse', '--verify', baseRef]);
    } catch {
      try {
        await gitExec(opts.baseRepoDir, ['rev-parse', '--verify', `origin/${opts.baseBranch}`]);
        baseRef = `origin/${opts.baseBranch}`;
      } catch {
        baseRef = 'HEAD';
      }
    }
    return { branchName: opts.branchName, baseRef, reused: true };
  }
  const res = await createSharkWorktree(opts);
  return { ...res, reused: false };
}

const IDE_NOISE_PATHS = ['.project', '.classpath', '.settings', '.shark-build', '.shark/processes'];

export async function stageNonIdeChangesAndCommit(
  wtDir: string,
  commitMessage: string,
  explicitlyModified: Set<string>
): Promise<{ committed: boolean; commitSha: string | null }> {
  const { stdout: statusOut } = await execFileAsync('git', ['status', '--porcelain'], {
    cwd: wtDir,
    timeout: 30_000,
    maxBuffer: 8 * 1024 * 1024
  });
  if (!statusOut.trim()) return { committed: false, commitSha: null };

  // Restore IDE metadata noise that Eclipse jdtls may mutate unless explicitly edited by the agent
  for (const rawLine of statusOut.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (line.length < 4) continue;
    const statusCode = line.slice(0, 2);
    const rel = line
      .slice(3)
      .trim()
      .replace(/^"|"$/g, '')
      .replace(/\\/g, '/')
      .replace(/\/+$/, '');
    const isIdeNoise = IDE_NOISE_PATHS.some((p) => rel === p || rel.startsWith(`${p}/`));
    if (isIdeNoise && !explicitlyModified.has(rel)) {
      await gitExec(wtDir, ['checkout', '--', rel]).catch(() => '');
      if (statusCode === '??') {
        fs.rmSync(path.join(wtDir, rel), { recursive: true, force: true });
      }
    }
  }

  const remaining = await gitExec(wtDir, ['status', '--porcelain']);
  if (!remaining) return { committed: false, commitSha: null };

  await gitExec(wtDir, ['add', '-A']);
  await gitExec(wtDir, ['commit', '-m', commitMessage]);
  const commitSha = await gitExec(wtDir, ['rev-parse', '--short', 'HEAD']);
  return { committed: true, commitSha };
}

export async function getWorktreeDiff(wtDir: string, baseRef: string): Promise<string> {
  return gitExec(wtDir, ['diff', `${baseRef}..HEAD`]).catch(() => '');
}

export async function pushSharkBranch(wtDir: string, branchName: string): Promise<string> {
  if (!branchName.startsWith('shark/')) {
    throw new Error(`L1 Git Invariant: refusing to push non-shark branch "${branchName}"`);
  }
  return gitExec(wtDir, ['push', '-u', 'origin', branchName], 120_000);
}

export async function createPullRequest(opts: {
  wtDir: string;
  baseBranch: string;
  headBranch: string;
  title: string;
  body: string;
}): Promise<string> {
  if (!opts.headBranch.startsWith('shark/')) {
    throw new Error(`L1 Git Invariant: PR head must be a shark/* branch`);
  }
  const { stdout } = await execFileAsync(
    'gh',
    ['pr', 'create', '--base', opts.baseBranch, '--head', opts.headBranch, '--title', opts.title, '--body', opts.body],
    { cwd: opts.wtDir, timeout: 60_000 }
  );
  return stdout.trim();
}
