/** Shared setup for the write-safety suite: a fixture repo, its discovered Repo record, a journal and a gateway. */
import { join } from 'node:path';
import { discoverRepos } from '../../src/discovery/discover.ts';
import type { Repo } from '../../src/domain/repo.ts';
import { JournalStore } from '../../src/storage/journal.ts';
import type { OperationDescriptor } from '../../src/writes/descriptors.ts';
import { WriteGateway, type WriteOutcome } from '../../src/writes/gateway.ts';
import { buildWriteFixture } from '../fixtures/writes.ts';

/** One ready-to-use write environment. */
export interface WriteHarness {
  readonly root: string;
  readonly repoPath: string;
  readonly repo: Repo;
  readonly journal: JournalStore;
  readonly gateway: WriteGateway;
}

/** Builds a fresh fixture under root and discovers its repository. */
export async function makeHarness(
  root: string,
  journalDir = join(root, 'journal'),
): Promise<WriteHarness> {
  const fixture = await buildWriteFixture(root);
  const discovery = await discoverRepos({ root, maxDepth: 2 });
  const repo = discovery.repos.find((candidate) => candidate.id === 'write-repo');
  if (repo === undefined) {
    throw new Error('the write fixture was not discovered');
  }
  const journal = new JournalStore(journalDir);
  return { root, repoPath: fixture.repo, repo, journal, gateway: new WriteGateway({ journal }) };
}

/**
 * Runs an operation the way the HTTP route does: a destructive operation first
 * returns a confirm outcome, and the caller confirms with that token.
 */
export async function runOperation(
  harness: WriteHarness,
  descriptor: OperationDescriptor,
): Promise<WriteOutcome> {
  const first = await harness.gateway.execute(harness.repo, descriptor, undefined);
  if (first.status === 'done') {
    return first;
  }
  return harness.gateway.execute(harness.repo, descriptor, first.token);
}

/**
 * Asserts that an action is refused with the given error type, and that its
 * message contains the given text when one is provided. Fails the test when
 * the action succeeds, so a refusal can never pass silently.
 */
export async function expectRefusal(
  action: Promise<unknown>,
  type: abstract new (message: string) => Error,
  messageIncludes?: string,
): Promise<Error> {
  let thrown: unknown = null;
  try {
    await action;
  } catch (error) {
    thrown = error;
  }
  if (!(thrown instanceof type)) {
    throw new Error(
      `expected ${type.name}, got ${thrown instanceof Error ? thrown.message : String(thrown)}`,
    );
  }
  if (messageIncludes !== undefined && !thrown.message.includes(messageIncludes)) {
    throw new Error(`expected "${messageIncludes}" in: ${thrown.message}`);
  }
  return thrown;
}
