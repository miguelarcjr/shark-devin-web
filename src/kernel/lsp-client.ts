import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type MessageConnection,
  DefinitionRequest,
  DiagnosticSeverity,
  DidChangeTextDocumentNotification,
  DidOpenTextDocumentNotification,
  DidSaveTextDocumentNotification,
  DocumentSymbolRequest,
  ExitNotification,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  PublishDiagnosticsNotification,
  ReferencesRequest,
  ShutdownRequest,
  type Diagnostic,
  type DocumentSymbol,
  type Hover,
  type Location,
  type LocationLink,
  type MarkedString,
  type MarkupContent,
  type PublishDiagnosticsParams,
  type SymbolInformation
} from 'vscode-languageserver-protocol/node';
import type { RepoLanguage } from './db';

const require = createRequire(import.meta.url);

export type LspLanguage = 'typescript' | 'java' | 'go';

export interface LspDiagnosticItem {
  file: string;
  line: number;
  column: number;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface LspLocationItem {
  file: string;
  line: number;
  column: number;
}

export interface LspServerSpec {
  language: LspLanguage;
  engineName: string;
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  tempDataDir?: string;
  initTimeoutMs: number;
}

function shortHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

function commandExistsOnPath(cmd: string): string | null {
  const probe = process.platform === 'win32' ? 'where.exe' : 'which';
  try {
    const res = spawnSync(probe, [cmd], { encoding: 'utf-8', timeout: 3000 });
    if (res.status === 0 && res.stdout) {
      const first = res.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find(Boolean);
      return first ?? null;
    }
  } catch {}
  return null;
}

function findRedhatJavaExtension(): string | null {
  const candidates = [
    path.join(os.homedir(), '.antigravity', 'extensions'),
    path.join(os.homedir(), '.vscode', 'extensions'),
    path.join(os.homedir(), '.cursor', 'extensions')
  ];
  const matches: string[] = [];
  for (const base of candidates) {
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('redhat.java-')) {
        matches.push(path.join(base, entry.name));
      }
    }
  }
  if (matches.length === 0) return null;
  matches.sort();
  return matches[matches.length - 1];
}

function findJdtlsJavaExecutable(extDir: string): string | null {
  const jreRoot = path.join(extDir, 'jre');
  if (fs.existsSync(jreRoot)) {
    const jreDirs = fs
      .readdirSync(jreRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();
    const binName = process.platform === 'win32' ? 'java.exe' : 'java';
    for (const dir of jreDirs) {
      const candidate = path.join(jreRoot, dir, 'bin', binName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return commandExistsOnPath('java');
}

export function resolveServerSpec(language: LspLanguage, repoDir: string): LspServerSpec | null {
  if (language === 'typescript') {
    const localCli = path.join(process.cwd(), 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs');
    if (fs.existsSync(localCli)) {
      return {
        language: 'typescript',
        engineName: 'LSP:typescript-language-server',
        command: process.execPath,
        args: [localCli, '--stdio'],
        initTimeoutMs: 12_000
      };
    }
    const bin = commandExistsOnPath('typescript-language-server');
    if (!bin) return null;
    return {
      language: 'typescript',
      engineName: 'LSP:typescript-language-server',
      command: bin,
      args: ['--stdio'],
      initTimeoutMs: 12_000
    };
  }

  if (language === 'java') {
    const extDir = findRedhatJavaExtension();
    if (extDir) {
      const pluginsDir = path.join(extDir, 'server', 'plugins');
      if (fs.existsSync(pluginsDir)) {
        const launcher = fs
          .readdirSync(pluginsDir)
          .filter((f) => f.startsWith('org.eclipse.equinox.launcher_') && f.endsWith('.jar'))
          .sort()
          .pop();
        const configName =
          process.platform === 'win32' ? 'config_win' : process.platform === 'darwin' ? 'config_mac' : 'config_linux';
        const configDir = path.join(extDir, 'server', configName);
        const javaExe = findJdtlsJavaExecutable(extDir);

        if (launcher && fs.existsSync(configDir) && javaExe) {
          const tempDataDir = path.join(os.tmpdir(), `shark-jdtls-${shortHash(`${repoDir}-${Date.now()}`)}`);
          return {
            language: 'java',
            engineName: 'LSP:jdtls',
            command: javaExe,
            args: [
              '-Declipse.application=org.eclipse.jdt.ls.core.id1',
              '-Dosgi.bundles.defaultStartLevel=4',
              '-Declipse.product=org.eclipse.jdt.ls.core.product',
              '-Dlog.level=ERROR',
              '-Xms128m',
              '-Xmx512m',
              '-jar',
              path.join(pluginsDir, launcher),
              '-configuration',
              configDir,
              '-data',
              tempDataDir
            ],
            tempDataDir,
            initTimeoutMs: 25_000
          };
        }
      }
    }

    const jdtlsBin = commandExistsOnPath('jdtls');
    if (jdtlsBin) {
      const tempDataDir = path.join(os.tmpdir(), `shark-jdtls-${shortHash(`${repoDir}-${Date.now()}`)}`);
      return {
        language: 'java',
        engineName: 'LSP:jdtls',
        command: jdtlsBin,
        args: ['-data', tempDataDir],
        tempDataDir,
        initTimeoutMs: 25_000
      };
    }
    return null;
  }

  if (language === 'go') {
    const goplsBin = commandExistsOnPath('gopls');
    if (!goplsBin) return null;
    return {
      language: 'go',
      engineName: 'LSP:gopls',
      command: goplsBin,
      args: ['serve'],
      initTimeoutMs: 12_000
    };
  }

  return null;
}

function normalizeUriKey(uri: string): string {
  try {
    if (uri.startsWith('file://')) {
      const fsPath = path.resolve(fileURLToPath(uri));
      return process.platform === 'win32' ? fsPath.toLowerCase() : fsPath;
    }
  } catch {}
  return process.platform === 'win32' ? decodeURIComponent(uri).toLowerCase() : uri;
}

function inferLanguageId(absPath: string): string {
  const lower = absPath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'typescriptreact';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.jsx')) return 'javascriptreact';
  if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
  if (lower.endsWith('.java')) return 'java';
  if (lower.endsWith('.go')) return 'go';
  return 'plaintext';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout after ${ms}ms (${label})`)), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (err) => {
        clearTimeout(t);
        reject(err);
      }
    );
  });
}

function extractHoverText(contents: MarkupContent | MarkedString | MarkedString[] | null | undefined): string {
  if (!contents) return '';
  if (typeof contents === 'string') return contents;
  if (Array.isArray(contents)) {
    return contents.map((item) => (typeof item === 'string' ? item : item.value)).filter(Boolean).join('\n');
  }
  if ('kind' in contents && typeof contents.value === 'string') return contents.value;
  if ('value' in contents && typeof contents.value === 'string') return contents.value;
  return '';
}

export class LspClient {
  readonly spec: LspServerSpec;
  readonly repoDir: string;
  private proc: ChildProcessWithoutNullStreams | null = null;
  private conn: MessageConnection | null = null;
  private openVersions = new Map<string, number>();
  private latestDiagnostics = new Map<string, Diagnostic[]>();
  private diagWaiters = new Map<string, Array<(ev: { diagnostics: Diagnostic[]; version?: number }) => void>>();
  private serviceReadyPromise: Promise<void> | null = null;
  private resolveServiceReady: (() => void) | null = null;
  private stderrLines: string[] = [];
  private disposed = false;

  constructor(spec: LspServerSpec, repoDir: string) {
    this.spec = spec;
    this.repoDir = path.resolve(repoDir);
  }

  get engineName(): string {
    return this.spec.engineName;
  }

  async start(): Promise<void> {
    if (this.spec.tempDataDir) {
      fs.mkdirSync(this.spec.tempDataDir, { recursive: true });
    }

    this.proc = spawn(this.spec.command, this.spec.args, {
      cwd: this.repoDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...this.spec.env },
      windowsHide: true
    });

    this.proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8').trim();
      if (text) {
        this.stderrLines.push(text.slice(0, 400));
        if (this.stderrLines.length > 30) this.stderrLines.shift();
      }
    });

    const exitPromise = new Promise<never>((_, reject) => {
      this.proc?.once('error', (err) => reject(err));
      this.proc?.once('exit', (code) => {
        if (!this.disposed) {
          reject(new Error(`LSP ${this.spec.engineName} exited early (code=${code}): ${this.stderrLines.join(' | ')}`));
        }
      });
    });

    this.serviceReadyPromise = new Promise<void>((resolve) => {
      this.resolveServiceReady = resolve;
    });

    const conn = createMessageConnection(
      new StreamMessageReader(this.proc.stdout),
      new StreamMessageWriter(this.proc.stdin)
    );
    this.conn = conn;

    conn.onRequest('client/registerCapability', () => null);
    conn.onRequest('client/unregisterCapability', () => null);
    conn.onRequest('window/workDoneProgress/create', () => null);
    conn.onRequest('workspace/configuration', (params: any) => {
      const items = Array.isArray(params?.items) ? params.items : [];
      return items.map(() => ({}));
    });
    conn.onRequest('workspace/applyEdit', () => ({ applied: false }));
    conn.onNotification('language/status', (params: any) => {
      if (params?.type === 'ServiceReady' || params?.type === 'Started') {
        this.resolveServiceReady?.();
      }
    });

    conn.onNotification(PublishDiagnosticsNotification.type, (params: PublishDiagnosticsParams) => {
      const key = normalizeUriKey(params.uri);
      const diags = params.diagnostics ?? [];
      this.latestDiagnostics.set(key, diags);
      const waiters = this.diagWaiters.get(key);
      if (waiters && waiters.length > 0) {
        for (const w of [...waiters]) {
          w({ diagnostics: diags, version: params.version });
        }
      }
    });

    conn.listen();

    const rootUri = pathToFileURL(this.repoDir).href;
    const initPromise = conn.sendRequest(InitializeRequest.type, {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: path.basename(this.repoDir) }],
      capabilities: {
        workspace: {
          workspaceFolders: true,
          configuration: true
        },
        textDocument: {
          synchronization: {
            dynamicRegistration: false,
            willSave: false,
            willSaveWaitUntil: false,
            didSave: true
          },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          definition: { linkSupport: true },
          references: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          publishDiagnostics: { relatedInformation: false }
        }
      },
      initializationOptions:
        this.spec.language === 'java'
          ? {
              settings: {
                java: {
                  autobuild: { enabled: true },
                  import: { gradle: { enabled: true }, maven: { enabled: true } }
                }
              }
            }
          : undefined
    });

    await Promise.race([withTimeout(initPromise, this.spec.initTimeoutMs, `${this.spec.engineName}:initialize`), exitPromise]);
    await conn.sendNotification(InitializedNotification.type, {});

    if (this.spec.language === 'java' && this.serviceReadyPromise) {
      await Promise.race([
        this.serviceReadyPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 18_000))
      ]);
    }
  }

  private toUri(absPath: string): string {
    return pathToFileURL(path.resolve(absPath)).href;
  }

  private toRelPath(absOrUri: string): string {
    let fsPath = absOrUri;
    if (absOrUri.startsWith('file://')) {
      try {
        fsPath = fileURLToPath(absOrUri);
      } catch {}
    }
    return path.relative(this.repoDir, fsPath).replace(/\\/g, '/');
  }

  async syncDocument(absPath: string, content: string): Promise<{ uri: string; version: number }> {
    if (!this.conn) throw new Error('LSP client not started');
    const full = path.resolve(absPath);
    const uri = this.toUri(full);
    const key = normalizeUriKey(uri);
    const prevVersion = this.openVersions.get(key);

    if (prevVersion === undefined) {
      this.openVersions.set(key, 1);
      await this.conn.sendNotification(DidOpenTextDocumentNotification.type, {
        textDocument: {
          uri,
          languageId: inferLanguageId(full),
          version: 1,
          text: content
        }
      });
      return { uri, version: 1 };
    } else {
      const nextVersion = prevVersion + 1;
      this.openVersions.set(key, nextVersion);
      await this.conn.sendNotification(DidChangeTextDocumentNotification.type, {
        textDocument: { uri, version: nextVersion },
        contentChanges: [{ text: content }]
      });
      await this.conn.sendNotification(DidSaveTextDocumentNotification.type, {
        textDocument: { uri },
        text: content
      });
      return { uri, version: nextVersion };
    }
  }

  private async ensureOpenFromDisk(absPath: string): Promise<string> {
    const full = path.resolve(absPath);
    const uri = this.toUri(full);
    const key = normalizeUriKey(uri);
    if (!this.openVersions.has(key) && fs.existsSync(full)) {
      const content = fs.readFileSync(full, 'utf-8');
      await this.syncDocument(full, content);
      await new Promise((r) => setTimeout(r, this.spec.language === 'java' ? 350 : 120));
    }
    return uri;
  }

  async syncAndGetDiagnostics(absPath: string, content: string, waitMs?: number): Promise<LspDiagnosticItem[]> {
    const full = path.resolve(absPath);
    const uri = this.toUri(full);
    const key = normalizeUriKey(uri);
    const timeoutMs = waitMs ?? (this.spec.language === 'java' ? 5000 : 3000);
    const expectedVersion = (this.openVersions.get(key) ?? 0) + 1;

    const nextDiagsPromise = new Promise<Diagnostic[]>((resolve) => {
      let latestMatched: Diagnostic[] | undefined;
      let settleTimer: ReturnType<typeof setTimeout> | undefined;
      let settled = false;

      const unsubscribe = () => {
        const remaining = (this.diagWaiters.get(key) ?? []).filter((fn) => fn !== handler);
        if (remaining.length > 0) this.diagWaiters.set(key, remaining);
        else this.diagWaiters.delete(key);
      };

      const finish = (diags: Diagnostic[]) => {
        if (settled) return;
        settled = true;
        clearTimeout(maxTimer);
        if (settleTimer) clearTimeout(settleTimer);
        unsubscribe();
        resolve(diags);
      };

      const maxTimer = setTimeout(() => {
        finish(latestMatched ?? this.latestDiagnostics.get(key) ?? []);
      }, timeoutMs);

      const handler = (ev: { diagnostics: Diagnostic[]; version?: number }) => {
        if (ev.version !== undefined && ev.version < expectedVersion) {
          return;
        }
        latestMatched = ev.diagnostics;
        if (settleTimer) clearTimeout(settleTimer);
        const hasErrors = ev.diagnostics.some((d) => d.severity === DiagnosticSeverity.Error);
        settleTimer = setTimeout(() => {
          finish(latestMatched ?? []);
        }, hasErrors ? 250 : 650);
      };

      const list = this.diagWaiters.get(key) ?? [];
      list.push(handler);
      this.diagWaiters.set(key, list);
    });

    await this.syncDocument(full, content);
    const rawDiags = await nextDiagsPromise;
    const rel = this.toRelPath(full);

    return rawDiags.map((d) => ({
      file: rel,
      line: (d.range?.start?.line ?? 0) + 1,
      column: (d.range?.start?.character ?? 0) + 1,
      severity:
        d.severity === DiagnosticSeverity.Error
          ? 'error'
          : d.severity === DiagnosticSeverity.Warning
            ? 'warning'
            : 'info',
      code: d.code !== undefined ? String(d.code) : 'LSP',
      message: typeof d.message === 'string' ? d.message : d.message?.value ?? String(d.message)
    }));
  }

  async hover(absPath: string, line1Based: number, char0Based: number): Promise<string> {
    if (!this.conn) return '';
    const uri = await this.ensureOpenFromDisk(absPath);
    const res = await withTimeout<Hover | null>(
      this.conn.sendRequest(HoverRequest.type, {
        textDocument: { uri },
        position: { line: Math.max(0, line1Based - 1), character: Math.max(0, char0Based) }
      }) as Promise<Hover | null>,
      3500,
      'hover'
    ).catch(() => null);
    return res ? extractHoverText(res.contents) : '';
  }

  private mapLocations(raw: Location | Location[] | LocationLink[] | null | undefined): LspLocationItem[] {
    if (!raw) return [];
    const arr = Array.isArray(raw) ? raw : [raw];
    const items: LspLocationItem[] = [];
    for (const loc of arr) {
      if ('uri' in loc) {
        items.push({
          file: this.toRelPath(loc.uri),
          line: loc.range.start.line + 1,
          column: loc.range.start.character + 1
        });
      } else if ('targetUri' in loc) {
        items.push({
          file: this.toRelPath(loc.targetUri),
          line: loc.targetSelectionRange.start.line + 1,
          column: loc.targetSelectionRange.start.character + 1
        });
      }
    }
    return items;
  }

  async definition(absPath: string, line1Based: number, char0Based: number): Promise<LspLocationItem[]> {
    if (!this.conn) return [];
    const uri = await this.ensureOpenFromDisk(absPath);
    const res = await withTimeout<Location | Location[] | LocationLink[] | null>(
      this.conn.sendRequest(DefinitionRequest.type, {
        textDocument: { uri },
        position: { line: Math.max(0, line1Based - 1), character: Math.max(0, char0Based) }
      }) as Promise<Location | Location[] | LocationLink[] | null>,
      3500,
      'definition'
    ).catch(() => null);
    return this.mapLocations(res);
  }

  async references(absPath: string, line1Based: number, char0Based: number): Promise<LspLocationItem[]> {
    if (!this.conn) return [];
    const uri = await this.ensureOpenFromDisk(absPath);
    const query = () =>
      withTimeout<Location[] | null>(
        this.conn!.sendRequest(ReferencesRequest.type, {
          textDocument: { uri },
          position: { line: Math.max(0, line1Based - 1), character: Math.max(0, char0Based) },
          context: { includeDeclaration: false }
        }) as Promise<Location[] | null>,
        4500,
        'references'
      ).catch(() => null);

    let res = await query();
    if (!res || res.length === 0) {
      await new Promise((r) => setTimeout(r, 350));
      res = await query();
    }
    return this.mapLocations(res);
  }

  async documentSymbols(absPath: string): Promise<Array<DocumentSymbol | SymbolInformation>> {
    if (!this.conn) return [];
    const uri = await this.ensureOpenFromDisk(absPath);
    const res = await withTimeout<Array<DocumentSymbol | SymbolInformation> | null>(
      this.conn.sendRequest(DocumentSymbolRequest.type, { textDocument: { uri } }) as Promise<
        Array<DocumentSymbol | SymbolInformation> | null
      >,
      3500,
      'documentSymbol'
    ).catch(() => null);
    return Array.isArray(res) ? res : [];
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    try {
      if (this.conn) {
        await Promise.race([
          this.conn.sendRequest(ShutdownRequest.type),
          new Promise<void>((r) => setTimeout(r, 1500))
        ]).catch(() => {});
        await this.conn.sendNotification(ExitNotification.type).catch(() => {});
        this.conn.dispose();
      }
    } catch {}
    try {
      if (this.proc && !this.proc.killed) {
        this.proc.kill('SIGTERM');
      }
    } catch {}
    if (this.spec.tempDataDir) {
      try {
        fs.rmSync(this.spec.tempDataDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

export class LspManager {
  private clients = new Map<string, LspClient | null>();
  private inFlight = new Map<string, Promise<LspClient | null>>();
  private usedEngines = new Set<string>();

  async getClient(repoDir: string, language: RepoLanguage): Promise<LspClient | null> {
    if (language !== 'typescript' && language !== 'java' && language !== 'go') {
      return null;
    }
    const resolvedDir = path.resolve(repoDir);
    const key = `${process.platform === 'win32' ? resolvedDir.toLowerCase() : resolvedDir}::${language}`;

    if (this.clients.has(key)) {
      return this.clients.get(key) ?? null;
    }
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const startPromise = (async (): Promise<LspClient | null> => {
      const spec = resolveServerSpec(language, resolvedDir);
      if (!spec) {
        this.clients.set(key, null);
        return null;
      }
      const client = new LspClient(spec, resolvedDir);
      try {
        await client.start();
        this.clients.set(key, client);
        this.usedEngines.add(client.engineName);
        return client;
      } catch {
        await client.dispose().catch(() => {});
        this.clients.set(key, null);
        return null;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, startPromise);
    return startPromise;
  }

  static probeAvailableLanguages(sampleDir = process.cwd()): Record<LspLanguage, boolean> {
    return {
      typescript: resolveServerSpec('typescript', sampleDir) !== null,
      java: resolveServerSpec('java', sampleDir) !== null,
      go: resolveServerSpec('go', sampleDir) !== null
    };
  }

  getUsedEngines(): string[] {
    return Array.from(this.usedEngines);
  }

  async disposeAll(): Promise<void> {
    const list = Array.from(this.clients.values()).filter((c): c is LspClient => c !== null);
    this.clients.clear();
    await Promise.all(list.map((c) => c.dispose().catch(() => {})));
  }
}
