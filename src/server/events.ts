/** Server-sent events: monitor updates pushed to the open dashboard. */
import type { MonitorEvent } from '../monitoring/monitor.ts';
import { allRepoCells } from './cells.ts';
import { eventStreamResponse, textResponse } from './respond.ts';
import type { AppState } from './state.ts';

/** Concurrent event streams allowed per process. Further clients get 503. */
export const MAX_EVENT_CLIENTS = 8;

/** Interval between comment heartbeats that keep idle connections open. */
export const HEARTBEAT_MS = 15_000;

/** Reconnection delay sent to the browser. */
const RETRY_MS = 5_000;

const openStreams = new WeakMap<AppState, number>();

function openCount(state: AppState): number {
  return openStreams.get(state) ?? 0;
}

/**
 * Opens an event stream. The first event is a snapshot of every row's figure
 * text, then each monitor update as it happens. The stream closes when the
 * client disconnects, and then releases its slot.
 */
export function handleEvents(request: Request, state: AppState): Response {
  if (openCount(state) >= MAX_EVENT_CLIENTS) {
    return textResponse('Too many event streams', 503, { 'Retry-After': '5' });
  }
  openStreams.set(state, openCount(state) + 1);
  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopStream: () => void = () => undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      function write(text: string): void {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // The stream was torn down by the runtime; release the slot below.
          finish();
        }
      }

      function send(event: string, data: unknown): void {
        write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }

      function forward(event: MonitorEvent): void {
        switch (event.type) {
          case 'repo': {
            const cells = allRepoCells(state, Date.now()).find(
              (item) => item.repoId === event.figures.repoId,
            );
            if (cells !== undefined) {
              send('repo', { ...cells, updating: event.figures.updating });
            }
            return;
          }
          case 'job':
            send('job', event.event);
            return;
          case 'build':
            send('build', {
              computedAt: event.view.computedAt,
              stale: event.view.stale,
              updating: event.view.updating,
              searchErrors: event.view.searchErrors,
              skippedLinks: event.view.skippedLinks,
              cells: allRepoCells(state, Date.now()),
            });
            return;
          case 'scan':
            send('scan', {
              repoCount: event.repoCount,
              groupCount: event.groupCount,
              scannedAt: event.scannedAt,
            });
            return;
        }
      }

      function finish(): void {
        if (closed) {
          return;
        }
        closed = true;
        clearInterval(timer);
        unsubscribe();
        request.signal.removeEventListener('abort', finish);
        openStreams.set(state, openCount(state) - 1);
        try {
          controller.close();
        } catch {
          // Already closed by the runtime; nothing more to release.
        }
      }

      write(`retry: ${RETRY_MS}\n\n`);
      unsubscribe = state.monitor.subscribe(forward);
      send('snapshot', {
        repos: allRepoCells(state, Date.now()),
        jobs: state.monitor.activeJobKeys(),
      });
      timer = setInterval(() => {
        write(': heartbeat\n\n');
      }, HEARTBEAT_MS);
      request.signal.addEventListener('abort', finish, { once: true });
      if (request.signal.aborted) {
        finish();
      }
      stopStream = finish;
    },
    cancel() {
      stopStream();
    },
  });
  return eventStreamResponse(stream);
}
