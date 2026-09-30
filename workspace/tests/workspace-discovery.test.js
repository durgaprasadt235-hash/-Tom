// Phase 2.1 Step 2 — workspace discovery.
//
// Every test runs against an isolated fixture workspace configured through
// TOM_WORKSPACE_ROOT, mirroring tests/workspace-root.test.js. No test touches
// the real configured workspace, and none requires a VS Code bridge session.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const CACHED_MODULES = [
  '../agent',
  '../tools/git-tool',
  '../tools/workspace-root',
  '../tools/workspace-discovery',
  '../tools/action-gateway',
  '../plugins/runtime/project-registry',
  '../plugins/vscode/vscode-bridge'
];

function resetModules() {
  require('../tools/workspace-root')._resetWorkspaceRootForTests();
  for (const modulePath of CACHED_MODULES) {
    delete require.cache[require.resolve(modulePath)];
  }
}

function writeFixtureFile(root, relative, content) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

async function withWorkspace(files, run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-discovery-'));
  for (const [relative, content] of Object.entries(files)) {
    writeFixtureFile(root, relative, content);
  }
  const previous = process.env.TOM_WORKSPACE_ROOT;
  process.env.TOM_WORKSPACE_ROOT = root;
  resetModules();
  try {
    return await run({
      root,
      realRoot: fs.realpathSync(root),
      discovery: require('../tools/workspace-discovery')
    });
  } finally {
    if (previous === undefined) delete process.env.TOM_WORKSPACE_ROOT;
    else process.env.TOM_WORKSPACE_ROOT = previous;
    resetModules();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function git(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `git ${args.join(' ')} failed: ${result.stderr}`);
  return String(result.stdout || '');
}

function names(entries) {
  return entries.map((entry) => entry.name);
}

test('A: a Node project is detected from manifest, lockfile, extension and dependency evidence', async () => {
  await withWorkspace(
    {
      'package.json': JSON.stringify({
        name: 'demo-node',
        dependencies: { express: '^5.0.0', react: '^19.0.0' },
        devDependencies: { jest: '^30.0.0' }
      }),
      'package-lock.json': '{ "lockfileVersion": 3 }\n',
      'src/index.js': 'module.exports = 1;\n'
    },
    async ({ realRoot, discovery }) => {
      const result = await discovery.discoverWorkspace();

      assert.equal(result.version, 'workspace-discovery-v1');
      assert.equal(result.generatedAt, new Date(result.generatedAt).toISOString());
      assert.deepEqual(result.workspace, {
        name: path.basename(realRoot),
        root: realRoot,
        configured: true,
        source: 'TOM_WORKSPACE_ROOT'
      });

      assert.deepEqual(
        result.manifests.map((manifest) => [manifest.path, manifest.kind]),
        [['package-lock.json', 'lockfile'], ['package.json', 'manifest']]
      );
      const packageManifest = result.manifests.find((manifest) => manifest.path === 'package.json');
      assert.equal(packageManifest.read, true);
      assert.equal(packageManifest.parsed, true);
      // Lockfiles are evidence by presence only: they are never opened.
      const lockfile = result.manifests.find((manifest) => manifest.path === 'package-lock.json');
      assert.equal(lockfile.read, false);
      assert.equal(lockfile.parsed, null);

      assert.deepEqual(result.languages.map((language) => [language.name, language.files]), [['JavaScript', 1]]);
      assert.deepEqual(result.frameworks.map((framework) => framework.name), ['Express', 'Jest', 'React']);
      assert.deepEqual(names(result.packageManagers), ['npm']);
      assert.deepEqual(names(result.importantDirectories), ['src']);
      assert.deepEqual(result.composition.files, 3);
      assert.equal(result.composition.truncated, false);
      assert.deepEqual(result.errors, []);
    }
  );
});

test('B: a Python project is detected from bounded manifest evidence', async () => {
  await withWorkspace(
    {
      'pyproject.toml': '[tool.poetry]\nname = "demo"\n\n[tool.poetry.dependencies]\nfastapi = "^0.110.0"\ndjango = "^5.0.0"\n',
      'poetry.lock': '# poetry lock\n',
      'app/main.py': 'def main():\n    return 1\n'
    },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();

      assert.deepEqual(
        result.manifests.map((manifest) => [manifest.path, manifest.kind, manifest.read]),
        [['poetry.lock', 'lockfile', false], ['pyproject.toml', 'manifest', true]]
      );
      assert.deepEqual(result.languages.map((language) => [language.name, language.files]), [['Python', 1]]);
      assert.deepEqual(result.frameworks.map((framework) => framework.name), ['Django', 'FastAPI']);
      assert.deepEqual(names(result.packageManagers), ['Poetry']);
      assert.deepEqual(names(result.importantDirectories), ['app']);

      const poetry = result.packageManagers[0];
      assert.deepEqual(
        poetry.evidence.map((entry) => `${entry.type}:${entry.path}`).sort(),
        ['lockfile:poetry.lock', 'manifest:pyproject.toml']
      );
      assert.deepEqual(result.errors, []);
    }
  );
});

test('C: a mixed-language workspace reports counted extension evidence, not certainty', async () => {
  await withWorkspace(
    {
      'src/a.js': '1\n',
      'src/b.js': '1\n',
      'lib/c.py': '1\n',
      'lib/d.py': '1\n',
      'lib/e.py': '1\n',
      'main.ts': '1\n',
      'cmd/main.go': '1\n'
    },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();

      assert.deepEqual(
        result.languages.map((language) => [language.name, language.files]),
        [['Python', 3], ['JavaScript', 2], ['Go', 1], ['TypeScript', 1]]
      );
      assert.deepEqual(result.languages[1].evidence, [
        { type: 'extension', extension: '.js', language: 'JavaScript', count: 2 }
      ]);
      assert.deepEqual(result.languages[3].evidence, [
        { type: 'extension', extension: '.ts', language: 'TypeScript', count: 1 }
      ]);
      // Only directories whose literal name is known are reported, and the
      // extension evidence is also visible in the flattened evidence list.
      assert.deepEqual(names(result.importantDirectories), ['src']);
      assert.ok(
        result.evidence.some(
          (entry) => entry.type === 'extension' && entry.extension === '.py' && entry.count === 3
        )
      );
    }
  );
});

test('D: conflicting package-manager evidence is reported, never silently resolved', async () => {
  await withWorkspace(
    { 'package.json': JSON.stringify({ name: 'yarn-project' }), 'yarn.lock': '# yarn\n' },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();
      assert.deepEqual(names(result.packageManagers), ['Yarn']);
      assert.deepEqual(result.packageManagers[0].evidence, [{ type: 'lockfile', path: 'yarn.lock' }]);
    }
  );

  await withWorkspace(
    {
      'package.json': JSON.stringify({ name: 'conflict', packageManager: 'pnpm@9.1.0' }),
      'package-lock.json': '{ "lockfileVersion": 3 }\n',
      'yarn.lock': '# yarn\n',
      'pnpm-lock.yaml': 'lockfileVersion: 9\n'
    },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();
      assert.deepEqual(names(result.packageManagers).sort(), ['Yarn', 'npm', 'pnpm'].sort());
      const pnpm = result.packageManagers.find((manager) => manager.name === 'pnpm');
      assert.deepEqual(
        pnpm.evidence.map((entry) => `${entry.type}:${entry.path}`).sort(),
        ['lockfile:pnpm-lock.yaml', 'manifest-field:package.json']
      );
      const npm = result.packageManagers.find((manager) => manager.name === 'npm');
      assert.deepEqual(npm.evidence, [{ type: 'lockfile', path: 'package-lock.json' }]);
    }
  );
});

test('E: frameworks are reported only from dependency evidence', async () => {
  await withWorkspace(
    { 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'src/index.js': '1\n' },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();
      assert.deepEqual(result.frameworks, [
        {
          name: 'React',
          evidence: [{ type: 'dependency', path: 'package.json', name: 'react', scope: 'dependency' }]
        }
      ]);
    }
  );

  // Directory names are never framework proof.
  await withWorkspace(
    { 'next-app/page.js': '1\n', 'pages/index.js': '1\n', 'src/next/index.js': '1\n' },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();
      assert.deepEqual(result.frameworks, []);
      assert.deepEqual(result.packageManagers, []);
      assert.deepEqual(result.manifests, []);
    }
  );

  // A broken manifest degrades to evidence failure instead of crashing.
  await withWorkspace(
    { 'package.json': '{ "dependencies": ' },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();
      assert.equal(result.version, 'workspace-discovery-v1');
      assert.deepEqual(result.manifests, [
        { path: 'package.json', name: 'package.json', kind: 'manifest', read: true, parsed: false }
      ]);
      assert.deepEqual(result.frameworks, []);
      assert.deepEqual(result.packageManagers, []);
      assert.deepEqual(result.errors, [{ section: 'manifests', path: 'package.json', error: 'invalid-json' }]);
    }
  );
});

test('F: a non-Git workspace is still fully discoverable', async () => {
  await withWorkspace(
    { 'src/index.js': '1\n', 'package.json': JSON.stringify({ name: 'no-git' }) },
    async ({ realRoot, discovery }) => {
      const result = await discovery.discoverWorkspace();

      assert.equal(result.repository.git, false);
      assert.equal(result.repository.available, false);
      assert.equal(result.repository.branch, null);
      assert.equal(result.repository.dirty, null);
      assert.equal(result.repository.changedPathCount, null);
      assert.equal(result.repository.error, 'not-a-repository');
      assert.match(String(result.repository.message), /git repository/i);
      // "not a repository" is a valid state, not a discovery error.
      assert.deepEqual(result.errors, []);
      assert.equal(result.workspace.root, realRoot);
      assert.equal(result.composition.files, 2);
      assert.ok(
        result.evidence.some(
          (entry) => entry.type === 'git' && entry.signal === 'repository' && entry.value === false
        )
      );
      assert.ok(!result.evidence.some((entry) => entry.type === 'git' && entry.signal === 'dirty'));
    }
  );
});

test('G: Git branch and dirty state are reported from read-only Git evidence', async () => {
  await withWorkspace({ 'src/index.js': '1\n' }, async ({ root, discovery }) => {
    git(root, ['init']);
    git(root, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    git(root, ['add', '.']);
    git(root, ['-c', 'user.email=tom@example.com', '-c', 'user.name=TOM', 'commit', '-m', 'initial']);

    const clean = await discovery.discoverWorkspace();
    assert.equal(clean.repository.git, true);
    assert.equal(clean.repository.available, true);
    assert.equal(clean.repository.branch, 'main');
    assert.equal(clean.repository.dirty, false);
    assert.equal(clean.repository.changedPathCount, 0);
    assert.equal(clean.repository.error, null);
    assert.ok(
      clean.evidence.some((entry) => entry.type === 'git' && entry.signal === 'branch' && entry.value === 'main')
    );
    // .git itself is a blocked name, so it is never traversed or counted.
    assert.equal(clean.composition.directories, 1);

    writeFixtureFile(root, 'untracked.js', '1\n');
    const dirty = await discovery.discoverWorkspace();
    assert.equal(dirty.repository.branch, 'main');
    assert.equal(dirty.repository.dirty, true);
    assert.equal(dirty.repository.changedPathCount, 1);
    assert.ok(
      dirty.evidence.some((entry) => entry.type === 'git' && entry.signal === 'dirty' && entry.value === true)
    );
    // Changed file NAMES are never published as evidence.
    assert.ok(!JSON.stringify(dirty.evidence).includes('untracked.js'));
  });
});

test('H: blocked sensitive paths are excluded from every discovery section', async () => {
  await withWorkspace(
    {
      'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }),
      '.env': 'SECRET_KEY=one\n',
      '.env.local': 'SECRET_KEY=two\n',
      '.env.production': 'SECRET_KEY=three\n',
      'secrets.pem': 'PRIVATE KEY\n',
      '.git/config': '[core]\n\trepositoryformatversion = 0\n',
      'node_modules/evil/package.json': JSON.stringify({ dependencies: { express: '^5.0.0' } }),
      'node_modules/evil/index.js': '1\n',
      'dist/bundle.js': '1\n',
      'coverage/report.js': '1\n',
      'src/index.js': '1\n'
    },
    async ({ discovery }) => {
      const result = await discovery.discoverWorkspace();

      // Only the visible, non-blocked source file is observed.
      assert.deepEqual(result.languages.map((language) => [language.name, language.files]), [['JavaScript', 1]]);
      assert.deepEqual(result.frameworks.map((framework) => framework.name), ['React']);
      assert.deepEqual(names(result.packageManagers), []);
      assert.deepEqual(result.manifests.map((manifest) => manifest.path), ['package.json']);

      const published = JSON.stringify({
        manifests: result.manifests,
        languages: result.languages,
        frameworks: result.frameworks,
        packageManagers: result.packageManagers,
        importantDirectories: result.importantDirectories,
        evidence: result.evidence
      });
      for (const blocked of ['.env', 'secrets.pem', 'node_modules', 'dist', 'coverage', '.git']) {
        assert.ok(!published.includes(blocked), `blocked path leaked: ${blocked}`);
      }
      assert.ok(!published.includes('SECRET'));

      // The fixture's broken .git makes Git evidence unavailable; discovery
      // reports that and still returns the rest of the response.
      assert.equal(result.repository.git, false);
      assert.equal(result.repository.error, 'git-unavailable');
      assert.ok(result.errors.some((entry) => entry.section === 'repository'));
      assert.ok(result.composition.files >= 2);
    }
  );
});

test('I: a symlink escaping the workspace is never traversed or credited', async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tom-discovery-outside-'));
  writeFixtureFile(outside, 'evil.js', '1\n');
  writeFixtureFile(outside, 'package.json', JSON.stringify({ dependencies: { express: '^5.0.0' } }));
  try {
    await withWorkspace({ 'src/index.js': '1\n' }, async ({ root, discovery }) => {
      let linked = false;
      try {
        fs.symlinkSync(outside, path.join(root, 'linked-outside'), 'dir');
        linked = true;
      } catch (_) {
        linked = false;
      }
      if (!linked) return; // symlinks unsupported on this platform

      const result = await discovery.discoverWorkspace();
      assert.deepEqual(result.languages.map((language) => [language.name, language.files]), [['JavaScript', 1]]);
      assert.deepEqual(result.frameworks, []);
      assert.deepEqual(result.packageManagers, []);
      assert.deepEqual(result.manifests, []);
      assert.equal(result.composition.directories, 1);
      const published = JSON.stringify(result);
      assert.ok(!published.includes('linked-outside'));
      assert.ok(!published.includes('evil.js'));
    });
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('J: a truncated traversal is reported honestly and bounded by the shared limits', async () => {
  const files = { 'package.json': JSON.stringify({ name: 'big-tree' }) };
  for (let index = 0; index < 600; index += 1) {
    files[`src/file-${String(index).padStart(4, '0')}.js`] = '1\n';
  }

  await withWorkspace(files, async ({ discovery }) => {
    const result = await discovery.discoverWorkspace();

    assert.equal(result.composition.truncated, true);
    assert.equal(result.truncated.tree, true);
    assert.equal(result.composition.limits.maxTreeEntries, discovery.LIMITS.maxTreeEntries);
    // Observed counts stop at the shared traversal bound: discovery never
    // claims to have seen more than the crawler actually returned.
    assert.equal(result.languages[0].name, 'JavaScript');
    assert.equal(result.languages[0].files, discovery.LIMITS.maxTreeEntries);
    assert.ok(result.composition.files <= discovery.LIMITS.maxTreeEntries + 1);
    assert.equal(result.version, 'workspace-discovery-v1');
    assert.deepEqual(result.errors, []);
  });
});

test('K: discovery does not require the VS Code bridge', async () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'workspace-discovery.js'), 'utf8');
  assert.ok(!/require\(['"][^'"]*vscode/i.test(source), 'discovery must not require VS Code modules');

  await withWorkspace({ 'src/index.js': '1\n' }, async ({ discovery }) => {
    const projectRegistry = require('../plugins/runtime/project-registry');
    const vscodeBridge = require('../plugins/vscode/vscode-bridge');
    assert.equal(vscodeBridge.getConnection(projectRegistry.DEFAULT_PROJECT_ID).connected, false);

    const result = await discovery.discoverWorkspace();
    assert.equal(result.version, 'workspace-discovery-v1');
    assert.equal(result.composition.files, 1);
  });
});

test('L: repeated discovery is deterministic apart from generatedAt', async () => {
  await withWorkspace(
    {
      'package.json': JSON.stringify({ dependencies: { express: '^5.0.0' } }),
      'package-lock.json': '{ "lockfileVersion": 3 }\n',
      'app/main.py': '1\n',
      'docs/notes.md': '# doc\n',
      'tests/one.test.js': '1\n'
    },
    async ({ discovery }) => {
      const first = await discovery.discoverWorkspace();
      const second = await discovery.discoverWorkspace();
      const stable = (result) => JSON.stringify({ ...result, generatedAt: '<generated>' });

      assert.equal(first.generatedAt, new Date(first.generatedAt).toISOString());
      assert.equal(stable(first), stable(second));
    }
  );
});

test('M: the Action Gateway exposes workspace.discover as a read-only tool', async () => {
  await withWorkspace(
    { 'package.json': JSON.stringify({ dependencies: { express: '^5.0.0' } }), 'src/index.js': '1\n' },
    async ({ realRoot }) => {
      const actionGateway = require('../tools/action-gateway');
      const tools = actionGateway.getRegisteredTools();

      const discover = tools.find((tool) => tool.name === 'workspace.discover');
      assert.ok(discover, 'workspace.discover is registered');
      assert.equal(discover.riskLevel, 'read');
      assert.equal(discover.capability, 'workspace.discover');
      // Bridge-dependent tools are unavailable while the bridge is disconnected,
      // yet discovery remains registered and executable.
      assert.ok(!tools.some((tool) => tool.name.startsWith('vscode.')));

      const result = await actionGateway.executeTool('workspace.discover');
      assert.equal(result.success, true);
      assert.equal(result.data.version, 'workspace-discovery-v1');
      assert.equal(result.data.workspace.root, realRoot);
      assert.deepEqual(result.data.frameworks.map((framework) => framework.name), ['Express']);

      // A zero-argument read tool: caller-supplied arguments cannot redirect it.
      const withArgs = await actionGateway.executeTool('workspace.discover', { path: '../../etc/passwd' });
      assert.equal(withArgs.success, true);
      assert.equal(withArgs.data.workspace.root, realRoot);
    }
  );
});




