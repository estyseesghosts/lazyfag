/**
 * Static source invariants: layer boundaries, exclusive APIs, and cycles.
 * Runs over source text, so it can test itself with synthetic files.
 */
import * as ts from 'typescript';

/** One source file to check. */
export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

/** One violated invariant. */
export interface Finding {
  readonly path: string;
  readonly rule: string;
  readonly detail: string;
}

const WRITE_FUNCTIONS: ReadonlySet<string> = new Set([
  'appendFile',
  'chmod',
  'copyFile',
  'cp',
  'link',
  'mkdir',
  'mkdtemp',
  'rename',
  'rm',
  'rmdir',
  'symlink',
  'truncate',
  'unlink',
  'utimes',
  'writeFile',
]);

/** Which layer each layer may import. Same-layer imports are always allowed. */
const ALLOWED_LAYER_EDGES: Readonly<Record<string, ReadonlySet<string>>> = {
  domain: new Set(['domain']),
  vcs: new Set(['domain', 'vcs']),
  discovery: new Set(['domain', 'vcs', 'discovery']),
  ownership: new Set(['domain', 'vcs', 'storage', 'discovery', 'ownership']),
  monitoring: new Set(['domain', 'vcs', 'discovery', 'ownership', 'storage', 'monitoring']),
  storage: new Set(['domain', 'storage']),
  writes: new Set(['domain', 'vcs', 'storage', 'writes']),
  github: new Set(['domain', 'storage', 'github']),
  server: new Set([
    'domain',
    'vcs',
    'discovery',
    'monitoring',
    'ownership',
    'storage',
    'writes',
    'server',
    'web',
  ]),
  web: new Set(['domain', 'web']),
};

function layerOf(path: string): string | null {
  return /^src\/([^/]+)\//.exec(path)?.[1] ?? null;
}

function isStorage(path: string): boolean {
  return path.startsWith('src/storage/');
}

function isWriteLayer(path: string): boolean {
  return path.startsWith('src/writes/');
}

function isGithub(path: string): boolean {
  return path.startsWith('src/github/');
}

function isExec(path: string): boolean {
  return path === 'src/vcs/exec.ts';
}

function resolveRelative(fromPath: string, specifier: string): string {
  const parts = fromPath.split('/');
  parts.pop();
  for (const segment of specifier.split('/')) {
    if (segment === '' || segment === '.') {
      continue;
    }
    if (segment === '..') {
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.join('/');
}

function parse(file: SourceFile): ts.SourceFile {
  return ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function visit(node: ts.Node, consumer: (node: ts.Node) => void): void {
  consumer(node);
  ts.forEachChild(node, (child) => {
    visit(child, consumer);
  });
}

function checkImports(
  file: SourceFile,
  source: ts.SourceFile,
  findings: Finding[],
  edges: Array<[string, string]>,
): void {
  const fromLayer = layerOf(file.path);
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) {
      continue;
    }
    const specifier = statement.moduleSpecifier;
    if (!ts.isStringLiteral(specifier)) {
      continue;
    }
    const modulePath = specifier.text;
    if (modulePath === 'node:child_process' && !isExec(file.path)) {
      findings.push({
        path: file.path,
        rule: 'spawn',
        detail: 'child_process may only be imported by src/vcs/exec.ts',
      });
    }
    if (fromLayer === 'domain' && (modulePath.startsWith('node:') || modulePath === 'bun')) {
      findings.push({
        path: file.path,
        rule: 'pure',
        detail: `domain is pure and must not import ${modulePath}`,
      });
    }
    if (!modulePath.startsWith('.')) {
      continue;
    }
    const target = resolveRelative(file.path, modulePath);
    const toLayer = layerOf(target);
    if (fromLayer === null || toLayer === null) {
      continue;
    }
    edges.push([fromLayer, toLayer]);
    const allowed = ALLOWED_LAYER_EDGES[fromLayer];
    if (allowed !== undefined && !allowed.has(toLayer)) {
      findings.push({
        path: file.path,
        rule: 'layer',
        detail: `${fromLayer} must not import ${toLayer} (${target})`,
      });
    }
  }
}

function checkApis(file: SourceFile, source: ts.SourceFile, findings: Finding[]): void {
  visit(source, (node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      const owner = node.expression.getText(source);
      if (owner === 'Bun' && name === 'spawn' && !isExec(file.path)) {
        findings.push({
          path: file.path,
          rule: 'spawn',
          detail: 'Bun.spawn may only be used by src/vcs/exec.ts',
        });
      }
      if (owner === 'Bun' && name === 'write' && !isStorage(file.path)) {
        findings.push({
          path: file.path,
          rule: 'fs-write',
          detail: 'Bun.write may only be used by src/storage',
        });
      }
      if (owner === 'process' && name === 'env' && !isExec(file.path)) {
        findings.push({
          path: file.path,
          rule: 'process-env',
          detail: 'process.env may only be read by src/vcs/exec.ts',
        });
      }
      if (WRITE_FUNCTIONS.has(name) && !isStorage(file.path)) {
        findings.push({
          path: file.path,
          rule: 'fs-write',
          detail: `${name} may only be called by src/storage`,
        });
      }
    }
    if (
      ts.isIdentifier(node) &&
      node.text === 'runGitWrite' &&
      !isWriteLayer(file.path) &&
      !isExec(file.path)
    ) {
      findings.push({
        path: file.path,
        rule: 'write-gateway',
        detail: 'runGitWrite may only be used by src/writes (the write gateway)',
      });
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const callee = node.expression.text;
      if (WRITE_FUNCTIONS.has(callee) && !isStorage(file.path)) {
        findings.push({
          path: file.path,
          rule: 'fs-write',
          detail: `${callee} may only be called by src/storage`,
        });
      }
      if (callee === 'fetch' && !isGithub(file.path)) {
        findings.push({
          path: file.path,
          rule: 'fetch',
          detail: 'fetch may only be used by src/github',
        });
      }
    }
  });
}

function findCycle(edges: ReadonlyArray<readonly [string, string]>): string[] | null {
  const graph = new Map<string, string[]>();
  for (const [from, to] of edges) {
    if (from === to) {
      continue;
    }
    const list = graph.get(from) ?? [];
    if (!list.includes(to)) {
      list.push(to);
      graph.set(from, list);
    }
  }
  const visiting = new Set<string>();
  const done = new Set<string>();
  const stack: string[] = [];
  function walk(node: string): string[] | null {
    if (visiting.has(node)) {
      const start = stack.indexOf(node);
      return [...stack.slice(start), node];
    }
    if (done.has(node)) {
      return null;
    }
    visiting.add(node);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const cycle = walk(next);
      if (cycle !== null) {
        return cycle;
      }
    }
    stack.pop();
    visiting.delete(node);
    done.add(node);
    return null;
  }
  for (const node of graph.keys()) {
    const cycle = walk(node);
    if (cycle !== null) {
      return cycle;
    }
  }
  return null;
}

/** Checks every file and returns all findings, sorted and deduplicated by position. */
export function checkSources(files: readonly SourceFile[]): Finding[] {
  const findings: Finding[] = [];
  const edges: Array<[string, string]> = [];
  for (const file of files) {
    const source = parse(file);
    checkImports(file, source, findings, edges);
    checkApis(file, source, findings);
  }
  const cycle = findCycle(edges);
  if (cycle !== null) {
    findings.push({ path: 'src', rule: 'cycle', detail: `layer cycle: ${cycle.join(' -> ')}` });
  }
  return findings.sort(
    (left, right) =>
      left.path.localeCompare(right.path) ||
      left.rule.localeCompare(right.rule) ||
      left.detail.localeCompare(right.detail),
  );
}
