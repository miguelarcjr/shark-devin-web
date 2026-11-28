import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NextResponse } from 'next/server';
import { detectDefaultBranch, isGitRepository } from '@/kernel/git-utils';
import { detectRepoLanguage } from '@/kernel/language-adapter';
import { isExistingDirectory } from '@/kernel/fs-browser';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const execFileAsync = promisify(execFile);

async function openNativeFolderDialog(initialPath?: string): Promise<string | null> {
  const validInitial = initialPath && isExistingDirectory(initialPath) ? path.resolve(initialPath) : '';

  if (process.platform === 'win32') {
    const psScript = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$dlg = New-Object System.Windows.Forms.FolderBrowserDialog
$dlg.Description = 'Selecione a pasta do repositório local'
$dlg.UseDescriptionForTitle = $true
$dlg.ShowNewFolderButton = $false
if ($env:SHARK_PICK_INITIAL_PATH -and (Test-Path $env:SHARK_PICK_INITIAL_PATH)) {
  $dlg.SelectedPath = $env:SHARK_PICK_INITIAL_PATH
}
$result = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($result -eq [System.Windows.Forms.DialogResult]::OK) {
  Write-Output $dlg.SelectedPath
}
`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', psScript],
      {
        timeout: 120_000,
        env: {
          ...process.env,
          ...(validInitial ? { SHARK_PICK_INITIAL_PATH: validInitial } : {})
        }
      }
    );
    const chosen = stdout.trim();
    return chosen || null;
  }

  if (process.platform === 'darwin') {
    const { stdout } = await execFileAsync(
      'osascript',
      ['-e', 'POSIX path of (choose folder with prompt "Selecione a pasta do repositório")'],
      { timeout: 120_000 }
    );
    const chosen = stdout.trim();
    return chosen || null;
  }

  const { stdout } = await execFileAsync(
    'zenity',
    ['--file-selection', '--directory', '--title=Selecione a pasta do repositório'],
    { timeout: 120_000 }
  );
  const chosen = stdout.trim();
  return chosen || null;
}

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const initialPath = typeof body.initialPath === 'string' ? body.initialPath.trim() : undefined;

    let selectedPath: string | null = null;
    try {
      selectedPath = await openNativeFolderDialog(initialPath);
    } catch (err: any) {
      if (err?.code === 1 && !err?.stderr) {
        return NextResponse.json({ cancelled: true, path: null });
      }
      return NextResponse.json(
        { cancelled: true, path: null, error: err?.message || 'Não foi possível abrir o seletor de pastas do sistema.' },
        { status: 500 }
      );
    }

    if (!selectedPath || !isExistingDirectory(selectedPath)) {
      return NextResponse.json({ cancelled: true, path: null });
    }

    const resolved = path.resolve(selectedPath);
    const isGit = await isGitRepository(resolved).catch(() => false);
    const detectedName = path.basename(resolved) || resolved;
    const detectedBranch = isGit ? await detectDefaultBranch(resolved).catch(() => '') : '';
    const detectedLanguage = detectRepoLanguage(resolved);

    return NextResponse.json({
      cancelled: false,
      path: resolved,
      isGit,
      detectedName,
      detectedBranch,
      detectedLanguage
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao selecionar pasta' }, { status: 500 });
  }
}
