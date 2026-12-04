// Task Intelligence — pure, DOM-free projections shared by the UI and its tests.
//
// The WORKSPACE summary (Root / Git branch) is derived ONLY from tool evidence
// that a task already returned. It performs no scan, issues no request, and
// never hardcodes a path, branch or project: when discovery evidence is absent
// or partial it keeps the placeholders the served markup already shows.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.TomIntelligence = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DISCOVERY_TOOL = "workspace.discover";

  // The exact placeholders index.html ships, so a task without discovery
  // evidence keeps its existing presentation.
  const WORKSPACE_SUMMARY_DEFAULTS = Object.freeze({
    root: "Not loaded",
    branch: "Not checked"
  });

  function nonEmptyText(value) {
    return typeof value === "string" && value.trim() ? value.trim() : "";
  }

  // Returns the structured discovery payload from a task's evidence, or null.
  function discoveryPayload(evidence) {
    const entries = Array.isArray(evidence) ? evidence : [];
    const entry = entries.find(function (item) {
      return item && item.tool === DISCOVERY_TOOL && item.success === true;
    });
    if (!entry || !entry.data || typeof entry.data !== "object") return null;
    // Bounded evidence arrives as { truncated: true, preview: "<text>" } with
    // no sections, and is never parsed. A real payload always carries
    // `workspace`; its own `truncated` flag only describes the tree walk, so
    // that flag must not be used to detect the bounded shape.
    if (!entry.data.workspace || typeof entry.data.workspace !== "object") return null;
    return entry.data;
  }

  // Root comes from the discovery workspace root; Git branch comes from the
  // discovery repository evidence. Each value falls back independently, so a
  // non-Git workspace still reports its root.
  function workspaceSummary(evidence) {
    const payload = discoveryPayload(evidence);
    const root = nonEmptyText(payload && payload.workspace && payload.workspace.root);
    const branch = nonEmptyText(payload && payload.repository && payload.repository.branch);
    return {
      root: root || WORKSPACE_SUMMARY_DEFAULTS.root,
      branch: branch || WORKSPACE_SUMMARY_DEFAULTS.branch
    };
  }

  // ---------------------------------------------------------------------
  // Pure view models for the Task Intelligence renderer.
  // These hold no DOM references so the rendering contract (state mapping,
  // evidence truncation, activity labels, page routing) is unit-testable.
  // ---------------------------------------------------------------------

  // Panel title/subtitle per context page. The UI shows the `home` labels for
  // an unknown page, which is why this map is the fallback source too.
  const CONTEXT_PAGE_LABELS = {
    home: ["Workspace Health", "Verified workspace state"],
    command: ["Task Intelligence", "Current task context"],
    workspace: ["Project Context", "Authorized project files"],
    topology: ["Selected Node", "Verified topology snapshot"],
    workflows: ["Workflow Inspector", "No workflow source connected"],
    team: ["Agent Inspector", "TOM task activity"],
    marketplace: ["Connection Inspector", "Project integrations"],
    installed: ["Connection Inspector", "Project integrations"],
    marketplaceDetail: ["Connection Inspector", "Integration details"],
    runtime: ["Runtime Inspector", "Managed project services"],
    logs: ["Log Context", "Verified runtime evidence"],
    metrics: ["Metrics Inspector", "Verified measurements only"],
    work: ["Approval Inspector", "Human authorization"],
    activity: ["Activity Details", "Verified workspace events"],
    settings: ["Configuration Summary", "Workspace and provider status"]
  };

  // Which context pages are visible for a given page target, plus the panel
  // heading. `pageKeys[i]` is the data-context-page(s) of the i-th page element.
  function contextPanelPage(target, pageKeys, labels) {
    const table = labels || CONTEXT_PAGE_LABELS;
    const keys = Array.isArray(pageKeys) ? pageKeys : [];
    const visibleIndexes = [];
    keys.forEach((key, index) => {
      if (String(key || "").split(/\s+/).includes(target)) visibleIndexes.push(index);
    });
    const heading = table[target] || table.home;
    return { visibleIndexes, title: heading[0], subtitle: heading[1] };
  }

  // PLAN rows: one entry per planned step with its execution state.
  function planSteps(plan, evidence) {
    const entries = Array.isArray(evidence) ? evidence : [];
    const steps = plan && Array.isArray(plan.steps) ? plan.steps : [];
    return steps.map((step) => {
      const result = entries.find((entry) => entry && entry.tool === step.tool);
      const state = result
        ? (result.data && result.data.status === "pending_approval" ? "Waiting for approval" : result.success ? "Completed" : "Failed")
        : "Planned";
      return { tool: (step && step.tool) || "Step", state };
    });
  }

  // EVIDENCE rows: pretty-printed payload per tool, display-capped.
  const EVIDENCE_DISPLAY_LIMIT = 1800;

  function evidenceCards(evidence, maxChars) {
    const limit = typeof maxChars === "number" ? maxChars : EVIDENCE_DISPLAY_LIMIT;
    const entries = Array.isArray(evidence) ? evidence : [];
    return entries.map((entry) => {
      const item = entry || {};
      let content = "";
      try { content = JSON.stringify(item.data || { error: item.error }, null, 2); }
      catch (_) { content = "Evidence could not be displayed."; }
      const truncated = content.length > limit;
      return {
        title: `${item.tool || "Tool"} · ${item.success ? "Succeeded" : "Failed"}`,
        detail: content.slice(0, limit) + (truncated ? "\n… evidence truncated" : ""),
        truncated
      };
    });
  }

  // TOOLS rows: the activity label shown to the user plus its result state.
  function toolRows(toolsUsed, evidence, activity) {
    const tools = Array.isArray(toolsUsed) ? toolsUsed : [];
    const entries = Array.isArray(evidence) ? evidence : [];
    const labels = Array.isArray(activity) ? activity : [];
    return tools.map((tool, index) => {
      const result = entries.find((entry) => entry && entry.tool === tool);
      return {
        label: labels[index] || tool,
        state: result ? (result.success ? "Succeeded" : "Failed") : "Status not returned"
      };
    });
  }

  return {
    DISCOVERY_TOOL,
    WORKSPACE_SUMMARY_DEFAULTS,
    EVIDENCE_DISPLAY_LIMIT,
    CONTEXT_PAGE_LABELS,
    discoveryPayload,
    workspaceSummary,
    contextPanelPage,
    planSteps,
    evidenceCards,
    toolRows
  };
});
