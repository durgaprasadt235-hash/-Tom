const { test } = require('node:test');
const assert = require('node:assert/strict');

const { planGitTools, createExecutionPlan } = require('../tools/chat-tool-planner');

// --------------------------------------------------
// Direct unit tests for planGitTools regex behavior
// --------------------------------------------------

test('planGitTools: "difference" no longer matches git.diff', () => {
  const tools = planGitTools("What is the difference between a list and a tuple?");
  assert.ok(!tools.includes("git.diff"), 'git.diff should not be planned for general knowledge "difference"');
  assert.ok(!tools.includes("git.status"), 'git.status should not be planned for general knowledge "difference"');
});

test('planGitTools: "differences" no longer matches git.diff', () => {
  const tools = planGitTools("What are the differences between Python threads and processes?");
  assert.ok(!tools.includes("git.diff"), 'git.diff should not be planned for general knowledge "differences"');
});

test('planGitTools: standalone "diff" still matches git.diff', () => {
  const tools = planGitTools("Show me the diff for this file");
  assert.ok(tools.includes("git.diff"), 'git.diff should be planned for standalone "diff"');
});

test('planGitTools: "git diff" still matches git.diff', () => {
  const tools = planGitTools("git diff HEAD");
  assert.ok(tools.includes("git.diff"), 'git.diff should be planned for "git diff"');
});

test('planGitTools: "Explain Python threads vs processes" produces no git tools', () => {
  const tools = planGitTools("Explain Python threads vs processes");
  assert.deepStrictEqual(tools, [], 'No git tools should be planned for general knowledge question');
});

test('planGitTools: "What is a REST API?" produces no git tools', () => {
  const tools = planGitTools("What is a REST API?");
  assert.deepStrictEqual(tools, [], 'No git tools should be planned for general knowledge question');
});

// --------------------------------------------------
// End-to-end tests via createExecutionPlan
// --------------------------------------------------

test('createExecutionPlan: general knowledge question yields intent "chat" with no git steps', () => {
  const plan = createExecutionPlan("What is the difference between a list and a tuple in Python?");
  assert.equal(plan.intent, "chat");
  assert.ok(!plan.steps.some((step) => step.tool === "git.diff"), 'No git.diff step for general knowledge question');
  assert.ok(!plan.steps.some((step) => step.tool.startsWith("git.")), 'No git steps for general knowledge question');
});

test('createExecutionPlan: "Explain Python threads vs processes" yields intent "chat" with no git steps', () => {
  const plan = createExecutionPlan("Explain Python threads vs processes");
  assert.equal(plan.intent, "chat");
  assert.ok(!plan.steps.some((step) => step.tool.startsWith("git.")), 'No git steps for general knowledge question');
});

test('createExecutionPlan: "What is a REST API?" yields intent "chat" with no git steps', () => {
  const plan = createExecutionPlan("What is a REST API?");
  assert.equal(plan.intent, "chat");
  assert.ok(!plan.steps.some((step) => step.tool.startsWith("git.")), 'No git steps for general knowledge question');
});

test('createExecutionPlan: explicit "Show my Git diff" still plans git.diff', () => {
  const plan = createExecutionPlan("Show my Git diff");
  assert.ok(plan.steps.some((step) => step.tool === "git.diff"), 'git.diff step should be planned for explicit diff request');
  assert.ok(plan.intent === "inspect_git" || plan.intent === "inspect_project", 'Intent should be git-related');
});

test('createExecutionPlan: "Show Git status" still plans git tools', () => {
  const plan = createExecutionPlan("Show Git status");
  assert.ok(plan.steps.some((step) => step.tool === "git.status"), 'git.status step should be planned for explicit status request');
});

test('createExecutionPlan: "What project am I working on?" yields workspace identity intent', () => {
  const plan = createExecutionPlan("What project am I working on?");
  assert.equal(plan.intent, "inspect_workspace");
  assert.ok(!plan.steps.some((step) => step.tool.startsWith("git.")), 'No git steps for workspace identity question');
});