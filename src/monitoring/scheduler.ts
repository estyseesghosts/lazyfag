/**
 * Bounded, deduplicating, cancellable job queue. It knows nothing about
 * repositories: a job is a key, a kind, and a task that honors an AbortSignal.
 *
 * A key has at most one queued job and at most one running job. Submitting a
 * key that is already queued replaces its task, so the newest request wins.
 * Submitting a key that is running schedules exactly one rerun after it
 * finishes, so a change that arrives mid-run is never lost and never doubled.
 */

/** Lifecycle of one job. Queued and running are live; the rest are terminal. */
export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** One state change or progress report, published to the listener. */
export interface JobEvent {
  readonly key: string;
  readonly kind: string;
  readonly state: JobState;
  /** Latest progress text reported by the task, if any. */
  readonly progress: string | null;
  /** Failure message for a failed job. */
  readonly error: string | null;
}

/** Handed to a running task. */
export interface JobContext {
  /** Aborts when the job is cancelled. Tasks must stop promptly once it fires. */
  readonly signal: AbortSignal;
  /** Publishes a short progress line for dashboards. */
  readonly progress: (text: string) => void;
}

/** Work for one job. A rejected promise marks the job failed unless it was cancelled. */
export type JobTask = (context: JobContext) => Promise<void>;

/** Outcome of submitting a job. */
export type SubmitOutcome =
  /** A new job was queued. */
  | 'queued'
  /** A queued job for this key existed; its task was replaced. */
  | 'coalesced'
  /** The key is running; one rerun was scheduled after it finishes. */
  | 'rerun';

/** Scheduler limits and the event sink. */
export interface SchedulerOptions {
  readonly maxConcurrency: number;
  /** Must not throw: it runs inside the scheduler's own bookkeeping. */
  readonly onEvent: (event: JobEvent) => void;
}

interface JobRecord {
  readonly key: string;
  readonly kind: string;
  state: 'queued' | 'running';
  task: JobTask;
  controller: AbortController | null;
  progress: string | null;
  rerunTask: JobTask | null;
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return typeof error === 'string' ? error : 'job failed without an Error';
}

/** Runs keyed jobs with bounded concurrency. */
export class JobScheduler {
  private readonly records = new Map<string, JobRecord>();
  private readonly queue: string[] = [];
  private runningCount = 0;
  private idleWaiters: Array<() => void> = [];

  constructor(private readonly options: SchedulerOptions) {
    if (!Number.isInteger(options.maxConcurrency) || options.maxConcurrency < 1) {
      throw new Error(`maxConcurrency must be a positive integer, got ${options.maxConcurrency}`);
    }
  }

  /** Queues a job for key, or coalesces it into the job already present. */
  submit(key: string, kind: string, task: JobTask): SubmitOutcome {
    const existing = this.records.get(key);
    if (existing === undefined) {
      this.records.set(key, {
        key,
        kind,
        state: 'queued',
        task,
        controller: null,
        progress: null,
        rerunTask: null,
      });
      this.queue.push(key);
      this.emit(this.records.get(key), 'queued');
      this.pump();
      return 'queued';
    }
    if (existing.state === 'queued') {
      existing.task = task;
      return 'coalesced';
    }
    existing.rerunTask = task;
    return 'rerun';
  }

  /**
   * Cancels the job for key. A queued job is removed; a running job is
   * aborted, and its final state is cancelled whatever the task returns.
   * Returns false when there was nothing to cancel.
   */
  cancel(key: string): boolean {
    const record = this.records.get(key);
    if (record === undefined) {
      return false;
    }
    record.rerunTask = null;
    if (record.state === 'queued') {
      this.queue.splice(this.queue.indexOf(key), 1);
      this.records.delete(key);
      this.emit(record, 'cancelled');
      this.notifyIdleIfEmpty();
      return true;
    }
    record.controller?.abort();
    return true;
  }

  /** Cancels every job whose key starts with prefix. Returns how many were targeted. */
  cancelPrefix(prefix: string): number {
    let count = 0;
    for (const key of [...this.records.keys()]) {
      if (key.startsWith(prefix) && this.cancel(key)) {
        count += 1;
      }
    }
    return count;
  }

  /** True when a job for key is queued or running. */
  isActive(key: string): boolean {
    return this.records.has(key);
  }

  /** Keys of every queued or running job, sorted. */
  activeKeys(): string[] {
    return [...this.records.keys()].sort();
  }

  /** Resolves once no job is queued or running. */
  idle(): Promise<void> {
    if (this.records.size === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private emit(record: JobRecord | undefined, state: JobState, error: string | null = null): void {
    if (record === undefined) {
      return;
    }
    this.options.onEvent({
      key: record.key,
      kind: record.kind,
      state,
      progress: record.progress,
      error,
    });
  }

  private pump(): void {
    while (this.runningCount < this.options.maxConcurrency) {
      const key = this.queue.shift();
      if (key === undefined) {
        return;
      }
      const record = this.records.get(key);
      if (record !== undefined && record.state === 'queued') {
        this.start(record);
      }
    }
  }

  private start(record: JobRecord): void {
    const controller = new AbortController();
    record.state = 'running';
    record.controller = controller;
    this.runningCount += 1;
    this.emit(record, 'running');
    const context: JobContext = {
      signal: controller.signal,
      progress: (text) => {
        record.progress = text;
        this.emit(record, 'running');
      },
    };
    const task = record.task;
    new Promise<void>((resolve) => {
      resolve(task(context));
    }).then(
      () => {
        this.finish(record, null);
      },
      (error: unknown) => {
        this.finish(record, error);
      },
    );
  }

  private finish(record: JobRecord, error: unknown): void {
    this.runningCount -= 1;
    const cancelled = record.controller?.signal.aborted === true;
    record.controller = null;
    record.progress = null;
    if (record.rerunTask !== null) {
      record.task = record.rerunTask;
      record.rerunTask = null;
      record.state = 'queued';
      this.queue.push(record.key);
      this.emit(record, 'queued');
    } else {
      this.records.delete(record.key);
      if (cancelled) {
        this.emit(record, 'cancelled');
      } else if (error !== undefined && error !== null) {
        this.emit(record, 'failed', describeError(error));
      } else {
        this.emit(record, 'done');
      }
    }
    this.pump();
    this.notifyIdleIfEmpty();
  }

  private notifyIdleIfEmpty(): void {
    if (this.records.size > 0) {
      return;
    }
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) {
      resolve();
    }
  }
}
