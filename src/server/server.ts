/** Starts the local dashboard server. */
import type { AppConfig } from '../config.ts';
import { handleRequest } from './routes.ts';
import { type AppState, createState, refreshOwnership } from './state.ts';

/** A running server together with the state it serves. */
export interface StartedServer {
  readonly server: ReturnType<typeof Bun.serve>;
  readonly state: AppState;
}

/**
 * Discovers repositories, binds 127.0.0.1 and starts refreshing ownership in
 * the background. Requests never wait for a slow history scan.
 */
export async function startServer(config: AppConfig): Promise<StartedServer> {
  const state = await createState(config);
  state.monitor.start();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: config.port,
    fetch: (request) => handleRequest(request, state),
  });
  void refreshOwnership(state).catch((error: unknown) => {
    state.warnings.push(
      `ownership refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
  return { server, state };
}
