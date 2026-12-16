/** Command-line and config-file parsing. */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Identity } from './domain/identity.ts';

/** Fully resolved runtime configuration. */
export interface AppConfig {
  readonly root: string;
  readonly port: number;
  readonly maxDepth: number;
  readonly cacheDir: string;
  /** Where the operation journal is written. Kept apart from the cache, because it is a record, not an optimization. */
  readonly journalDir: string;
  readonly identity: Identity;
}

interface FileConfig {
  root?: string;
  port?: number;
  maxDepth?: number;
  cacheDir?: string;
  journalDir?: string;
  me?: string[];
  githubOwner?: string[];
}

const DEFAULT_EMAILS: readonly string[] = ['jules@foxtails.me'];
const DEFAULT_GITHUB_LOGINS: readonly string[] = ['estyseesghosts'];
const DEFAULT_PORT = 7777;
const DEFAULT_MAX_DEPTH = 6;

/** Usage text for --help and argument errors. */
export const USAGE = `Usage: lazyfag [options]

Options:
  --root <dir>            directory to scan (default ~/workdir)
  --port <n>              HTTP port on 127.0.0.1 (default 7777)
  --depth <n>             maximum scan depth (default 6)
  --cache-dir <dir>       cache directory (default ~/.cache/lazyfag)
  --journal-dir <dir>     operation journal (default ~/.local/state/lazyfag/journal)
  --me <email>            commit email that counts as mine (repeatable)
  --github-owner <login>  GitHub login that counts as mine (repeatable)
  --config <file>         JSON config file (default ~/.config/lazyfag/config.json)
  --help, -h              show this help
`;

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const entries: unknown[] = value;
  return entries.filter((entry): entry is string => typeof entry === 'string');
}

function asFileConfig(value: unknown): FileConfig {
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  const config: FileConfig = {};
  if ('root' in value && typeof value.root === 'string') {
    config.root = value.root;
  }
  if ('port' in value && typeof value.port === 'number') {
    config.port = value.port;
  }
  if ('maxDepth' in value && typeof value.maxDepth === 'number') {
    config.maxDepth = value.maxDepth;
  }
  if ('cacheDir' in value && typeof value.cacheDir === 'string') {
    config.cacheDir = value.cacheDir;
  }
  if ('journalDir' in value && typeof value.journalDir === 'string') {
    config.journalDir = value.journalDir;
  }
  const me = 'me' in value ? asStringArray(value.me) : undefined;
  if (me !== undefined) {
    config.me = me;
  }
  const githubOwner = 'githubOwner' in value ? asStringArray(value.githubOwner) : undefined;
  if (githubOwner !== undefined) {
    config.githubOwner = githubOwner;
  }
  return config;
}

async function readConfigFile(path: string): Promise<FileConfig> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return {};
    }
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return asFileConfig(parsed);
  } catch (error) {
    throw new Error(`invalid config file: ${path}`, { cause: error });
  }
}

function parseInteger(
  raw: string | number | undefined,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `invalid ${name}: ${String(raw)} (expected an integer between ${min} and ${max})`,
    );
  }
  return value;
}

/**
 * Resolves configuration from CLI flags, then the config file, then
 * defaults. Returns null when --help was requested.
 */
export async function parseConfig(argv: readonly string[]): Promise<AppConfig | null> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      root: { type: 'string' },
      port: { type: 'string' },
      depth: { type: 'string' },
      'cache-dir': { type: 'string' },
      'journal-dir': { type: 'string' },
      me: { type: 'string', multiple: true },
      'github-owner': { type: 'string', multiple: true },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help === true) {
    return null;
  }
  const configPath = resolve(values.config ?? join(homedir(), '.config', 'lazyfag', 'config.json'));
  const file = await readConfigFile(configPath);
  const port = parseInteger(values.port ?? file.port, 'port', 1, 65_535) ?? DEFAULT_PORT;
  const maxDepth =
    parseInteger(values.depth ?? file.maxDepth, 'depth', 0, 100) ?? DEFAULT_MAX_DEPTH;
  const emails = values.me ?? file.me ?? [...DEFAULT_EMAILS];
  const githubLogins = values['github-owner'] ?? file.githubOwner ?? [...DEFAULT_GITHUB_LOGINS];
  return {
    root: resolve(values.root ?? file.root ?? join(homedir(), 'workdir')),
    port,
    maxDepth,
    cacheDir: resolve(values['cache-dir'] ?? file.cacheDir ?? join(homedir(), '.cache', 'lazyfag')),
    journalDir: resolve(
      values['journal-dir'] ??
        file.journalDir ??
        join(homedir(), '.local', 'state', 'lazyfag', 'journal'),
    ),
    identity: { emails, githubLogins },
  };
}
