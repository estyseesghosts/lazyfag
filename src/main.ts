/** Entry point: parse arguments, then serve the dashboard. */
import { type AppConfig, parseConfig, USAGE } from './config.ts';
import { startServer } from './server/server.ts';

async function main(): Promise<void> {
  let config: AppConfig | null;
  try {
    config = await parseConfig(Bun.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (config === null) {
    console.log(USAGE);
    return;
  }
  const { server, state } = await startServer(config);
  console.log(`lazyfag listening on http://127.0.0.1:${server.port}`);
  console.log(`scanning ${config.root}`);
  for (const warning of state.warnings) {
    console.error(`warning: ${warning}`);
  }
}

await main();
