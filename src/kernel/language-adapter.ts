import fs from 'node:fs';
import path from 'node:path';
import { exec, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import type { RepoLanguage } from './db';
import type { LspManager } from './lsp-client';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

export interface AstSymbolInfo {
  id: string;
  repo: string;
  path: string;
  name: string;
  kind: 'interface' | 'type' | 'function' | 'class' | 'const' | 'enum';
  signature: string;
  line: number;
}

export interface TypeCheckDiagnostic {
  file: string;
  line: number;
  column: number;
  code: number | string;
  message: string;
}

export interface GroundingReport {
  verified: number;
  invalid: number;
  validCitations: string[];
  invalidCitations: string[];
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.shark',
  '.shark-build',
  '.next',
  'target',
  'build',
  'out',
  'dist',
  '.settings',
  '__pycache__',
  '.venv',
  'venv'
]);

export function detectRepoLanguage(repoDir: string): RepoLanguage {
  const harnessPath = path.join(repoDir, '.shark', 'harness.json');
  if (fs.existsSync(harnessPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(harnessPath, 'utf-8'));
      if (['typescript', 'java', 'go', 'python', 'generic'].includes(parsed?.language)) {
        return parsed.language;
      }
    } catch {}
  }
  if (fs.existsSync(path.join(repoDir, 'go.mod'))) return 'go';
  if (
    fs.existsSync(path.join(repoDir, 'pom.xml')) ||
    fs.existsSync(path.join(repoDir, 'build.gradle')) ||
    fs.existsSync(path.join(repoDir, 'build.gradle.kts')) ||
    fs.existsSync(path.join(repoDir, '.project'))
  ) {
    return 'java';
  }
  if (fs.existsSync(path.join(repoDir, 'tsconfig.json')) || fs.existsSync(path.join(repoDir, 'package.json'))) {
    return 'typescript';
  }
  if (fs.existsSync(path.join(repoDir, 'pyproject.toml')) || fs.existsSync(path.join(repoDir, 'requirements.txt'))) {
    return 'python';
  }
  const files = listAllSourceFiles(repoDir, repoDir);
  if (files.some((f) => f.endsWith('.java'))) return 'java';
  if (files.some((f) => f.endsWith('.go'))) return 'go';
  if (files.some((f) => f.endsWith('.py'))) return 'python';
  if (files.some((f) => /\.(?:ts|tsx|js|jsx|mjs)$/.test(f))) return 'typescript';
  return 'generic';
}

export function getLanguageDisplayName(lang: RepoLanguage): string {
  switch (lang) {
    case 'java':
      return 'Java';
    case 'go':
      return 'Go';
    case 'python':
      return 'Python';
    case 'typescript':
      return 'TypeScript';
    default:
      return 'Polyglot';
  }
}

export function listAllSourceFiles(dir: string, baseDir = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listAllSourceFiles(full, baseDir));
    } else if (/\.(?:ts|tsx|js|jsx|mjs|java|go|py|rs)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      results.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

export function listFilteredRepoFiles(repoDir: string): string[] {
  const ignore = new Set([
    ...IGNORED_DIRS,
    'package-lock.json',
    'pnpm-lock.yaml',
    'yarn.lock',
    '.project',
    '.classpath'
  ]);
  const results: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignore.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        results.push(path.relative(repoDir, full).replace(/\\/g, '/'));
      }
    }
  };
  walk(repoDir);
  return results.sort();
}

export function normalizeRepoRelativePath(repo: string, rawPath: string): string {
  let clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  while (clean.startsWith(`${repo}/`)) {
    clean = clean.slice(repo.length + 1);
  }
  if (clean.includes('..')) {
    throw new Error(`Path traversal blocked: ${rawPath}`);
  }
  return clean;
}

export function extractTypeScriptSymbols(repoName: string, repoDir: string): AstSymbolInfo[] {
  const srcRoot = fs.existsSync(path.join(repoDir, 'src')) ? path.join(repoDir, 'src') : repoDir;
  const files = listAllSourceFiles(srcRoot, repoDir).filter((f) => /\.(?:ts|tsx|js|mjs)$/.test(f));
  const symbols: AstSymbolInfo[] = [];

  for (const relPath of files) {
    const fullPath = path.join(repoDir, relPath);
    const content = fs.readFileSync(fullPath, 'utf-8');
    const sf = ts.createSourceFile(fullPath, content, ts.ScriptTarget.Latest, true);
    const hasExportModifier = (node: ts.Node): boolean => {
      const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
      return Boolean(mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    };
    const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

    for (const stmt of sf.statements) {
      if (ts.isInterfaceDeclaration(stmt) && hasExportModifier(stmt)) {
        const members = stmt.members.map((m) => m.getText(sf).trim().replace(/\s+/g, ' ')).join('; ');
        symbols.push({
          id: `${repoName}/${relPath}#${stmt.name.text}`,
          repo: repoName,
          path: relPath,
          name: stmt.name.text,
          kind: 'interface',
          signature: `export interface ${stmt.name.text} { ${members} }`,
          line: lineOf(stmt)
        });
      } else if (ts.isTypeAliasDeclaration(stmt) && hasExportModifier(stmt)) {
        symbols.push({
          id: `${repoName}/${relPath}#${stmt.name.text}`,
          repo: repoName,
          path: relPath,
          name: stmt.name.text,
          kind: 'type',
          signature: stmt.getText(sf).trim().replace(/\s+/g, ' '),
          line: lineOf(stmt)
        });
      } else if (ts.isFunctionDeclaration(stmt) && hasExportModifier(stmt) && stmt.name) {
        const params = stmt.parameters.map((p) => p.getText(sf).trim()).join(', ');
        const ret = stmt.type ? `: ${stmt.type.getText(sf).trim()}` : '';
        symbols.push({
          id: `${repoName}/${relPath}#${stmt.name.text}`,
          repo: repoName,
          path: relPath,
          name: stmt.name.text,
          kind: 'function',
          signature: `export function ${stmt.name.text}(${params})${ret}`,
          line: lineOf(stmt)
        });
      } else if (ts.isClassDeclaration(stmt) && hasExportModifier(stmt) && stmt.name) {
        const methods = stmt.members
          .filter((m) => ts.isMethodDeclaration(m) && m.name)
          .map((m) => {
            const md = m as ts.MethodDeclaration;
            const params = md.parameters.map((p) => p.getText(sf).trim()).join(', ');
            const ret = md.type ? `: ${md.type.getText(sf).trim()}` : '';
            return `${md.name.getText(sf)}(${params})${ret}`;
          });
        symbols.push({
          id: `${repoName}/${relPath}#${stmt.name.text}`,
          repo: repoName,
          path: relPath,
          name: stmt.name.text,
          kind: 'class',
          signature: `export class ${stmt.name.text} { ${methods.join('; ')} }`,
          line: lineOf(stmt)
        });
      } else if (ts.isVariableStatement(stmt) && hasExportModifier(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) {
            const typeTxt = decl.type ? `: ${decl.type.getText(sf).trim()}` : '';
            symbols.push({
              id: `${repoName}/${relPath}#${decl.name.text}`,
              repo: repoName,
              path: relPath,
              name: decl.name.text,
              kind: 'const',
              signature: `export const ${decl.name.text}${typeTxt}`,
              line: lineOf(stmt)
            });
          }
        }
      } else if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        const spec = stmt.moduleSpecifier ? ` from ${stmt.moduleSpecifier.getText(sf)}` : '';
        for (const el of stmt.exportClause.elements) {
          symbols.push({
            id: `${repoName}/${relPath}#${el.name.text}`,
            repo: repoName,
            path: relPath,
            name: el.name.text,
            kind: 'type',
            signature: `export { ${el.getText(sf)} }${spec}`,
            line: lineOf(stmt)
          });
        }
      }
    }
  }
  return symbols;
}

export function extractJavaSymbols(repoName: string, repoDir: string): AstSymbolInfo[] {
  const mainJavaDir = path.join(repoDir, 'src', 'main', 'java');
  const searchRoot = fs.existsSync(mainJavaDir) ? mainJavaDir : path.join(repoDir, 'src');
  const files = listAllSourceFiles(searchRoot, repoDir).filter(
    (f) => f.endsWith('.java') && !f.startsWith('src/test/')
  );
  const symbols: AstSymbolInfo[] = [];

  for (const relPath of files) {
    const content = fs.readFileSync(path.join(repoDir, relPath), 'utf-8');
    const lines = content.split(/\r?\n/);
    let currentType: string | null = null;
    let inInterface = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNo = i + 1;
      const typeMatch = line.match(
        /^\s*(?:public\s+)?(?:abstract\s+|final\s+|sealed\s+)?(class|interface|record|enum)\s+([A-Z][A-Za-z0-9_]*)(.*)$/
      );
      if (typeMatch) {
        const [, rawKind, typeName, rest] = typeMatch;
        if (!currentType) {
          currentType = typeName;
          inInterface = rawKind === 'interface';
        }
        const kind: AstSymbolInfo['kind'] =
          rawKind === 'interface' ? 'interface' : rawKind === 'enum' ? 'enum' : rawKind === 'record' ? 'type' : 'class';
        let sig = `public ${rawKind} ${typeName}`;
        if (rawKind === 'record') {
          const joined = lines.slice(i, Math.min(lines.length, i + 10)).join(' ').replace(/\s+/g, ' ');
          const recMatch = joined.match(/record\s+[A-Za-z0-9_]+\s*\(([^)]*)\)/);
          if (recMatch) sig = `public record ${typeName}(${recMatch[1].trim()})`;
        } else {
          const cleanRest = rest.replace(/\{.*$/, '').trim();
          sig = `public ${rawKind} ${typeName}${cleanRest ? ` ${cleanRest}` : ''}`;
        }
        symbols.push({
          id: `${repoName}/${relPath}#${typeName}`,
          repo: repoName,
          path: relPath,
          name: typeName,
          kind,
          signature: sig,
          line: lineNo
        });
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('@') || trimmed.startsWith('return ')) {
        continue;
      }
      const methodPattern = inInterface
        ? /^\s*(?:public\s+|default\s+|static\s+)?([A-Za-z0-9_<>\[\], ?]+)\s+([a-z][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:\{|;)/
        : /^\s*public\s+(?:static\s+|final\s+|synchronized\s+)?([A-Za-z0-9_<>\[\], ?]+)\s+([a-z][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:throws\s+[A-Za-z0-9_,\s]+)?\{/;

      const methodMatch = line.match(methodPattern);
      if (methodMatch) {
        const [, retType, methodName, params] = methodMatch;
        if (['if', 'for', 'while', 'switch', 'catch', 'synchronized'].includes(methodName)) continue;
        const owner = currentType ? `${currentType}.` : '';
        symbols.push({
          id: `${repoName}/${relPath}#${owner}${methodName}`,
          repo: repoName,
          path: relPath,
          name: methodName,
          kind: 'function',
          signature: `public ${retType.trim()} ${owner}${methodName}(${params.trim()})`,
          line: lineNo
        });
      }
    }
  }
  return symbols;
}

export function extractGoSymbols(repoName: string, repoDir: string): AstSymbolInfo[] {
  const files = listAllSourceFiles(repoDir, repoDir).filter((f) => f.endsWith('.go') && !f.endsWith('_test.go'));
  const symbols: AstSymbolInfo[] = [];
  for (const relPath of files) {
    const lines = fs.readFileSync(path.join(repoDir, relPath), 'utf-8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNo = i + 1;
      const typeMatch = line.match(/^type\s+([A-Z][A-Za-z0-9_]*)\s+(struct|interface)\b/);
      if (typeMatch) {
        symbols.push({
          id: `${repoName}/${relPath}#${typeMatch[1]}`,
          repo: repoName,
          path: relPath,
          name: typeMatch[1],
          kind: typeMatch[2] === 'interface' ? 'interface' : 'type',
          signature: line.replace(/\{.*$/, '').trim(),
          line: lineNo
        });
        continue;
      }
      const funcMatch = line.match(/^func\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]*)\s*\(/);
      if (funcMatch) {
        symbols.push({
          id: `${repoName}/${relPath}#${funcMatch[1]}`,
          repo: repoName,
          path: relPath,
          name: funcMatch[1],
          kind: 'function',
          signature: line.replace(/\{.*$/, '').trim(),
          line: lineNo
        });
      }
    }
  }
  return symbols;
}

export function extractPythonSymbols(repoName: string, repoDir: string): AstSymbolInfo[] {
  const files = listAllSourceFiles(repoDir, repoDir).filter((f) => f.endsWith('.py'));
  const symbols: AstSymbolInfo[] = [];
  for (const relPath of files) {
    const lines = fs.readFileSync(path.join(repoDir, relPath), 'utf-8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNo = i + 1;
      const cls = line.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (cls) {
        symbols.push({
          id: `${repoName}/${relPath}#${cls[1]}`,
          repo: repoName,
          path: relPath,
          name: cls[1],
          kind: 'class',
          signature: line.replace(/:.*$/, '').trim(),
          line: lineNo
        });
      }
      const fn = line.match(/^(?:async\s+)?def\s+([a-zA-Z][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
      if (fn && !fn[1].startsWith('_')) {
        symbols.push({
          id: `${repoName}/${relPath}#${fn[1]}`,
          repo: repoName,
          path: relPath,
          name: fn[1],
          kind: 'function',
          signature: line.replace(/:.*$/, '').trim(),
          line: lineNo
        });
      }
    }
  }
  return symbols;
}

export function extractRepoSymbols(repoName: string, repoDir: string, langHint?: RepoLanguage): AstSymbolInfo[] {
  const lang = langHint ?? detectRepoLanguage(repoDir);
  if (lang === 'java') return extractJavaSymbols(repoName, repoDir);
  if (lang === 'go') return extractGoSymbols(repoName, repoDir);
  if (lang === 'python') return extractPythonSymbols(repoName, repoDir);
  return extractTypeScriptSymbols(repoName, repoDir);
}

export function extractLockedContractSummary(repoName: string, repoDir: string, filterPaths?: string[]): string {
  const syms = extractRepoSymbols(repoName, repoDir);
  const filtered = filterPaths && filterPaths.length > 0 ? syms.filter((s) => filterPaths.includes(s.path)) : syms;
  if (filtered.length === 0) return '';
  const byFile = new Map<string, AstSymbolInfo[]>();
  for (const s of filtered) {
    const list = byFile.get(s.path) ?? [];
    list.push(s);
    byFile.set(s.path, list);
  }
  const lines: string[] = [];
  for (const [filePath, items] of byFile.entries()) {
    lines.push(`${repoName}/${filePath}:`);
    for (const item of items) {
      lines.push(`  ${item.signature}`);
    }
  }
  return lines.join('\n');
}

export function formatDiagnosticsText(diags: TypeCheckDiagnostic[]): string {
  return diags
    .map((d) => {
      const codeLabel = typeof d.code === 'number' ? `TS${d.code}` : d.code;
      return `${d.file}(${d.line},${d.column}): ${codeLabel}: ${d.message}`;
    })
    .join('\n');
}

export interface BlueprintCommands {
  typecheckCmd?: string;
  testCmd?: string;
  lintCmd?: string;
  maintenanceCmd?: string;
}

export function parseBlueprintCommands(blueprintYaml: string, repoDir: string): BlueprintCommands {
  const cmds: BlueprintCommands = {};
  const harnessPath = path.join(repoDir, '.shark', 'harness.json');
  if (fs.existsSync(harnessPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(harnessPath, 'utf-8'));
      if (parsed.typecheckCmd) cmds.typecheckCmd = parsed.typecheckCmd;
      if (parsed.testCmd) cmds.testCmd = parsed.testCmd;
      if (parsed.lintCmd) cmds.lintCmd = parsed.lintCmd;
    } catch {}
  }

  if (blueprintYaml.trim()) {
    // Support simple JSON blueprint or Devin YAML blueprint keys (typecheck / build / test / lint / maintenance)
    try {
      const asJson = JSON.parse(blueprintYaml);
      if (asJson.typecheckCmd) cmds.typecheckCmd = asJson.typecheckCmd;
      if (asJson.testCmd) cmds.testCmd = asJson.testCmd;
      if (asJson.lintCmd) cmds.lintCmd = asJson.lintCmd;
      if (asJson.maintenanceCmd) cmds.maintenanceCmd = asJson.maintenanceCmd;
      return cmds;
    } catch {}

    const extractNamedCmd = (name: string): string | undefined => {
      const re = new RegExp(`-\\s*name:\\s*${name}[\\s\\S]*?contents:\\s*\\|?\\s*\\n\\s+([^\\n#]+)`, 'i');
      const m = blueprintYaml.match(re);
      return m?.[1]?.trim();
    };
    cmds.testCmd = extractNamedCmd('test') ?? cmds.testCmd;
    cmds.typecheckCmd = extractNamedCmd('typecheck') ?? extractNamedCmd('build') ?? cmds.typecheckCmd;
    cmds.lintCmd = extractNamedCmd('lint') ?? cmds.lintCmd;
  }
  return cmds;
}

function checkTypeScriptProgram(repoDir: string): { ok: boolean; diagnostics: TypeCheckDiagnostic[] } {
  const tsconfigPath = path.join(repoDir, 'tsconfig.json');
  if (!fs.existsSync(tsconfigPath)) {
    return { ok: true, diagnostics: [] };
  }
  const configRead = ts.readConfigFile(tsconfigPath, (p) => fs.readFileSync(p, 'utf-8'));
  if (configRead.error) {
    return {
      ok: false,
      diagnostics: [
        {
          file: 'tsconfig.json',
          line: 1,
          column: 1,
          code: configRead.error.code,
          message: ts.flattenDiagnosticMessageText(configRead.error.messageText, '\n')
        }
      ]
    };
  }
  const parsed = ts.parseJsonConfigFileContent(configRead.config, ts.sys, repoDir);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const rawDiagnostics = ts.getPreEmitDiagnostics(program);
  const diagnostics: TypeCheckDiagnostic[] = rawDiagnostics
    .filter((d) => d.category === ts.DiagnosticCategory.Error)
    .map((d) => {
      if (d.file && d.start !== undefined) {
        const pos = d.file.getLineAndCharacterOfPosition(d.start);
        const rel = path.relative(repoDir, d.file.fileName).replace(/\\/g, '/');
        return {
          file: rel,
          line: pos.line + 1,
          column: pos.character + 1,
          code: d.code,
          message: ts.flattenDiagnosticMessageText(d.messageText, '\n')
        };
      }
      return {
        file: '<program>',
        line: 1,
        column: 1,
        code: d.code,
        message: ts.flattenDiagnosticMessageText(d.messageText, '\n')
      };
    });
  return { ok: diagnostics.length === 0, diagnostics };
}

function listJavaFiles(repoDir: string): string[] {
  return listAllSourceFiles(path.join(repoDir, 'src'), repoDir).filter((f) => f.endsWith('.java'));
}

async function checkJavaCompiler(repoDir: string): Promise<{ ok: boolean; diagnostics: TypeCheckDiagnostic[]; rawOutput: string }> {
  if (fs.existsSync(path.join(repoDir, 'pom.xml'))) {
    try {
      await execAsync('mvn -q test-compile', { cwd: repoDir, timeout: 60_000 });
      return { ok: true, diagnostics: [], rawOutput: 'mvn test-compile OK' };
    } catch (err: any) {
      const out = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}`.trim();
      if (!out.includes('is not recognized') && !out.includes('not found')) {
        return {
          ok: false,
          diagnostics: [{ file: '<mvn>', line: 1, column: 1, code: 'MVN', message: out.slice(0, 800) }],
          rawOutput: out
        };
      }
    }
  }

  const javaFiles = listJavaFiles(repoDir);
  if (javaFiles.length === 0) return { ok: true, diagnostics: [], rawOutput: 'No Java files found.' };
  const buildDir = path.join(repoDir, '.shark-build');
  fs.mkdirSync(buildDir, { recursive: true });
  try {
    await execFileAsync('javac', ['-Xlint:none', '-d', '.shark-build', ...javaFiles], {
      cwd: repoDir,
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024
    });
    return { ok: true, diagnostics: [], rawOutput: 'javac OK' };
  } catch (err: any) {
    const out = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}`.trim();
    const diagnostics: TypeCheckDiagnostic[] = [];
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^(.+?\.java):(\d+):\s*error:\s*(.+)$/);
      if (m) {
        const rel = path.isAbsolute(m[1]) ? path.relative(repoDir, m[1]).replace(/\\/g, '/') : m[1].replace(/\\/g, '/');
        diagnostics.push({ file: rel, line: Number(m[2]), column: 1, code: 'JAVAC', message: m[3].trim() });
      }
    }
    if (diagnostics.length === 0 && out) {
      diagnostics.push({ file: '<javac>', line: 1, column: 1, code: 'JAVAC', message: out.slice(0, 600) });
    }
    return { ok: false, diagnostics, rawOutput: out };
  }
}

export async function checkRepoSyntaxAndTypes(
  repoDir: string,
  opts?: {
    language?: RepoLanguage;
    lspManager?: LspManager;
    changedRelPaths?: string[];
    fullCheck?: boolean;
    blueprintYaml?: string;
  }
): Promise<{ ok: boolean; diagnostics: TypeCheckDiagnostic[]; engine: string }> {
  const lang = opts?.language ?? detectRepoLanguage(repoDir);

  if (lang === 'typescript') {
    if (!opts?.fullCheck && opts?.lspManager && opts.changedRelPaths?.length) {
      const client = await opts.lspManager.getClient(repoDir, 'typescript');
      if (client) {
        const errors: TypeCheckDiagnostic[] = [];
        for (const rel of opts.changedRelPaths) {
          if (!/\.(?:ts|tsx)$/.test(rel)) continue;
          const full = path.resolve(repoDir, rel);
          if (!fs.existsSync(full)) continue;
          const diags = await client.syncAndGetDiagnostics(full, fs.readFileSync(full, 'utf-8'));
          for (const d of diags) {
            if (d.severity === 'error') {
              errors.push({ file: d.file, line: d.line, column: d.column, code: d.code, message: d.message });
            }
          }
        }
        return { ok: errors.length === 0, diagnostics: errors, engine: client.engineName };
      }
    }
    const tsRes = checkTypeScriptProgram(repoDir);
    return { ...tsRes, engine: 'tsc' };
  }

  if (lang === 'java') {
    let lspResponded = false;
    if (!opts?.fullCheck && opts?.lspManager && opts.changedRelPaths?.length) {
      const client = await opts.lspManager.getClient(repoDir, 'java');
      if (client) {
        lspResponded = true;
        const lspErrors: TypeCheckDiagnostic[] = [];
        for (const rel of opts.changedRelPaths) {
          if (!rel.endsWith('.java')) continue;
          const full = path.resolve(repoDir, rel);
          if (!fs.existsSync(full)) continue;
          const diags = await client.syncAndGetDiagnostics(full, fs.readFileSync(full, 'utf-8'));
          for (const d of diags) {
            if (d.severity === 'error') {
              lspErrors.push({ file: d.file, line: d.line, column: d.column, code: `LSP:${d.code}`, message: d.message });
            }
          }
        }
        if (lspErrors.length > 0) {
          return { ok: false, diagnostics: lspErrors, engine: client.engineName };
        }
      }
    }
    const jc = await checkJavaCompiler(repoDir);
    return { ok: jc.ok, diagnostics: jc.diagnostics, engine: lspResponded ? 'LSP:jdtls+javac' : 'javac' };
  }

  if (lang === 'go') {
    if (!opts?.fullCheck && opts?.lspManager && opts.changedRelPaths?.length) {
      const client = await opts.lspManager.getClient(repoDir, 'go');
      if (client) {
        const errors: TypeCheckDiagnostic[] = [];
        for (const rel of opts.changedRelPaths) {
          if (!rel.endsWith('.go')) continue;
          const full = path.resolve(repoDir, rel);
          if (!fs.existsSync(full)) continue;
          const diags = await client.syncAndGetDiagnostics(full, fs.readFileSync(full, 'utf-8'));
          for (const d of diags) {
            if (d.severity === 'error') {
              errors.push({ file: d.file, line: d.line, column: d.column, code: d.code, message: d.message });
            }
          }
        }
        return { ok: errors.length === 0, diagnostics: errors, engine: client.engineName };
      }
    }
    try {
      await execAsync('go vet ./...', { cwd: repoDir, timeout: 30_000 });
      return { ok: true, diagnostics: [], engine: 'go vet' };
    } catch (err: any) {
      const out = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}`.trim();
      return {
        ok: false,
        diagnostics: [{ file: '<go>', line: 1, column: 1, code: 'GO', message: out.slice(0, 800) }],
        engine: 'go vet'
      };
    }
  }

  const bp = parseBlueprintCommands(opts?.blueprintYaml ?? '', repoDir);
  if (bp.typecheckCmd) {
    try {
      await execAsync(bp.typecheckCmd, { cwd: repoDir, timeout: 60_000 });
      return { ok: true, diagnostics: [], engine: 'blueprint' };
    } catch (err: any) {
      const out = `${err?.stderr ?? ''}\n${err?.stdout ?? ''}`.trim();
      return {
        ok: false,
        diagnostics: [{ file: '<blueprint>', line: 1, column: 1, code: 'CHECK', message: out.slice(0, 800) }],
        engine: 'blueprint'
      };
    }
  }
  return { ok: true, diagnostics: [], engine: 'none' };
}

export async function runRepoTests(
  repoDir: string,
  opts?: { language?: RepoLanguage; blueprintYaml?: string }
): Promise<{ ok: boolean; output: string }> {
  const lang = opts?.language ?? detectRepoLanguage(repoDir);
  const bp = parseBlueprintCommands(opts?.blueprintYaml ?? '', repoDir);

  if (bp.testCmd && lang !== 'java') {
    try {
      const { stdout, stderr } = await execAsync(bp.testCmd, { cwd: repoDir, timeout: 90_000, maxBuffer: 4 * 1024 * 1024 });
      return { ok: true, output: `${stdout}\n${stderr}`.trim() };
    } catch (err: any) {
      const out = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`.trim();
      return { ok: false, output: out };
    }
  }

  if (lang === 'typescript') {
    const testDir = path.join(repoDir, 'tests');
    const testFiles = fs.existsSync(testDir)
      ? fs.readdirSync(testDir).filter((f) => f.endsWith('.test.ts')).map((f) => path.join('tests', f))
      : [];
    if (testFiles.length === 0) {
      return { ok: true, output: 'No test files found.' };
    }
    try {
      const { stdout, stderr } = await execFileAsync(process.execPath, ['--test', ...testFiles], {
        cwd: repoDir,
        timeout: 30_000,
        maxBuffer: 2 * 1024 * 1024
      });
      return { ok: true, output: `${stdout}\n${stderr}`.trim() };
    } catch (err: any) {
      return { ok: false, output: `${err?.stdout ?? ''}\n${err?.stderr ?? ''}\n${err?.message ?? ''}`.trim() };
    }
  }

  if (lang === 'java') {
    if (fs.existsSync(path.join(repoDir, 'pom.xml'))) {
      try {
        const { stdout, stderr } = await execAsync('mvn -q test', { cwd: repoDir, timeout: 90_000 });
        return { ok: true, output: `${stdout}\n${stderr}`.trim() || 'mvn test PASSED' };
      } catch (err: any) {
        const out = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim();
        if (!out.includes('is not recognized') && !out.includes('not found')) {
          return { ok: false, output: out };
        }
      }
    }
    const compileRes = await checkJavaCompiler(repoDir);
    if (!compileRes.ok) return { ok: false, output: `javac compilation failed:\n${compileRes.rawOutput}` };
    const testFiles = listJavaFiles(repoDir).filter(
      (f) => f.endsWith('Test.java') && (f.startsWith('src/test/') || f.startsWith('tests/'))
    );
    if (testFiles.length === 0) return { ok: true, output: 'No Java *Test.java files found.' };
    const outputs: string[] = [];
    for (const relTest of testFiles) {
      const content = fs.readFileSync(path.join(repoDir, relTest), 'utf-8');
      const pkgMatch = content.match(/^\s*package\s+([A-Za-z0-9_.]+)\s*;/m);
      const className = path.basename(relTest, '.java');
      const fqcn = pkgMatch ? `${pkgMatch[1]}.${className}` : className;
      try {
        const { stdout, stderr } = await execFileAsync('java', ['-ea', '-cp', '.shark-build', fqcn], {
          cwd: repoDir,
          timeout: 30_000,
          maxBuffer: 2 * 1024 * 1024
        });
        outputs.push(`${fqcn}:\n${stdout}\n${stderr}`.trim());
      } catch (err: any) {
        return { ok: false, output: `${fqcn} FAILED:\n${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim() };
      }
    }
    return { ok: true, output: outputs.join('\n\n') };
  }

  if (lang === 'go') {
    try {
      const { stdout, stderr } = await execAsync('go test -v ./...', { cwd: repoDir, timeout: 60_000 });
      return { ok: true, output: `${stdout}\n${stderr}`.trim() };
    } catch (err: any) {
      return { ok: false, output: `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim() };
    }
  }

  return { ok: true, output: 'No automated test command configured.' };
}

export function applySearchReplace(
  fileContent: string,
  search: string,
  replace: string,
  replaceAll = false
): { updated: string; matchMode: 'exact' | 'normalized_whitespace'; changedStartLine: number } {
  if (!search) throw new Error('`search` cannot be empty.');
  const normalizedContent = fileContent.replace(/\r\n/g, '\n');
  const normalizedSearch = search.replace(/\r\n/g, '\n');
  const normalizedReplace = replace.replace(/\r\n/g, '\n');

  const exactPositions: number[] = [];
  let cursor = 0;
  while (cursor <= normalizedContent.length) {
    const idx = normalizedContent.indexOf(normalizedSearch, cursor);
    if (idx === -1) break;
    exactPositions.push(idx);
    cursor = idx + Math.max(1, normalizedSearch.length);
  }
  if (exactPositions.length > 1 && !replaceAll) {
    throw new Error(`Found ${exactPositions.length} exact matches. Provide more context lines.`);
  }
  if (exactPositions.length >= 1) {
    const firstIdx = exactPositions[0];
    const changedStartLine = normalizedContent.slice(0, firstIdx).split('\n').length;
    const updated = replaceAll
      ? normalizedContent.split(normalizedSearch).join(normalizedReplace)
      : normalizedContent.slice(0, firstIdx) + normalizedReplace + normalizedContent.slice(firstIdx + normalizedSearch.length);
    return { updated, matchMode: 'exact', changedStartLine };
  }

  const contentLines = normalizedContent.split('\n');
  const searchLines = normalizedSearch.split('\n');
  while (searchLines.length > 1 && searchLines[searchLines.length - 1].trim() === '') searchLines.pop();
  const normLine = (l: string) => l.trim().replace(/\s+/g, ' ');
  const targetNorm = searchLines.map(normLine);
  const matchingStarts: number[] = [];
  for (let i = 0; i <= contentLines.length - targetNorm.length; i++) {
    if (targetNorm.every((t, j) => normLine(contentLines[i + j]) === t)) {
      matchingStarts.push(i);
    }
  }
  if (matchingStarts.length === 0) throw new Error('`search` block not found in file.');
  if (matchingStarts.length > 1 && !replaceAll) {
    throw new Error(`Found ${matchingStarts.length} approximate matches. Provide more context lines.`);
  }
  const replLines = normalizedReplace.split('\n');
  const nextLines = [...contentLines];
  for (let k = matchingStarts.length - 1; k >= 0; k--) {
    nextLines.splice(matchingStarts[k], targetNorm.length, ...replLines);
  }
  return { updated: nextLines.join('\n'), matchMode: 'normalized_whitespace', changedStartLine: matchingStarts[0] + 1 };
}

export function validateCitationsInText(
  repoRoots: Record<string, string>,
  text: string,
  defaultRepo?: string
): GroundingReport {
  const validSet = new Set<string>();
  const invalidSet = new Set<string>();
  const regex = /(?:([a-z0-9_-]+)\/)?((?:src|tests?|app|lib)\/[A-Za-z0-9_.\-\/]+\.(?:tsx?|jsx?|mjs|json|java|go|py|rs|xml|gradle|mod)|package\.json|pom\.xml|build\.gradle|go\.mod|README\.md|\.shark\/harness\.json):L?(\d+)(?:-L?(\d+))?/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const rawRepo = m[1];
    let relPath = m[2].replace(/\\/g, '/');
    const startLine = Number(m[3]);
    const endLine = m[4] ? Number(m[4]) : undefined;
    const repo = rawRepo && repoRoots[rawRepo] ? rawRepo : defaultRepo;
    if (!repo || !repoRoots[repo]) {
      invalidSet.add(m[0]);
      continue;
    }
    while (relPath.startsWith(`${repo}/`)) {
      relPath = relPath.slice(repo.length + 1);
    }
    const fullPath = path.resolve(repoRoots[repo], relPath);
    if (!fs.existsSync(fullPath)) {
      invalidSet.add(m[0]);
      continue;
    }
    const totalLines = fs.readFileSync(fullPath, 'utf-8').split(/\r?\n/).length;
    const lineOk =
      startLine >= 1 &&
      startLine <= totalLines &&
      (endLine === undefined || (endLine >= startLine && endLine <= totalLines));
    if (lineOk) {
      validSet.add(`${repo}/${relPath}:${startLine}${endLine ? `-${endLine}` : ''}`);
    } else {
      invalidSet.add(m[0]);
    }
  }
  return {
    verified: validSet.size,
    invalid: invalidSet.size,
    validCitations: Array.from(validSet),
    invalidCitations: Array.from(invalidSet)
  };
}
