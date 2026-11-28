import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DB_PATH, ensureDataDirs, SECRET_KEY_PATH } from './paths';
import { decryptSecretValue, encryptSecretValue, newId } from './crypto';

export type RepoLanguage = 'typescript' | 'java' | 'go' | 'python' | 'generic';

export interface RepositoryRecord {
  id: string;
  name: string;
  slug: string;
  source_type: 'local' | 'clone';
  local_path: string;
  git_url: string | null;
  default_branch: string;
  language: RepoLanguage;
  included_in_env: number;
  sort_order: number;
  blueprint_yaml: string;
  browser_check_enabled: number;
  browser_check_url: string | null;
  browser_start_cmd: string | null;
  wiki_synced_sha: string | null;
  wiki_synced_at: string | null;
  created_at: string;
}

export interface SessionRecord {
  id: string;
  title: string;
  mode: 'agent' | 'ask';
  ask_sub_mode: 'auto' | 'qa' | 'plan' | null;
  deep_mode: number;
  status: string;
  parent_session_id: string | null;
  selected_repos_json: string;
  branch_name: string | null;
  plan_json: string | null;
  user_clarifications: string | null;
  frozen_contracts_json: string;
  lsp_engines_json: string;
  total_tokens: number;
  created_at: string;
  updated_at: string;
}

export interface SessionEventRecord {
  id: number;
  session_id: string;
  seq: number;
  event_type: string;
  payload_json: string;
  created_at: string;
}

export interface SessionMessageRecord {
  id: number;
  session_id: string;
  turn_index: number;
  role: 'user' | 'assistant' | 'system';
  content_md: string;
  meta_json: string;
  created_at: string;
}

export interface WikiPageRecord {
  id: string;
  repo_id: string;
  branch: string;
  slug: string;
  title: string;
  parent_slug: string | null;
  order_index: number;
  scope_files_json: string;
  covered_symbols_json: string;
  relevant_files_json: string;
  content_md: string;
  grounding_json: string;
  last_synced_sha: string;
  updated_at: string;
}

export interface WikiSymbolRecord {
  id: string;
  repo_id: string;
  path: string;
  name: string;
  kind: string;
  signature: string;
  line: number;
  wiki_pages_json: string;
}

export interface CustomizationRecord {
  id: string;
  kind: 'skill' | 'mcp' | 'hook' | 'rule';
  scope: 'global' | 'repo';
  repo_id: string | null;
  name: string;
  description: string;
  trigger_type: 'always' | 'glob' | 'auto' | 'manual';
  glob_pattern: string | null;
  payload_json: string;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface MemoryFileRecord {
  id: string;
  path: string;
  repo_id: string | null;
  content_md: string;
  updated_at: string;
}

export interface SecretMetaRecord {
  id: string;
  scope: 'global' | 'repo';
  repo_id: string | null;
  key: string;
  note: string;
  updated_at: string;
  maskedValue: string;
}

export interface AuditProposalRecord {
  id: string;
  session_id: string;
  summary: string;
  findings_json: string;
  proposed_changes_json: string;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
}

export interface DeepWikiSettings {
  effort: 'low' | 'medium' | 'high';
  autoUpdate: 'manual' | 'on_use' | 'weekly';
  language: string;
}

export class PlatformDB {
  readonly db: DatabaseSync;
  readonly secretKeyPath: string;

  constructor(dbPath = DB_PATH, secretKeyPath = SECRET_KEY_PATH) {
    if (dbPath !== ':memory:') {
      ensureDataDirs();
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.secretKeyPath = secretKeyPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedDefaults();
  }

  close(): void {
    try {
      this.db.close();
    } catch {}
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS repositories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        source_type TEXT NOT NULL CHECK (source_type IN ('local', 'clone')),
        local_path TEXT NOT NULL,
        git_url TEXT,
        default_branch TEXT NOT NULL DEFAULT 'main',
        language TEXT NOT NULL DEFAULT 'typescript',
        included_in_env INTEGER NOT NULL DEFAULT 1,
        sort_order INTEGER NOT NULL DEFAULT 0,
        blueprint_yaml TEXT NOT NULL DEFAULT '',
        browser_check_enabled INTEGER NOT NULL DEFAULT 0,
        browser_check_url TEXT,
        browser_start_cmd TEXT,
        wiki_synced_sha TEXT,
        wiki_synced_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mode TEXT NOT NULL CHECK (mode IN ('agent', 'ask')),
        ask_sub_mode TEXT CHECK (ask_sub_mode IN ('auto', 'qa', 'plan')),
        deep_mode INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        parent_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        selected_repos_json TEXT NOT NULL DEFAULT '[]',
        branch_name TEXT,
        plan_json TEXT,
        user_clarifications TEXT,
        frozen_contracts_json TEXT NOT NULL DEFAULT '{}',
        lsp_engines_json TEXT NOT NULL DEFAULT '[]',
        total_tokens INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_events_sid ON session_events(session_id, seq);

      CREATE TABLE IF NOT EXISTS session_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        turn_index INTEGER NOT NULL DEFAULT 1,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content_md TEXT NOT NULL,
        meta_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_messages_sid ON session_messages(session_id, turn_index, created_at);

      CREATE TABLE IF NOT EXISTS session_traces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        span_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_traces_sid ON session_traces(session_id);

      CREATE TABLE IF NOT EXISTS wiki_pages (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        branch TEXT NOT NULL,
        slug TEXT NOT NULL,
        title TEXT NOT NULL,
        parent_slug TEXT,
        order_index INTEGER NOT NULL DEFAULT 0,
        scope_files_json TEXT NOT NULL DEFAULT '[]',
        covered_symbols_json TEXT NOT NULL DEFAULT '[]',
        relevant_files_json TEXT NOT NULL DEFAULT '[]',
        content_md TEXT NOT NULL,
        grounding_json TEXT NOT NULL,
        last_synced_sha TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repo_id, branch, slug)
      );

      CREATE TABLE IF NOT EXISTS wiki_symbols (
        id TEXT PRIMARY KEY,
        repo_id TEXT NOT NULL REFERENCES repositories(id) ON DELETE CASCADE,
        path TEXT NOT NULL,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        signature TEXT NOT NULL,
        line INTEGER NOT NULL,
        wiki_pages_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS idx_wiki_symbols_repo ON wiki_symbols(repo_id);

      CREATE TABLE IF NOT EXISTS customizations (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('skill', 'mcp', 'hook', 'rule')),
        scope TEXT NOT NULL CHECK (scope IN ('global', 'repo')),
        repo_id TEXT REFERENCES repositories(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        trigger_type TEXT NOT NULL DEFAULT 'always',
        glob_pattern TEXT,
        payload_json TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS customization_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customization_id TEXT NOT NULL REFERENCES customizations(id) ON DELETE CASCADE,
        version INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memory_files (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        repo_id TEXT REFERENCES repositories(id) ON DELETE CASCADE,
        content_md TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS secrets (
        id TEXT PRIMARY KEY,
        scope TEXT NOT NULL CHECK (scope IN ('global', 'repo')),
        repo_id TEXT REFERENCES repositories(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        encrypted_value TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_secrets_scope_key ON secrets(scope, COALESCE(repo_id, ''), key);

      CREATE TABLE IF NOT EXISTS audit_proposals (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        findings_json TEXT NOT NULL,
        proposed_changes_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  private seedDefaults(): void {
    const now = new Date().toISOString();
    const mem = this.db.prepare('SELECT id FROM memory_files WHERE path = ?').get('MEMORY.md');
    if (!mem) {
      this.db
        .prepare('INSERT INTO memory_files (id, path, repo_id, content_md, updated_at) VALUES (?, ?, NULL, ?, ?)')
        .run(
          newId('mem'),
          'MEMORY.md',
          '# Memory\n\nStanding preferences and architectural instructions go here; repository-specific details live in `repos/<repo>.md`.\n',
          now
        );
    }
    const dw = this.db.prepare('SELECT key FROM app_settings WHERE key = ?').get('deepwiki');
    if (!dw) {
      this.setSetting('deepwiki', { effort: 'low', autoUpdate: 'on_use', language: 'pt-BR' } satisfies DeepWikiSettings);
    }
  }

  // ---- Repositories ----
  listRepositories(): RepositoryRecord[] {
    return this.db
      .prepare('SELECT * FROM repositories ORDER BY sort_order ASC, created_at ASC')
      .all() as unknown as RepositoryRecord[];
  }

  getRepository(idOrSlug: string): RepositoryRecord | null {
    const row = this.db
      .prepare('SELECT * FROM repositories WHERE id = ? OR slug = ?')
      .get(idOrSlug, idOrSlug) as unknown as RepositoryRecord | undefined;
    return row ?? null;
  }

  createRepository(input: {
    id?: string;
    name: string;
    slug: string;
    source_type: 'local' | 'clone';
    local_path: string;
    git_url?: string | null;
    default_branch: string;
    language: RepoLanguage;
    blueprint_yaml?: string;
    browser_check_enabled?: boolean;
    browser_check_url?: string | null;
    browser_start_cmd?: string | null;
  }): RepositoryRecord {
    const id = input.id ?? newId('repo');
    const now = new Date().toISOString();
    const maxOrder = (this.db.prepare('SELECT COALESCE(MAX(sort_order), -1) as m FROM repositories').get() as { m: number }).m;
    this.db
      .prepare(
        `INSERT INTO repositories (
          id, name, slug, source_type, local_path, git_url, default_branch, language,
          included_in_env, sort_order, blueprint_yaml, browser_check_enabled, browser_check_url, browser_start_cmd, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name,
        input.slug,
        input.source_type,
        input.local_path,
        input.git_url ?? null,
        input.default_branch,
        input.language,
        maxOrder + 1,
        input.blueprint_yaml ?? '',
        input.browser_check_enabled ? 1 : 0,
        input.browser_check_url ?? null,
        input.browser_start_cmd ?? null,
        now
      );
    return this.getRepository(id)!;
  }

  updateRepository(
    id: string,
    patch: Partial<{
      name: string;
      default_branch: string;
      language: RepoLanguage;
      included_in_env: number;
      sort_order: number;
      blueprint_yaml: string;
      browser_check_enabled: number;
      browser_check_url: string | null;
      browser_start_cmd: string | null;
      wiki_synced_sha: string | null;
      wiki_synced_at: string | null;
    }>
  ): RepositoryRecord | null {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return this.getRepository(id);
    const sets = entries.map(([k]) => `${k} = ?`).join(', ');
    this.db.prepare(`UPDATE repositories SET ${sets} WHERE id = ?`).run(...entries.map(([, v]) => v as any), id);
    return this.getRepository(id);
  }

  deleteRepository(id: string): void {
    this.db.prepare('DELETE FROM repositories WHERE id = ?').run(id);
  }

  // ---- Sessions & Events ----
  listSessions(limit = 50): SessionRecord[] {
    return this.db
      .prepare('SELECT * FROM sessions ORDER BY created_at DESC LIMIT ?')
      .all(limit) as unknown as SessionRecord[];
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as unknown as SessionRecord | undefined;
    return row ?? null;
  }

  createSession(input: {
    id: string;
    title: string;
    mode: 'agent' | 'ask';
    ask_sub_mode?: 'auto' | 'qa' | 'plan' | null;
    deep_mode?: boolean;
    status: string;
    parent_session_id?: string | null;
    selected_repos?: string[];
    branch_name?: string | null;
    plan_json?: string | null;
    user_clarifications?: string | null;
  }): SessionRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO sessions (
          id, title, mode, ask_sub_mode, deep_mode, status, parent_session_id,
          selected_repos_json, branch_name, plan_json, user_clarifications,
          frozen_contracts_json, lsp_engines_json, total_tokens, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '[]', 0, ?, ?)`
      )
      .run(
        input.id,
        input.title,
        input.mode,
        input.ask_sub_mode ?? null,
        input.deep_mode ? 1 : 0,
        input.status,
        input.parent_session_id ?? null,
        JSON.stringify(input.selected_repos ?? []),
        input.branch_name ?? null,
        input.plan_json ?? null,
        input.user_clarifications ?? null,
        now,
        now
      );
    return this.getSession(input.id)!;
  }

  updateSession(
    id: string,
    patch: Partial<{
      title: string;
      status: string;
      selected_repos_json: string;
      branch_name: string | null;
      plan_json: string | null;
      frozen_contracts_json: string;
      lsp_engines_json: string;
      total_tokens: number;
    }>
  ): void {
    const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
    const now = new Date().toISOString();
    const sets = [...entries.map(([k]) => `${k} = ?`), 'updated_at = ?'].join(', ');
    this.db.prepare(`UPDATE sessions SET ${sets} WHERE id = ?`).run(...entries.map(([, v]) => v as any), now, id);
  }

  deleteSession(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  appendSessionEvent(sessionId: string, eventType: string, payload: unknown): SessionEventRecord {
    const maxSeq = (
      this.db.prepare('SELECT COALESCE(MAX(seq), 0) as s FROM session_events WHERE session_id = ?').get(sessionId) as { s: number }
    ).s;
    const seq = maxSeq + 1;
    const now = new Date().toISOString();
    const res = this.db
      .prepare('INSERT INTO session_events (session_id, seq, event_type, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(sessionId, seq, eventType, JSON.stringify(payload), now);
    return {
      id: Number(res.lastInsertRowid),
      session_id: sessionId,
      seq,
      event_type: eventType,
      payload_json: JSON.stringify(payload),
      created_at: now
    };
  }

  listSessionEvents(sessionId: string, afterSeq = 0): SessionEventRecord[] {
    if (afterSeq > 0) {
      return this.db
        .prepare('SELECT * FROM session_events WHERE session_id = ? AND seq > ? ORDER BY seq ASC')
        .all(sessionId, afterSeq) as unknown as SessionEventRecord[];
    }
    return this.db
      .prepare('SELECT * FROM session_events WHERE session_id = ? ORDER BY seq ASC')
      .all(sessionId) as unknown as SessionEventRecord[];
  }

  getNextTurnIndex(sessionId: string): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(turn_index), 0) as m FROM session_messages WHERE session_id = ?')
      .get(sessionId) as { m: number };
    return Number(row?.m ?? 0) + 1;
  }

  appendSessionMessage(input: {
    session_id: string;
    turn_index: number;
    role: 'user' | 'assistant' | 'system';
    content_md: string;
    meta?: unknown;
  }): SessionMessageRecord {
    const now = new Date().toISOString();
    const metaJson = JSON.stringify(input.meta ?? {});
    const res = this.db
      .prepare(
        'INSERT INTO session_messages (session_id, turn_index, role, content_md, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(input.session_id, input.turn_index, input.role, input.content_md, metaJson, now);
    return {
      id: Number(res.lastInsertRowid),
      session_id: input.session_id,
      turn_index: input.turn_index,
      role: input.role,
      content_md: input.content_md,
      meta_json: metaJson,
      created_at: now
    };
  }

  listSessionMessages(sessionId: string): SessionMessageRecord[] {
    return this.db
      .prepare('SELECT * FROM session_messages WHERE session_id = ? ORDER BY turn_index ASC, id ASC')
      .all(sessionId) as unknown as SessionMessageRecord[];
  }

  appendSessionTrace(sessionId: string, span: unknown): void {
    this.db
      .prepare('INSERT INTO session_traces (session_id, span_json, created_at) VALUES (?, ?, ?)')
      .run(sessionId, JSON.stringify(span), new Date().toISOString());
  }

  listSessionTraces(sessionId: string): Array<{ id: number; span_json: string; created_at: string }> {
    return this.db
      .prepare('SELECT id, span_json, created_at FROM session_traces WHERE session_id = ? ORDER BY id ASC')
      .all(sessionId) as unknown as Array<{ id: number; span_json: string; created_at: string }>;
  }

  // ---- DeepWiki ----
  listWikiPages(repoId: string, branch?: string): WikiPageRecord[] {
    if (branch) {
      return this.db
        .prepare('SELECT * FROM wiki_pages WHERE repo_id = ? AND branch = ? ORDER BY order_index ASC, slug ASC')
        .all(repoId, branch) as unknown as WikiPageRecord[];
    }
    return this.db
      .prepare('SELECT * FROM wiki_pages WHERE repo_id = ? ORDER BY order_index ASC, slug ASC')
      .all(repoId) as unknown as WikiPageRecord[];
  }

  getWikiPage(repoId: string, slug: string): WikiPageRecord | null {
    const row = this.db
      .prepare('SELECT * FROM wiki_pages WHERE repo_id = ? AND slug = ?')
      .get(repoId, slug) as unknown as WikiPageRecord | undefined;
    return row ?? null;
  }

  upsertWikiPage(page: Omit<WikiPageRecord, 'id' | 'updated_at'> & { id?: string }): void {
    const now = new Date().toISOString();
    const id = page.id ?? `${page.repo_id}:${page.branch}:${page.slug}`;
    this.db
      .prepare(
        `INSERT INTO wiki_pages (
          id, repo_id, branch, slug, title, parent_slug, order_index,
          scope_files_json, covered_symbols_json, relevant_files_json, content_md, grounding_json, last_synced_sha, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(repo_id, branch, slug) DO UPDATE SET
          title = excluded.title,
          parent_slug = excluded.parent_slug,
          order_index = excluded.order_index,
          scope_files_json = excluded.scope_files_json,
          covered_symbols_json = excluded.covered_symbols_json,
          relevant_files_json = excluded.relevant_files_json,
          content_md = excluded.content_md,
          grounding_json = excluded.grounding_json,
          last_synced_sha = excluded.last_synced_sha,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        page.repo_id,
        page.branch,
        page.slug,
        page.title,
        page.parent_slug ?? null,
        page.order_index,
        page.scope_files_json,
        page.covered_symbols_json,
        page.relevant_files_json,
        page.content_md,
        page.grounding_json,
        page.last_synced_sha,
        now
      );
  }

  replaceRepoWikiSymbols(repoId: string, symbols: WikiSymbolRecord[]): void {
    this.db.prepare('DELETE FROM wiki_symbols WHERE repo_id = ?').run(repoId);
    const stmt = this.db.prepare(
      'INSERT INTO wiki_symbols (id, repo_id, path, name, kind, signature, line, wiki_pages_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    for (const s of symbols) {
      stmt.run(s.id, repoId, s.path, s.name, s.kind, s.signature, s.line, s.wiki_pages_json);
    }
  }

  listWikiSymbols(repoId?: string): WikiSymbolRecord[] {
    if (repoId) {
      return this.db.prepare('SELECT * FROM wiki_symbols WHERE repo_id = ?').all(repoId) as unknown as WikiSymbolRecord[];
    }
    return this.db.prepare('SELECT * FROM wiki_symbols').all() as unknown as WikiSymbolRecord[];
  }

  // ---- Customizations (with versions) ----
  listCustomizations(filter?: { kind?: string; scope?: string; repoId?: string }): CustomizationRecord[] {
    const clauses: string[] = [];
    const params: any[] = [];
    if (filter?.kind) {
      clauses.push('kind = ?');
      params.push(filter.kind);
    }
    if (filter?.scope) {
      clauses.push('scope = ?');
      params.push(filter.scope);
    }
    if (filter?.repoId) {
      clauses.push('repo_id = ?');
      params.push(filter.repoId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    return this.db
      .prepare(`SELECT * FROM customizations ${where} ORDER BY updated_at DESC`)
      .all(...params) as unknown as CustomizationRecord[];
  }

  getCustomization(id: string): CustomizationRecord | null {
    const row = this.db.prepare('SELECT * FROM customizations WHERE id = ?').get(id) as unknown as CustomizationRecord | undefined;
    return row ?? null;
  }

  createCustomization(input: {
    kind: 'skill' | 'mcp' | 'hook' | 'rule';
    scope: 'global' | 'repo';
    repo_id?: string | null;
    name: string;
    description?: string;
    trigger_type?: 'always' | 'glob' | 'auto' | 'manual';
    glob_pattern?: string | null;
    payload: unknown;
    enabled?: boolean;
  }): CustomizationRecord {
    const id = newId('cust');
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(input.payload);
    this.db
      .prepare(
        `INSERT INTO customizations (
          id, kind, scope, repo_id, name, description, trigger_type, glob_pattern, payload_json, enabled, version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        input.kind,
        input.scope,
        input.scope === 'repo' ? (input.repo_id ?? null) : null,
        input.name,
        input.description ?? '',
        input.trigger_type ?? 'always',
        input.glob_pattern ?? null,
        payloadJson,
        input.enabled === false ? 0 : 1,
        now,
        now
      );
    this.db
      .prepare('INSERT INTO customization_versions (customization_id, version, payload_json, created_at) VALUES (?, 1, ?, ?)')
      .run(id, payloadJson, now);
    return this.getCustomization(id)!;
  }

  updateCustomization(
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      trigger_type: 'always' | 'glob' | 'auto' | 'manual';
      glob_pattern: string | null;
      payload: unknown;
      enabled: boolean;
    }>
  ): CustomizationRecord | null {
    const current = this.getCustomization(id);
    if (!current) return null;
    const now = new Date().toISOString();
    const nextVersion = patch.payload !== undefined ? current.version + 1 : current.version;
    const nextPayload = patch.payload !== undefined ? JSON.stringify(patch.payload) : current.payload_json;
    this.db
      .prepare(
        `UPDATE customizations SET
          name = ?, description = ?, trigger_type = ?, glob_pattern = ?, payload_json = ?, enabled = ?, version = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.name ?? current.name,
        patch.description ?? current.description,
        patch.trigger_type ?? current.trigger_type,
        patch.glob_pattern !== undefined ? patch.glob_pattern : current.glob_pattern,
        nextPayload,
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : current.enabled,
        nextVersion,
        now,
        id
      );
    if (patch.payload !== undefined) {
      this.db
        .prepare('INSERT INTO customization_versions (customization_id, version, payload_json, created_at) VALUES (?, ?, ?, ?)')
        .run(id, nextVersion, nextPayload, now);
    }
    return this.getCustomization(id);
  }

  listCustomizationVersions(customizationId: string): Array<{ id: number; version: number; payload_json: string; created_at: string }> {
    return this.db
      .prepare('SELECT id, version, payload_json, created_at FROM customization_versions WHERE customization_id = ? ORDER BY version DESC')
      .all(customizationId) as unknown as Array<{ id: number; version: number; payload_json: string; created_at: string }>;
  }

  deleteCustomization(id: string): void {
    this.db.prepare('DELETE FROM customizations WHERE id = ?').run(id);
  }

  // ---- Memory ----
  listMemoryFiles(): MemoryFileRecord[] {
    return this.db.prepare('SELECT * FROM memory_files ORDER BY path ASC').all() as unknown as MemoryFileRecord[];
  }

  getMemoryFile(filePath: string): MemoryFileRecord | null {
    const row = this.db.prepare('SELECT * FROM memory_files WHERE path = ?').get(filePath) as unknown as MemoryFileRecord | undefined;
    return row ?? null;
  }

  upsertMemoryFile(filePath: string, contentMd: string, repoId: string | null = null): MemoryFileRecord {
    const now = new Date().toISOString();
    const existing = this.getMemoryFile(filePath);
    const id = existing?.id ?? newId('mem');
    this.db
      .prepare(
        `INSERT INTO memory_files (id, path, repo_id, content_md, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET content_md = excluded.content_md, repo_id = COALESCE(excluded.repo_id, memory_files.repo_id), updated_at = excluded.updated_at`
      )
      .run(id, filePath, repoId, contentMd, now);
    return this.getMemoryFile(filePath)!;
  }

  deleteMemoryFile(filePath: string): void {
    this.db.prepare('DELETE FROM memory_files WHERE path = ?').run(filePath);
  }

  // ---- Secrets (AES-256-GCM) ----
  listSecretsMeta(): SecretMetaRecord[] {
    const rows = this.db
      .prepare('SELECT id, scope, repo_id, key, note, updated_at FROM secrets ORDER BY scope ASC, key ASC')
      .all() as unknown as Array<{ id: string; scope: 'global' | 'repo'; repo_id: string | null; key: string; note: string; updated_at: string }>;
    return rows.map((r) => ({ ...r, maskedValue: '••••••••' }));
  }

  upsertSecret(input: { scope: 'global' | 'repo'; repo_id?: string | null; key: string; value: string; note?: string }): SecretMetaRecord {
    const now = new Date().toISOString();
    const repoId = input.scope === 'repo' ? (input.repo_id ?? null) : null;
    const encrypted = encryptSecretValue(input.value, this.secretKeyPath);
    const existing = this.db
      .prepare("SELECT id FROM secrets WHERE scope = ? AND COALESCE(repo_id, '') = ? AND key = ?")
      .get(input.scope, repoId ?? '', input.key) as { id: string } | undefined;
    const id = existing?.id ?? newId('sec');
    if (existing) {
      this.db
        .prepare('UPDATE secrets SET encrypted_value = ?, note = ?, updated_at = ? WHERE id = ?')
        .run(encrypted, input.note ?? '', now, id);
    } else {
      this.db
        .prepare('INSERT INTO secrets (id, scope, repo_id, key, encrypted_value, note, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, input.scope, repoId, input.key, encrypted, input.note ?? '', now);
    }
    return { id, scope: input.scope, repo_id: repoId, key: input.key, note: input.note ?? '', updated_at: now, maskedValue: '••••••••' };
  }

  getDecryptedSecretEnv(repoId?: string | null): Record<string, string> {
    const rows = this.db
      .prepare('SELECT scope, repo_id, key, encrypted_value FROM secrets ORDER BY scope ASC')
      .all() as unknown as Array<{ scope: 'global' | 'repo'; repo_id: string | null; key: string; encrypted_value: string }>;
    const env: Record<string, string> = {};
    for (const r of rows) {
      if (r.scope === 'global' || (repoId && r.repo_id === repoId)) {
        try {
          env[r.key] = decryptSecretValue(r.encrypted_value, this.secretKeyPath);
        } catch {}
      }
    }
    return env;
  }

  deleteSecret(id: string): void {
    this.db.prepare('DELETE FROM secrets WHERE id = ?').run(id);
  }

  // ---- Audit Proposals ----
  listAuditProposals(): AuditProposalRecord[] {
    return this.db
      .prepare('SELECT * FROM audit_proposals ORDER BY created_at DESC')
      .all() as unknown as AuditProposalRecord[];
  }

  getAuditProposal(id: string): AuditProposalRecord | null {
    const row = this.db.prepare('SELECT * FROM audit_proposals WHERE id = ?').get(id) as unknown as AuditProposalRecord | undefined;
    return row ?? null;
  }

  createAuditProposal(input: { session_id: string; summary: string; findings: unknown[]; proposedChanges: unknown[] }): AuditProposalRecord {
    const id = newId('audit');
    const now = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO audit_proposals (id, session_id, summary, findings_json, proposed_changes_json, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.session_id, input.summary, JSON.stringify(input.findings), JSON.stringify(input.proposedChanges), 'pending', now);
    return this.getAuditProposal(id)!;
  }

  updateAuditProposalStatus(id: string, status: 'pending' | 'approved' | 'rejected'): AuditProposalRecord | null {
    this.db.prepare('UPDATE audit_proposals SET status = ? WHERE id = ?').run(status, id);
    return this.getAuditProposal(id);
  }

  // ---- Settings ----
  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value_json FROM app_settings WHERE key = ?').get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }
}
