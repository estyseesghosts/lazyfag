/** Filesystem discovery, classification and grouping of git and jj repos. */
import type { Dirent } from 'node:fs';
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { unknownOwnership } from '../domain/ownership.ts';
import type { JjInfo, RemoteInfo, Repo, RepoGroup, RepoKind } from '../domain/repo.ts';
import { readGitRemotes, resolveGitDirs } from '../vcs/git/read.ts';
import { readJjRemotes } from '../vcs/jj/read.ts';
import { parseRemoteUrl, type RawRemote } from '../vcs/remote.ts';

/** Directory names never descended into during discovery. */
export const DEFAULT_IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  'node_modules',
  '.cache',
  '.venv',
  'venv',
  '__pycache__',
  'target',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.gradle',
  '.m2',
  '.terraform',
  'vendor',
]);

/** Options for one discovery scan. */
export interface DiscoverOptions {
  readonly root: string;
  readonly maxDepth: number;
  readonly ignoredNames?: ReadonlySet<string>;
}

/** Everything one scan produced. */
export interface DiscoveryResult {
  readonly root: string;
  readonly repos: readonly Repo[];
  readonly groups: readonly RepoGroup[];
  readonly warnings: readonly string[];
}

interface Candidate {
  readonly dir: string;
  readonly kind: RepoKind;
  readonly worktreePath: string | null;
  readonly gitDir: string;
  readonly commonDir: string;
  readonly isBare: boolean;
  readonly jj: JjInfo | null;
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/** True when a directory has the on-disk shape of a bare git repository. */
async function looksBare(dir: string): Promise<boolean> {
  return (
    (await pathExists(join(dir, 'HEAD'))) &&
    (await pathExists(join(dir, 'objects'))) &&
    (await pathExists(join(dir, 'refs')))
  );
}

async function readText(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return '';
  }
}

/**
 * Resolves a .jj directory into workspace metadata, or undefined when it is
 * not a git-backed jj repository.
 */
async function readJjInfo(dir: string): Promise<JjInfo | undefined> {
  const dotJj = join(dir, '.jj');
  const repoPath = join(dotJj, 'repo');
  let repoDir: string;
  let isMainWorkspace: boolean;
  try {
    const entry = await stat(repoPath);
    if (entry.isDirectory()) {
      repoDir = repoPath;
      isMainWorkspace = true;
    } else if (entry.isFile()) {
      const content = (await readText(repoPath)).trim();
      if (content === '') {
        return undefined;
      }
      repoDir = resolve(dotJj, content);
      isMainWorkspace = false;
    } else {
      return undefined;
    }
  } catch {
    return undefined;
  }
  const storeDir = join(repoDir, 'store');
  const storeType = (await readText(join(storeDir, 'type'))).trim();
  if (storeType !== 'git') {
    return undefined;
  }
  const gitTarget = (await readText(join(storeDir, 'git_target'))).trim();
  const storeGitDir = gitTarget === '' ? join(storeDir, 'git') : resolve(storeDir, gitTarget);
  let colocated = false;
  try {
    colocated = (await realpath(storeGitDir)) === (await realpath(join(dir, '.git')));
  } catch {
    // No .git to compare against: the workspace is not colocated.
  }
  return { workspacePath: dir, repoDir, storeGitDir, colocated, isMainWorkspace };
}

/** Classifies a .git file as a linked worktree, a submodule, or a plain repo. */
async function classifyDotGitFile(dir: string): Promise<RepoKind> {
  const content = await readText(join(dir, '.git'));
  const match = /^gitdir:\s*(.+)$/m.exec(content);
  const gitDir = match?.[1]?.trim() ?? '';
  if (gitDir.includes(`${sep}worktrees${sep}`)) {
    return 'worktree';
  }
  if (gitDir.includes(`${sep}modules${sep}`)) {
    return 'submodule';
  }
  return 'normal';
}

async function classifyDirectory(dir: string): Promise<Candidate | undefined> {
  const jj = await readJjInfo(dir);
  const dotGit = join(dir, '.git');
  const hasDotGit = await pathExists(dotGit);
  if (jj !== undefined) {
    let gitDir = jj.storeGitDir;
    let commonDir = jj.storeGitDir;
    let kind: RepoKind = 'normal';
    if (hasDotGit) {
      const resolved = await resolveGitDirs(dir);
      if (resolved !== undefined) {
        gitDir = resolved.gitDir;
        commonDir = resolved.commonDir;
      }
      if ((await stat(dotGit)).isFile()) {
        kind = await classifyDotGitFile(dir);
      }
    }
    return { dir, kind, worktreePath: dir, gitDir, commonDir, isBare: false, jj };
  }
  if (hasDotGit) {
    const resolved = await resolveGitDirs(dir);
    if (resolved === undefined) {
      return undefined;
    }
    const kind: RepoKind = (await stat(dotGit)).isFile() ? await classifyDotGitFile(dir) : 'normal';
    return {
      dir,
      kind,
      worktreePath: dir,
      gitDir: resolved.gitDir,
      commonDir: resolved.commonDir,
      isBare: false,
      jj: null,
    };
  }
  if (await looksBare(dir)) {
    // A bare repo has no worktree; passing one would make git report non-bare.
    const resolved = await resolveGitDirs(dir, dir, null);
    if (resolved?.isBare === true) {
      return {
        dir,
        kind: 'bare',
        worktreePath: null,
        gitDir: resolved.gitDir,
        commonDir: resolved.commonDir,
        isBare: true,
        jj: null,
      };
    }
  }
  return undefined;
}

function toRemoteInfo(raw: RawRemote): RemoteInfo {
  const parsed = parseRemoteUrl(raw.url);
  return {
    name: raw.name,
    displayUrl: parsed?.displayUrl ?? raw.url,
    host: parsed?.host ?? '',
    owner: parsed?.owner ?? null,
    repo: parsed?.repo ?? null,
  };
}

async function readRemotes(candidate: Candidate): Promise<RemoteInfo[]> {
  const raw =
    candidate.jj === null
      ? await readGitRemotes({ gitDir: candidate.gitDir, worktreePath: candidate.worktreePath })
      : await readJjRemotes(candidate.jj.workspacePath);
  return raw.map((remote) => toRemoteInfo(remote));
}

function toRepo(candidate: Candidate, root: string, remotes: readonly RemoteInfo[]): Repo {
  const base = candidate.worktreePath ?? candidate.gitDir;
  const relativePath = relative(root, base).split(sep).join('/');
  return {
    id: relativePath === '' ? '.' : relativePath,
    kind: candidate.kind,
    worktreePath: candidate.worktreePath,
    gitDir: candidate.gitDir,
    commonDir: candidate.commonDir,
    isBare: candidate.isBare,
    jj: candidate.jj,
    remotes,
    ownership: unknownOwnership(),
  };
}

function isInside(parent: string, child: string): boolean {
  return child.startsWith(`${parent}${sep}`);
}

/** Finds the closest repository that encloses another one, if any. */
function findParent(repo: Repo, repos: readonly Repo[]): Repo | undefined {
  if (repo.worktreePath === null) {
    return undefined;
  }
  if (repo.jj !== null && !repo.jj.isMainWorkspace) {
    return repos.find(
      (other) =>
        other !== repo &&
        other.jj !== null &&
        other.jj.repoDir === repo.jj?.repoDir &&
        other.jj.isMainWorkspace,
    );
  }
  if (repo.kind === 'worktree') {
    return repos.find(
      (other) =>
        other !== repo &&
        other.worktreePath !== null &&
        other.commonDir === repo.commonDir &&
        other.worktreePath !== repo.worktreePath,
    );
  }
  let best: Repo | undefined;
  for (const other of repos) {
    if (other === repo || other.worktreePath === null) {
      continue;
    }
    if (!isInside(other.worktreePath, repo.worktreePath)) {
      continue;
    }
    if (best === undefined || other.worktreePath.length > (best.worktreePath?.length ?? 0)) {
      best = other;
    }
  }
  return best;
}

function groupRepos(repos: readonly Repo[]): RepoGroup[] {
  const children = new Map<string, Repo[]>();
  const roots: Repo[] = [];
  for (const repo of repos) {
    const parent = findParent(repo, repos);
    if (parent === undefined) {
      roots.push(repo);
    } else {
      const list = children.get(parent.id) ?? [];
      list.push(repo);
      children.set(parent.id, list);
    }
  }
  roots.sort((left, right) => left.id.localeCompare(right.id));
  return roots.map((root) => ({
    root,
    children: (children.get(root.id) ?? []).sort((left, right) => left.id.localeCompare(right.id)),
  }));
}

/**
 * Scans root for git and jj repositories, classifies each one, and groups
 * related repositories. Never follows a symlink outside root and never
 * descends into .git or .jj.
 */
export async function discoverRepos(options: DiscoverOptions): Promise<DiscoveryResult> {
  const root = await realpath(options.root);
  const ignored = options.ignoredNames ?? DEFAULT_IGNORED_DIRECTORIES;
  const warnings: string[] = [];
  const candidates: Candidate[] = [];
  const rootCandidate = await classifyDirectory(root);
  if (rootCandidate !== undefined) {
    candidates.push(rootCandidate);
  }
  const visited = new Set<string>([root]);
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let current = queue.shift();
  while (current !== undefined) {
    let entries: Dirent[];
    try {
      entries = await readdir(current.dir, { withFileTypes: true });
    } catch (error) {
      warnings.push(
        `cannot list ${current.dir}: ${error instanceof Error ? error.message : String(error)}`,
      );
      current = queue.shift();
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '.jj' || ignored.has(entry.name)) {
        continue;
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) {
        continue;
      }
      const path = join(current.dir, entry.name);
      let real: string;
      try {
        real = await realpath(path);
        if (!(await stat(real)).isDirectory()) {
          continue;
        }
      } catch {
        continue;
      }
      if ((real !== root && !isInside(root, real)) || visited.has(real)) {
        continue;
      }
      visited.add(real);
      const candidate = await classifyDirectory(real);
      if (candidate !== undefined) {
        candidates.push(candidate);
      }
      if (current.depth + 1 < options.maxDepth) {
        queue.push({ dir: real, depth: current.depth + 1 });
      }
    }
    current = queue.shift();
  }
  const repos: Repo[] = [];
  for (const candidate of candidates) {
    const remotes = await readRemotes(candidate);
    repos.push(toRepo(candidate, root, remotes));
  }
  repos.sort((left, right) => left.id.localeCompare(right.id));
  return { root, repos, groups: groupRepos(repos), warnings };
}
