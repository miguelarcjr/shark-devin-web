import fs from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getKernel } from '@/kernel/kernel';
import { REPOS_DATA_DIR } from '@/kernel/paths';
import { cloneGitRepo, countCommitsBetween, detectDefaultBranch, isGitRepository, listBranches, slugify } from '@/kernel/git-utils';
import { detectRepoLanguage } from '@/kernel/language-adapter';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const kernel = getKernel();
    const repos = kernel.db.listRepositories();
    const enriched = await Promise.all(
      repos.map(async (r) => {
        const isGit = await isGitRepository(r.local_path);
        const commitsBehindWiki = isGit ? await countCommitsBetween(r.local_path, r.wiki_synced_sha, 'HEAD') : 0;
        const pagesCount = kernel.db.listWikiPages(r.id, r.default_branch).length;
        return {
          ...r,
          isGit,
          commitsBehindWiki,
          pagesCount
        };
      })
    );
    return NextResponse.json({ repos: enriched });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao listar repositórios' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const kernel = getKernel();
    const sourceType: 'local' | 'clone' = body.sourceType === 'clone' ? 'clone' : 'local';
    const rawName = String(body.name || '').trim();
    const gitUrl = body.gitUrl ? String(body.gitUrl).trim() : null;
    const preferredBranch = body.defaultBranch ? String(body.defaultBranch).trim() : '';

    let localPath = body.localPath ? path.resolve(String(body.localPath).trim()) : '';
    let detectedName = rawName;
    let defaultBranch = preferredBranch || 'main';

    if (sourceType === 'clone') {
      if (!gitUrl) {
        return NextResponse.json({ error: 'gitUrl é obrigatório para clonar.' }, { status: 400 });
      }
      if (!detectedName) {
        const last = gitUrl.split('/').pop() || 'repo';
        detectedName = last.replace(/\.git$/i, '') || 'repo';
      }
      const slugBase = slugify(detectedName, 40);
      localPath = path.join(REPOS_DATA_DIR, slugBase);
      const cloned = await cloneGitRepo(gitUrl, localPath, preferredBranch || undefined);
      defaultBranch = preferredBranch || cloned.defaultBranch;
    } else {
      if (!localPath || !fs.existsSync(localPath)) {
        return NextResponse.json({ error: `Pasta local não encontrada: ${localPath || '(vazia)'}` }, { status: 400 });
      }
      if (!detectedName) {
        detectedName = path.basename(localPath) || 'repo';
      }
      if (!preferredBranch && (await isGitRepository(localPath))) {
        defaultBranch = await detectDefaultBranch(localPath);
      }
    }

    const baseSlug = slugify(detectedName, 40);
    let slug = baseSlug;
    let counter = 2;
    while (kernel.db.getRepository(slug)) {
      slug = `${baseSlug}-${counter++}`;
    }

    const language = body.language && ['typescript', 'java', 'go', 'python', 'generic'].includes(body.language)
      ? body.language
      : detectRepoLanguage(localPath);

    const repo = kernel.db.createRepository({
      name: detectedName,
      slug,
      source_type: sourceType,
      local_path: localPath,
      git_url: gitUrl,
      default_branch: defaultBranch,
      language,
      blueprint_yaml: typeof body.blueprintYaml === 'string' ? body.blueprintYaml : '',
      browser_check_enabled: Boolean(body.browserCheckEnabled),
      browser_check_url: body.browserCheckUrl ? String(body.browserCheckUrl) : null,
      browser_start_cmd: body.browserStartCmd ? String(body.browserStartCmd) : null
    });

    const branches = (await isGitRepository(localPath)) ? await listBranches(localPath) : [defaultBranch];

    let wikiResult: unknown = null;
    if (body.autoIndex !== false) {
      wikiResult = await kernel.deepWiki.indexRepository(repo, { incremental: false }).catch((e) => ({
        error: e?.message || String(e)
      }));
    }

    return NextResponse.json({ repo: kernel.db.getRepository(repo.id) ?? repo, branches, wikiResult }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Erro ao cadastrar repositório' }, { status: 500 });
  }
}
