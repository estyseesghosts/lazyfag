/**
 * Build-output classification, ported from Get-BuildFolderSize.ps1. Pure rules:
 * the filesystem walk lives in the monitoring layer and passes in names it has
 * already listed. Names are compared case-insensitively, as the script does.
 */

/** Names that are always build output, whatever surrounds them. */
const STRONG_NAMES: ReadonlySet<string> = new Set([
  'target',
  'zig-out',
  '.zig-cache',
  'node_modules',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.tox',
  '.nox',
  '.build',
  'deriveddata',
  'pods',
]);

/** Names that are build output unless they sit directly under a source-like folder. */
const WEAK_NAMES: ReadonlySet<string> = new Set([
  'build',
  'out',
  'dist',
  'bin',
  'obj',
  'debug',
  'release',
]);

/** Parents where a weak name is source, not output (src/bin in Rust is code). */
const SOURCE_LIKE_PARENTS: ReadonlySet<string> = new Set([
  'src',
  'source',
  'docs',
  'doc',
  'tools',
  'tool',
  'lib',
  'include',
  'test',
  'tests',
  'examples',
  'fixtures',
]);

/** Entries whose presence directly inside a folder proves it is a build tree. */
const DIRECT_ARTIFACT_NAMES: ReadonlySet<string> = new Set([
  'cmakecache.txt',
  'build.ninja',
  'meson-info',
  'compile_commands.json',
]);

/** Everything the classifier needs, with names already listed by the caller. */
export interface BuildFolderEvidence {
  /** Name of the candidate folder itself. */
  readonly name: string;
  /** Name of the folder that contains the candidate. */
  readonly parentName: string;
  /** Names of the candidate's own children, files and folders alike. */
  readonly ownEntries: readonly string[];
  /** Names of the candidate's parent's children. */
  readonly parentEntries: readonly string[];
  /** Keep weak names even when the parent is source-like. */
  readonly includeWeakInSourceDirectory: boolean;
}

/** Whether a lowercase name matches one of the script's name patterns. */
function isPatternName(lowerName: string): boolean {
  return (
    lowerName.startsWith('build-') ||
    lowerName.endsWith('-build') ||
    lowerName.startsWith('cmake-build-') ||
    lowerName.startsWith('target-') ||
    lowerName.endsWith('-target')
  );
}

/**
 * Cheap name-only test, run before any directory is listed. True when the
 * name could be build output in this parent. A false result means the folder
 * is never a candidate, so the walker needs no listing for it.
 */
export function isBuildNameCandidate(
  name: string,
  parentName: string,
  includeWeakInSourceDirectory: boolean,
): boolean {
  const lowerName = name.toLowerCase();
  if (STRONG_NAMES.has(lowerName)) {
    return true;
  }
  if (!WEAK_NAMES.has(lowerName) && !isPatternName(lowerName)) {
    return false;
  }
  if (WEAK_NAMES.has(lowerName)) {
    return includeWeakInSourceDirectory || !SOURCE_LIKE_PARENTS.has(parentName.toLowerCase());
  }
  return true;
}

function kindForStrongName(lowerName: string, parentEntries: ReadonlySet<string>): string {
  switch (lowerName) {
    case 'target':
      return parentEntries.has('cargo.toml') ? 'Cargo (Rust)' : 'Unknown (target folder)';
    case 'zig-out':
    case '.zig-cache':
      return 'Zig';
    case 'node_modules':
      return 'Node dependencies';
    case '.next':
    case '.nuxt':
    case '.svelte-kit':
    case '.turbo':
      return 'Web framework cache';
    case '.build':
      return 'Swift Package Manager';
    case 'deriveddata':
      return 'Xcode DerivedData';
    case 'pods':
      return 'CocoaPods dependencies';
    default:
      return 'Python';
  }
}

function hasDotNetMarker(parentEntries: ReadonlySet<string>): boolean {
  for (const entry of parentEntries) {
    if (entry.endsWith('.csproj') || entry.endsWith('.sln')) {
      return true;
    }
  }
  return false;
}

/** Kind for a weak or pattern-named folder, judged from the parent's marker files. */
function kindFromParent(lowerName: string, parentEntries: ReadonlySet<string>): string {
  if (parentEntries.has('cargo.toml')) {
    return 'Cargo (Rust)';
  }
  if (lowerName.startsWith('target-') || lowerName.endsWith('-target')) {
    return 'Unknown (target-* folder)';
  }
  if (parentEntries.has('build.zig')) {
    return 'Zig';
  }
  if (parentEntries.has('cmakelists.txt')) {
    return 'CMake (C/C++)';
  }
  if (parentEntries.has('meson.build')) {
    return 'Meson (C/C++)';
  }
  if (parentEntries.has('package.json')) {
    return 'Node / web';
  }
  if (parentEntries.has('go.mod')) {
    return 'Go';
  }
  if (parentEntries.has('pyproject.toml') || parentEntries.has('setup.py')) {
    return 'Python';
  }
  if (hasDotNetMarker(parentEntries)) {
    return '.NET';
  }
  if (
    parentEntries.has('pom.xml') ||
    parentEntries.has('build.gradle') ||
    parentEntries.has('build.gradle.kts')
  ) {
    return 'Java (Maven/Gradle)';
  }
  if (parentEntries.has('makefile') || parentEntries.has('gnumakefile')) {
    return 'Make (C/C++)';
  }
  return 'Unspecified build folder';
}

/** True when the folder directly holds a build-system artifact. */
function hasDirectArtifact(ownEntries: ReadonlySet<string>): boolean {
  for (const entry of ownEntries) {
    if (DIRECT_ARTIFACT_NAMES.has(entry) || entry.endsWith('.sln') || entry.endsWith('.vcxproj')) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the build kind of a candidate folder, or null when it is not build
 * output. A *-build folder that holds only other build folders is a container,
 * not output, so it returns null and its children are judged on their own.
 */
export function classifyBuildFolder(evidence: BuildFolderEvidence): string | null {
  if (
    !isBuildNameCandidate(evidence.name, evidence.parentName, evidence.includeWeakInSourceDirectory)
  ) {
    return null;
  }
  const lowerName = evidence.name.toLowerCase();
  const ownEntries = new Set(evidence.ownEntries.map((entry) => entry.toLowerCase()));
  const parentEntries = new Set(evidence.parentEntries.map((entry) => entry.toLowerCase()));
  if (isPatternName(lowerName) && !hasDirectArtifact(ownEntries)) {
    for (const entry of ownEntries) {
      if (isPatternName(entry)) {
        return null;
      }
    }
  }
  if (
    ownEntries.has('cmakecache.txt') ||
    ownEntries.has('build.ninja') ||
    ownEntries.has('compile_commands.json')
  ) {
    return 'CMake (C/C++)';
  }
  if (ownEntries.has('meson-info')) {
    return 'Meson (C/C++)';
  }
  if (STRONG_NAMES.has(lowerName)) {
    return kindForStrongName(lowerName, parentEntries);
  }
  return kindFromParent(lowerName, parentEntries);
}
