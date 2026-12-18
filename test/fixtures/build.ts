/** Builds deterministic git and jj fixture repositories under one root. */
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** Absolute paths of every fixture repository. */
export interface FixtureLayout {
  readonly root: string;
  readonly alphaGit: string;
  readonly betaJj: string;
  readonly gammaColocated: string;
  readonly deltaOuter: string;
  readonly deltaInner: string;
  readonly epsilonMain: string;
  readonly epsilonLinked: string;
  readonly zetaBare: string;
  readonly etaNotRepo: string;
}

interface Author {
  readonly name: string;
  readonly email: string;
}

export const ME: Author = { name: 'terezi', email: 'jules@foxtails.me' };
export const OTHER: Author = { name: 'someone', email: 'someone@example.com' };
export const OTHER_ORG_REMOTE = 'https://github.com/other-org/beta.git';
export const MY_REMOTE = 'https://github.com/estyseesghosts/alpha.git';

async function run(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>> = {},
): Promise<void> {
  const proc = Bun.spawn({
    cmd: [...argv],
    cwd,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
  if (exitCode !== 0) {
    throw new Error(`command failed (${exitCode}): ${argv.join(' ')}\n${stderr}`);
  }
}

async function write(path: string, content: string): Promise<void> {
  await Bun.write(path, content);
}

async function gitCommit(
  repo: string,
  file: string,
  message: string,
  author: Author,
): Promise<void> {
  await write(join(repo, file), `${message}\n`);
  await run(['git', 'add', '-A'], repo);
  await run(['git', 'commit', '--quiet', '-m', message], repo, {
    GIT_AUTHOR_NAME: author.name,
    GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: author.name,
    GIT_COMMITTER_EMAIL: author.email,
  });
}

/** Sets a repository-local git identity so tests never depend on the machine's global config. */
export async function configureGitIdentity(repo: string): Promise<void> {
  await run(['git', 'config', 'user.name', ME.name], repo);
  await run(['git', 'config', 'user.email', ME.email], repo);
}

async function jjCommit(
  repo: string,
  file: string,
  message: string,
  author: Author,
): Promise<void> {
  await write(join(repo, file), `${message}\n`);
  await run(['jj', 'commit', '-m', message], repo, {
    JJ_USER: author.name,
    JJ_EMAIL: author.email,
  });
}

/**
 * Creates the fixture tree: a git repo with mixed authors and a matching
 * remote, a non-colocated jj repo, a colocated one, nested repos, a linked
 * worktree, a bare repo, and a plain directory.
 */
export async function buildFixtures(root: string): Promise<FixtureLayout> {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  const alphaGit = join(root, 'alpha-git');
  await run(['git', 'init', '--quiet', '--initial-branch=main', alphaGit], root);
  await configureGitIdentity(alphaGit);
  await gitCommit(alphaGit, 'one.txt', 'first', ME);
  await gitCommit(alphaGit, 'two.txt', 'second', ME);
  await gitCommit(alphaGit, 'three.txt', 'third', OTHER);
  await run(['git', 'remote', 'add', 'origin', MY_REMOTE], alphaGit);

  const betaJj = join(root, 'beta-jj');
  // jj 0.48 colocates by default; this fixture exercises the non-colocated shape.
  await run(['jj', '--config', 'git.colocate=false', 'git', 'init', betaJj], root, {
    JJ_USER: ME.name,
    JJ_EMAIL: ME.email,
  });
  await jjCommit(betaJj, 'one.txt', 'first', ME);
  await jjCommit(betaJj, 'two.txt', 'second', ME);
  await run(['jj', 'git', 'remote', 'add', 'origin', OTHER_ORG_REMOTE], betaJj);

  const gammaColocated = join(root, 'gamma-colocated');
  await run(['jj', 'git', 'init', '--colocate', gammaColocated], root);
  await jjCommit(gammaColocated, 'one.txt', 'first', ME);

  const deltaOuter = join(root, 'delta-outer');
  await run(['git', 'init', '--quiet', '--initial-branch=main', deltaOuter], root);
  await configureGitIdentity(deltaOuter);
  await gitCommit(deltaOuter, 'outer.txt', 'outer', ME);
  const deltaInner = join(deltaOuter, 'inner');
  await run(['git', 'init', '--quiet', '--initial-branch=main', deltaInner], root);
  await configureGitIdentity(deltaInner);
  await gitCommit(deltaInner, 'inner.txt', 'inner', ME);

  const epsilonMain = join(root, 'epsilon-main');
  await run(['git', 'init', '--quiet', '--initial-branch=main', epsilonMain], root);
  await configureGitIdentity(epsilonMain);
  await gitCommit(epsilonMain, 'main.txt', 'main', ME);
  const epsilonLinked = join(root, 'epsilon-linked');
  await run(['git', 'worktree', 'add', '--quiet', '-b', 'topic', epsilonLinked], epsilonMain);
  await gitCommit(epsilonLinked, 'linked.txt', 'linked', ME);

  const zetaBare = join(root, 'zeta-bare.git');
  await run(['git', 'init', '--bare', '--quiet', zetaBare], root);

  const etaNotRepo = join(root, 'eta-not-repo');
  await mkdir(etaNotRepo, { recursive: true });

  return {
    root,
    alphaGit,
    betaJj,
    gammaColocated,
    deltaOuter,
    deltaInner,
    epsilonMain,
    epsilonLinked,
    zetaBare,
    etaNotRepo,
  };
}
