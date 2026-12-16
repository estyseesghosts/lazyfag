/**
 * Background monitoring: repository figures and build folders, computed by
 * cancellable jobs and cached outside the repositories.
 *
 * Reads never wait for work. A figure is served from memory or the cache as
 * soon as it exists, flagged stale when its fingerprint changed or its age
 * passed the kind's limit, and recomputed in the background. Only stale
 * figures are scheduled, so a rescan of an unchanged tree does no sizing.
 */
import { join } from 'node:path';
import { type DiscoveryResult, discoverRepos } from '../discovery/discover.ts';
import { fingerprintPaths } from '../discovery/fingerprint.ts';
import type { Identity } from '../domain/identity.ts';
import type {
  BuildFolderRecord,
  RepoActivity,
  RepoFigures,
  RepoSizes,
  WorktreeInfo,
} from '../domain/monitoring.ts';
import type { Repo, RepoGroup } from '../domain/repo.ts';
import type { JsonCache } from '../storage/cache.ts';
import { readRepoActivity } from './activity.ts';
import { type BuildFolderCandidate, findBuildFolders, withoutNested } from './buildFolders.ts';
import {
  type BuildSnapshot,
  cachedRecord,
  isBuildSnapshot,
  isRepoActivity,
  isRepoSizes,
  isTreeMeasure,
  isWorktreeList,
} from './guards.ts';
import { type JobContext, type JobEvent, JobScheduler, type SubmitOutcome } from './scheduler.ts';
import { bytesNotCountedBefore, measureTree, readRepoSizes, type TreeMeasure } from './sizes.ts';
import { readRepoWorktrees } from './worktrees.ts';

/** Repository figures that the monitor computes per repository. */
export type FigureKind = 'activity' | 'sizes' | 'worktrees';

const FIGURE_KINDS: readonly FigureKind[] = ['activity', 'sizes', 'worktrees'];

/** Freshness limits in milliseconds. Activity changes with every edit, so it expires fastest. */
export interface TtlMs {
  readonly activity: number;
  readonly sizes: number;
  readonly worktrees: number;
  readonly build: number;
}

/** Monitor configuration. */
export interface MonitorOptions {
  readonly root: string;
  readonly maxDepth: number;
  readonly identity: Identity;
  readonly cache: JsonCache;
  /** Concurrent monitoring jobs. The process gateway applies its own limit on top. */
  readonly maxConcurrency?: number;
  /** How often a full rescan runs once started. */
  readonly rescanIntervalMs?: number;
  readonly ttlMs?: Partial<TtlMs>;
  /** Clock, injectable for tests. */
  readonly now?: () => number;
}

/** The build-folder view served to the API and the event stream. */
export interface BuildView {
  readonly root: string;
  readonly records: readonly BuildFolderRecord[];
  /** When the last search finished, in epoch milliseconds; null before the first one. */
  readonly computedAt: number | null;
  readonly stale: boolean;
  readonly updating: boolean;
  readonly searchErrors: number;
  readonly skippedLinks: number;
}

/** Events for subscribers such as the SSE stream. Listeners must not throw. */
export type MonitorEvent =
  | { readonly type: 'job'; readonly event: JobEvent }
  | { readonly type: 'repo'; readonly figures: RepoFigures }
  | { readonly type: 'build'; readonly view: BuildView }
  | {
      readonly type: 'scan';
      readonly repoCount: number;
      readonly groupCount: number;
      /** When the scan finished, in epoch milliseconds. */
      readonly scannedAt: number;
    };

/** A job failure kept for diagnostics until that job next succeeds. */
export interface JobFailure {
  readonly key: string;
  readonly message: string;
}

/** When a stored value was computed, and whether scheduling found it out of date. */
interface Freshness {
  readonly fingerprint: string;
  readonly computedAt: number;
  /** Set during scheduling; true when the value is known to be out of date. */
  stale: boolean;
}

/** A figure held in memory. */
interface Stored<T> extends Freshness {
  readonly value: T;
}

const SCAN_KEY = 'scan';

function figureKey(kind: FigureKind, repoId: string): string {
  return `${kind}:${repoId}`;
}

function cacheKeyFor(kind: FigureKind, repo: Repo): string {
  return `monitor/${kind}/${repo.worktreePath ?? repo.gitDir}`;
}

function buildCacheKey(root: string): string {
  return `monitor/build/${root}`;
}

function buildSizeCacheKey(path: string): string {
  return `monitor/build-size/${path}`;
}

/** Paths whose state decides whether a figure is still valid. */
function fingerprintPathsFor(kind: FigureKind, repo: Repo): string[] {
  const gitDir = repo.gitDir;
  switch (kind) {
    case 'activity': {
      const paths = [
        join(gitDir, 'HEAD'),
        join(gitDir, 'index'),
        join(gitDir, 'packed-refs'),
        join(gitDir, 'refs'),
        // A branch moves by rename into its directory, so the directory's own
        // entry is what changes; the top-level refs listing does not see it.
        join(repo.commonDir, 'refs', 'heads'),
        join(repo.commonDir, 'refs', 'remotes'),
        join(repo.commonDir, 'refs', 'tags'),
      ];
      if (repo.jj !== null) {
        paths.push(
          join(repo.jj.repoDir, 'op_heads', 'heads'),
          join(repo.jj.workspacePath, '.jj', 'working_copy', 'checkout'),
        );
      }
      return paths;
    }
    case 'sizes': {
      // Top-level listing only: deep in-place edits do not change it, which is
      // why sizes also expire by age.
      const paths = [join(gitDir, 'HEAD'), join(gitDir, 'index')];
      if (repo.worktreePath !== null) {
        paths.push(repo.worktreePath);
      }
      return paths;
    }
    case 'worktrees': {
      const paths = [join(repo.commonDir, 'worktrees'), join(gitDir, 'HEAD')];
      if (repo.jj !== null) {
        paths.push(join(repo.jj.repoDir, 'op_heads', 'heads'));
      }
      return paths;
    }
  }
}

/** Owns the repository snapshot, the figures, the build folders, and their jobs. */
export class Monitor {
  private repos: readonly Repo[] = [];
  private groups: readonly RepoGroup[] = [];
  private scanWarnings: readonly string[] = [];
  private readonly repoIds = new Set<string>();
  private readonly activityStore = new Map<string, Stored<RepoActivity>>();
  private readonly sizesStore = new Map<string, Stored<RepoSizes>>();
  private readonly worktreesStore = new Map<string, Stored<readonly WorktreeInfo[]>>();
  private buildStore: Stored<BuildSnapshot> | null = null;
  private readonly listeners = new Set<(event: MonitorEvent) => void>();
  private readonly failures = new Map<string, string>();
  private readonly scheduler: JobScheduler;
  private readonly ttl: TtlMs;
  private readonly now: () => number;
  private scannedAt: number | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly options: MonitorOptions) {
    this.now = options.now ?? Date.now;
    this.ttl = {
      activity: 60_000,
      sizes: 600_000,
      worktrees: 600_000,
      build: 600_000,
      ...options.ttlMs,
    };
    this.scheduler = new JobScheduler({
      maxConcurrency: options.maxConcurrency ?? 4,
      onEvent: (event) => {
        this.handleJobEvent(event);
      },
    });
  }

  /** Repositories from the latest scan, in discovery order. */
  repoList(): readonly Repo[] {
    return this.repos;
  }

  /** Repository groups from the latest scan. */
  groupList(): readonly RepoGroup[] {
    return this.groups;
  }

  /** Warnings from the latest discovery scan. */
  discoveryWarnings(): readonly string[] {
    return this.scanWarnings;
  }

  /** Current figures for one repository. Never waits for a job. */
  figures(repoId: string): RepoFigures {
    const activity = this.activityStore.get(repoId);
    const sizes = this.sizesStore.get(repoId);
    const worktrees = this.worktreesStore.get(repoId);
    const stale =
      activity === undefined ||
      sizes === undefined ||
      worktrees === undefined ||
      activity.stale ||
      sizes.stale ||
      worktrees.stale;
    const updating = FIGURE_KINDS.some((kind) => this.scheduler.isActive(figureKey(kind, repoId)));
    return {
      repoId,
      activity: activity?.value ?? null,
      sizes: sizes?.value ?? null,
      worktrees: worktrees?.value ?? null,
      stale,
      updating,
    };
  }

  /** Current figures for every repository in the latest scan. */
  allFigures(): RepoFigures[] {
    return this.repos.map((repo) => this.figures(repo.id));
  }

  /** The build-folder view. Never waits for a search. */
  buildView(): BuildView {
    const store = this.buildStore;
    return {
      root: this.options.root,
      records: store?.value.records ?? [],
      computedAt: store?.computedAt ?? null,
      stale: store === null || store.stale,
      updating: this.scheduler.isActive(this.buildKey()),
      searchErrors: store?.value.searchErrors ?? 0,
      skippedLinks: store?.value.skippedLinks ?? 0,
    };
  }

  /** Failures of jobs that have not succeeded since. */
  jobFailures(): JobFailure[] {
    return [...this.failures.entries()].map(([key, message]) => ({ key, message }));
  }

  /** Keys of the monitoring jobs currently queued or running. */
  activeJobKeys(): string[] {
    return this.scheduler.activeKeys();
  }

  /** Subscribes to monitor events. Returns the unsubscribe function. */
  subscribe(listener: (event: MonitorEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Replaces the repository snapshot with a discovery result. Repositories that
   * disappeared lose their figures and their queued or running jobs. Cached
   * figures for the new repositories are loaded, marked stale, and not yet scheduled.
   */
  async load(discovery: DiscoveryResult): Promise<void> {
    const nextIds = new Set(discovery.repos.map((repo) => repo.id));
    for (const id of this.repoIds) {
      if (!nextIds.has(id)) {
        this.forget(id);
      }
    }
    this.repos = discovery.repos;
    this.groups = discovery.groups;
    this.scanWarnings = discovery.warnings;
    this.repoIds.clear();
    for (const id of nextIds) {
      this.repoIds.add(id);
    }
    await Promise.all(this.repos.map((repo) => this.hydrate(repo)));
    if (this.buildStore === null) {
      this.buildStore = await this.loadBuildSnapshot();
    }
    this.scannedAt = this.now();
    this.publish({
      type: 'scan',
      repoCount: this.repos.length,
      groupCount: this.groups.length,
      scannedAt: this.scannedAt,
    });
  }

  /** When the latest repository scan finished, in epoch milliseconds, or null before the first one. */
  lastScanAt(): number | null {
    return this.scannedAt;
  }

  /** Schedules stale figures and starts the periodic rescan. */
  start(): void {
    void this.scheduleStale();
    const interval = this.options.rescanIntervalMs ?? 300_000;
    this.timer = setInterval(() => {
      this.requestScan();
    }, interval);
    this.timer.unref();
  }

  /** Queues a rescan. A rescan already queued or running absorbs this request. */
  requestScan(): SubmitOutcome {
    return this.scheduler.submit(SCAN_KEY, 'scan', async (context: JobContext) => {
      const discovery = await discoverRepos({
        root: this.options.root,
        maxDepth: this.options.maxDepth,
      });
      if (context.signal.aborted) {
        return;
      }
      await this.load(discovery);
      await this.scheduleStale();
    });
  }

  /** Queues a size measurement for every repository now, whatever its age. */
  requestMeasure(): void {
    for (const repo of this.repoList()) {
      this.submitFigure('sizes', repo);
    }
  }

  /** Queues a build-folder search now. A search already queued or running absorbs this request. */
  requestBuildFolders(): void {
    this.submitBuild();
  }

  /** Stops the rescan timer, cancels every job, and drops subscribers. */
  dispose(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.scheduler.cancelPrefix('');
    this.listeners.clear();
  }

  /** Resolves when no monitoring job is queued or running. */
  idle(): Promise<void> {
    return this.scheduler.idle();
  }

  /**
   * Checks every figure of one repository against its fingerprint and queues
   * the stale ones. A write calls this, so the dashboard catches up at once
   * instead of waiting for the next rescan.
   */
  async refreshRepo(repoId: string): Promise<void> {
    const repo = this.repoList().find((item) => item.id === repoId);
    if (repo === undefined) {
      return;
    }
    for (const kind of FIGURE_KINDS) {
      await this.scheduleFigureIfStale(kind, repo);
    }
  }

  /**
   * Queues a job for every figure that is missing, out of date by fingerprint,
   * or older than its limit, and for the build search when it is due.
   */
  async scheduleStale(): Promise<void> {
    for (const repo of this.repos) {
      for (const kind of FIGURE_KINDS) {
        await this.scheduleFigureIfStale(kind, repo);
      }
    }
    const build = this.buildStore;
    const buildDue = build === null || this.now() - build.computedAt > this.ttl.build;
    if (build !== null) {
      build.stale = buildDue;
    }
    if (buildDue) {
      this.submitBuild();
    }
  }

  private async scheduleFigureIfStale(kind: FigureKind, repo: Repo): Promise<void> {
    const record = this.freshnessOf(kind).get(repo.id);
    const current = await fingerprintPaths(fingerprintPathsFor(kind, repo));
    const stale =
      record === undefined ||
      record.fingerprint !== current ||
      this.now() - record.computedAt > this.ttl[kind];
    if (record !== undefined) {
      record.stale = stale;
    }
    if (stale) {
      this.submitFigure(kind, repo);
    }
  }

  /** The in-memory freshness records of one figure kind. */
  private freshnessOf(kind: FigureKind): Map<string, Freshness> {
    switch (kind) {
      case 'activity':
        return this.activityStore;
      case 'sizes':
        return this.sizesStore;
      case 'worktrees':
        return this.worktreesStore;
    }
  }

  private submitFigure(kind: FigureKind, repo: Repo): void {
    this.scheduler.submit(figureKey(kind, repo.id), kind, (context) =>
      this.runFigure(kind, repo, context),
    );
  }

  private submitBuild(): void {
    this.scheduler.submit(this.buildKey(), 'build', (context) => this.runBuild(context));
  }

  private buildKey(): string {
    return `build:${this.options.root}`;
  }

  private async runFigure(kind: FigureKind, repo: Repo, context: JobContext): Promise<void> {
    const fingerprint = await fingerprintPaths(fingerprintPathsFor(kind, repo));
    const signal = context.signal;
    switch (kind) {
      case 'activity': {
        const value = await readRepoActivity(repo, this.options.identity, signal);
        await this.commitFigure(this.activityStore, kind, repo, { fingerprint, value, signal });
        return;
      }
      case 'sizes': {
        const value = await readRepoSizes(repo, signal);
        await this.commitFigure(this.sizesStore, kind, repo, { fingerprint, value, signal });
        return;
      }
      case 'worktrees': {
        const value = await readRepoWorktrees(repo, signal);
        await this.commitFigure(this.worktreesStore, kind, repo, { fingerprint, value, signal });
        return;
      }
    }
  }

  /** Stores one computed figure, unless its job was cancelled while it ran. */
  private async commitFigure<T>(
    store: Map<string, Stored<T>>,
    kind: FigureKind,
    repo: Repo,
    result: { readonly fingerprint: string; readonly value: T; readonly signal: AbortSignal },
  ): Promise<void> {
    if (result.signal.aborted) {
      return;
    }
    const computedAt = this.now();
    store.set(repo.id, {
      value: result.value,
      fingerprint: result.fingerprint,
      computedAt,
      stale: false,
    });
    await this.persist(cacheKeyFor(kind, repo), {
      fingerprint: result.fingerprint,
      computedAt,
      value: result.value,
    });
    this.publishRepo(repo.id);
  }

  private async runBuild(context: JobContext): Promise<void> {
    const root = this.options.root;
    const search = await findBuildFolders(
      root,
      { maxDepth: 0, includeWeakInSourceDirectory: false },
      context.signal,
    );
    const sized: { record: BuildFolderRecord; measure: TreeMeasure }[] = [];
    for (const [index, candidate] of withoutNested(search.candidates).entries()) {
      context.progress(`sized ${index} of ${search.candidates.length} build folders`);
      sized.push(await this.sizeBuildFolder(candidate, context.signal));
    }
    if (context.signal.aborted) {
      return;
    }
    // Hard links shared by two build folders are counted once, as du counts them.
    const owned = bytesNotCountedBefore(sized.map((entry) => entry.measure));
    const records = sized.map((entry, index) => ({
      ...entry.record,
      sizeBytes: owned[index] ?? entry.record.sizeBytes,
    }));
    const value: BuildSnapshot = {
      records,
      searchErrors: search.errorCount,
      skippedLinks: search.skippedLinkCount,
    };
    const computedAt = this.now();
    this.buildStore = { value, fingerprint: '', computedAt, stale: false };
    await this.persist(buildCacheKey(root), { fingerprint: '', computedAt, value });
    this.publish({ type: 'build', view: this.buildView() });
  }

  /**
   * Sizes one build folder. A cached size is reused while the folder's
   * top-level listing and mtime are unchanged and it is younger than the build limit.
   */
  private async sizeBuildFolder(
    candidate: BuildFolderCandidate,
    signal: AbortSignal,
  ): Promise<{ record: BuildFolderRecord; measure: TreeMeasure }> {
    const fingerprint = await fingerprintPaths([candidate.path]);
    const key = buildSizeCacheKey(candidate.path);
    const cached = await this.options.cache.get(key, cachedRecord(isTreeMeasure));
    let measure: TreeMeasure;
    if (
      cached !== undefined &&
      cached.fingerprint === fingerprint &&
      this.now() - cached.computedAt <= this.ttl.build
    ) {
      measure = cached.value;
    } else {
      measure = await measureTree(candidate.path, signal);
      await this.persist(key, { fingerprint, computedAt: this.now(), value: measure });
    }
    return {
      record: {
        path: candidate.path,
        name: candidate.name,
        kind: candidate.kind,
        sizeBytes: measure.bytes,
        fileCount: measure.files,
        latestMtimeMs: measure.latestMtimeMs,
        errorCount: measure.errorCount,
        skippedLinkCount: measure.skippedLinkCount,
      },
      measure,
    };
  }

  private async hydrate(repo: Repo): Promise<void> {
    const activity = await this.options.cache.get(
      cacheKeyFor('activity', repo),
      cachedRecord(isRepoActivity),
    );
    const sizes = await this.options.cache.get(
      cacheKeyFor('sizes', repo),
      cachedRecord(isRepoSizes),
    );
    const worktrees = await this.options.cache.get(
      cacheKeyFor('worktrees', repo),
      cachedRecord(isWorktreeList),
    );
    loadRecord(this.activityStore, repo.id, activity);
    loadRecord(this.sizesStore, repo.id, sizes);
    loadRecord(this.worktreesStore, repo.id, worktrees);
  }

  private async loadBuildSnapshot(): Promise<Stored<BuildSnapshot> | null> {
    const record = await this.options.cache.get(
      buildCacheKey(this.options.root),
      cachedRecord(isBuildSnapshot),
    );
    return record === undefined ? null : { ...record, stale: true };
  }

  private forget(id: string): void {
    for (const kind of FIGURE_KINDS) {
      this.scheduler.cancel(figureKey(kind, id));
    }
    this.activityStore.delete(id);
    this.sizesStore.delete(id);
    this.worktreesStore.delete(id);
  }

  private async persist(key: string, record: unknown): Promise<void> {
    try {
      await this.options.cache.set(key, record);
    } catch (error) {
      this.failures.set(key, `cache write failed: ${describeError(error)}`);
    }
  }

  private handleJobEvent(event: JobEvent): void {
    if (event.state === 'failed' && event.error !== null) {
      this.failures.set(event.key, event.error);
    } else if (event.state === 'done') {
      this.failures.delete(event.key);
    }
    this.publish({ type: 'job', event });
    const repoId = repoIdOf(event);
    if (repoId !== null) {
      this.publishRepo(repoId);
    }
    if (event.kind === 'build') {
      this.publish({ type: 'build', view: this.buildView() });
    }
  }

  private publishRepo(repoId: string): void {
    if (this.repoIds.has(repoId)) {
      this.publish({ type: 'repo', figures: this.figures(repoId) });
    }
  }

  private publish(event: MonitorEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

/** Puts a cached record into memory as stale, until scheduling confirms it. */
function loadRecord<T>(
  store: Map<string, Stored<T>>,
  id: string,
  record:
    | { readonly fingerprint: string; readonly computedAt: number; readonly value: T }
    | undefined,
): void {
  if (record !== undefined) {
    store.set(id, { ...record, stale: true });
  }
}

/** Repository id carried by a figure job's key, or null for other jobs. */
function repoIdOf(event: JobEvent): string | null {
  if (event.kind !== 'activity' && event.kind !== 'sizes' && event.kind !== 'worktrees') {
    return null;
  }
  return event.key.slice(event.kind.length + 1);
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
