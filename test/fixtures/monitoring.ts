/** Build trees and sized files for the monitoring tests. Sizes are exact so totals can be asserted. */
import { link, mkdir, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';

/** Relative paths of the build folders the walker must report. */
export const EXPECTED_BUILD_FOLDERS = [
  'tree-cmake/build',
  'tree-node/dist',
  'tree-node/node_modules',
  'tree-rust/target',
] as const;

async function writeSized(path: string, bytes: number): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await Bun.write(path, 'x'.repeat(bytes));
}

/**
 * Creates a tree with one folder of each kind, a weak name that is source
 * (src/bin), a nested build folder inside a bigger one, and symbolic links
 * that point back into the tree. Exact byte totals:
 * - tree-node/node_modules: 1500 bytes in 2 files
 * - tree-rust/target: 2400 bytes in 2 files (the nested build/ is part of it)
 * - tree-cmake/build: 100 bytes in 1 file
 * - tree-node/dist: 300 bytes in 1 file
 */
export async function buildMonitoringTree(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  await writeSized(join(root, 'tree-node', 'package.json'), 2);
  await writeSized(join(root, 'tree-node', 'node_modules', 'pkg', 'index.js'), 1000);
  await writeSized(join(root, 'tree-node', 'node_modules', 'pkg', 'nested', 'deep.js'), 500);
  await writeSized(join(root, 'tree-node', 'dist', 'bundle.js'), 300);

  await writeSized(join(root, 'tree-rust', 'Cargo.toml'), 10);
  await writeSized(join(root, 'tree-rust', 'src', 'main.rs'), 20);
  await writeSized(join(root, 'tree-rust', 'src', 'bin', 'tool.rs'), 30);
  await writeSized(join(root, 'tree-rust', 'target', 'release', 'app'), 2000);
  await writeSized(join(root, 'tree-rust', 'target', 'release', 'build', 'out.o'), 400);

  await writeSized(join(root, 'tree-cmake', 'CMakeLists.txt'), 5);
  await writeSized(join(root, 'tree-cmake', 'build', 'CMakeCache.txt'), 100);

  await mkdir(join(root, 'tree-link'), { recursive: true });
  await symlink(join(root, 'tree-node', 'node_modules'), join(root, 'tree-link', 'node_modules'));
  await symlink(root, join(root, 'tree-link', 'loop'));
}

/**
 * Two build folders that share one hard-linked file, as a package cache links
 * into several projects. Each folder alone holds the linked file, so summing
 * the folders counts it twice; du counts it once. Exact totals:
 * - shared-a/node_modules: 100 bytes of its own plus the 1000-byte linked file
 * - shared-b/node_modules: 200 bytes of its own plus the same linked file
 * Unique bytes across both: 1300. Raw sum: 2300.
 */
export async function buildSharedLinkTree(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });
  await writeSized(join(root, 'shared-a', 'node_modules', 'own.js'), 100);
  await writeSized(join(root, 'shared-a', 'node_modules', 'pkg', 'shared.js'), 1000);
  await writeSized(join(root, 'shared-b', 'node_modules', 'own.js'), 200);
  await mkdir(join(root, 'shared-b', 'node_modules', 'pkg'), { recursive: true });
  await link(
    join(root, 'shared-a', 'node_modules', 'pkg', 'shared.js'),
    join(root, 'shared-b', 'node_modules', 'pkg', 'shared.js'),
  );
}
