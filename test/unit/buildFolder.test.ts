/** Build-folder rules, checked against the cases Get-BuildFolderSize.ps1 documents. */
import { describe, expect, test } from 'bun:test';
import {
  type BuildFolderEvidence,
  classifyBuildFolder,
  isBuildNameCandidate,
} from '../../src/domain/buildFolder.ts';

function evidence(overrides: Partial<BuildFolderEvidence>): BuildFolderEvidence {
  return {
    name: 'node_modules',
    parentName: 'app',
    ownEntries: [],
    parentEntries: [],
    includeWeakInSourceDirectory: false,
    ...overrides,
  };
}

describe('isBuildNameCandidate', () => {
  test('strong names are always candidates, whatever the case', () => {
    expect(isBuildNameCandidate('node_modules', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('Target', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('DerivedData', 'app', false)).toBe(true);
  });

  test('weak names under a source-like parent are source, not output', () => {
    expect(isBuildNameCandidate('bin', 'src', false)).toBe(false);
    expect(isBuildNameCandidate('build', 'docs', false)).toBe(false);
    expect(isBuildNameCandidate('dist', 'Tests', false)).toBe(false);
  });

  test('the include flag keeps weak names under source-like parents', () => {
    expect(isBuildNameCandidate('bin', 'src', true)).toBe(true);
  });

  test('weak names elsewhere are candidates', () => {
    expect(isBuildNameCandidate('out', 'project', false)).toBe(true);
    expect(isBuildNameCandidate('Release', 'project', false)).toBe(true);
  });

  test('pattern names are candidates', () => {
    expect(isBuildNameCandidate('build-release', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('my-build', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('cmake-build-debug', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('target-linux', 'app', false)).toBe(true);
    expect(isBuildNameCandidate('x-target', 'app', false)).toBe(true);
  });

  test('ordinary names are not candidates', () => {
    expect(isBuildNameCandidate('src', 'app', false)).toBe(false);
    expect(isBuildNameCandidate('builder', 'app', false)).toBe(false);
    expect(isBuildNameCandidate('targets', 'app', false)).toBe(false);
  });
});

describe('classifyBuildFolder kinds', () => {
  test('node_modules is node dependencies', () => {
    expect(classifyBuildFolder(evidence({ name: 'node_modules' }))).toBe('Node dependencies');
  });

  test('target beside Cargo.toml is Cargo output', () => {
    expect(
      classifyBuildFolder(evidence({ name: 'target', parentEntries: ['Cargo.toml', 'src'] })),
    ).toBe('Cargo (Rust)');
  });

  test('target with no marker is reported honestly as unknown', () => {
    expect(classifyBuildFolder(evidence({ name: 'target', parentEntries: ['notes.md'] }))).toBe(
      'Unknown (target folder)',
    );
  });

  test('pycache and tool caches are Python', () => {
    expect(classifyBuildFolder(evidence({ name: '__pycache__' }))).toBe('Python');
    expect(classifyBuildFolder(evidence({ name: '.mypy_cache' }))).toBe('Python');
  });

  test('framework, Swift, Xcode and CocoaPods caches map to their tools', () => {
    expect(classifyBuildFolder(evidence({ name: '.next' }))).toBe('Web framework cache');
    expect(classifyBuildFolder(evidence({ name: '.build' }))).toBe('Swift Package Manager');
    expect(classifyBuildFolder(evidence({ name: 'DerivedData' }))).toBe('Xcode DerivedData');
    expect(classifyBuildFolder(evidence({ name: 'Pods' }))).toBe('CocoaPods dependencies');
    expect(classifyBuildFolder(evidence({ name: 'zig-out' }))).toBe('Zig');
  });

  test('a weak name takes its kind from the parent marker files', () => {
    expect(classifyBuildFolder(evidence({ name: 'dist', parentEntries: ['package.json'] }))).toBe(
      'Node / web',
    );
    expect(classifyBuildFolder(evidence({ name: 'obj', parentEntries: ['go.mod'] }))).toBe('Go');
    expect(
      classifyBuildFolder(evidence({ name: 'build', parentEntries: ['CMakeLists.txt'] })),
    ).toBe('CMake (C/C++)');
    expect(classifyBuildFolder(evidence({ name: 'build', parentEntries: ['pom.xml'] }))).toBe(
      'Java (Maven/Gradle)',
    );
    expect(classifyBuildFolder(evidence({ name: 'bin', parentEntries: ['Makefile'] }))).toBe(
      'Make (C/C++)',
    );
    expect(classifyBuildFolder(evidence({ name: 'Release', parentEntries: ['App.csproj'] }))).toBe(
      '.NET',
    );
  });

  test('a weak name with no marker is an unspecified build folder', () => {
    expect(classifyBuildFolder(evidence({ name: 'out', parentEntries: ['notes.txt'] }))).toBe(
      'Unspecified build folder',
    );
  });

  test('a target-* pattern name without a Cargo parent is unknown', () => {
    expect(classifyBuildFolder(evidence({ name: 'target-linux' }))).toBe(
      'Unknown (target-* folder)',
    );
  });
});

describe('classifyBuildFolder markers inside the candidate', () => {
  test('CMake markers inside the folder win over every other rule', () => {
    expect(
      classifyBuildFolder(
        evidence({ name: 'build', parentEntries: ['Cargo.toml'], ownEntries: ['CMakeCache.txt'] }),
      ),
    ).toBe('CMake (C/C++)');
  });

  test('marker names match case-insensitively', () => {
    expect(
      classifyBuildFolder(evidence({ name: 'cmake-build-debug', ownEntries: ['cmakecache.TXT'] })),
    ).toBe('CMake (C/C++)');
  });

  test('a meson-info folder is Meson output', () => {
    expect(classifyBuildFolder(evidence({ name: 'build', ownEntries: ['meson-info'] }))).toBe(
      'Meson (C/C++)',
    );
  });
});

describe('classifyBuildFolder containers', () => {
  test('a pattern folder holding only other build folders is a container', () => {
    expect(
      classifyBuildFolder(
        evidence({ name: 'build-all', ownEntries: ['build-debug', 'build-release'] }),
      ),
    ).toBeNull();
  });

  test('a container with its own build artifact is output', () => {
    expect(
      classifyBuildFolder(
        evidence({ name: 'build-all', ownEntries: ['build-debug', 'build.ninja'] }),
      ),
    ).toBe('CMake (C/C++)');
  });

  test('a Visual Studio solution inside counts as an artifact', () => {
    expect(
      classifyBuildFolder(
        evidence({ name: 'build-all', ownEntries: ['build-debug', 'App.sln'], parentEntries: [] }),
      ),
    ).toBe('Unspecified build folder');
  });

  test('a pattern folder without nested build names is not a container', () => {
    expect(classifyBuildFolder(evidence({ name: 'build-all', ownEntries: ['main.o'] }))).toBe(
      'Unspecified build folder',
    );
  });
});

describe('classifyBuildFolder rejections', () => {
  test('an ordinary folder is never build output', () => {
    expect(classifyBuildFolder(evidence({ name: 'src', ownEntries: ['CMakeCache.txt'] }))).toBe(
      null,
    );
  });

  test('a weak name under a source-like parent is skipped unless included', () => {
    expect(classifyBuildFolder(evidence({ name: 'bin', parentName: 'src' }))).toBeNull();
    expect(
      classifyBuildFolder(
        evidence({ name: 'bin', parentName: 'src', includeWeakInSourceDirectory: true }),
      ),
    ).toBe('Unspecified build folder');
  });
});
