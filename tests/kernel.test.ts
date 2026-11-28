import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PlatformDB } from '../src/kernel/db';
import { PolicyResolver } from '../src/kernel/policy-resolver';
import { classifyTerminalCommand } from '../src/kernel/terminal-guard';
import {
  buildSharkBranchName,
  createSharkWorktree,
  detectDefaultBranch,
  ensureSharkWorktree,
  getWorktreeDiff,
  gitExec,
  stageNonIdeChangesAndCommit
} from '../src/kernel/git-utils';
import {
  applySearchReplace,
  detectRepoLanguage,
  extractRepoSymbols,
  validateCitationsInText
} from '../src/kernel/language-adapter';

const execFileAsync = promisify(execFile);

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('PlatformDB: schema, customization_versions, memory & AES-256-GCM secrets', () => {
  const dir = makeTempDir('shark-db-test-');
  const dbPath = path.join(dir, 'platform.db');
  const keyPath = path.join(dir, '.secret.key');

  let db: PlatformDB | undefined;
  try {
    db = new PlatformDB(dbPath, keyPath);

    // Default MEMORY.md seeded
    const rootMem = db.getMemoryFile('MEMORY.md');
    assert.ok(rootMem && rootMem.content_md.includes('# Memory'));

    // Repo + Customizations + version tracking
    const repo = db.createRepository({
      name: 'billing-service',
      slug: 'billing-service',
      source_type: 'local',
      local_path: dir,
      default_branch: 'develop',
      language: 'java'
    });
    assert.equal(repo.default_branch, 'develop');

    const cust = db.createCustomization({
      kind: 'hook',
      scope: 'repo',
      repo_id: repo.id,
      name: 'pre-stop-check',
      description: 'Verifica mvn test no stop',
      trigger_type: 'always',
      payload: { hooksJson: '{"Stop":[{"command":"mvn test"}]}' }
    });
    assert.equal(cust.version, 1);

    const updated = db.updateCustomization(cust.id, {
      payload: { hooksJson: '{"Stop":[{"command":"mvn verify"}]}' }
    });
    assert.equal(updated?.version, 2);
    const versions = db.listCustomizationVersions(cust.id);
    assert.equal(versions.length, 2);
    assert.equal(versions[0].version, 2);

    // AES-256-GCM secrets: masked in metadata, decrypted in getDecryptedSecretEnv
    const meta = db.upsertSecret({
      scope: 'repo',
      repo_id: repo.id,
      key: 'STRIPE_API_KEY',
      value: 'sk_test_super_secret_12345',
      note: 'Chave de teste'
    });
    assert.equal(meta.maskedValue, '••••••••');
    assert.equal((meta as any).value, undefined);

    const metas = db.listSecretsMeta();
    assert.equal(metas.length, 1);
    assert.equal(metas[0].key, 'STRIPE_API_KEY');
    assert.equal(metas[0].maskedValue, '••••••••');

    const env = db.getDecryptedSecretEnv(repo.id);
    assert.equal(env.STRIPE_API_KEY, 'sk_test_super_secret_12345');

    // Other repo cannot read repo-scoped secret
    const otherEnv = db.getDecryptedSecretEnv('other-repo-id');
    assert.equal(otherEnv.STRIPE_API_KEY, undefined);
  } finally {
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TerminalGuard L1: allow safe/blueprint commands, block dangerous/protected, require_approval otherwise', () => {
  const wtRoot = path.resolve(os.tmpdir(), 'shark-wt-guard-demo');

  assert.equal(
    classifyTerminalCommand({
      command: 'npm test',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'allow'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'mvn test-compile',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'allow'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'python scripts/seed_db.py',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop'],
      blueprintCommands: ['python scripts/seed_db.py']
    }).decision,
    'allow'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'git push --force origin shark/fix',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'block'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'git checkout develop',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'block'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'cat ../../etc/passwd',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'block'
  );

  assert.equal(
    classifyTerminalCommand({
      command: 'curl -s https://api.example.com/health',
      cwd: wtRoot,
      worktreeRoot: wtRoot,
      protectedBranches: ['develop']
    }).decision,
    'require_approval'
  );
});

test('PolicyResolver: merges PlatformDB + read-only repo files (.shark/, AGENTS.md) and glob matching', () => {
  const dir = makeTempDir('shark-policy-test-');
  const repoDir = path.join(dir, 'repo-java');
  fs.mkdirSync(path.join(repoDir, '.shark', 'rules'), { recursive: true });
  fs.mkdirSync(path.join(repoDir, '.shark', 'skills'), { recursive: true });

  fs.writeFileSync(path.join(repoDir, 'AGENTS.md'), '# Repo Agents\nUse strict immutable DTOs.', 'utf-8');
  fs.writeFileSync(
    path.join(repoDir, '.shark', 'harness.json'),
    JSON.stringify({ rules: ['Always preserve Java 17 compatibility'] }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(repoDir, '.shark', 'rules', 'controllers.md'),
    'Controllers must validate DTO input.',
    'utf-8'
  );
  fs.writeFileSync(
    path.join(repoDir, '.shark', 'skills', 'spring-review.md'),
    '# Spring Review\nCheck transactional boundaries.',
    'utf-8'
  );

  let db: PlatformDB | undefined;
  try {
    db = new PlatformDB(path.join(dir, 'platform.db'), path.join(dir, '.secret.key'));
    const repo = db.createRepository({
      name: 'repo-java',
      slug: 'repo-java',
      source_type: 'local',
      local_path: repoDir,
      default_branch: 'main',
      language: 'java'
    });

    db.createCustomization({
      kind: 'rule',
      scope: 'global',
      name: 'global-clean-diff',
      trigger_type: 'always',
      payload: { content: 'Keep diffs minimal and focused.' }
    });
    db.createCustomization({
      kind: 'rule',
      scope: 'repo',
      repo_id: repo.id,
      name: 'java-test-glob',
      trigger_type: 'glob',
      glob_pattern: 'src/**/*.java',
      payload: { content: 'Run JUnit after Java edits.' }
    });

    const resolver = new PolicyResolver(db);
    const merged = resolver.listMergedCustomizations({ repoId: repo.id });
    const repoReadOnly = merged.filter((m) => m.readOnly);
    assert.ok(repoReadOnly.length >= 3, 'Expected AGENTS.md + .shark/rules + .shark/skills');

    const resolvedJava = resolver.resolveForRepo(repo, ['src/main/java/App.java']);
    assert.ok(resolvedJava.rulesAlways.some((r) => r.name === 'global-clean-diff'));
    assert.ok(resolvedJava.rulesGlob.some((r) => r.name === 'java-test-glob'));
    assert.ok(resolvedJava.repoHarnessRules.includes('Always preserve Java 17 compatibility'));

    const resolvedDocs = resolver.resolveForRepo(repo, ['README.md']);
    assert.equal(resolvedDocs.rulesGlob.some((r) => r.name === 'java-test-glob'), false);
  } finally {
    db?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Git Invariant L1: worktree shark/<slug> keeps develop clean and strips IDE metadata noise', async () => {
  const dir = makeTempDir('shark-git-test-');
  const baseRepo = path.join(dir, 'base-repo');
  const wtDir = path.join(dir, 'sessions', 'sess1', 'base-repo');
  fs.mkdirSync(path.join(baseRepo, 'src'), { recursive: true });

  try {
    await execFileAsync('git', ['init', '-b', 'develop'], { cwd: baseRepo });
    await execFileAsync('git', ['config', 'user.email', 'test@shark.dev'], { cwd: baseRepo });
    await execFileAsync('git', ['config', 'user.name', 'Shark Test'], { cwd: baseRepo });

    fs.writeFileSync(path.join(baseRepo, 'src', 'Main.java'), 'public class Main { public int v() { return 1; } }\n', 'utf-8');
    fs.writeFileSync(path.join(baseRepo, '.project'), '<projectDescription><name>demo</name></projectDescription>\n', 'utf-8');
    await execFileAsync('git', ['add', '-A'], { cwd: baseRepo });
    await execFileAsync('git', ['commit', '-m', 'init on develop'], { cwd: baseRepo });

    const defBranch = await detectDefaultBranch(baseRepo);
    assert.equal(defBranch, 'develop');

    const branchName = buildSharkBranchName('Fix Main return value', 'sess_abcd1234');
    assert.ok(branchName.startsWith('shark/'));

    const wt = await createSharkWorktree({
      baseRepoDir: baseRepo,
      worktreeDir: wtDir,
      baseBranch: 'develop',
      branchName
    });
    assert.equal(wt.branchName, branchName);

    // Simulate code change + jdtls IDE noise in worktree
    fs.writeFileSync(path.join(wtDir, 'src', 'Main.java'), 'public class Main { public int v() { return 42; } }\n', 'utf-8');
    fs.writeFileSync(path.join(wtDir, '.project'), '<projectDescription><name>dirty-ide</name></projectDescription>\n', 'utf-8');
    fs.mkdirSync(path.join(wtDir, '.settings'), { recursive: true });
    fs.writeFileSync(path.join(wtDir, '.settings', 'org.eclipse.jdt.core.prefs'), 'eclipse.preferences.version=1\n', 'utf-8');

    const res = await stageNonIdeChangesAndCommit(wtDir, 'feat: return 42', new Set(['src/Main.java']));
    assert.equal(res.committed, true);

    const diff = await getWorktreeDiff(wtDir, wt.baseRef);
    assert.ok(diff.includes('return 42'));
    assert.equal(diff.includes('.project'), false);
    assert.equal(diff.includes('.settings'), false);

    // Base repo on develop must remain completely clean!
    const baseBranchNow = await gitExec(baseRepo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const baseStatus = await gitExec(baseRepo, ['status', '--porcelain']);
    assert.equal(baseBranchNow, 'develop');
    assert.equal(baseStatus, '');
  } finally {
    await gitExec(baseRepo, ['worktree', 'remove', '--force', wtDir]).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LanguageAdapter: TS + Java symbol extraction, grounding & search_replace', () => {
  const dir = makeTempDir('shark-lang-test-');
  const tsRepo = path.join(dir, 'ts-app');
  const javaRepo = path.join(dir, 'java-app');
  fs.mkdirSync(path.join(tsRepo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(javaRepo, 'src', 'main', 'java', 'com', 'demo'), { recursive: true });

  fs.writeFileSync(
    path.join(tsRepo, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022', module: 'ESNext' } }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(tsRepo, 'src', 'billing.ts'),
    `export interface Invoice { id: string; total: number; }\nexport function computeTotal(x: number): number {\n  return x * 2;\n}\n`,
    'utf-8'
  );

  fs.writeFileSync(path.join(javaRepo, 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion></project>', 'utf-8');
  fs.writeFileSync(
    path.join(javaRepo, 'src', 'main', 'java', 'com', 'demo', 'OrderService.java'),
    `package com.demo;\n\npublic class OrderService {\n  public int calculate(int price) {\n    return price + 10;\n  }\n}\n`,
    'utf-8'
  );

  try {
    assert.equal(detectRepoLanguage(tsRepo), 'typescript');
    assert.equal(detectRepoLanguage(javaRepo), 'java');

    const tsSymbols = extractRepoSymbols('ts-app', tsRepo, 'typescript');
    assert.ok(tsSymbols.some((s) => s.name === 'Invoice' && s.kind === 'interface'));
    assert.ok(tsSymbols.some((s) => s.name === 'computeTotal' && s.kind === 'function'));

    const javaSymbols = extractRepoSymbols('java-app', javaRepo, 'java');
    assert.ok(javaSymbols.some((s) => s.name === 'OrderService' && s.kind === 'class'));

    const grounding = validateCitationsInText(
      { 'ts-app': tsRepo, 'java-app': javaRepo },
      'Veja `ts-app/src/billing.ts:L1-L4` e `java-app/src/main/java/com/demo/OrderService.java:L3-L6`, mas ignore `ts-app/src/billing.ts:L999`.'
    );
    assert.equal(grounding.verified, 2);
    assert.equal(grounding.invalid, 1);

    const sr = applySearchReplace(
      fs.readFileSync(path.join(tsRepo, 'src', 'billing.ts'), 'utf-8'),
      'return x * 2;',
      'return x * 3;'
    );
    assert.ok(sr.updated.includes('return x * 3;'));
    assert.equal(sr.matchMode, 'exact');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Multi-turn: session_messages persistence & ensureSharkWorktree reuse across turns', async () => {
  const dir = makeTempDir('shark-multiturn-test-');
  const baseRepo = path.join(dir, 'repo');
  const wtDir = path.join(dir, 'wt', 'repo');
  fs.mkdirSync(path.join(baseRepo, 'src'), { recursive: true });
  let db: PlatformDB | undefined;

  try {
    db = new PlatformDB(path.join(dir, 'platform.db'), path.join(dir, '.secret.key'));
    const sess = db.createSession({
      id: 'sess_mt_test',
      title: 'Conversa multi-turno',
      mode: 'agent',
      status: 'running',
      branch_name: 'shark/conversa-mt'
    });
    assert.equal(db.getNextTurnIndex(sess.id), 1);

    db.appendSessionMessage({ session_id: sess.id, turn_index: 1, role: 'user', content_md: 'Turno 1' });
    db.appendSessionMessage({ session_id: sess.id, turn_index: 1, role: 'assistant', content_md: 'Feito turno 1' });
    assert.equal(db.getNextTurnIndex(sess.id), 2);

    db.appendSessionMessage({ session_id: sess.id, turn_index: 2, role: 'user', content_md: 'Turno 2' });
    db.appendSessionMessage({ session_id: sess.id, turn_index: 2, role: 'assistant', content_md: 'Feito turno 2' });
    const msgs = db.listSessionMessages(sess.id);
    assert.equal(msgs.length, 4);
    assert.deepEqual(
      msgs.map((m) => `${m.turn_index}:${m.role}`),
      ['1:user', '1:assistant', '2:user', '2:assistant']
    );

    // Git repo & ensureSharkWorktree across two turns
    await execFileAsync('git', ['init', '-b', 'develop'], { cwd: baseRepo });
    await execFileAsync('git', ['config', 'user.email', 'test@shark.dev'], { cwd: baseRepo });
    await execFileAsync('git', ['config', 'user.name', 'Shark Test'], { cwd: baseRepo });
    fs.writeFileSync(path.join(baseRepo, 'src', 'index.ts'), 'export const a = 1;\n', 'utf-8');
    await execFileAsync('git', ['add', '-A'], { cwd: baseRepo });
    await execFileAsync('git', ['commit', '-m', 'init develop'], { cwd: baseRepo });

    const wt1 = await ensureSharkWorktree({
      baseRepoDir: baseRepo,
      worktreeDir: wtDir,
      baseBranch: 'develop',
      branchName: 'shark/conversa-mt'
    });
    assert.equal(wt1.reused, false);
    fs.writeFileSync(path.join(wtDir, 'src', 'index.ts'), 'export const a = 2;\n', 'utf-8');
    await stageNonIdeChangesAndCommit(wtDir, 'turn 1 change', new Set(['src/index.ts']));

    // Turn 2 reuses the existing worktree and commits on top
    const wt2 = await ensureSharkWorktree({
      baseRepoDir: baseRepo,
      worktreeDir: wtDir,
      baseBranch: 'develop',
      branchName: 'shark/conversa-mt'
    });
    assert.equal(wt2.reused, true);
    fs.writeFileSync(path.join(wtDir, 'src', 'extra.ts'), 'export const b = 3;\n', 'utf-8');
    await stageNonIdeChangesAndCommit(wtDir, 'turn 2 addition', new Set(['src/extra.ts']));

    const fullDiff = await getWorktreeDiff(wtDir, wt2.baseRef);
    assert.ok(fullDiff.includes('export const a = 2;'));
    assert.ok(fullDiff.includes('export const b = 3;'));
    const baseStatus = await gitExec(baseRepo, ['status', '--porcelain']);
    assert.equal(baseStatus, '');
  } finally {
    db?.close();
    await gitExec(baseRepo, ['worktree', 'remove', '--force', wtDir]).catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
