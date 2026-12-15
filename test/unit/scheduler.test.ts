/** The job scheduler: bounded concurrency, dedupe, reruns, cancellation and failures. */
import { describe, expect, test } from 'bun:test';
import { type JobEvent, JobScheduler, type JobTask } from '../../src/monitoring/scheduler.ts';

interface Gate {
  readonly task: JobTask;
  readonly release: () => void;
  readonly started: Promise<void>;
}

/** A task that blocks until released, so tests control the interleaving. */
function gatedTask(onStart?: () => void): Gate {
  let release: () => void = () => undefined;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  let markStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const task: JobTask = async () => {
    onStart?.();
    markStarted();
    await blocked;
  };
  return { task, release, started };
}

function recorder(): { events: JobEvent[]; onEvent: (event: JobEvent) => void } {
  const events: JobEvent[] = [];
  return {
    events,
    onEvent: (event) => {
      events.push(event);
    },
  };
}

function statesOf(events: readonly JobEvent[], key: string): string[] {
  return events.filter((event) => event.key === key).map((event) => event.state);
}

describe('JobScheduler', () => {
  test('rejects a concurrency limit below one', () => {
    expect(() => new JobScheduler({ maxConcurrency: 0, onEvent: () => undefined })).toThrow(
      'maxConcurrency',
    );
    expect(() => new JobScheduler({ maxConcurrency: 1.5, onEvent: () => undefined })).toThrow(
      'maxConcurrency',
    );
  });

  test('never runs more jobs at once than the limit', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 2, onEvent });
    let inFlight = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    for (let index = 0; index < 6; index += 1) {
      scheduler.submit(`job-${index}`, 'size', async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        inFlight -= 1;
      });
    }
    expect(inFlight).toBe(2);
    while (scheduler.activeKeys().length > 0) {
      releases.shift()?.();
      await Bun.sleep(0);
    }
    await scheduler.idle();
    expect(peak).toBe(2);
    expect(statesOf(events, 'job-5')).toEqual(['queued', 'running', 'done']);
  });

  test('starts queued jobs in submission order', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const order: string[] = [];
    for (const key of ['first', 'second', 'third']) {
      scheduler.submit(key, 'activity', async () => {
        order.push(key);
        await Promise.resolve();
      });
    }
    await scheduler.idle();
    expect(order).toEqual(['first', 'second', 'third']);
    expect(events.filter((event) => event.state === 'done').map((event) => event.key)).toEqual([
      'first',
      'second',
      'third',
    ]);
  });

  test('a queued key coalesces, and the newest task is the one that runs', async () => {
    const { onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const blocker = gatedTask();
    scheduler.submit('busy', 'scan', blocker.task);
    const ran: string[] = [];
    expect(
      scheduler.submit('repo', 'activity', () => {
        ran.push('old');
        return Promise.resolve();
      }),
    ).toBe('queued');
    expect(
      scheduler.submit('repo', 'activity', () => {
        ran.push('new');
        return Promise.resolve();
      }),
    ).toBe('coalesced');
    blocker.release();
    await scheduler.idle();
    expect(ran).toEqual(['new']);
  });

  test('a key submitted while running reruns exactly once after it finishes', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 2, onEvent });
    const first = gatedTask();
    let runs = 0;
    const counted: JobTask = async (context) => {
      runs += 1;
      await first.task(context);
    };
    scheduler.submit('repo', 'activity', counted);
    await first.started;
    expect(scheduler.submit('repo', 'activity', counted)).toBe('rerun');
    expect(scheduler.submit('repo', 'activity', counted)).toBe('rerun');
    first.release();
    await scheduler.idle();
    expect(runs).toBe(2);
    expect(statesOf(events, 'repo')).toEqual(['queued', 'running', 'queued', 'running', 'done']);
  });

  test('cancelling a queued job removes it before it runs', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const blocker = gatedTask();
    scheduler.submit('busy', 'scan', blocker.task);
    let ran = false;
    scheduler.submit('waiting', 'activity', () => {
      ran = true;
      return Promise.resolve();
    });
    expect(scheduler.cancel('waiting')).toBe(true);
    expect(scheduler.isActive('waiting')).toBe(false);
    blocker.release();
    await scheduler.idle();
    expect(ran).toBe(false);
    expect(statesOf(events, 'waiting')).toEqual(['queued', 'cancelled']);
  });

  test('cancelling a running job aborts its signal and reports cancelled', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const observed: { signal: AbortSignal | null } = { signal: null };
    const started = new Promise<void>((resolve) => {
      scheduler.submit('walk', 'size', async (context) => {
        observed.signal = context.signal;
        resolve();
        await new Promise<void>((done) => {
          context.signal.addEventListener('abort', () => {
            done();
          });
        });
      });
    });
    await started;
    expect(scheduler.cancel('walk')).toBe(true);
    await scheduler.idle();
    expect(observed.signal?.aborted).toBe(true);
    expect(statesOf(events, 'walk')).toEqual(['queued', 'running', 'cancelled']);
  });

  test('a task that ignores its signal still ends as cancelled, not done', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const gate = gatedTask();
    scheduler.submit('stubborn', 'size', gate.task);
    await gate.started;
    scheduler.cancel('stubborn');
    gate.release();
    await scheduler.idle();
    expect(statesOf(events, 'stubborn')).toEqual(['queued', 'running', 'cancelled']);
  });

  test('cancelling a running job drops its pending rerun', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const gate = gatedTask();
    scheduler.submit('repo', 'activity', gate.task);
    await gate.started;
    scheduler.submit('repo', 'activity', gate.task);
    scheduler.cancel('repo');
    gate.release();
    await scheduler.idle();
    expect(statesOf(events, 'repo')).toEqual(['queued', 'running', 'cancelled']);
  });

  test('a failing task is reported with its message and does not stop the queue', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    scheduler.submit('broken', 'size', () => Promise.reject(new Error('disk on fire')));
    let ran = false;
    scheduler.submit('healthy', 'size', () => {
      ran = true;
      return Promise.resolve();
    });
    await scheduler.idle();
    const failure = events.find((event) => event.key === 'broken' && event.state === 'failed');
    expect(failure?.error).toBe('disk on fire');
    expect(ran).toBe(true);
  });

  test('progress reports are published against the running job', async () => {
    const { events, onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    scheduler.submit('build', 'build', async (context) => {
      context.progress('sized 3 of 10');
      await Promise.resolve();
    });
    await scheduler.idle();
    expect(events.some((event) => event.progress === 'sized 3 of 10')).toBe(true);
  });

  test('cancelPrefix cancels only the matching keys', async () => {
    const { onEvent } = recorder();
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent });
    const blocker = gatedTask();
    scheduler.submit('blocker', 'scan', blocker.task);
    scheduler.submit('activity:alpha', 'activity', () => Promise.resolve());
    scheduler.submit('activity:beta', 'activity', () => Promise.resolve());
    scheduler.submit('size:alpha', 'size', () => Promise.resolve());
    expect(scheduler.cancelPrefix('activity:')).toBe(2);
    expect(scheduler.activeKeys()).toEqual(['blocker', 'size:alpha']);
    blocker.release();
    await scheduler.idle();
  });

  test('idle resolves immediately when nothing is queued', async () => {
    const scheduler = new JobScheduler({ maxConcurrency: 1, onEvent: () => undefined });
    await scheduler.idle();
    expect(scheduler.activeKeys()).toEqual([]);
  });
});
