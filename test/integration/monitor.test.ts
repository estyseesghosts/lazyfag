/** The monitor on real git and jj fixtures: cold and warm passes, freshness, failures and events. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { type DiscoveryResult, discoverRepos } from '../../src/discovery/discover.ts';
import type { Identity } from '../../src/domain/identity.ts';
import { Monitor, type MonitorEvent } from '../../src/monitoring/monitor.ts';
import { JsonCache } from '../../src/storage/cache.ts';
import { buildFixtures, type FixtureLayout } from '../fixtures/build.ts';
import { buildMonitoringTree, EXPECTED_BUILD_FOLDERS } from '../fixtures/monitoring.ts';

const IDENTITY: Identity = { emails: ['jules@foxtails.me'], githubLogins: ['estyseesghosts'] };
const START_MS = 1_800_000_000_000;
const ACTIVITY_TTL_MS = 60_000;

/** A test clock the test moves forward explicitly. */
interface Clock {
  readonly now: () => number;
  advance(milliseconds: number): void;
}

function makeClock(): Clock {
  let milliseconds = START_MS;
  return {
    now: () => milliseconds,
    advance: (delta) => {
      milliseconds += delta;
    },
  };
}

/** Job states seen for one key, in order, from a monitor's event stream. */
function jobStatesFor(monitor: Monitor): (key: string) => string[] {
  const seen: Array<{ key: string; state: string }> = [];
  monitor.subscribe((event) => {
    if (event.type === 'job') {
      seen.push({ key: event.event.key, state: event.event.state });
    }
  });
  return (key) => seen.filter((item) => item.key === key).map((item) => item.state);
}

async function runGit(cwd: string, argv: string[]): Promise<void> {
  const proc = Bun.spawn({ cmd: ['git', ...argv], cwd, stdout: 'ignore', stderr: 'pipe' });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(`git ${argv.join(' ')} failed with ${exitCode}`);
  }
}

describe('Monitor on fixture repositories', () => {
  let root: string;
  let cacheDir: string;
  let layout: FixtureLayout;
  let clock: Clock;
  const monitors: Monitor[] = [];

  function newMonitor(cache: JsonCache, now: () => number = clock.now): Monitor {
    const monitor = new Monitor({
      root,
      maxDepth: 6,
      identity: IDENTITY,
      cache,
      now,
      ttlMs: { activity: ACTIVITY_TTL_MS },
    });
    monitors.push(monitor);
    return monitor;
  }

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'lazyfag-monitor-'));
    cacheDir = await mkdtemp(join(tmpdir(), 'lazyfag-monitor-cache-'));
    layout = await buildFixtures(join(root, 'repos'));
    await buildMonitoringTree(join(root, 'repos', 'trees'));
    clock = makeClock();
  });

  afterEach(() => {
    for (const monitor of monitors.splice(0)) {
      monitor.dispose();
    }
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  });

  async function discovery(): Promise<DiscoveryResult> {
    return discoverRepos({ root: join(root, 'repos'), maxDepth: 6 });
  }

  test('a cold pass computes every figure and the build folders', async () => {
    const monitor = newMonitor(new JsonCache(join(cacheDir, 'cold')));
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    await monitor.idle();

    const alpha = monitor.figures('alpha-git');
    expect(alpha.stale).toBe(false);
    expect(alpha.updating).toBe(false);
    expect(alpha.activity?.lastMineCommitUnix).not.toBeNull();
    expect(alpha.activity?.lastMineScanTruncated).toBe(false);
    expect(alpha.activity?.changedEntries).toBe(0);
    expect(alpha.activity?.operation).toBeNull();
    expect(alpha.sizes?.worktreeBytes).toBeGreaterThan(0);
    expect(alpha.sizes?.gitBytes).toBeGreaterThan(0);
    expect(alpha.sizes?.jjBytes).toBeNull();
    expect(alpha.worktrees?.length).toBe(1);

    const beta = monitor.figures('beta-jj');
    expect(beta.activity?.lastMineCommitUnix).not.toBeNull();
    expect(beta.sizes?.jjBytes).toBeGreaterThan(0);
    expect(beta.sizes?.gitBytes).toBeNull();
    expect(beta.activity?.ahead).toBeNull();

    const bare = monitor.figures('zeta-bare.git');
    expect(bare.sizes?.worktreeBytes).toBeNull();
    expect(bare.sizes?.gitBytes).toBeGreaterThan(0);
    expect(bare.activity?.changedEntries).toBe(0);

    expect(monitor.figures('epsilon-main').worktrees?.map((item) => item.label)).toEqual([
      'main',
      'topic',
    ]);

    const build = monitor.buildView();
    expect(build.stale).toBe(false);
    const found = build.records
      .map((record) => relative(join(root, 'repos'), record.path))
      .filter((path) => path.startsWith('trees/'))
      .map((path) => path.slice('trees/'.length))
      .sort();
    expect(found).toEqual([...EXPECTED_BUILD_FOLDERS]);
    const rust = build.records.find((record) => record.path.endsWith('tree-rust/target'));
    expect(rust?.sizeBytes).toBe(2400);
  });

  test('a warm pass over unchanged state schedules no work and serves the cache', async () => {
    const cache = new JsonCache(join(cacheDir, 'warm'));
    const cold = newMonitor(cache);
    await cold.load(await discovery());
    await cold.scheduleStale();
    await cold.idle();

    const warm = newMonitor(cache);
    await warm.load(await discovery());
    expect(warm.figures('alpha-git').activity).not.toBeNull();
    await warm.scheduleStale();
    expect(warm.activeJobKeys()).toEqual([]);
    expect(warm.figures('alpha-git').stale).toBe(false);
    expect(warm.buildView().records.length).toBeGreaterThan(0);
  });

  test('cached values are served as stale before the background refresh finishes', async () => {
    const cache = new JsonCache(join(cacheDir, 'swr'));
    const local = makeClock();
    const cold = newMonitor(cache, local.now);
    await cold.load(await discovery());
    await cold.scheduleStale();
    await cold.idle();

    local.advance(ACTIVITY_TTL_MS + 1);
    const warm = newMonitor(cache, local.now);
    await warm.load(await discovery());
    expect(warm.figures('alpha-git').activity).not.toBeNull();
    expect(warm.figures('alpha-git').stale).toBe(true);
    const statesOf = jobStatesFor(warm);
    await warm.scheduleStale();
    await warm.idle();
    expect(statesOf('activity:alpha-git')).toEqual(['queued', 'running', 'done']);
    expect(statesOf('sizes:alpha-git')).toEqual([]);
    expect(warm.figures('alpha-git').stale).toBe(false);
  });

  test('an untracked file shows up as a changed entry once activity is revalidated', async () => {
    const cache = new JsonCache(join(cacheDir, 'dirty'));
    const local = makeClock();
    const monitor = newMonitor(cache, local.now);
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    await monitor.idle();
    expect(monitor.figures('alpha-git').activity?.changedEntries).toBe(0);

    await Bun.write(join(layout.alphaGit, 'untracked.txt'), 'scratch\n');
    local.advance(ACTIVITY_TTL_MS + 1);
    await monitor.scheduleStale();
    await monitor.idle();
    expect(monitor.figures('alpha-git').activity?.changedEntries).toBe(1);
    await rm(join(layout.alphaGit, 'untracked.txt'));
  });

  test('a new commit changes the fingerprint and refreshes activity without the clock', async () => {
    const cache = new JsonCache(join(cacheDir, 'commit'));
    const local = makeClock();
    const monitor = newMonitor(cache, local.now);
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    await monitor.idle();
    const before = monitor.figures('alpha-git').activity?.lastMineCommitUnix ?? 0;

    await Bun.write(join(layout.alphaGit, 'fresh.txt'), 'fresh\n');
    await runGit(layout.alphaGit, ['add', 'fresh.txt']);
    await runGit(layout.alphaGit, ['commit', '--quiet', '-m', 'fresh']);
    const monitorWithChange = newMonitor(cache, local.now);
    await monitorWithChange.load(await discovery());
    const statesOf = jobStatesFor(monitorWithChange);
    await monitorWithChange.scheduleStale();
    await monitorWithChange.idle();
    expect(statesOf('activity:alpha-git')).toEqual(['queued', 'running', 'done']);
    expect(
      monitorWithChange.figures('alpha-git').activity?.lastMineCommitUnix,
    ).toBeGreaterThanOrEqual(before);
  });

  test('a repository that disappears loses its figures', async () => {
    const monitor = newMonitor(new JsonCache(join(cacheDir, 'removed')));
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    await monitor.idle();
    const full = await discovery();
    await monitor.load({
      ...full,
      repos: full.repos.filter((repo) => repo.id !== 'alpha-git'),
      groups: full.groups.filter((group) => group.root.id !== 'alpha-git'),
    });
    const gone = monitor.figures('alpha-git');
    expect(gone.activity).toBeNull();
    expect(gone.sizes).toBeNull();
    expect(gone.stale).toBe(true);
  });

  test('a failing job is recorded and leaves the last good figure in place', async () => {
    const cache = new JsonCache(join(cacheDir, 'failure'));
    const monitor = newMonitor(cache);
    const full = await discovery();
    const alpha = full.repos.find((repo) => repo.id === 'alpha-git');
    if (alpha === undefined) {
      throw new Error('fixture alpha-git missing');
    }
    const broken = { ...alpha, id: 'broken', gitDir: join(root, 'no-such-dir', '.git') };
    await monitor.load({ ...full, repos: [broken], groups: [] });
    await monitor.scheduleStale();
    await monitor.idle();
    const failures = monitor.jobFailures().map((failure) => failure.key);
    expect(failures).toContain('activity:broken');
    expect(monitor.figures('broken').activity).toBeNull();
  });

  test('subscribers see repo and build events, and the final repo event is idle', async () => {
    const monitor = newMonitor(new JsonCache(join(cacheDir, 'events')));
    const events: MonitorEvent[] = [];
    monitor.subscribe((event) => {
      events.push(event);
    });
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    await monitor.idle();
    const repoEvents = events.flatMap((event) => (event.type === 'repo' ? [event.figures] : []));
    const alphaEvents = repoEvents.filter((figures) => figures.repoId === 'alpha-git');
    expect(alphaEvents.length).toBeGreaterThan(0);
    expect(alphaEvents.at(-1)?.updating).toBe(false);
    expect(events.some((event) => event.type === 'build')).toBe(true);
    expect(
      events.some(
        (event) => event.type === 'job' && event.event.progress?.startsWith('sized ') === true,
      ),
    ).toBe(true);
  });

  test('dispose cancels queued and running work and leaves nothing active', async () => {
    const monitor = newMonitor(new JsonCache(join(cacheDir, 'dispose')));
    await monitor.load(await discovery());
    await monitor.scheduleStale();
    monitor.dispose();
    await monitor.idle();
    expect(monitor.activeJobKeys()).toEqual([]);
  });
});
