import fs from 'node:fs';
import path from 'node:path';
import type { CustomizationRecord, PlatformDB, RepositoryRecord } from './db';

export interface ResolvedCustomizationItem {
  id: string;
  kind: 'skill' | 'mcp' | 'hook' | 'rule';
  scope: 'global' | 'repo';
  repoId: string | null;
  name: string;
  description: string;
  triggerType: 'always' | 'glob' | 'auto' | 'manual';
  globPattern: string | null;
  payload: Record<string, any>;
  enabled: boolean;
  source: 'platform_db' | 'repository';
  sourcePath?: string;
  readOnly: boolean;
}

export interface ResolvedSessionPolicy {
  rulesAlways: ResolvedCustomizationItem[];
  rulesGlob: ResolvedCustomizationItem[];
  skills: ResolvedCustomizationItem[];
  mcps: ResolvedCustomizationItem[];
  hooks: ResolvedCustomizationItem[];
  repoHarnessRules: string[];
  memoryIndexMd: string;
  repoMemories: Record<string, string>;
}

function simpleGlobMatch(globPattern: string, relPath: string): boolean {
  const cleanGlob = globPattern.replace(/\\/g, '/').trim();
  const cleanPath = relPath.replace(/\\/g, '/').trim();
  if (!cleanGlob || cleanGlob === '*' || cleanGlob === '**/*') return true;
  const escaped = cleanGlob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '___DOUBLE_STAR___')
    .replace(/\*/g, '[^/]*')
    .replace(/___DOUBLE_STAR___/g, '.*')
    .replace(/\?/g, '.');
  try {
    return new RegExp(`^${escaped}$`, 'i').test(cleanPath);
  } catch {
    return cleanPath.includes(cleanGlob.replace(/\*/g, ''));
  }
}

function readRepoReadOnlyCustomizations(repo: RepositoryRecord): {
  items: ResolvedCustomizationItem[];
  harnessRules: string[];
} {
  const items: ResolvedCustomizationItem[] = [];
  const harnessRules: string[] = [];
  const root = repo.local_path;
  if (!fs.existsSync(root)) return { items, harnessRules };

  const addRuleFile = (rel: string, title: string, content: string) => {
    items.push({
      id: `repo:${repo.id}:rule:${rel}`,
      kind: 'rule',
      scope: 'repo',
      repoId: repo.id,
      name: title,
      description: `Do repositório (${rel})`,
      triggerType: 'always',
      globPattern: null,
      payload: { content },
      enabled: true,
      source: 'repository',
      sourcePath: rel,
      readOnly: true
    });
  };

  for (const docFile of ['AGENTS.md', 'CLAUDE.md', '.shark/AGENTS.md']) {
    const full = path.join(root, docFile);
    if (fs.existsSync(full)) {
      addRuleFile(docFile, `${repo.slug}/${docFile}`, fs.readFileSync(full, 'utf-8').slice(0, 6000));
    }
  }

  const harnessPath = path.join(root, '.shark', 'harness.json');
  if (fs.existsSync(harnessPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(harnessPath, 'utf-8'));
      if (Array.isArray(parsed.rules)) {
        for (const r of parsed.rules) {
          if (typeof r === 'string' && r.trim()) harnessRules.push(r.trim());
        }
      }
    } catch {}
  }

  // .shark/rules/*.md
  const sharkRulesDir = path.join(root, '.shark', 'rules');
  if (fs.existsSync(sharkRulesDir)) {
    for (const file of fs.readdirSync(sharkRulesDir)) {
      if (file.endsWith('.md')) {
        const content = fs.readFileSync(path.join(sharkRulesDir, file), 'utf-8');
        addRuleFile(`.shark/rules/${file}`, file.replace(/\.md$/, ''), content.slice(0, 4000));
      }
    }
  }

  // .claude/skills/*/SKILL.md, .shark/skills/*/SKILL.md, or flat .shark/skills/*.md
  for (const skillsBase of ['.shark/skills', '.claude/skills']) {
    const dir = path.join(root, skillsBase);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const skillMd = path.join(dir, entry.name, 'SKILL.md');
        if (fs.existsSync(skillMd)) {
          const content = fs.readFileSync(skillMd, 'utf-8');
          items.push({
            id: `repo:${repo.id}:skill:${skillsBase}/${entry.name}`,
            kind: 'skill',
            scope: 'repo',
            repoId: repo.id,
            name: entry.name,
            description: `Do repositório (${skillsBase}/${entry.name}/SKILL.md)`,
            triggerType: 'auto',
            globPattern: null,
            payload: { instructions: content.slice(0, 6000), autoUse: true },
            enabled: true,
            source: 'repository',
            sourcePath: `${skillsBase}/${entry.name}/SKILL.md`,
            readOnly: true
          });
        }
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        const skillName = entry.name.replace(/\.md$/, '');
        const content = fs.readFileSync(path.join(dir, entry.name), 'utf-8');
        items.push({
          id: `repo:${repo.id}:skill:${skillsBase}/${entry.name}`,
          kind: 'skill',
          scope: 'repo',
          repoId: repo.id,
          name: skillName,
          description: `Do repositório (${skillsBase}/${entry.name})`,
          triggerType: 'auto',
          globPattern: null,
          payload: { instructions: content.slice(0, 6000), autoUse: true },
          enabled: true,
          source: 'repository',
          sourcePath: `${skillsBase}/${entry.name}`,
          readOnly: true
        });
      }
    }
  }

  // .claude/settings.json hooks (read-only)
  const claudeSettings = path.join(root, '.claude', 'settings.json');
  if (fs.existsSync(claudeSettings)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(claudeSettings, 'utf-8'));
      if (parsed.hooks) {
        items.push({
          id: `repo:${repo.id}:hook:.claude/settings.json`,
          kind: 'hook',
          scope: 'repo',
          repoId: repo.id,
          name: 'hooks (.claude/settings.json)',
          description: 'Do repositório (.claude/settings.json)',
          triggerType: 'always',
          globPattern: null,
          payload: { hooksJson: JSON.stringify(parsed.hooks, null, 2) },
          enabled: true,
          source: 'repository',
          sourcePath: '.claude/settings.json',
          readOnly: true
        });
      }
    } catch {}
  }

  return { items, harnessRules };
}

function mapDbRecord(rec: CustomizationRecord): ResolvedCustomizationItem {
  let payload: Record<string, any> = {};
  try {
    payload = JSON.parse(rec.payload_json);
  } catch {}
  return {
    id: rec.id,
    kind: rec.kind,
    scope: rec.scope,
    repoId: rec.repo_id,
    name: rec.name,
    description: rec.description,
    triggerType: rec.trigger_type,
    globPattern: rec.glob_pattern,
    payload,
    enabled: rec.enabled === 1,
    source: 'platform_db',
    readOnly: false
  };
}

export class PolicyResolver {
  constructor(private readonly db: PlatformDB) {}

  listMergedCustomizations(filter?: { kind?: string; scope?: 'global' | 'repo'; repoId?: string }): ResolvedCustomizationItem[] {
    const dbItems = this.db.listCustomizations(filter).map(mapDbRecord);
    const repoItems: ResolvedCustomizationItem[] = [];

    if (filter?.scope !== 'global') {
      const targetRepos = filter?.repoId
        ? [this.db.getRepository(filter.repoId)].filter((r): r is RepositoryRecord => r !== null)
        : this.db.listRepositories();
      for (const repo of targetRepos) {
        const { items } = readRepoReadOnlyCustomizations(repo);
        for (const item of items) {
          if (!filter?.kind || item.kind === filter.kind) {
            repoItems.push(item);
          }
        }
      }
    }

    return [...dbItems, ...repoItems];
  }

  resolveForRepo(repo: RepositoryRecord, targetFiles: string[] = []): ResolvedSessionPolicy {
    const globalItems = this.db.listCustomizations({ scope: 'global' }).map(mapDbRecord).filter((i) => i.enabled);
    const repoDbItems = this.db
      .listCustomizations({ scope: 'repo', repoId: repo.id })
      .map(mapDbRecord)
      .filter((i) => i.enabled);
    const { items: diskItems, harnessRules } = readRepoReadOnlyCustomizations(repo);

    // Order: Global -> Repo DB -> Repo Disk (so downstream blocks are most specific)
    const all = [...globalItems, ...repoDbItems, ...diskItems];
    const rulesAlways = all.filter((i) => i.kind === 'rule' && i.triggerType !== 'glob');
    const rulesGlob = all.filter(
      (i) =>
        i.kind === 'rule' &&
        i.triggerType === 'glob' &&
        i.globPattern &&
        (targetFiles.length === 0 || targetFiles.some((f) => simpleGlobMatch(i.globPattern!, f)))
    );

    const skills = all.filter((i) => i.kind === 'skill');
    const mcps = all.filter((i) => i.kind === 'mcp');
    const hooks = all.filter((i) => i.kind === 'hook');

    const memIndex = this.db.getMemoryFile('MEMORY.md')?.content_md ?? '';
    const repoMem = this.db.getMemoryFile(`repos/${repo.slug}.md`)?.content_md ?? '';

    return {
      rulesAlways,
      rulesGlob,
      skills,
      mcps,
      hooks,
      repoHarnessRules: harnessRules,
      memoryIndexMd: memIndex,
      repoMemories: repoMem ? { [repo.slug]: repoMem } : {}
    };
  }
}
