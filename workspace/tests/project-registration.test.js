const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const persistence = require('../tools/persistence');
const projectRegistration = require('../tools/project-registration');
const projectRegistry = require('../plugins/runtime/project-registry');
const pluginRegistry = require('../plugins/registry/plugin-registry');
const agent = require('../agent');

beforeEach(() => {
  persistence.resetForTests();
});

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('connecting an existing folder registers and activates it', () => {
  const root = tempDir('tom-existing-');
  fs.writeFileSync(path.join(root, 'note.txt'), 'existing project\n');

  const project = projectRegistration.connectExistingProject({ rootPath: root, id: 'existing-one', name: 'Existing One' });

  assert.equal(project.id, 'existing-one');
  assert.equal(projectRegistry.getActiveProject().id, 'existing-one');
  assert.equal(agent.getProjectRoot(), fs.realpathSync(root));
  assert.equal(agent.readProjectFile('note.txt'), 'existing project\n');
});

test('creating a project folder registers and activates the new folder', () => {
  const parent = tempDir('tom-parent-');

  const project = projectRegistration.createProjectFolder({ parentPath: parent, folderName: 'new-project' });
  const created = path.join(parent, 'new-project');
  fs.writeFileSync(path.join(created, 'note.txt'), 'new project\n');

  assert.equal(fs.statSync(created).isDirectory(), true);
  assert.equal(project.root, fs.realpathSync(created));
  assert.equal(projectRegistry.getActiveProject().root, fs.realpathSync(created));
  assert.equal(agent.readProjectFile('note.txt'), 'new project\n');
});

test('project folder creation rejects traversal and existing folders', () => {
  const parent = tempDir('tom-parent-');
  fs.mkdirSync(path.join(parent, 'taken'));

  assert.throws(
    () => projectRegistration.createProjectFolder({ parentPath: parent, folderName: '../escape' }),
    /single folder name/
  );
  assert.throws(
    () => projectRegistration.createProjectFolder({ parentPath: parent, folderName: 'taken' }),
    /already exists/
  );
});

test('MCP, tunnels, RAG, and agents are TOM built-ins users do not build', () => {
  for (const id of ['tom-requirement-designer', 'tom-mcp-gateway', 'tom-tunnel-manager', 'tom-rag-knowledge', 'tom-agent-runtime']) {
    const plugin = pluginRegistry.getPluginById(id);
    assert.ok(plugin, id);
    assert.equal(plugin.builtIn, true);
    assert.equal(plugin.userBuildRequired, false);
    assert.equal(plugin.requirementDriven, true);
    assert.equal(plugin.vendor, 'TOM');
  }
  const designer = pluginRegistry.getPluginById('tom-requirement-designer');
  assert.deepEqual(
    designer.capabilities.map((capability) => capability.name),
    ['design.requirements.capture', 'design.propose', 'design.verify', 'design.test', 'design.configure', 'design.connect']
  );
  assert.ok(pluginRegistry.getCategories().includes('tom-builtins'));
});
