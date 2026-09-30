'use strict';

// TOM Workspace Discovery — bounded, read-only, evidence-backed structural
// discovery for the single configured TOM workspace.
//
// Scope (Phase 2.1 Step 2): answer "what project is TOM currently operating on,
// and what objective structural evidence describes it?" using ONLY observable
// workspace state. This module:
//
//   - resolves the workspace root through `workspace-root.js` (no second root
//     resolver),
//   - reuses the single bounded workspace crawler (`agent.getProjectTree`),
//     whose depth/entry/symlink/blocked-name rules are enforced once, there,
//   - reads at most a few small, known manifests through `agent.readProjectFile`
//     (so containment, blocked names/extensions and the 1 MB read cap apply),
//   - reuses the read-only Git tool (`git-tool.js`) and degrades cleanly when
//     the workspace is not a Git repository,
//   - never requires the VS Code bridge, and never writes anything.
//
// It is explicitly NOT: multi-project support, semantic code understanding,
// embeddings/vector search, dependency installation, or arbitrary filesystem
// scanning. Reported facts are always traceable to workspace evidence.

const path = require('node:path');

const agent = require('../agent');
const gitTool = require('./git-tool');
const workspaceRootModule = require('./workspace-root');

const DISCOVERY_VERSION = 'workspace-discovery-v1';

// --------------------------------------------------
// BOUNDS (explicit, deterministic)
// --------------------------------------------------
// Traversal bounds are NOT redefined here: they are the published bounds of the
// shared workspace tree reader, so discovery can never crawl deeper or wider
// than the existing read-only tree tool.
const LIMITS = Object.freeze({
  maxTreeDepth: agent.TREE_LIMITS.maxDepth,
  maxTreeEntries: agent.TREE_LIMITS.maxEntries,
  maxManifests: 20,
  maxManifestReads: 4,
  maxManifestBytes: 128 * 1024,
  maxLanguages: 20,
  maxFrameworks: 12,
  maxPackageManagers: 8,
  maxImportantDirectories: 12,
  maxEvidence: 80
});

// --------------------------------------------------
// KNOWN MANIFESTS (bounded, closed set)
// --------------------------------------------------
const MANIFEST_KINDS = Object.freeze({
  'package.json': 'manifest',
  'pyproject.toml': 'manifest',
  'requirements.txt': 'manifest',
  Pipfile: 'manifest',
  'pom.xml': 'manifest',
  'build.gradle': 'manifest',
  'build.gradle.kts': 'manifest',
  'go.mod': 'manifest',
  'Cargo.toml': 'manifest',
  'package-lock.json': 'lockfile',
  'npm-shrinkwrap.json': 'lockfile',
  'yarn.lock': 'lockfile',
  'pnpm-lock.yaml': 'lockfile',
  'poetry.lock': 'lockfile',
  'Pipfile.lock': 'lockfile',
  'Cargo.lock': 'lockfile'
});

// Only these manifests are ever parsed. Everything else is reported by
// presence alone (name evidence), which keeps manifest reads small and bounded.
const PARSEABLE_MANIFESTS = Object.freeze([
  'package.json',
  'pyproject.toml',
  'requirements.txt',
  'Pipfile'
]);

// --------------------------------------------------
// LANGUAGE EVIDENCE (file extension -> language)
// --------------------------------------------------
// Extensions only. Language is never guessed from file contents.
const LANGUAGE_EXTENSIONS = Object.freeze({
  '.js': 'JavaScript',
  '.mjs': 'JavaScript',
  '.cjs': 'JavaScript',
  '.jsx': 'JavaScript',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.py': 'Python',
  '.go': 'Go',
  '.rs': 'Rust',
  '.java': 'Java',
  '.rb': 'Ruby',
  '.php': 'PHP',
  '.cs': 'C#',
  '.swift': 'Swift',
  '.kt': 'Kotlin',
  '.kts': 'Kotlin',
  '.c': 'C',
  '.h': 'C',
  '.cpp': 'C++',
  '.cc': 'C++',
  '.hpp': 'C++',
  '.sh': 'Shell',
  '.bash': 'Shell',
  '.css': 'CSS',
  '.scss': 'Sass',
  '.html': 'HTML',
  '.htm': 'HTML',
  '.sql': 'SQL',
  '.dart': 'Dart',
  '.lua': 'Lua'
});

// --------------------------------------------------
// FRAMEWORK EVIDENCE (dependency names only)
// --------------------------------------------------
// A framework is reported only when its exact package name appears in a
// package.json dependency block (or, for Python, its exact token appears in a
// bounded Python manifest). Directory names are never used as framework proof.
const PACKAGE_FRAMEWORK_RULES = Object.freeze([
  { name: 'Next.js', dependencies: ['next'] },
  { name: 'React', dependencies: ['react'] },
  { name: 'Vue', dependencies: ['vue'] },
  { name: 'Svelte', dependencies: ['svelte'] },
  { name: 'Angular', dependencies: ['@angular/core'] },
  { name: 'NestJS', dependencies: ['@nestjs/core'] },
  { name: 'Express', dependencies: ['express'] },
  { name: 'Fastify', dependencies: ['fastify'] },
  { name: 'Koa', dependencies: ['koa'] },
  { name: 'Vite', dependencies: ['vite'] },
  { name: 'Jest', dependencies: ['jest'] },
  { name: 'Vitest', dependencies: ['vitest'] },
  { name: 'Mocha', dependencies: ['mocha'] },
  { name: 'Playwright', dependencies: ['@playwright/test', 'playwright'] },
  { name: 'Puppeteer', dependencies: ['puppeteer'] }
]);

const PYTHON_FRAMEWORK_RULES = Object.freeze([
  { name: 'FastAPI', tokens: ['fastapi'] },
  { name: 'Django', tokens: ['django'] },
  { name: 'Flask', tokens: ['flask'] }
]);

// ----------------------------------------------
// IMPORTANT DIRECTORIES (deterministic names)
// ----------------------------------------------
// Root-level directories, plus one level below the root, whose literal name is
// in this closed set. No meaning beyond the directory name is asserted.
const KNOWN_DIRECTORIES = Object.freeze([
  'src',
  'app',
  'pages',
  'tests',
  'test',
  'docs',
  'scripts',
  'public',
  'packages',
  'apps'
]);

const MAX_IMPORTANT_DIRECTORY_DEPTH = 1;

// --------------------------------------------------
// PACKAGE MANAGER EVIDENCE (lockfiles / manifests / field)
// --------------------------------------------------
const PACKAGE_MANAGER_BY_LOCKFILE = Object.freeze({
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'yarn.lock': 'Yarn',
  'pnpm-lock.yaml': 'pnpm',
  'poetry.lock': 'Poetry',
  'Pipfile.lock': 'Pipenv',
  'Cargo.lock': 'Cargo'
});

const PACKAGE_MANAGER_BY_MANIFEST = Object.freeze({
  'requirements.txt': 'pip',
  Pipfile: 'Pipenv',
  'go.mod': 'Go modules',
  'pom.xml': 'Maven',
  'build.gradle': 'Gradle',
  'build.gradle.kts': 'Gradle',
  'Cargo.toml': 'Cargo'
});

const PACKAGE_MANAGER_FIELD_NAMES = Object.freeze(['npm', 'pnpm', 'yarn', 'bun']);

// Deterministic evidence ordering: fixed type precedence, then fields.
const EVIDENCE_TYPE_ORDER = Object.freeze([
  'workspace',
  'git',
  'manifest',
  'lockfile',
  'manifest-field',
  'dependency',
  'extension',
  'directory'
]);

// --------------------------------------------------
// SMALL DETERMINISTIC HELPERS
// --------------------------------------------------

function byteLength(text) {
  return Buffer.byteLength(String(text || ''), 'utf8');
}

function depthOf(relativePath) {
  return String(relativePath).split(path.sep).filter(Boolean).length - 1;
}

function compareByDepthThenPath(left, right) {
  const depthDelta = depthOf(left.path) - depthOf(right.path);
  if (depthDelta !== 0) return depthDelta;
  return left.path.localeCompare(right.path);
}

function compareByNameThenEvidence(left, right) {
  const nameDelta = left.name.localeCompare(right.name);
  if (nameDelta !== 0) return nameDelta;
  return evidenceKey(left.evidence).localeCompare(evidenceKey(right.evidence));
}

function compareByCountThenName(left, right) {
  const countDelta = right.files - left.files;
  if (countDelta !== 0) return countDelta;
  return left.name.localeCompare(right.name);
}

function evidenceKey(evidence) {
  if (!Array.isArray(evidence)) return '';
  return evidence.map((entry) => JSON.stringify(entry)).join('|');
}

function evidenceSortKey(entry) {
  const order = EVIDENCE_TYPE_ORDER.indexOf(entry.type);
  const rank = order === -1 ? EVIDENCE_TYPE_ORDER.length : order;
  return `${String(rank).padStart(2, '0')}|${JSON.stringify(entry)}`;
}

function sortEvidence(entries) {
  const seen = new Set();
  const unique = [];
  for (const entry of entries) {
    const key = JSON.stringify(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(entry);
  }
  return unique.sort((left, right) => evidenceSortKey(left).localeCompare(evidenceSortKey(right)));
}

function hasToken(text, token) {
  const boundary = '[^a-z0-9_.\\-]';
  return new RegExp(`(^|${boundary})${token}(${boundary}|$)`, 'i').test(text);
}

// --------------------------------------------------
// TREE (reuses the single bounded workspace crawler)
// --------------------------------------------------

function readWorkspaceTree() {
  const tree = agent.getProjectTree(agent.getWorkspaceRoot());
  const entries = Array.isArray(tree.tree) ? tree.tree : [];
  return {
    entries,
    files: entries.filter((entry) => entry.type === 'file'),
    directories: entries.filter((entry) => entry.type === 'dir'),
    truncated: Boolean(tree.truncated)
  };
}

// --------------------------------------------------
// LANGUAGE DETECTION (extension evidence only)
// --------------------------------------------------

function detectLanguages(fileEntries) {
  const perLanguage = new Map();
  const perExtension = new Map();
  for (const entry of fileEntries) {
    const extension = path.extname(entry.path).toLowerCase();
    const language = LANGUAGE_EXTENSIONS[extension];
    if (!language) continue;
    const key = `${language}\u0000${extension}`;
    perExtension.set(key, (perExtension.get(key) || 0) + 1);
    perLanguage.set(language, (perLanguage.get(language) || 0) + 1);
  }

  const languages = [...perLanguage.entries()]
    .map(([name, files]) => ({
      name,
      files,
      evidence: sortEvidence(
        [...perExtension.entries()]
          .filter(([key]) => key.startsWith(`${name}\u0000`))
          .map(([key, count]) => ({
            type: 'extension',
            extension: key.split('\u0000')[1],
            language: name,
            count
          }))
      )
    }))
    .sort(compareByCountThenName);

  return {
    languages: languages.slice(0, LIMITS.maxLanguages),
    truncated: languages.length > LIMITS.maxLanguages
  };
}

// --------------------------------------------------
// IMPORTANT DIRECTORIES (deterministic names only)
// --------------------------------------------------

function detectImportantDirectories(directoryEntries) {
  const matches = directoryEntries
    .filter((entry) => depthOf(entry.path) <= MAX_IMPORTANT_DIRECTORY_DEPTH)
    .map((entry) => ({ name: path.basename(entry.path), path: entry.path }))
    .filter((entry) => KNOWN_DIRECTORIES.includes(entry.name))
    .sort((left, right) => compareByDepthThenPath(left, right));

  return {
    directories: matches
      .slice(0, LIMITS.maxImportantDirectories)
      .map((entry) => ({ name: entry.name, path: entry.path })),
    truncated: matches.length > LIMITS.maxImportantDirectories
  };
}

// --------------------------------------------------
// MANIFESTS (closed known set, bounded reads)
// --------------------------------------------------

function detectManifests(treeFiles) {
  const detected = [];
  for (const entry of treeFiles) {
    const baseName = path.basename(entry.path);
    const kind = MANIFEST_KINDS[baseName];
    if (!kind) continue;
    detected.push({ path: entry.path, name: baseName, kind });
  }
  detected.sort(compareByDepthThenPath);

  const truncated = detected.length > LIMITS.maxManifests;
  const manifests = detected.slice(0, LIMITS.maxManifests).map((entry) => ({
    path: entry.path,
    name: entry.name,
    kind: entry.kind,
    read: false,
    parsed: null
  }));

  const readable = manifestReadOrdering(detected);
  return { manifests, truncated, readable };
}

// Detected manifests whose content is ever parsed, shallowest first.
function manifestReadOrdering(detected) {
  return detected
    .filter((entry) => PARSEABLE_MANIFESTS.includes(entry.name))
    .slice(0, LIMITS.maxManifestReads)
    .map((entry) => ({ path: entry.path, name: entry.name }));
}

// Reads one bounded manifest through the existing read-only file tool.
// Returns { path, name, text } on success or { path, name, error } on failure.
function readManifest(entry) {
  try {
    const text = agent.readProjectFile(entry.path);
    if (byteLength(text) > LIMITS.maxManifestBytes) {
      return { path: entry.path, name: entry.name, error: 'manifest-too-large' };
    }
    return { path: entry.path, name: entry.name, text };
  } catch (error) {
    return {
      path: entry.path,
      name: entry.name,
      error: error && error.message ? error.message : 'manifest unreadable'
    };
  }
}

// --------------------------------------------------
// DEPENDENCY / FRAMEWORK DETECTION (dependency evidence only)
// --------------------------------------------------

function collectDependencySignals(packageManifests) {
  const signals = [];
  for (const manifest of packageManifests) {
    const blocks = [
      { scope: 'dependency', values: manifest.dependencies },
      { scope: 'devDependency', values: manifest.devDependencies }
    ];
    for (const block of blocks) {
      for (const name of Object.keys(block.values).sort()) {
        signals.push({ type: 'dependency', path: manifest.path, name, scope: block.scope });
      }
    }
  }
  return signals;
}

function detectFrameworks(packageManifests, pythonManifests) {
  const dependencySignals = collectDependencySignals(packageManifests);
  const frameworks = [];

  for (const rule of PACKAGE_FRAMEWORK_RULES) {
    const evidence = dependencySignals.filter((signal) => rule.dependencies.includes(signal.name));
    if (evidence.length) frameworks.push({ name: rule.name, evidence: sortEvidence(evidence) });
  }

  for (const rule of PYTHON_FRAMEWORK_RULES) {
    const evidence = pythonManifests
      .filter((manifest) => rule.tokens.some((token) => hasToken(manifest.text, token)))
      .map((manifest) => ({
        type: 'dependency',
        path: manifest.path,
        name: rule.tokens.find((token) => hasToken(manifest.text, token))
      }))
      .sort((left, right) => evidenceSortKey(left).localeCompare(evidenceSortKey(right)));
    if (evidence.length) frameworks.push({ name: rule.name, evidence });
  }

  frameworks.sort(compareByNameThenEvidence);
  return {
    frameworks: frameworks.slice(0, LIMITS.maxFrameworks),
    truncated: frameworks.length > LIMITS.maxFrameworks,
    dependencySignals
  };
}

// --------------------------------------------------
// PACKAGE MANAGER DETECTION (lockfile / manifest evidence)
// --------------------------------------------------

const PACKAGE_MANAGER_LABELS = Object.freeze({ npm: 'npm', pnpm: 'pnpm', yarn: 'Yarn', bun: 'Bun' });

function detectPackageManagers(manifestEntries, packageManifests, pythonManifests) {
  const byName = new Map();
  const add = (name, evidenceEntry) => {
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push(evidenceEntry);
  };

  for (const entry of manifestEntries) {
    if (PACKAGE_MANAGER_BY_LOCKFILE[entry.name]) {
      add(PACKAGE_MANAGER_BY_LOCKFILE[entry.name], { type: 'lockfile', path: entry.path });
    }
    if (PACKAGE_MANAGER_BY_MANIFEST[entry.name]) {
      add(PACKAGE_MANAGER_BY_MANIFEST[entry.name], { type: 'manifest', path: entry.path });
    }
  }

  for (const manifest of packageManifests) {
    if (!manifest.packageManager) continue;
    const declared = manifest.packageManager.split('@')[0].trim().toLowerCase();
    if (!PACKAGE_MANAGER_FIELD_NAMES.includes(declared)) continue;
    add(PACKAGE_MANAGER_LABELS[declared], {
      type: 'manifest-field',
      path: manifest.path,
      field: 'packageManager',
      value: manifest.packageManager
    });
  }

  for (const manifest of pythonManifests) {
    if (manifest.name === 'pyproject.toml' && /\[tool\.poetry\]/.test(manifest.text)) {
      add('Poetry', { type: 'manifest', path: manifest.path });
    }
  }

  const managers = [...byName.entries()]
    .map(([name, entries]) => ({ name, evidence: sortEvidence(entries) }))
    .sort(compareByNameThenEvidence);

  return {
    packageManagers: managers.slice(0, LIMITS.maxPackageManagers),
    truncated: managers.length > LIMITS.maxPackageManagers
  };
}

// --------------------------------------------------
// REPOSITORY EVIDENCE (read-only Git tool, optional)
// --------------------------------------------------

function parseCurrentBranch(branchOutput) {
  const lines = String(branchOutput || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const current = lines.find((line) => line.startsWith('* '));
  if (!current) return null;
  const name = current.slice(2).trim();
  // Detached HEAD / unborn branch is reported as "no branch", not guessed.
  if (!name || name.startsWith('(')) return null;
  return name;
}

async function collectRepository() {
  try {
    const statusOutput = await gitTool.status();
    const branchOutput = await gitTool.branch();
    const changedPaths = String(statusOutput || '')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    return {
      git: true,
      available: true,
      branch: parseCurrentBranch(branchOutput),
      dirty: changedPaths.length > 0,
      changedPathCount: changedPaths.length,
      error: null,
      message: null
    };
  } catch (error) {
    const message = error && error.message ? error.message : 'Git unavailable';
    const notARepository = /not a git repository/i.test(message);
    return {
      git: false,
      available: false,
      branch: null,
      dirty: null,
      changedPathCount: null,
      error: notARepository ? 'not-a-repository' : 'git-unavailable',
      message
    };
  }
}

// Extracts { dependencies, devDependencies, packageManager } from one
// package.json. Invalid JSON is reported as evidence failure, never thrown.
function parsePackageManifest(read) {
  try {
    const parsed = JSON.parse(read.text);
    return {
      path: read.path,
      dependencies: parsed && typeof parsed.dependencies === 'object' && parsed.dependencies ? parsed.dependencies : {},
      devDependencies:
        parsed && typeof parsed.devDependencies === 'object' && parsed.devDependencies ? parsed.devDependencies : {},
      packageManager: parsed && typeof parsed.packageManager === 'string' ? parsed.packageManager : null,
      error: null
    };
  } catch (_) {
    return { path: read.path, dependencies: {}, devDependencies: {}, packageManager: null, error: 'invalid-json' };
  }
}

// --------------------------------------------------
// DISCOVERY
// --------------------------------------------------

function errorMessage(error) {
  return error && error.message ? error.message : 'Unknown discovery error';
}

async function discoverWorkspace() {
  const generatedAt = new Date().toISOString();

  // Root resolution IS the authorization boundary. If it fails, discovery has
  // no authorized scope and fails closed instead of guessing a workspace.
  const workspaceInfo = workspaceRootModule.getWorkspaceInfo();
  const errors = [];
  const evidenceEntries = [];

  const workspace = {
    name: workspaceRootModule.getWorkspaceName(),
    root: workspaceInfo.root,
    configured: workspaceInfo.configured,
    source: workspaceInfo.source
  };
  evidenceEntries.push({ type: 'workspace', signal: 'root', value: workspace.root });
  evidenceEntries.push({ type: 'workspace', signal: 'source', value: workspace.source });

  // Optional section: a workspace that is not a Git repository is still fully
  // discoverable, so Git failure is reported, never thrown.
  const repository = await collectRepository();
  evidenceEntries.push({ type: 'git', signal: 'repository', value: repository.git });
  if (repository.git) {
    evidenceEntries.push({ type: 'git', signal: 'branch', value: repository.branch });
    evidenceEntries.push({ type: 'git', signal: 'dirty', value: repository.dirty });
    evidenceEntries.push({ type: 'git', signal: 'changedPaths', value: repository.changedPathCount });
  } else if (repository.error === 'git-unavailable') {
    errors.push({ section: 'repository', error: repository.message });
  }

  let tree = { files: [], directories: [], truncated: false };
  try {
    tree = readWorkspaceTree();
  } catch (error) {
    errors.push({ section: 'composition', error: errorMessage(error) });
  }

  const languageResult = detectLanguages(tree.files);
  const directoryResult = detectImportantDirectories(tree.directories);
  const manifestResult = detectManifests(tree.files);

  const packageManifests = [];
  const pythonManifests = [];
  const readStateByPath = new Map();
  for (const entry of manifestResult.readable) {
    const read = readManifest(entry);
    if (read.error) {
      errors.push({ section: 'manifests', path: entry.path, error: read.error });
      readStateByPath.set(entry.path, { read: true, parsed: false });
      continue;
    }
    if (entry.name === 'package.json') {
      const parsed = parsePackageManifest(read);
      if (parsed.error) {
        errors.push({ section: 'manifests', path: entry.path, error: parsed.error });
        readStateByPath.set(entry.path, { read: true, parsed: false });
        continue;
      }
      packageManifests.push(parsed);
    } else {
      pythonManifests.push({ path: entry.path, name: entry.name, text: read.text });
    }
    readStateByPath.set(entry.path, { read: true, parsed: true });
  }

  const manifests = manifestResult.manifests.map((manifest) => ({
    ...manifest,
    ...(readStateByPath.get(manifest.path) || {})
  }));

  const frameworkResult = detectFrameworks(packageManifests, pythonManifests);
  const managerResult = detectPackageManagers(manifestResult.manifests, packageManifests, pythonManifests);

  for (const manifest of manifests) {
    evidenceEntries.push(
      manifest.kind === 'lockfile'
        ? { type: 'lockfile', path: manifest.path }
        : { type: 'manifest', path: manifest.path }
    );
  }
  // Only dependency evidence that actually supports a reported framework (or a
  // reported package manager) is published, so the bounded evidence list stays
  // traceable instead of being flooded with every declared dependency name.
  for (const framework of frameworkResult.frameworks) evidenceEntries.push(...framework.evidence);
  for (const manager of managerResult.packageManagers) evidenceEntries.push(...manager.evidence);
  for (const language of languageResult.languages) evidenceEntries.push(...language.evidence);
  for (const directory of directoryResult.directories) {
    evidenceEntries.push({ type: 'directory', path: directory.path });
  }

  const allEvidence = sortEvidence(evidenceEntries);
  const evidenceTruncated = allEvidence.length > LIMITS.maxEvidence;

  return {
    version: DISCOVERY_VERSION,
    generatedAt,
    workspace,
    repository,
    manifests,
    languages: languageResult.languages,
    frameworks: frameworkResult.frameworks,
    packageManagers: managerResult.packageManagers,
    importantDirectories: directoryResult.directories,
    composition: {
      files: tree.files.length,
      directories: tree.directories.length,
      truncated: tree.truncated,
      limits: { ...LIMITS }
    },
    evidence: allEvidence.slice(0, LIMITS.maxEvidence),
    truncated: {
      tree: tree.truncated,
      manifests: manifestResult.truncated,
      languages: languageResult.truncated,
      frameworks: frameworkResult.truncated,
      packageManagers: managerResult.truncated,
      importantDirectories: directoryResult.truncated,
      evidence: evidenceTruncated
    },
    errors
  };
}

module.exports = {
  DISCOVERY_VERSION,
  LIMITS,
  discoverWorkspace,
  // Pure helpers exported for focused unit tests of the detection rules.
  detectLanguages,
  detectImportantDirectories,
  detectManifests,
  detectFrameworks,
  detectPackageManagers,
  parseCurrentBranch
};
