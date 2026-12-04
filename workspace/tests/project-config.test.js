const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const projectConfig = require('../tools/project-config');

test('project root defaults to ~/Projects/Drop without a hardcoded username', () => {
  assert.equal(
    projectConfig.resolveProjectRoot({}, '/home/example'),
    path.join('/home/example', 'Projects', 'Drop')
  );
});

test('TOM_PROJECT_ROOT overrides the default project root', () => {
  assert.equal(
    projectConfig.resolveProjectRoot({ TOM_PROJECT_ROOT: '/tmp/tom-project' }, '/home/example'),
    path.resolve('/tmp/tom-project')
  );
});

test('registered projects include the configured active project', () => {
  const project = projectConfig.getActiveProject({
    TOM_PROJECT_ID: 'alpha',
    TOM_PROJECT_NAME: 'Alpha',
    TOM_PROJECT_ROOT: '/tmp/alpha'
  }, '/home/example');
  assert.equal(project.id, 'alpha');
  assert.equal(project.name, 'Alpha');
  assert.equal(project.root, path.resolve('/tmp/alpha'));
  assert.equal(project.rootPath, project.root);
});

test('TOM_PROJECTS_JSON registers additional governed projects', () => {
  const projects = projectConfig.getRegisteredProjects({
    TOM_PROJECTS_JSON: JSON.stringify([
      { id: 'beta', name: 'Beta', rootPath: '/tmp/beta' }
    ])
  }, '/home/example');
  assert.equal(projectConfig.getProject('beta', {
    TOM_PROJECTS_JSON: JSON.stringify([{ id: 'beta', name: 'Beta', rootPath: '/tmp/beta' }])
  }, '/home/example').root, path.resolve('/tmp/beta'));
  assert.ok(projects.some((project) => project.id === 'beta'));
});

test('invalid TOM_PROJECTS_JSON fails closed', () => {
  assert.throws(
    () => projectConfig.getRegisteredProjects({ TOM_PROJECTS_JSON: '{not json' }, '/home/example'),
    /TOM_PROJECTS_JSON must be valid JSON/
  );
});
