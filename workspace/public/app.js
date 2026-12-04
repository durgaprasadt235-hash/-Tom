// ---------------------------------------
// TOM PROJECT WORKSPACE — POC
// ---------------------------------------

// Navigation
const navItems = document.querySelectorAll(".nav-item[data-page]");
const pages = document.querySelectorAll(".page");
const commandWorkbench = document.querySelector(".command-workbench");
const commandLayoutStorageKey = "tomCommandWorkbenchLayout";
const commandLayout = { columns: [21, 50, 29], explorer: 45, editor: 64 };

try {
  const savedLayout = JSON.parse(localStorage.getItem(commandLayoutStorageKey) || "null");
  if (savedLayout && Array.isArray(savedLayout.columns) && savedLayout.columns.length === 3 &&
      savedLayout.columns.every((value) => Number.isFinite(value) && value > 0 && value <= 1000)) {
    const total = savedLayout.columns.reduce((sum, value) => sum + value, 0);
    commandLayout.columns = savedLayout.columns.map((value) => value / total * 100);
  }
  if (savedLayout && Number.isFinite(savedLayout.explorer)) commandLayout.explorer = Math.max(20, Math.min(80, savedLayout.explorer));
  if (savedLayout && Number.isFinite(savedLayout.editor)) commandLayout.editor = Math.max(20, Math.min(80, savedLayout.editor));
} catch (_) { /* Keep defaults when storage is unavailable or invalid. */ }

function clampCommandSize(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function applyCommandWorkbenchLayout() {
  if (!commandWorkbench) return;
  const [left, center, chat] = commandLayout.columns;
  commandWorkbench.style.setProperty("--command-left-fr", left + "fr");
  commandWorkbench.style.setProperty("--command-center-fr", center + "fr");
  commandWorkbench.style.setProperty("--command-chat-fr", chat + "fr");
  commandWorkbench.style.setProperty("--command-explorer-height", commandLayout.explorer + "%");
  commandWorkbench.style.setProperty("--command-editor-height", commandLayout.editor + "%");
}

function saveCommandWorkbenchLayout() {
  try { localStorage.setItem(commandLayoutStorageKey, JSON.stringify(commandLayout)); }
  catch (_) { /* Layout remains usable when storage is unavailable. */ }
}

function initializeCommandWorkbenchResizing() {
  if (!commandWorkbench) return;
  const verticalSplitters = [...commandWorkbench.querySelectorAll(":scope > .command-splitter-vertical")];
  const horizontalSplitters = [...commandWorkbench.querySelectorAll(".command-splitter-horizontal")];
  const columns = [...commandWorkbench.querySelectorAll(":scope > .command-column")];
  const compactColumns = window.matchMedia("(max-width: 1100px)");

  function updateVerticalAria() {
    if (columns.length !== 3) return;
    const widths = columns.map((column) => column.getBoundingClientRect().width);
    const compact = compactColumns.matches;
    const total = compact ? widths[0] + widths[1] : widths.reduce((sum, width) => sum + width, 0);
    verticalSplitters.forEach((splitter, index) => {
      if (compact && index > 0) return;
      const position = index === 0 ? widths[0] : widths[0] + widths[1];
      const remainingMinimum = compact ? 190 : (index === 0 ? 560 : 260);
      splitter.setAttribute("aria-valuenow", String(Math.round(position)));
      splitter.setAttribute("aria-valuemax", String(Math.max(0, Math.round(total - remainingMinimum))));
    });
  }

  function updateHorizontalAria() {
    horizontalSplitters.forEach((splitter) => {
      const column = splitter.parentElement;
      const panel = splitter.previousElementSibling;
      if (!column || !panel) return;
      const available = column.clientHeight - splitter.offsetHeight;
      const otherMinimum = panel.classList.contains("command-explorer") ? 160 : 140;
      splitter.setAttribute("aria-valuemax", String(Math.max(0, available - otherMinimum)));
      splitter.setAttribute("aria-valuenow", String(Math.round(panel.getBoundingClientRect().height)));
    });
  }

  function setColumnWidths(widths) {
    const total = widths.reduce((sum, width) => sum + width, 0);
    if (total <= 0) return;
    commandLayout.columns = widths.map((width) => width / total * 100);
    applyCommandWorkbenchLayout();
    updateVerticalAria();
  }

  function resizeVertical(splitterIndex, clientX) {
    if (columns.length !== 3 || (compactColumns.matches && splitterIndex > 0)) return;
    const workbenchRect = commandWorkbench.getBoundingClientRect();
    const widths = columns.map((column) => column.getBoundingClientRect().width);
    const splitterWidth = verticalSplitters[splitterIndex].getBoundingClientRect().width;

    if (compactColumns.matches) {
      const total = widths[0] + widths[1];
      const boundary = clientX - workbenchRect.left - splitterWidth / 2;
      const left = clampCommandSize(boundary, 190, Math.max(190, total - 300));
      const compactWeights = [left, total - left];
      const compactTotal = compactWeights[0] + compactWeights[1];
      commandLayout.columns[0] = compactWeights[0] / compactTotal * 100;
      commandLayout.columns[1] = compactWeights[1] / compactTotal * 100;
      applyCommandWorkbenchLayout();
      updateVerticalAria();
      return;
    }

    const total = widths.reduce((sum, width) => sum + width, 0);
    const boundary = clientX - workbenchRect.left - (splitterIndex + 0.5) * splitterWidth;
    if (splitterIndex === 0) {
      const left = clampCommandSize(boundary, 170, total - 560);
      const right = total - left;
      const centerRatio = widths[1] / (widths[1] + widths[2]);
      const center = clampCommandSize(right * centerRatio, 300, right - 260);
      setColumnWidths([left, center, right - center]);
      return;
    }

    const chat = clampCommandSize(total - boundary, 260, total - 470);
    const leftAndCenter = total - chat;
    const leftRatio = widths[0] / (widths[0] + widths[1]);
    const left = clampCommandSize(leftAndCenter * leftRatio, 170, leftAndCenter - 300);
    setColumnWidths([left, leftAndCenter - left, chat]);
  }

  function resizeHorizontal(splitter, clientY) {
    const column = splitter.parentElement;
    const panel = splitter.previousElementSibling;
    if (!column || !panel) return;
    const available = column.clientHeight - splitter.offsetHeight;
    const isExplorer = panel.classList.contains("command-explorer");
    const minimum = isExplorer ? 160 : 180;
    const otherMinimum = isExplorer ? 160 : 140;
    const maximum = Math.max(minimum, available - otherMinimum);
    const desired = clampCommandSize(
      clientY - column.getBoundingClientRect().top - splitter.offsetHeight / 2,
      minimum,
      maximum
    );
    if (isExplorer) commandLayout.explorer = desired / available * 100;
    else commandLayout.editor = desired / available * 100;
    applyCommandWorkbenchLayout();
    splitter.setAttribute("aria-valuenow", String(Math.round(desired)));
  }

  const splitters = [
    ...verticalSplitters.map((splitter, index) => ({
      splitter,
      axis: "columns",
      resize: (event) => resizeVertical(index, event.clientX)
    })),
    ...horizontalSplitters.map((splitter) => ({
      splitter,
      axis: "rows",
      resize: (event) => resizeHorizontal(splitter, event.clientY)
    }))
  ];

  splitters.forEach(({ splitter, axis, resize }) => {
    let draggingPointerId = null;
    const stopDragging = (event) => {
      if (draggingPointerId === null || (event && event.pointerId !== draggingPointerId)) return;
      try { splitter.releasePointerCapture(draggingPointerId); } catch (_) { /* Capture may already be released. */ }
      draggingPointerId = null;
      document.body.classList.remove("command-resizing", "is-resizing-columns", "is-resizing-rows");
      saveCommandWorkbenchLayout();
      updateVerticalAria();
      updateHorizontalAria();
    };

    splitter.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || getComputedStyle(splitter).display === "none") return;
      draggingPointerId = event.pointerId;
      splitter.focus();
      try { splitter.setPointerCapture(event.pointerId); } catch (_) { /* Continue with bubbled pointer events. */ }
      document.body.classList.add("command-resizing", axis === "columns" ? "is-resizing-columns" : "is-resizing-rows");
      event.preventDefault();
    });
    splitter.addEventListener("pointermove", (event) => {
      if (event.pointerId === draggingPointerId) resize(event);
    });
    splitter.addEventListener("pointerup", stopDragging);
    splitter.addEventListener("pointercancel", stopDragging);
    splitter.addEventListener("keydown", (event) => {
      const negative = axis === "columns" ? event.key === "ArrowLeft" : event.key === "ArrowUp";
      const positive = axis === "columns" ? event.key === "ArrowRight" : event.key === "ArrowDown";
      if (!negative && !positive) return;
      const direction = negative ? -1 : 1;
      const step = event.shiftKey ? 40 : 16;
      const rect = splitter.getBoundingClientRect();
      if (axis === "columns") resize({ clientX: rect.left + rect.width / 2 + direction * step });
      else resize({ clientY: rect.top + rect.height / 2 + direction * step });
      event.preventDefault();
      saveCommandWorkbenchLayout();
      updateVerticalAria();
      updateHorizontalAria();
    });
  });

  applyCommandWorkbenchLayout();
  requestAnimationFrame(() => {
    updateVerticalAria();
    updateHorizontalAria();
  });
  if (typeof ResizeObserver === "function") {
    const observer = new ResizeObserver(() => {
      updateVerticalAria();
      updateHorizontalAria();
    });
    observer.observe(commandWorkbench);
  }
  window.addEventListener("resize", () => {
    updateVerticalAria();
    updateHorizontalAria();
  });
}

initializeCommandWorkbenchResizing();
let commandEditor = null;
let commandEditorModel = null;
let monacoLoaderPromise = null;
let commandEditorInitPromise = null;
let commandEditorPageHidden = false;

function loadMonaco() {
  if (window.monaco) return Promise.resolve(window.monaco);
  if (monacoLoaderPromise) return monacoLoaderPromise;

  monacoLoaderPromise = new Promise((resolve, reject) => {
    const loader = document.createElement("script");
    loader.src = "/monaco/vs/loader.js";
    loader.onload = () => {
      window.require.config({ paths: { vs: "/monaco/vs" } });
      window.require(["vs/editor/editor.main"], () => resolve(window.monaco), reject);
    };
    loader.onerror = () => reject(new Error("Monaco loader could not be loaded"));
    document.head.appendChild(loader);
  });

  return monacoLoaderPromise;
}

function initializeCommandEditor() {
  const host = document.getElementById("commandEditor");
  if (!host || commandEditorPageHidden) return Promise.resolve(null);
  if (commandEditor) return Promise.resolve(commandEditor);
  if (commandEditorInitPromise) return commandEditorInitPromise;

  commandEditorInitPromise = loadMonaco().then((monaco) => {
    if (commandEditorPageHidden || commandEditor || !host.isConnected ||
        !document.getElementById("command")?.classList.contains("active")) return null;

    commandEditorModel = monaco.editor.createModel(
      [
        "const greeting = \"Hello from TOM\";",
        "",
        "function welcome(name) {",
        "  return `${greeting}, ${name}!`;",
        "}",
        "",
        "console.log(welcome(\"developer\"));"
      ].join("\n"),
      "javascript"
    );
    commandEditor = monaco.editor.create(host, {
      model: commandEditorModel,
      theme: "vs-dark",
      automaticLayout: true,
      lineNumbers: "on",
      minimap: { enabled: true },
      scrollBeyondLastLine: false,
      tabSize: 2
    });
  }).catch((error) => {
    console.error("Unable to initialize the Command editor:", error);
    host.textContent = "Monaco Editor could not be loaded.";
    return null;
  }).finally(() => {
    commandEditorInitPromise = null;
  });

  return commandEditorInitPromise;
}

function disposeCommandEditor() {
  commandEditor?.dispose();
  commandEditorModel?.dispose();
  commandEditor = null;
  commandEditorModel = null;
  if (commandEditorTabName) commandEditorTabName.textContent = "sample.js";
}

window.addEventListener("pagehide", () => {
  commandEditorPageHidden = true;
  disposeCommandEditor();
});
window.addEventListener("pageshow", () => {
  commandEditorPageHidden = false;
  if (document.getElementById("command")?.classList.contains("active")) {
    initializeCommandEditor();
  }
});

function activatePage(target, activeTarget = target) {
  const targetPage = document.getElementById(target);
  if (!targetPage) return;

  navItems.forEach((nav) => {
    nav.classList.toggle("active", nav.dataset.page === activeTarget);
  });
  pages.forEach((page) => page.classList.toggle("active", page === targetPage));
  document.body.classList.toggle("command-page", target === "command");

  if (target === "command") initializeCommandEditor();
  if (target === "workspace" && !workspaceLoaded) loadWorkspace();
  if (target === "marketplace") {
    if (!marketplaceAllPlugins.length) loadMarketplace();
    else handleMarketplaceSearch();
  }
  if (target === "installed" || target === "topology") {
    if (!marketplaceAllPlugins.length) loadMarketplace();
    else refreshProjectPluginViews();
  }

  if (mobileLayout.matches) closeMobileDrawers();
}

navItems.forEach((item) => {
  item.addEventListener("click", () => {
    activatePage(item.dataset.page);
  });
});

document.querySelectorAll("[data-open-page]").forEach((button) => {
  button.addEventListener("click", () => {
    activatePage(button.dataset.openPage, "marketplace");
  });
});

const sidebarNewTask = document.getElementById("sidebarNewTask");
if (sidebarNewTask) {
  sidebarNewTask.addEventListener("click", () => {
    startNewConversation();
    activatePage("command");
  });
}

const sidebarAskTom = document.getElementById("sidebarAskTom");
if (sidebarAskTom) {
  sidebarAskTom.addEventListener("click", () => activatePage("command"));
}

document.querySelectorAll("[data-home-page]").forEach((button) => {
  button.addEventListener("click", () => activatePage(button.dataset.homePage));
});

const intelligenceTabs = document.querySelectorAll(".intelligence-tab");
const intelligencePanels = document.querySelectorAll(".intelligence-panel");

intelligenceTabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const targetTab = tab.dataset.tab;

    intelligenceTabs.forEach((item) => {
      item.classList.toggle("active", item === tab);
      item.setAttribute("aria-selected", String(item === tab));
    });

    intelligencePanels.forEach((panel) => {
      panel.classList.toggle("active", panel.dataset.panel === targetTab);
    });
  });
});

// Live clock
function updateClock() {
  const clock = document.getElementById("currentTime");
  const date = document.getElementById("currentDate");

  if (!clock && !date) return;

  const now = new Date();

  if (clock) {
    clock.textContent = now.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  if (date) {
    date.textContent = now.toLocaleDateString([], {
      weekday: "long",
      month: "long",
      day: "numeric"
    });
  }
}

updateClock();
setInterval(updateClock, 30000);


// ---------------------------------------
// WORKSPACE HEALTH
// ---------------------------------------

const healthButton = document.getElementById("healthCheckButton");
const healthSummary = document.getElementById("healthSummary");
const connections = document.querySelectorAll(".health-row");
const globalStatus = document.getElementById("globalStatus");
const globalStatusDot = document.getElementById("globalStatusDot");
const globalStatusLabel = document.getElementById("globalStatusLabel");

function setGlobalStatus(state, label) {
  if (!globalStatus || !globalStatusDot || !globalStatusLabel) return;

  globalStatus.dataset.state = state;
  globalStatusDot.className = `status-dot ${state}`;
  const __statusDotClass = "status-dot " + (true ? "healthy" : "error");
  globalStatusLabel.textContent = label;
  globalStatus.title = `Workspace status: ${label}`;
}

async function runWorkspaceHealthCheck() {
  healthButton.disabled = true;
  healthButton.textContent = "Checking...";
  setGlobalStatus("warning", "Checking");

  healthSummary.textContent = "Checking workspace connections...";

  connections.forEach((connection) => {
    const status = connection.querySelector(".connection-status");
    status.textContent = "Checking...";
  });

  try {
    const response = await fetch("/health");
    if (!response.ok) {
      throw new Error("Workspace health unavailable");
    }

    const health = await response.json();
    const summaryText = health.status === "ok"
      ? "Workspace healthy"
      : "Workspace degraded";

    healthSummary.textContent = summaryText;
    setGlobalStatus(health.status === "ok" ? "healthy" : "degraded", summaryText);

    const rows = Array.from(document.querySelectorAll(".health-row"));
    const rowMap = new Map(rows.map((row) => [row.dataset.connection, row]));

    const updateRow = (label, connected, detail) => {
      const row = rowMap.get(label);
      if (!row) return;
      const status = row.querySelector(".connection-status");
      status.textContent = connected ? "Connected" : detail;
      status.classList.toggle("warning", !connected);
      status.classList.toggle("healthy", connected);
    };

    updateRow("Development Environment", health.project?.connected, health.project?.connected ? "Project connected" : "Not connected");
    updateRow("NVIDIA Direct", health.providers?.nvidiaDirect?.configured, health.providers?.nvidiaDirect?.configured ? "NVIDIA Direct configured" : "Missing NVIDIA configuration");
    updateRow("File Server", health.providers?.vscode?.connected, health.providers?.vscode?.connected ? "VS Code bridge connected" : "VS Code disconnected");

    const providerId = Object.keys(health.providers || {}).find((key) => health.providers?.[key]?.configured);
    const providerLabel = providerId ? providerLabels[providerId] : null;
    if (commandChatProvider) setContextText("commandChatProvider", providerLabel || "Provider not configured");
    if (welcomeProvider) welcomeProvider.hidden = !providerLabel;

    ["Source Database", "Message Queue", "Scheduler"].forEach((label) => {
      const row = rowMap.get(label);
      if (!row) return;
      row.querySelector(".connection-status").textContent = "Not configured";
      row.querySelector(".connection-status").classList.add("neutral");
    });

  } catch (error) {
    const message = "Workspace health unavailable";
    healthSummary.textContent = message;
    setGlobalStatus("error", "Offline");
    connections.forEach((connection) => {
      const status = connection.querySelector(".connection-status");
      status.textContent = "Unavailable";
    });
  } finally {
    healthButton.disabled = false;
    healthButton.textContent = "Run Health Check";
  }
}

if (healthButton) {
  healthButton.addEventListener("click", runWorkspaceHealthCheck);
}


// ---------------------------------------
// TOM CHAT — VS Code Codex Panel Integration
// ---------------------------------------

// State
// conversations: array of { id: string, title: string, messages: [{role, content, timestamp}] }
let conversations = [];
let activeConversationId = null;
let collapsed = false;

// Load persisted conversations from localStorage
(function () {
  try {
    const stored = localStorage.getItem("tomConversations");
    if (stored) {
      conversations = JSON.parse(stored);
      // Re-use last active conversation if it exists
      if (conversations.length > 0) {
        activeConversationId = conversations[conversations.length - 1].id;
      }
    }
  } catch (e) {
    conversations = [];
  }
})();

function saveConversations() {
  try {
    localStorage.setItem("tomConversations", JSON.stringify(conversations));
  } catch (e) {
    // Ignore localStorage errors
  }
}

// Backwards compat alias used elsewhere in the file
function saveConversationHistory() {
  saveConversations();
}

function getActiveConversation() {
  return conversations.find(c => c.id === activeConversationId) || null;
}

// Create a brand-new conversation and make it active
// Only called on first message OR explicit New Chat
function createConversation(firstMessageText) {
  const id = "conv-" + Date.now();
  const title = firstMessageText.length > 40
    ? firstMessageText.substring(0, 40).trim() + "…"
    : firstMessageText.trim();
  const conv = {
    id,
    title,
    messages: [],
    timestamp: new Date().toLocaleString(),
    lastActivity: Date.now()
  };
  conversations.push(conv);
  activeConversationId = id;
  saveConversations();
  return conv;
}

// Human-friendly "last activity" label for the history list.
function formatLastActivity(conv) {
  const stamp = conv.lastActivity || conv.timestamp;
  if (!stamp) return "";

  const date = new Date(stamp);
  if (isNaN(date.getTime())) return "";

  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();

  if (sameDay) {
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });
  }

  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric"
  });
}

// Markdown rendering helpers
// Renders normal text, headings, bullet lists, numbered lists,
// inline code and fenced code blocks (with a Copy button).
// Only renders what Tom/user wrote; hidden reasoning is never added.
function inlineFormat(str) {
  return String(str).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

function renderCodeBlock(block) {
  const lang = block.lang ? escapeHtml(block.lang) : "text";
  const code = escapeHtml(block.code);

  return (
    '<div class="code-block">' +
      '<div class="code-block-header">' +
        '<span class="code-lang">' + lang + "</span>" +
        '<button class="code-copy" type="button">Copy</button>' +
      "</div>" +
      '<pre><code class="language-' + lang + '">' + code + "</code></pre>" +
    "</div>"
  );
}

function renderMarkdown(content) {
  if (!content) return "";

  let text = String(content).replace(/\r\n/g, "\n");

  // 1) Protect fenced code blocks before anything else.
  const codeBlocks = [];
  text = text.replace(/```([\s\S]*?)```/g, (match, body) => {
    let code = body.replace(/^\n/, "").replace(/\n$/, "");
    let lang = "";

    const langMatch = code.match(/^([a-zA-Z0-9_+#.-]+)[ \t]*\n/);
    if (langMatch) {
      lang = langMatch[1];
      code = code.slice(langMatch[0].length);
    }

    codeBlocks.push({ lang, code });
    return "\n\u0000CODE" + (codeBlocks.length - 1) + "\u0000\n";
  });

  // 2) Escape everything that is left.
  text = escapeHtml(text);

  // 3) Inline code.
  text = text.replace(/`([^`\n]+)`/g, "<code>$1</code>");

  // 4) Line-based block parsing.
  const lines = text.split("\n");
  const html = [];
  let listOpen = null;

  const closeList = () => {
    if (listOpen) {
      html.push(listOpen === "ul" ? "</ul>" : "</ol>");
      listOpen = null;
    }
  };

  for (const line of lines) {
    const codeMatch = line.match(/^\u0000CODE(\d+)\u0000$/);

    if (codeMatch) {
      closeList();
      const block = codeBlocks[Number(codeMatch[1])];
      if (block) html.push(renderCodeBlock(block));
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html.push(
        "<h" + level + ">" + inlineFormat(heading[2]) + "</h" + level + ">"
      );
      continue;
    }

    const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
    if (bullet) {
      if (listOpen !== "ul") {
        closeList();
        html.push("<ul>");
        listOpen = "ul";
      }
      html.push("<li>" + inlineFormat(bullet[1]) + "</li>");
      continue;
    }

    const numbered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (numbered) {
      if (listOpen !== "ol") {
        closeList();
        html.push("<ol>");
        listOpen = "ol";
      }
      html.push("<li>" + inlineFormat(numbered[1]) + "</li>");
      continue;
    }

    closeList();

    if (line.trim() === "") {
      continue;
    }

    html.push("<p>" + inlineFormat(line) + "</p>");
  }

  closeList();

  return html.join("");
}

function escapeHtml(unsafe) {
  if (!unsafe) return "";

  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// State management
const panel = document.getElementById("tomPanel");
const toggleButton = document.getElementById("tomCollapse");
const historyToggle = document.getElementById("tomHistoryToggle");
const historyPanel = document.getElementById("tomHistory");
const historyClose = document.getElementById("tomHistoryClose");
const newChatButton = document.getElementById("tomNewChat");
const messagesContainer = document.getElementById("tomMessages");
const inputField = document.getElementById("tomInput");
const sendButton = document.getElementById("tomSendButton");
const responseDisplay = document.getElementById("tomResponse");

// ---------------------------------------
// CHAT CONTROL PANEL (server-derived)
// ---------------------------------------
// Button availability comes ONLY from task.controls in the latest server
// response (TomControls.deriveButtons) — never from local busy booleans.
const taskStatusEl = document.getElementById("tomTaskStatus");
const taskControlsEl = document.getElementById("tomTaskControls");
const pauseButton = document.getElementById("tomPauseButton");
const resumeButton = document.getElementById("tomResumeButton");
const stopButton = document.getElementById("tomStopButton");
const attachButton = document.getElementById("tomAttachButton");
const attachInput = document.getElementById("tomAttachInput");
const attachmentList = document.getElementById("tomAttachmentList");
const voiceButton = document.getElementById("tomVoiceButton");
const voiceNotice = document.getElementById("tomVoiceNotice");
const openAppLink = document.getElementById("tomOpenApp");

let currentTaskId = null;
let currentTaskView = null;
let stagedAttachments = [];
let voiceController = null;

// ---------------------------------------)
// COMMAND PAGE WIRING
// ---------------------------------------)
const providerLabels = {
  nvidiaDirect: "NVIDIA Direct",
  vscode: "VS Code",
  openrouter: "OpenRouter",
};
const commandChatProvider = document.getElementById("commandChatProvider");
const welcomeProvider = document.getElementById("commandChatWelcomeProvider");

let currentProjectInfo = null;
let activeRegisteredProjectId = "";
let commandExplorerRenderedRoot = "";
let commandExplorerRenderedFilesKey = "";
let commandExplorerExpandedPaths = new Set();
let commandExplorerChildrenByPath = new Map();
let commandExplorerHydrationSeq = 0;
let commandFileOpenSeq = 0;

const commandEditorTabName = document.getElementById("commandEditorTabName");
const commandEditorStatus = document.getElementById("commandEditorStatus");
const commandExplorerEmpty = document.getElementById("commandExplorerEmpty");
const commandExplorerConnected = document.getElementById("commandExplorerConnected");
const commandExplorerTree = document.getElementById("commandExplorerTree");
const commandExplorerFilesEl = document.getElementById("commandExplorerFiles");
const commandExplorerCurrentProject = document.getElementById("commandExplorerCurrentProject");
const commandExplorerWorkspaceInfo = document.getElementById("commandExplorerWorkspaceInfo");
const commandExplorerStatus = document.getElementById("commandExplorerStatus");
const commandExplorerStatusConnected = document.getElementById("commandExplorerStatusConnected");
const commandExplorerRefreshButton = document.getElementById("commandExplorerRefresh");
const commandExplorerMenuButton = document.getElementById("commandExplorerMenuButton");
const commandExplorerMenu = document.getElementById("commandExplorerMenu");
const projectSelector = document.getElementById("projectSelector");

const commandEditorLanguages = {
  c: "c", cc: "cpp", cpp: "cpp", cs: "csharp", css: "css", go: "go",
  h: "cpp", hpp: "cpp", html: "html", java: "java", js: "javascript",
  json: "json", jsx: "javascript", md: "markdown", mjs: "javascript",
  mts: "typescript", py: "python", rb: "ruby", rs: "rust", scss: "scss",
  sh: "shell", sql: "sql", swift: "swift", ts: "typescript", tsx: "typescript",
  txt: "plaintext", vue: "html", xml: "xml", yaml: "yaml", yml: "yaml"
};

function setCommandExplorerStatus(message, isError = false) {
  [commandExplorerStatus, commandExplorerStatusConnected].forEach((status) => {
    if (!status) return;
    status.textContent = message;
    status.hidden = !message;
    status.style.color = isError ? "var(--danger)" : "";
  });
}

function showCommandEditorError(message) {
  if (!commandEditorStatus) return;
  commandEditorStatus.textContent = message;
  commandEditorStatus.hidden = false;
}

function replaceCommandEditorModel(model, filename) {
  if (!commandEditor) return;
  const previousModel = commandEditorModel;
  commandEditor.setModel(model);
  commandEditorModel = model;
  if (previousModel && previousModel !== model) previousModel.dispose();
  if (commandEditorTabName) commandEditorTabName.textContent = filename;
  if (commandEditorStatus) commandEditorStatus.hidden = true;
}

function resetCommandEditorSample() {
  if (!window.monaco) {
    if (commandEditorTabName) commandEditorTabName.textContent = "sample.js";
    return;
  }
  const sampleModel = window.monaco.editor.createModel(
    [
      "const greeting = \"Hello from TOM\";",
      "",
      "function welcome(name) {",
      "  return `${greeting}, ${name}!`;",
      "}",
      "",
      "console.log(welcome(\"developer\"));"
    ].join("\n"),
    "javascript"
  );
  if (commandEditor) replaceCommandEditorModel(sampleModel, "sample.js");
  else sampleModel.dispose();
}

function applyProjectPayload(name, root, files) {
  const normalizedFiles = Array.isArray(files) ? files : [];
  const filesKey = JSON.stringify(normalizedFiles);
  const rootChanged = !currentProjectInfo || currentProjectInfo.root !== root;
  const filesChanged = !currentProjectInfo || commandExplorerRenderedFilesKey !== filesKey;

  if (rootChanged) {
    commandFileOpenSeq += 1;
    commandExplorerExpandedPaths = new Set();
    commandExplorerChildrenByPath = new Map();
    resetCommandEditorSample();
  }
  currentProjectInfo = { name, root, files: normalizedFiles };
  setContextText("ctxCommandProject", name || "Not reported");
  setContextText("ctxCommandRoot", root || "Not loaded");
  if (commandExplorerCurrentProject) commandExplorerCurrentProject.textContent = name || "Project";
  if (commandExplorerWorkspaceInfo) commandExplorerWorkspaceInfo.textContent = root || "No local workspace selected";
  if (commandExplorerRefreshButton) commandExplorerRefreshButton.disabled = false;
  if (commandExplorerEmpty) commandExplorerEmpty.hidden = true;
  if (commandExplorerConnected) commandExplorerConnected.hidden = false;
  if (rootChanged || filesChanged) {
    commandExplorerRenderedRoot = "";
    commandExplorerRenderedFilesKey = "";
    renderCommandExplorer();
  }
  setCommandExplorerStatus(normalizedFiles.length ? "" : "This project has no files to display.");
}

function resetCommandExplorer(message = "Select a registered project to view files.") {
  commandFileOpenSeq += 1;
  currentProjectInfo = null;
  setContextText("ctxCommandProject", "Not reported");
  setContextText("ctxCommandRoot", "Not loaded");
  if (commandExplorerCurrentProject) commandExplorerCurrentProject.textContent = "No project selected";
  if (commandExplorerWorkspaceInfo) commandExplorerWorkspaceInfo.textContent = "No local workspace selected";
  if (commandExplorerRefreshButton) commandExplorerRefreshButton.disabled = true;
  commandExplorerRenderedRoot = "";
  commandExplorerRenderedFilesKey = "";
  commandExplorerExpandedPaths = new Set();
  commandExplorerChildrenByPath = new Map();
  if (commandExplorerEmpty) commandExplorerEmpty.hidden = false;
  if (commandExplorerConnected) commandExplorerConnected.hidden = true;
  if (commandExplorerTree) commandExplorerTree.replaceChildren();
  if (commandExplorerFilesEl) commandExplorerFilesEl.replaceChildren();
  resetCommandEditorSample();
  setCommandExplorerStatus(message);
}

function renderCommandExplorer() {
  if (!currentProjectInfo) return;
  const filesKey = JSON.stringify(currentProjectInfo.files);
  if (commandExplorerRenderedRoot !== currentProjectInfo.root || commandExplorerRenderedFilesKey !== filesKey) {
    renderCommandExplorerTree();
    commandExplorerRenderedRoot = currentProjectInfo.root;
    commandExplorerRenderedFilesKey = filesKey;
  }
}

function renderCommandExplorerTree() {
  if (!commandExplorerFilesEl || !commandExplorerTree || !currentProjectInfo) return;
  commandExplorerTree.replaceChildren();
  commandExplorerFilesEl.replaceChildren();
  commandExplorerExpandedPaths = new Set();
  commandExplorerChildrenByPath = new Map();

  const rootName = document.createElement("div");
  rootName.className = "command-explorer-row command-explorer-root-row";
  rootName.setAttribute("role", "treeitem");
  rootName.textContent = "▼ " + currentProjectInfo.name;
  commandExplorerTree.appendChild(rootName);
  currentProjectInfo.files.forEach((entry) => {
    commandExplorerFilesEl.appendChild(buildCommandExplorerRow(entry, 0, entry.name));
  });
  commandExplorerTree.hidden = false;
}

function buildCommandExplorerRow(entry, depth, relativePath) {
  const wrapper = document.createElement("div");
  const row = document.createElement("button");
  const isFolder = entry.type === "folder";
  row.type = "button";
  row.className = "command-explorer-row";
  row.setAttribute("role", "treeitem");
  row.setAttribute("aria-level", String(depth + 1));
  row.style.paddingLeft = "calc(var(--command-space-3) + " + (depth * 14) + "px)";
  if (isFolder) {
    row.dataset.folder = relativePath;
    row.setAttribute("aria-expanded", "false");
  } else {
    row.dataset.filePath = relativePath;
  }

  const glyph = document.createElement("span");
  glyph.className = "command-explorer-glyph";
  glyph.textContent = isFolder ? "▸" : "";
  const name = document.createElement("span");
  name.className = "command-explorer-name";
  name.textContent = entry.name;
  row.append(glyph, name);
  wrapper.appendChild(row);

  if (isFolder) {
    const children = document.createElement("div");
    children.className = "command-explorer-children";
    children.hidden = true;
    wrapper.appendChild(children);
  }
  return wrapper;
}

async function loadCommandExplorerChildren(folderPath, row, depth) {
  const cached = commandExplorerChildrenByPath.get(folderPath);
  if (cached) {
    renderCommandExplorerChildren(folderPath, cached, row, depth);
    return;
  }

  row.disabled = true;
  try {
    const response = await fetch("/tools/execute", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "workspace.list", args: { path: folderPath } })
    });
    const data = await response.json();
    if (!response.ok || !data.success) throw new Error(data.error || "Unable to list folder");
    const children = Array.isArray(data.data.entries) ? data.data.entries : [];
    commandExplorerChildrenByPath.set(folderPath, children);
    renderCommandExplorerChildren(folderPath, children, row, depth);
  } catch (error) {
    commandExplorerExpandedPaths.delete(folderPath);
    row.setAttribute("aria-expanded", "false");
    row.querySelector(".command-explorer-glyph").textContent = "▸";
    setCommandExplorerStatus("Unable to list folder: " + error.message, true);
  } finally {
    row.disabled = false;
  }
}

function renderCommandExplorerChildren(folderPath, children, row, depth) {
  const childContainer = row.parentElement.querySelector(":scope > .command-explorer-children");
  if (!childContainer) return;
  childContainer.replaceChildren();
  children.forEach((entry) => {
    childContainer.appendChild(buildCommandExplorerRow(entry, depth + 1, folderPath + "/" + entry.name));
  });
  childContainer.hidden = false;
  row.setAttribute("aria-expanded", "true");
  row.querySelector(".command-explorer-glyph").textContent = "▾";
  commandExplorerExpandedPaths.add(folderPath);
  setCommandExplorerStatus("");
}

async function refreshCommandExplorerFromBackend() {
  const sequence = ++commandExplorerHydrationSeq;
  try {
    const response = await fetch("/project");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load project files");
    if (sequence !== commandExplorerHydrationSeq) return;
    applyProjectPayload(data.project, data.root, data.files);
  } catch (error) {
    if (sequence !== commandExplorerHydrationSeq) return;
    setCommandExplorerStatus("Unable to load project files: " + error.message, true);
  }
}

async function refreshCommandExplorer() {
  if (!activeRegisteredProjectId) return;
  commandExplorerChildrenByPath = new Map();
  commandExplorerExpandedPaths = new Set();
  await refreshCommandExplorerFromBackend();
  if (currentProjectInfo) {
    commandExplorerRenderedRoot = "";
    commandExplorerRenderedFilesKey = "";
    renderCommandExplorer();
  }
}

function commandLanguageForPath(relativePath) {
  const extension = relativePath.slice(relativePath.lastIndexOf(".") + 1).toLowerCase();
  return Object.prototype.hasOwnProperty.call(commandEditorLanguages, extension)
    ? commandEditorLanguages[extension]
    : null;
}

async function openCommandFile(relativePath, row) {
  const language = commandLanguageForPath(relativePath);
  if (!language) {
    showCommandEditorError("This file type is not supported in the text editor.");
    return;
  }

  const sequence = ++commandFileOpenSeq;
  if (row) {
    commandExplorerFilesEl.querySelectorAll("[data-file-path]").forEach((fileRow) => fileRow.classList.remove("selected"));
    row.classList.add("selected");
  }
  showCommandEditorError("Loading " + relativePath + "…");

  try {
    await initializeCommandEditor();
    if (!commandEditor) throw new Error("Monaco Editor could not be loaded");
    const response = await fetch("/file?path=" + encodeURIComponent(relativePath));
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to read file");
    if (sequence !== commandFileOpenSeq) return;
    replaceCommandEditorModel(window.monaco.editor.createModel(data.content, language), relativePath.split("/").pop());
  } catch (error) {
    if (sequence === commandFileOpenSeq) {
      showCommandEditorError("Unable to open " + relativePath + ": " + error.message);
    }
  }
}

if (commandExplorerFilesEl) {
  commandExplorerFilesEl.addEventListener("click", (event) => {
    const fileRow = event.target.closest(".command-explorer-row[data-file-path]");
    if (fileRow) {
      openCommandFile(fileRow.dataset.filePath, fileRow);
      return;
    }
    const row = event.target.closest(".command-explorer-row[data-folder]");
    if (!row) return;
    const folderPath = row.dataset.folder;
    const childContainer = row.parentElement.querySelector(":scope > .command-explorer-children");
    if (commandExplorerExpandedPaths.has(folderPath)) {
      commandExplorerExpandedPaths.delete(folderPath);
      childContainer.replaceChildren();
      childContainer.hidden = true;
      row.setAttribute("aria-expanded", "false");
      row.querySelector(".command-explorer-glyph").textContent = "▸";
      return;
    }
    commandExplorerExpandedPaths.add(folderPath);
    loadCommandExplorerChildren(folderPath, row, Number(row.getAttribute("aria-level") || 1) - 1);
  });
}

async function loadCommandProjectRegistry() {
  if (!projectSelector) return;
  try {
    const response = await fetch("/projects");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Unable to load registered projects");
    projectSelector.replaceChildren();
    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = "Select registered project";
    projectSelector.appendChild(emptyOption);
    data.projects.forEach((project) => {
      const option = document.createElement("option");
      option.value = project.id;
      option.textContent = project.name;
      projectSelector.appendChild(option);
    });
    activeRegisteredProjectId = data.activeId || "";
    projectSelector.value = activeRegisteredProjectId;
    if (activeRegisteredProjectId) await refreshCommandExplorerFromBackend();
    else resetCommandExplorer();
  } catch (error) {
    resetCommandExplorer("Unable to load registered projects: " + error.message);
  }
}

async function activateRegisteredProject(projectId) {
  if (!projectId) {
    activeRegisteredProjectId = "";
    resetCommandExplorer();
    return;
  }
  const previousId = activeRegisteredProjectId;
  projectSelector.disabled = true;
  setCommandExplorerStatus("Opening project…");
  try {
    const response = await fetch("/projects/" + encodeURIComponent(projectId) + "/activate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    const data = await response.json();
    if (!response.ok && data.partial !== true) throw new Error(data.error || "Unable to activate project");
    activeRegisteredProjectId = projectId;
    if (data.project) applyProjectPayload(data.project.name, data.project.root, []);
    await loadCommandProjectRegistry();
    if (data.partial === true) setCommandExplorerStatus(data.error, true);
  } catch (error) {
    activeRegisteredProjectId = previousId;
    projectSelector.value = previousId;
    setContextText("ctxCommandProject", currentProjectInfo?.name || "Not reported");
    setContextText("ctxCommandRoot", currentProjectInfo?.root || "Not loaded");
    setCommandExplorerStatus("Unable to open project: " + error.message, true);
  } finally {
    projectSelector.disabled = false;
  }
}

if (projectSelector) {
  projectSelector.addEventListener("change", () => activateRegisteredProject(projectSelector.value));
  loadCommandProjectRegistry();
}

function openProjectSelector() {
  if (!projectSelector) return;
  projectSelector.focus();
  try { projectSelector.showPicker(); } catch (_) { /* Focus remains available if the picker cannot open. */ }
}

function closeCommandExplorerMenu(returnFocus = false) {
  if (!commandExplorerMenu || !commandExplorerMenuButton) return;
  commandExplorerMenu.hidden = true;
  commandExplorerMenuButton.setAttribute("aria-expanded", "false");
  if (returnFocus) commandExplorerMenuButton.focus();
}

if (commandExplorerMenuButton && commandExplorerMenu) {
  commandExplorerMenuButton.addEventListener("click", () => {
    const willOpen = commandExplorerMenu.hidden;
    commandExplorerMenu.hidden = !willOpen;
    commandExplorerMenuButton.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) commandExplorerMenu.querySelector('[role="menuitem"]')?.focus();
  });

  commandExplorerMenu.addEventListener("click", (event) => {
    const action = event.target.closest("[data-explorer-action]")?.dataset.explorerAction;
    if (!action) return;
    closeCommandExplorerMenu();
    if (action === "open") {
      if (activeRegisteredProjectId) activateRegisteredProject(activeRegisteredProjectId);
      else openProjectSelector();
    } else if (action === "switch") {
      openProjectSelector();
    } else if (action === "refresh") {
      refreshCommandExplorer();
    }
  });

  document.addEventListener("click", (event) => {
    if (!commandExplorerMenu.hidden && !event.target.closest("#commandExplorerMenu, #commandExplorerMenuButton")) {
      closeCommandExplorerMenu();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !commandExplorerMenu.hidden) closeCommandExplorerMenu(true);
  });
}

const commandOpenProjectButton = document.getElementById("commandOpenProject");
if (commandOpenProjectButton) commandOpenProjectButton.addEventListener("click", openProjectSelector);
if (commandExplorerRefreshButton) commandExplorerRefreshButton.addEventListener("click", refreshCommandExplorer);

function setContextText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

// Wire up quick-action prefill buttons
document.querySelectorAll("[data-chat-prefill]").forEach((button) => {
  button.addEventListener("click", () => {
    const prefill = button.dataset.chatPreFill || button.dataset.chatPrefill;
    if (prefill && inputField) {
      inputField.value = prefill;
      inputField.focus();
    }
  });
});

// Wire up terminal tab switching
document.querySelectorAll("[data-terminal-tab]").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll("[data-terminal-tab]").forEach((t) => {
      t.classList.toggle("command-tab-active", t === tab);
      t.setAttribute("aria-selected", String(t === tab));
    });
  });
});

// Explorer rows are created at runtime by the workspace list tool.
// className = "command-chat command-chat-context command-chat-provider command-chat-welcome command-chat-welcome-name command-chat-welcome-prompt command-chat-welcome-provider command-column command-column-center command-column-chat command-column-left command-editor command-empty command-empty-icon command-empty-text command-empty-title command-explorer command-explorer-chevron command-explorer-children command-explorer-connected command-explorer-files command-explorer-glyph command-explorer-meta command-explorer-name command-explorer-root command-explorer-root-row command-explorer-row command-explorer-status command-explorer-tree command-icon-control command-new-chat command-panel command-panel-actions command-panel-body command-panel-header command-panel-heading command-panel-subtitle command-panel-title command-primary-action command-quick-action command-quick-actions command-shortcuts command-splitter command-splitter-horizontal command-splitter-vertical command-tab command-tab-active command-tab-icon command-tabstrip command-tabstrip-spacer command-task-groups command-task-intelligence command-terminal command-welcome-orb command-workbench"

function applyTaskView(task) {
  if (task && typeof task === "object" && task.taskId) {
    currentTaskView = task;
    currentTaskId = task.taskId;
  }
  const buttons = window.TomControls.deriveButtons(currentTaskView);
    if (taskStatusEl) taskStatusEl.textContent = window.TomControls.formatTaskStatus(currentTaskView);
    if (taskControlsEl) taskControlsEl.hidden = !buttons.showTaskControls;
    if (inputField) {
      inputField.disabled = false;
      inputField.readOnly = false;
      inputField.placeholder = currentTaskView && ['PLANNING', 'RUNNING', 'PAUSING', 'CANCELLING'].includes(currentTaskView.state)
        ? "Tom is working…" : "Ask Tom about your project...";
    }
  if (pauseButton) { pauseButton.hidden = !buttons.pause; pauseButton.disabled = !buttons.pause; }
  if (resumeButton) { resumeButton.hidden = !buttons.resume; resumeButton.disabled = !buttons.resume; }
  if (stopButton) { stopButton.hidden = !buttons.stop; stopButton.disabled = !buttons.stop; }
  if (attachButton) { attachButton.disabled = !buttons.attach; attachButton.hidden = !buttons.attach; }
  if (voiceButton) { voiceButton.disabled = !buttons.voice; voiceButton.hidden = !buttons.voice; }
  if (sendButton) { sendButton.hidden = !buttons.send; sendButton.disabled = !buttons.send || !inputField.value.trim(); }
  if (inputField) { inputField.disabled = false; inputField.readOnly = false; inputField.placeholder = buttons.pause || buttons.stop ? "Tom is working…" : "Ask Tom about your project..."; }
  // Open App is a user-click anchor only. The server supplies the URL; this
  // second allowlist check prevents model, input, or prototype pollution from
  // turning it into a script/file/external destination.
  refreshOpenApp();
}

function refreshOpenApp() {
  if (!openAppLink) return;
  fetch("/runtime/open-app", { headers: { Accept: "application/json" } })
    .then((response) => response.json())
    .then((target) => {
      const expectedPort = 5173; // default configured port; server endpoint is authoritative
      const safe = target && target.available === true && target.serviceId === 'web' && typeof target.url === 'string' &&
        target.url === 'http://localhost:' + expectedPort && target.executionId && target.owned === true && target.healthy === true;
      openAppLink.hidden = !safe;
      if (safe) {
        openAppLink.href = target.url;
        openAppLink.dataset.serviceId = String(target.serviceId);
        openAppLink.title = "Open " + String(target.serviceId) + " (verified managed runtime)";
      } else {
        openAppLink.removeAttribute("href");
        delete openAppLink.dataset.serviceId;
      }
    })
    .catch(() => { openAppLink.hidden = true; openAppLink.removeAttribute("href"); });
}

function resetTaskPanel() {
  currentTaskId = null;
  currentTaskView = null;
  stagedAttachments = [];
  renderStagedAttachments();
  if (taskStatusEl) taskStatusEl.textContent = "No active task";
  if (taskControlsEl) taskControlsEl.hidden = true;
  [pauseButton, resumeButton, stopButton].forEach((button) => {
    if (button) { button.hidden = true; button.disabled = true; }
  });
  if (attachButton) { attachButton.disabled = true; attachButton.hidden = false; }
  if (voiceButton) { voiceButton.disabled = false; voiceButton.hidden = false; }
  if (sendButton) { sendButton.hidden = false; sendButton.disabled = true; }
  if (inputField) inputField.disabled = false;
}

// Lazily creates a server task session (first attach or first send).
async function ensureTask() {
  if (currentTaskId) return currentTaskId;
  const response = await fetch("/task", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({})
  });
  const data = await response.json();
  if (!response.ok || !data.task) throw new Error(data.error || "Could not create task");
  applyTaskView(data.task);
  return currentTaskId;
}

function renderStagedAttachments() {
  if (!attachmentList) return;
  attachmentList.innerHTML = "";
  attachmentList.hidden = stagedAttachments.length === 0;
  stagedAttachments.forEach((attachment, index) => {
    const chip = document.createElement("span");
    chip.className = "attachment-chip";
    const label = document.createElement("span");
    label.textContent = attachment.name + " (" + Math.max(1, Math.round(attachment.size / 1024)) + " KB)";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attachment-remove";
    remove.setAttribute("aria-label", "Remove " + attachment.name);
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      stagedAttachments.splice(index, 1);
      renderStagedAttachments();
    });
    chip.append(label, remove);
    attachmentList.appendChild(chip);
  });
}

// Client validation mirrors the server rules for instant feedback; the
// server (tools/attachment-store.js) re-validates type and size itself.
async function stageFile(file) {
  const check = window.TomControls.validateAttachment(file, stagedAttachments.length);
  if (!check.ok) throw new Error(check.error);
  const taskId = await ensureTask();
  const dataBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
  const response = await fetch("/attachment", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      taskId,
      name: file.name,
      type: file.type || "text/plain",
      encoding: "base64",
      data: dataBase64
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Attachment rejected");
  stagedAttachments.push({ id: data.attachment.id, name: data.attachment.name, size: data.attachment.size });
  renderStagedAttachments();
}

if (attachButton && attachInput) {
  attachButton.addEventListener("click", () => {
    if (!attachButton.disabled) attachInput.click();
  });
  attachInput.addEventListener("change", async () => {
    const files = Array.from(attachInput.files || []);
    attachInput.value = "";
    for (const file of files) {
      try {
        await stageFile(file);
      } catch (error) {
        responseDisplay.textContent = "Attachment rejected: " + error.message;
      }
    }
  });
}

// Voice input: Web Speech API with graceful degradation. The transcript is
// appended to the composer as EDITABLE text; sending stays a manual action.
voiceController = window.TomControls.createVoiceController({
  onTranscript: (text) => {
    const trimmed = inputField.value.replace(/\s+$/, "");
    inputField.value = trimmed ? trimmed + " " + text : text;
    sendButton.disabled = !inputField.value.trim();
    resizeComposerInput();
    inputField.focus();
    inputField.setSelectionRange(inputField.value.length, inputField.value.length);
  },
  onInterim: () => { /* interim preview stays in the status line only */ },
  onState: (state) => {
    if (voiceNotice) {
      voiceNotice.hidden = !state.notice;
      voiceNotice.textContent = state.notice || "";
    }
  if (voiceButton) {
      voiceButton.setAttribute("aria-pressed", String(Boolean(state.listening)));
      voiceButton.classList.toggle("listening", Boolean(state.listening));
      voiceButton.setAttribute("aria-label", state.listening ? "Stop voice input" : "Start voice input");
      if (!state.supported) voiceButton.title = window.TomControls.VOICE_UNSUPPORTED;
    }
  }
});

if (voiceButton) {
  voiceButton.addEventListener("click", () => {
    if (voiceController.listening) voiceController.stop();
    else voiceController.start();
  });
}

// Pause / Resume / Stop — every call returns the authoritative task view,
// and the buttons are re-derived from it (never from local state).
async function postTaskControl(action, body) {
  if (!currentTaskId) return null;
  try {
    const response = await fetch(`/task/${encodeURIComponent(currentTaskId)}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || action + " failed");
    applyTaskView(data.task);
    const labels = { pause: "Task paused.", resume: "Task resumed.", stop: "Task stopped." };
    responseDisplay.textContent = labels[action] || "";
    return data;
  } catch (error) {
    responseDisplay.textContent = "Task control failed: " + error.message;
    return null;
  }
}

if (pauseButton) pauseButton.addEventListener("click", () => postTaskControl("pause"));
if (stopButton) stopButton.addEventListener("click", () => postTaskControl("stop"));
if (resumeButton) {
  resumeButton.addEventListener("click", () => {
    // Edited composer text on Resume = edit-after-pause: the server bumps
    // the authority revision, invalidating approvals from the old text.
    const edited = inputField.value.trim();
    return postTaskControl("resume", edited ? { instruction: edited } : {});
  });
}
const composerForm = document.getElementById("tomComposer");

// One layout state for the existing navigation and Tom panels.
const mobileLayout = window.matchMedia("(max-width: 900px)");
const sidebar = document.getElementById("sidebar");
const sidebarToggle = document.getElementById("sidebarToggle");
const sidebarClose = document.getElementById("sidebarClose");
const tomOpenToggle = document.getElementById("tomOpenToggle");
const panelBackdrop = document.getElementById("panelBackdrop");
const mainContent = document.querySelector(".app");
let desktopPanels = { sidebarCollapsed: false, tomCollapsed: false };
let mobileDrawer = null;
try {
  const saved = JSON.parse(sessionStorage.getItem("tomPanelLayout"));
  if (saved) desktopPanels = {
    sidebarCollapsed: saved.sidebarCollapsed === true,
    tomCollapsed: saved.tomCollapsed === true
  };
} catch (_) { /* Storage may be unavailable. */ }

navItems.forEach((item) => {
  const label = item.lastElementChild.textContent.trim();
  item.setAttribute("aria-label", label);
  item.title = label;
});

function applyPanelLayout() {
  const mobile = mobileLayout.matches;
  const navOpen = mobile ? mobileDrawer === "navigation" : !desktopPanels.sidebarCollapsed;
  collapsed = mobile ? mobileDrawer !== "tom" : desktopPanels.tomCollapsed;
  document.body.classList.toggle("sidebar-collapsed", !mobile && !navOpen);
  document.body.classList.toggle("tom-collapsed", collapsed);
  document.body.classList.toggle("nav-mobile-open", mobile && navOpen);
  document.body.classList.toggle("tom-mobile-open", mobile && !collapsed);
  document.body.classList.toggle("drawer-open", mobile && mobileDrawer !== null);
  sidebar.inert = mobile && !navOpen;
  panel.inert = collapsed;
  mainContent.inert = mobile && mobileDrawer !== null;
  sidebar.setAttribute("aria-hidden", String(mobile && !navOpen));
  panel.setAttribute("aria-hidden", String(collapsed));
  sidebarToggle.setAttribute("aria-expanded", String(navOpen));
  sidebarToggle.setAttribute("aria-label", navOpen ? "Collapse navigation" : "Open navigation");
  tomOpenToggle.setAttribute("aria-expanded", String(!collapsed));
  tomOpenToggle.inert = mobile && mobileDrawer !== null;
  toggleButton.setAttribute("aria-label", mobile ? "Close task intelligence" : "Collapse task intelligence");
  toggleButton.title = mobile ? "Close task intelligence" : "Collapse task intelligence";
  toggleButton.textContent = mobile ? "×" : "›";
  panelBackdrop.hidden = !mobile || mobileDrawer === null;
}

function savePanelLayout() {
  try { sessionStorage.setItem("tomPanelLayout", JSON.stringify(desktopPanels)); }
  catch (_) { /* Keep working without storage. */ }
}

function closeMobileDrawers() {
  const previous = mobileDrawer;
  mobileDrawer = null;
  applyPanelLayout();
  if (previous) (previous === "tom" ? tomOpenToggle : sidebarToggle).focus();
}

function togglePanel() {
  if (mobileLayout.matches) {
    if (mobileDrawer === "tom") return closeMobileDrawers();
    mobileDrawer = "tom";
  } else {
    desktopPanels.tomCollapsed = !desktopPanels.tomCollapsed;
    savePanelLayout();
  }
  applyPanelLayout();
  (collapsed ? tomOpenToggle : toggleButton).focus();
}

sidebarToggle.addEventListener("click", () => {
  if (mobileLayout.matches) {
    mobileDrawer = mobileDrawer === "navigation" ? null : "navigation";
  } else {
    desktopPanels.sidebarCollapsed = !desktopPanels.sidebarCollapsed;
    savePanelLayout();
  }
  applyPanelLayout();
  if (mobileDrawer === "navigation") sidebarClose.focus();
});
sidebarClose.addEventListener("click", closeMobileDrawers);
panelBackdrop.addEventListener("click", closeMobileDrawers);
toggleButton.addEventListener("click", togglePanel);
tomOpenToggle.addEventListener("click", togglePanel);
mobileLayout.addEventListener("change", () => {
  mobileDrawer = null;
  applyPanelLayout();
  if (document.activeElement.closest("[inert]")) sidebarToggle.focus();
});
document.addEventListener("keydown", (event) => {
  if (!mobileLayout.matches || !mobileDrawer) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeMobileDrawers();
  } else if (event.key === "Tab") {
    const drawer = mobileDrawer === "tom" ? panel : sidebar;
    const controls = [...drawer.querySelectorAll("button:not(:disabled), input, textarea, [tabindex='0']")]
      .filter((el) => el.getClientRects().length > 0);
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first.focus();
    }
  }
});
panel.setAttribute("role", "complementary");
panel.setAttribute("aria-label", "Task intelligence");
applyPanelLayout();

// History toggle
let historyVisible = false;
function setHistoryVisible(visible) {
  historyVisible = Boolean(visible);
  historyPanel.hidden = !historyVisible;
  historyToggle.setAttribute("aria-expanded", historyVisible);
  historyPanel.setAttribute("aria-hidden", String(!historyVisible));
}

function toggleHistory() {
  setHistoryVisible(!historyVisible);
}

historyToggle.addEventListener("click", toggleHistory);
historyClose.addEventListener("click", toggleHistory);
newChatButton.addEventListener("click", () => {
  setHistoryVisible(false);
  startNewConversation();
});

// New conversation — only called by "New Chat" button
function startNewConversation() {
  // The current active conversation stays saved (it's already in conversations[])
  // Just clear the active id so next message creates a new one
  activeConversationId = null;
  resetTaskPanel();
  renderMessages([]);
  renderHistory();
  updateInputState(true);
}
 

// Render conversation history
// Render conversation history sidebar list
function renderHistory() {
  const historyList = document.getElementById("tomHistoryList");
  if (!historyList) return;

  historyList.innerHTML = "";

  if (conversations.length === 0) {
    historyList.innerHTML = '<div class="tom-history-empty" role="status">No previous conversations</div>';
    return;
  }

  // Show most recent first
  conversations.slice().reverse().forEach((conv) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "tom-history-item" + (conv.id === activeConversationId ? " active" : "");
    item.setAttribute("aria-current", conv.id === activeConversationId ? "true" : "false");

    const messageCount = conv.messages?.length || 0;
    const activity = formatLastActivity(conv);

    item.innerHTML = `
      <div class="conversation-title">${escapeHtml(conv.title || "Conversation")}</div>
      <div class="conversation-meta">
        <span class="conversation-preview">${messageCount > 0 ? `${messageCount} messages` : "No messages"}</span>
        <span class="conversation-time">${escapeHtml(activity)}</span>
      </div>
    `;
    item.addEventListener("click", () => loadConversation(conv));
    historyList.appendChild(item);
  });
}

function loadConversation(conv) {
  // Make this conversation active
  activeConversationId = conv.id;
  renderMessages(conv.messages || []);
  renderHistory();
  setHistoryVisible(false);
  updateInputState(true);
}

// Normalize stored roles to a display role:
// user | tom | system
function displayRole(role) {
  if (role === "user") return "user";
  if (role === "tool") return "tool";
  if (role === "system") return "system";
  return "tom";
}

function roleLabel(role) {
  if (role === "system") return "System";
  if (role === "tool") return "Tool activity";
  if (role === "user") return "You";
  return "Tom";
}

// Attach Copy behavior to every code block in a container.
function wireCodeCopy(container) {
  container.querySelectorAll(".code-copy").forEach((button) => {
    button.addEventListener("click", async () => {
      const block = button.closest(".code-block");
      const codeEl = block ? block.querySelector("code") : null;
      if (!codeEl) return;

      const text = codeEl.textContent;

      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const area = document.createElement("textarea");
          area.value = text;
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          document.body.removeChild(area);
        }

        const original = button.textContent;
        button.textContent = "Copied";
        button.classList.add("copied");
        setTimeout(() => {
          button.textContent = original;
          button.classList.remove("copied");
        }, 1400);
      } catch (e) {
        button.textContent = "Copy failed";
      }
    });
  });
}

// Render messages with markdown support.
// Clearly distinguishes user, Tom, and system/tool activity.
function renderMessages(messages) {
  messagesContainer.innerHTML = "";

  if (messages.length === 0) {
    messagesContainer.innerHTML = '<div style="color:var(--muted);font-style:italic;padding:20px;">Start a conversation by typing a message below.</div>';
    return;
  }

  messages.forEach((msg) => {
    const role = displayRole(msg.role);

    const msgDiv = document.createElement("div");
    msgDiv.className = `tom-message ${role}`;

    // Only live chat turns announce; system/tool notes stay quiet.
    if (role === "user" || role === "tom") {
      msgDiv.setAttribute("role", "alert");
    }

    const rendered = renderMarkdown(msg.content);

    const largeBadge = msg.largeFile
      ? '<span class="large-file-note">Large file — targeted analysis required</span>'
      : "";

    msgDiv.innerHTML = `
      <div class="message-role">${roleLabel(msg.role)}</div>
      <div class="message-content">
        ${largeBadge}
        ${rendered}
      </div>
    `;

    // Render any code Copy buttons created by renderMarkdown.
    wireCodeCopy(msgDiv);

    // Copy / Share on every sent message. Share payloads pass through
    // TomControls.buildShareText, which redacts secrets before anything
    // leaves the machine (navigator.share when available, clipboard after).
    if (role === "user" || role === "tom") {
      const actions = document.createElement("div");
      actions.className = "message-actions";

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "message-action message-icon-action";
      copyBtn.textContent = "⧉";
      copyBtn.title = "Copy response";
      copyBtn.setAttribute("aria-label", "Copy response");
      copyBtn.addEventListener("click", async () => {
        try {
          await window.TomControls.copyText(msg.content);
          copyBtn.textContent = "Copied";
        } catch (_) {
          copyBtn.textContent = "Copy failed";
        }
        setTimeout(() => { copyBtn.textContent = "Copy"; }, 1400);
      });

      const shareBtn = document.createElement("button");
      shareBtn.type = "button";
      shareBtn.className = "message-action message-icon-action";
      shareBtn.textContent = "↗";
      shareBtn.title = "Share response";
      shareBtn.setAttribute("aria-label", "Share response");
      shareBtn.addEventListener("click", async () => {
        const shareText = window.TomControls.buildShareText({
          role,
          content: msg.content,
          taskState: currentTaskView ? currentTaskView.state : null
        });
        try {
          const outcome = await window.TomControls.shareOrCopy(shareText);
          shareBtn.textContent = outcome === "shared" ? "Shared" : "Copied";
        } catch (_) {
          shareBtn.textContent = "Share failed";
        }
        setTimeout(() => { shareBtn.textContent = "Share"; }, 1400);
      });

      actions.append(copyBtn, shareBtn);
      msgDiv.appendChild(actions);
    }

    // Add small timestamp for Tom messages.
    if (role === "tom" && msg.timestamp) {
      const timeSpan = document.createElement("span");
      timeSpan.className = "message-time";
      timeSpan.textContent = msg.timestamp;
      msgDiv.querySelector(".message-content").appendChild(timeSpan);
    }

    messagesContainer.appendChild(msgDiv);
  });

  // Scroll to bottom.
  requestAnimationFrame(() => {
    messagesContainer.scrollTo({
      top: messagesContainer.scrollHeight,
      behavior: "smooth"
    });
  });
}

// Update input state (enable/disable send)
function updateInputState(enable = true) {
  const buttons = window.TomControls.deriveButtons(currentTaskView);
  if (enable && buttons.send) {
    sendButton.disabled = !inputField.value.trim();
    inputField.disabled = false;
    if (!mobileLayout.matches && document.body.classList.contains("command-page")) inputField.focus();
    responseDisplay.textContent = "Tom is ready.";
  } else {
    sendButton.hidden = !buttons.send;
    sendButton.disabled = true;
    inputField.disabled = false;
    responseDisplay.textContent = buttons.busy ? "Tom is working..." : "Tom is ready.";
  }
}

// Send message
async function sendMessage() {
  const message = inputField.value.trim();
  if (!message) return;

  // Create conversation on first message if none is active
  let conv = getActiveConversation();
  if (!conv) {
    conv = createConversation(message);
  }

  // Append user message to the active conversation
  const userMsg = {
    role: "user",
    content: message,
    timestamp: new Date().toISOString()
  };
  conv.messages.push(userMsg);
  conv.lastActivity = Date.now();
  saveConversations();

  // Re-render all messages in this conversation
  renderMessages(conv.messages);
  renderHistory();

  // Clear input and disable send while waiting
  inputField.value = "";
  resizeComposerInput();
  sendButton.disabled = true;
  responseDisplay.textContent = "Tom is thinking...";

  // Build history to send: all messages before the one we just added.
  // Tool/system activity is display-only and never sent to the model.
  const historyForServer = conv.messages.slice(0, -1)
    .filter(m => m.role === "user" || m.role === "tom")
    .map(m => ({
      role: m.role === "tom" ? "assistant" : m.role,
      content: m.content,
      ...(m.approvalId ? { approvalId: m.approvalId } : {})
    }));

  let taskPollTimer = null;
  try {
    await ensureTask();
    let taskPollInFlight = false;
    taskPollTimer = window.setInterval(async () => {
      if (taskPollInFlight || !currentTaskId) return;
      taskPollInFlight = true;
      const taskId = currentTaskId;
      try {
        const taskResponse = await fetch(`/task/${encodeURIComponent(taskId)}`);
        if (!taskResponse.ok) return;
        const taskData = await taskResponse.json();
        if (currentTaskId === taskId && taskData.task) applyTaskView(taskData.task);
      } catch (_) {
        // The /chat response remains authoritative if polling is temporarily unavailable.
      } finally {
        taskPollInFlight = false;
      }
    }, 250);

    // Staged attachments ride with THIS message, then the tray clears.
    const attachmentIds = stagedAttachments.map((item) => item.id);
    const response = await fetch("/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message: message,
        history: historyForServer,
        ...(currentTaskId ? { taskId: currentTaskId } : {}),
        ...(attachmentIds.length ? { attachmentIds } : {})
      })
    });

    const data = await response.json();

    // Authoritative task view arrives with EVERY response (success or error).
    if (data.task) applyTaskView(data.task);
    if (response.ok && attachmentIds.length) {
      stagedAttachments = [];
      renderStagedAttachments();
    }

    if (!response.ok) {
      throw new Error(data.error || "Tom request failed");
    }

      // Compact tool activity (e.g. "Checking Git status...").
    // Displayed in the conversation, but excluded from model history.
    const activity = Array.isArray(data.toolActivity)
      ? data.toolActivity
      : [];

    if (activity.length > 0) {
      activity.forEach((label) => {
        conv.messages.push({
          role: "tool",
          content: label,
          timestamp: new Date().toISOString()
        });
      });
    }

    const tomReply = data.reply || "Tom returned no response.";

    // Append Tom response to the same conversation
    const tomMsg = {
      role: "tom",
      content: tomReply,
      timestamp: new Date().toISOString(),
      ...(data.approvalId ? { approvalId: data.approvalId } : {})
    };
    conv.messages.push(tomMsg);
    conv.lastActivity = Date.now();
    saveConversations();

    // Re-render entire conversation
    renderMessages(conv.messages);
    renderHistory();

  } catch (error) {
    console.error("Tom error:", error);

    const errorMsg = {
      role: "tom",
      content: `Tom connection error: ${error.message}`,
      timestamp: new Date().toISOString()
    };
    conv.messages.push(errorMsg);
    conv.lastActivity = Date.now();
    saveConversations();
    renderMessages(conv.messages);
    renderHistory();

  } finally {
    if (taskPollTimer !== null) window.clearInterval(taskPollTimer);
    updateInputState(true);
  }
}

// Handle send button click
sendButton.addEventListener("click", sendMessage);

function resizeComposerInput() {
  if (!inputField) return;
  const inputStyle = getComputedStyle(inputField);
  const minHeight = Number.parseFloat(inputStyle.minHeight) || 38;
  const maxHeight = Number.parseFloat(inputStyle.maxHeight) || 180;
  inputField.style.height = "auto";
  const targetHeight = Math.min(maxHeight, Math.max(minHeight, inputField.scrollHeight));
  inputField.style.height = targetHeight + "px";
  inputField.style.overflowY = inputField.scrollHeight > maxHeight ? "auto" : "hidden";
}

// Handle Enter key: send on Enter, Shift+Enter for newline
inputField.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.isComposing) {
    event.preventDefault();

    if (event.shiftKey) {
      // Shift+Enter: insert newline
      const start = inputField.selectionStart;
      const end = inputField.selectionEnd;
      inputField.value =
        inputField.value.substring(0, start) +
        "\n" +
        inputField.value.substring(end);
      inputField.focus();
      inputField.setSelectionRange(start + 1, start + 1);
      sendButton.disabled = !inputField.value.trim();
      resizeComposerInput();
    } else {
      // Enter: send message
      sendMessage();
    }
  }
});

// Handle paste: preserve markdown formatting
inputField.addEventListener("paste", (event) => {
  const pastedText = (event.clipboardData || window.getSelection().pasteData).getData("text");
  // Don't auto-send on paste, just insert text
  const start = inputField.selectionStart;
  const end = inputField.selectionEnd;
  inputField.value =
    inputField.value.substring(0, start) +
    pastedText +
    inputField.value.substring(end);
  inputField.focus();
  inputField.setSelectionRange(start + pastedText.length, start + pastedText.length);
  sendButton.disabled = !inputField.value.trim();
  resizeComposerInput();
  event.preventDefault();
});

// Handle input: enable/disable send button based on content
inputField.addEventListener("input", () => {
  const isEmpty = !inputField.value.trim();
  sendButton.disabled = isEmpty;
  resizeComposerInput();
});

// Handle form submit: prevent default and send message
composerForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sendMessage();
});

// ---------------------------------------
// QUICK ACTIONS DROPDOWN
// ---------------------------------------
// One compact dropdown replacing the old suggested-prompt buttons.
// Reuses the existing chat composer (/chat) and file analysis
// (/analyze-file). No new AI endpoints or chat system.

const quickActionsToggle = document.getElementById("quickActionsToggle");
const quickActionsMenu = document.getElementById("quickActionsMenu");

function openQuickActions() {
  if (!quickActionsMenu) return;
  quickActionsMenu.hidden = false;
  if (quickActionsToggle) {
    quickActionsToggle.setAttribute("aria-expanded", "true");
  }
}

function closeQuickActions() {
  if (!quickActionsMenu) return;
  quickActionsMenu.hidden = true;
  if (quickActionsToggle) {
    quickActionsToggle.setAttribute("aria-expanded", "false");
  }
}

function toggleQuickActions() {
  if (!quickActionsMenu) return;
  if (quickActionsMenu.hidden) {
    openQuickActions();
  } else {
    closeQuickActions();
  }
}

// Send a normal chat prompt through the existing composer flow.
function runQuickChat(prompt) {
  if (!prompt) return;
  inputField.value = prompt;
  sendMessage();
}

// Show a clear message when a file action is used with no active file.
function showNoFileContext(actionLabel) {
  let conv = getActiveConversation();
  if (!conv) {
    conv = createConversation("Quick Actions");
  }

  conv.messages.push({
    role: "system",
    content:
      '"' + actionLabel + '" needs a current file. ' +
      "Open Workspace, select a file, or use " +
      '"Ask Tom about this file" first.',
    timestamp: new Date().toISOString()
  });
  conv.lastActivity = Date.now();
  saveConversations();
  renderMessages(conv.messages);
  renderHistory();
  updateInputState(true);
}

// Run a file action against the existing active file context
// using the existing /analyze-file endpoint.
async function runFileAction(question, actionLabel) {
  const file = activeFileContext || selectedWorkspaceFile;

  if (!file) {
    showNoFileContext(actionLabel);
    return;
  }

  setActiveFileContext(file);

  let conv = getActiveConversation();
  if (!conv) {
    conv = createConversation(actionLabel + " — " + file);
  }

  conv.messages.push({
    role: "user",
    content: actionLabel + ": " + file,
    timestamp: new Date().toISOString()
  });
  conv.lastActivity = Date.now();
  saveConversations();
  renderMessages(conv.messages);
  renderHistory();

  responseDisplay.textContent = "Tom is analyzing " + file + "…";

  try {
    const response = await fetch("/analyze-file", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        path: file,
        question: question
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Tom file analysis failed");
    }

    const tomMsg = {
      role: "tom",
      content: data.reply || "Tom returned no response.",
      timestamp: new Date().toISOString(),
      largeFile: data.largeFile === true
    };

    conv.messages.push(tomMsg);
    conv.lastActivity = Date.now();
    saveConversations();
    renderMessages(conv.messages);
    renderHistory();
  } catch (error) {
    conv.messages.push({
      role: "tom",
      content: "Tom file analysis error: " + error.message,
      timestamp: new Date().toISOString()
    });
    conv.lastActivity = Date.now();
    saveConversations();
    renderMessages(conv.messages);
    renderHistory();
  } finally {
    updateInputState(true);
  }
}

if (quickActionsToggle && quickActionsMenu) {
  quickActionsToggle.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleQuickActions();
  });

  quickActionsMenu.addEventListener("click", (event) => {
    event.stopPropagation();

    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const action = button.dataset.action;
    const prompt = button.dataset.prompt || "";
    const question = button.dataset.question || prompt;
    const label = button.textContent.trim();

    closeQuickActions();

    if (action === "file") {
      runFileAction(question, label);
    } else {
      runQuickChat(prompt);
    }
  });

  document.addEventListener("click", (event) => {
    if (quickActionsMenu.hidden) return;
    if (!event.target.closest("#tomActions")) {
      closeQuickActions();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !quickActionsMenu.hidden) {
      closeQuickActions();
      quickActionsToggle.focus();
    }
  });
}

// Initialize
function initTomPanel() {
  // Render initial history
  renderHistory();

  // Set initial input state
  updateInputState(true);

  // Focus input after a short delay
  setTimeout(() => {
    if (!collapsed && !mobileLayout.matches && document.body.classList.contains("command-page")) inputField.focus();
  }, 100);
}

// Wait for DOM to be ready
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initTomPanel);
} else {
  initTomPanel();
}


// ---------------------------------------
// WORKSPACE PAGE
// ---------------------------------------
// Loads the authorized project from GET /project,
// renders a file explorer from the returned entries,
// and reads files through GET /file?path=.
// "Ask Tom about this file" reuses the existing
// Tom conversation UI and POST /analyze-file.

const workspaceExplorer = document.getElementById("workspaceExplorer");
const workspaceViewer = document.getElementById("workspaceViewer");
const workspaceProjectName = document.getElementById("workspaceProjectName");
const workspaceProjectPath = document.getElementById("workspaceProjectPath");
const workspaceFileCount = document.getElementById("workspaceFileCount");
const workspaceExplorerCount = document.getElementById("workspaceExplorerCount");
const workspaceFileName = document.getElementById("workspaceFileName");
const workspaceFilePath = document.getElementById("workspaceFilePath");
const workspaceAskTom = document.getElementById("workspaceAskTom");
const workspaceRefresh = document.getElementById("workspaceRefresh");
const workspaceStatus = document.getElementById("workspaceStatus");
const workspaceStatusDetail = document.getElementById("workspaceStatusDetail");

let workspaceLoaded = false;
let selectedWorkspaceFile = null;

function setWorkspaceStatus(label, detail, state) {
  if (workspaceStatus) {
    workspaceStatus.textContent = label;

    if (state === "error") {
      workspaceStatus.style.color = "var(--danger)";
    } else if (state === "loading") {
      workspaceStatus.style.color = "#3266a8";
    } else {
      workspaceStatus.style.color = "var(--success)";
    }
  }

  if (workspaceStatusDetail) {
    workspaceStatusDetail.textContent = detail;
  }
}

function showWorkspaceState(container, message, stateClass) {
  if (!container) return;

  container.innerHTML = "";

  const state = document.createElement("div");
  state.className = "workspace-state" + (stateClass ? " " + stateClass : "");
  state.textContent = message;

  container.appendChild(state);
}

// Render the explorer using ONLY entries returned by /project.
function renderWorkspaceExplorer(files) {
  if (!workspaceExplorer) return;

  workspaceExplorer.innerHTML = "";

  if (!files || files.length === 0) {
    showWorkspaceState(
      workspaceExplorer,
      "This project has no files to display.",
      ""
    );
    return;
  }

  files.forEach((entry) => {
    const isFolder = entry.type === "folder";

    // Folders are shown but not selectable, because /project
    // only returns top-level entries (no nested contents).
    const node = document.createElement(isFolder ? "div" : "button");

    node.className =
      "workspace-node " + (isFolder ? "folder" : "file");

    if (!isFolder) {
      node.type = "button";
    }

    const icon = document.createElement("span");
    icon.className = "workspace-node-icon";
    icon.textContent = isFolder ? "📁" : "📄";

    const name = document.createElement("span");
    name.className = "workspace-node-name";
    name.textContent = entry.name;

    node.appendChild(icon);
    node.appendChild(name);

    if (!isFolder) {
      node.addEventListener("click", () => {
        openWorkspaceFile(entry.name, node);
      });
    }

    workspaceExplorer.appendChild(node);
  });
}

// Read a file through the existing GET /file endpoint.
async function openWorkspaceFile(fileName, node) {
  selectedWorkspaceFile = fileName;

  if (workspaceExplorer) {
    workspaceExplorer
      .querySelectorAll(".workspace-node")
      .forEach((n) => n.classList.remove("selected"));
  }

  if (node) {
    node.classList.add("selected");
  }

  if (workspaceFileName) {
    workspaceFileName.textContent = fileName;
  }

  if (workspaceFilePath) {
    workspaceFilePath.textContent = fileName;
  }

  if (workspaceAskTom) {
    workspaceAskTom.disabled = true;
  }

  showWorkspaceState(workspaceViewer, "Loading file…", "loading");

  try {
    const response = await fetch(
      "/file?path=" + encodeURIComponent(fileName)
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to read file");
    }

    // Preserve whitespace exactly using a <pre> element.
    workspaceViewer.innerHTML = "";

    const pre = document.createElement("pre");
    pre.className = "workspace-code";
    pre.textContent = data.content != null ? data.content : "";

    workspaceViewer.appendChild(pre);

    if (workspaceAskTom) {
      workspaceAskTom.disabled = false;
    }

  } catch (error) {
    showWorkspaceState(
      workspaceViewer,
      "Could not read file: " + error.message,
      "error"
    );

    if (workspaceAskTom) {
      workspaceAskTom.disabled = true;
    }
  }
}

// Load the authorized project from GET /project.
async function loadWorkspace() {
  workspaceLoaded = true;

  setWorkspaceStatus("Loading", "Reading project…", "loading");

  showWorkspaceState(
    workspaceExplorer,
    "Loading project files…",
    "loading"
  );

  if (workspaceFileCount) {
    workspaceFileCount.textContent = "—";
  }

  if (workspaceExplorerCount) {
    workspaceExplorerCount.textContent = "";
  }

  try {
    const response = await fetch("/project");
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to load project");
    }

    const files = Array.isArray(data.files) ? data.files : [];

    if (workspaceProjectName) {
      workspaceProjectName.textContent =
        data.project || "Project Workspace";
    }

    if (workspaceProjectPath) {
      workspaceProjectPath.textContent =
        data.root || "Unknown project root";
    }

    const fileCount = files.filter(
      (entry) => entry.type === "file"
    ).length;

    if (workspaceFileCount) {
      workspaceFileCount.textContent = String(fileCount);
    }

    if (workspaceExplorerCount) {
      workspaceExplorerCount.textContent =
        files.length + " entries";
    }

    renderWorkspaceExplorer(files);

    setWorkspaceStatus("Ready", "Project loaded", "ok");

  } catch (error) {
    showWorkspaceState(
      workspaceExplorer,
      "Could not load project: " + error.message,
      "error"
    );

    setWorkspaceStatus("Error", "Project unavailable", "error");
  }
}

// Reuse the existing Tom conversation UI + POST /analyze-file.
async function askTomAboutFile() {
  if (!selectedWorkspaceFile) return;

  // Show the active file as a removable context chip.
  setActiveFileContext(selectedWorkspaceFile);

  const question =
    "Explain what this file does, its key responsibilities, " +
    "and anything important to know about it.";

  let conv = getActiveConversation();

  if (!conv) {
    conv = createConversation(
      "Analyze " + selectedWorkspaceFile
    );
  }

  const userMsg = {
    role: "user",
    content:
      "Ask Tom about this file: " + selectedWorkspaceFile,
    timestamp: new Date().toISOString()
  };

  conv.messages.push(userMsg);
  conv.lastActivity = Date.now();
  saveConversations();
  renderMessages(conv.messages);
  renderHistory();

  responseDisplay.textContent =
    "Tom is analyzing " + selectedWorkspaceFile + "…";

  try {
    const response = await fetch("/analyze-file", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        path: selectedWorkspaceFile,
        question: question
      })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || "Tom file analysis failed"
      );
    }

    // Oversized files are never sent to the model in full.
    // The server returns a clear "large file" result instead.
    const tomMsg = {
      role: "tom",
      content: data.reply || "Tom returned no response.",
      timestamp: new Date().toISOString(),
      largeFile: data.largeFile === true
    };

    conv.messages.push(tomMsg);
    conv.lastActivity = Date.now();
    saveConversations();
    renderMessages(conv.messages);
    renderHistory();

  } catch (error) {
    const errorMsg = {
      role: "tom",
      content:
        "Tom file analysis error: " + error.message,
      timestamp: new Date().toISOString()
    };

    conv.messages.push(errorMsg);
    conv.lastActivity = Date.now();
    saveConversations();
    renderMessages(conv.messages);
    renderHistory();

  } finally {
    updateInputState(true);
  }
}

// ---------------------------------------
// ACTIVE CONTEXT (removable chip)
// ---------------------------------------
// Shows the active file above the composer, e.g. "fibonacci.py ×".
// Removing the chip clears the active file context.
// The file contents are never pasted into the visible composer.

const tomContextChips = document.getElementById("tomContextChips");
const tomContext = document.getElementById("tomContext");
let activeFileContext = null;

function renderContextChips() {
  if (!tomContextChips) return;

  tomContextChips.innerHTML = "";

  if (!activeFileContext) {
    tomContextChips.hidden = true;
    if (tomContext) tomContext.textContent = "Project: Drop";
    return;
  }

  tomContextChips.hidden = false;

  const chip = document.createElement("span");
  chip.className = "context-chip";

  const label = document.createElement("span");
  label.className = "context-chip-label";
  label.textContent = activeFileContext;

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "context-chip-remove";
  remove.setAttribute("aria-label", "Remove file context");
  remove.textContent = "×";
  remove.addEventListener("click", () => {
    activeFileContext = null;
    renderContextChips();
  });

  chip.appendChild(label);
  chip.appendChild(remove);
  tomContextChips.appendChild(chip);

  if (tomContext) {
    tomContext.textContent = "File: " + activeFileContext;
  }
}

function setActiveFileContext(fileName) {
  activeFileContext = fileName;
  renderContextChips();
}

// ---------------------------------------
// DESKTOP PANEL RESIZE (draggable divider)
// ---------------------------------------

const tomDivider = document.getElementById("tomDivider");
const TOM_MIN_WIDTH = 280;
const TOM_MAX_WIDTH = 720;
let tomWidth = 300;

try {
  const savedWidth = Number(sessionStorage.getItem("tomPanelWidth"));
  if (savedWidth >= TOM_MIN_WIDTH && savedWidth <= TOM_MAX_WIDTH) {
    tomWidth = savedWidth;
  }
} catch (_) { /* Storage may be unavailable. */ }

function applyTomWidth() {
  document.documentElement.style.setProperty("--tom-width", tomWidth + "px");
}

function saveTomWidth() {
  try { sessionStorage.setItem("tomPanelWidth", String(tomWidth)); }
  catch (_) { /* Keep working without storage. */ }
}

applyTomWidth();

if (tomDivider) {
  let dragging = false;

  const onMove = (event) => {
    if (!dragging) return;
    const clientX = event.touches ? event.touches[0].clientX : event.clientX;
    const next = window.innerWidth - clientX;
    tomWidth = Math.min(TOM_MAX_WIDTH, Math.max(TOM_MIN_WIDTH, next));
    applyTomWidth();
  };

  const stopDrag = () => {
    if (!dragging) return;
    dragging = false;
    document.body.classList.remove("tom-resizing");
    saveTomWidth();
  };

  const startDrag = (event) => {
    if (mobileLayout.matches) return;
    dragging = true;
    document.body.classList.add("tom-resizing");
    event.preventDefault();
  };

  tomDivider.addEventListener("mousedown", startDrag);
  tomDivider.addEventListener("touchstart", startDrag, { passive: false });
  window.addEventListener("mousemove", onMove);
  window.addEventListener("touchmove", onMove, { passive: false });
  window.addEventListener("mouseup", stopDrag);
  window.addEventListener("touchend", stopDrag);

  // Keyboard resize for accessibility.
  tomDivider.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") {
      tomWidth = Math.min(TOM_MAX_WIDTH, tomWidth + 20);
    } else if (event.key === "ArrowRight") {
      tomWidth = Math.max(TOM_MIN_WIDTH, tomWidth - 20);
    } else {
      return;
    }
    event.preventDefault();
    applyTomWidth();
    saveTomWidth();
  });
}

// Wire up Workspace controls.
if (workspaceRefresh) {
  workspaceRefresh.addEventListener("click", loadWorkspace);
}

if (workspaceAskTom) {
  workspaceAskTom.addEventListener("click", askTomAboutFile);
}

// If the Workspace page is already active on load, populate it.
if (
  document.getElementById("workspace") &&
  document.getElementById("workspace").classList.contains("active")
) {
  loadWorkspace();
}


// ---------------------------------------
// PLUGIN MARKETPLACE
// ---------------------------------------

const marketplacePage = document.getElementById("marketplace");
let marketplaceAllPlugins = [];
let marketplaceFiltered = [];

const marketplaceSearchInput = document.getElementById("marketplaceSearch");
const marketplaceCategorySelect = document.getElementById("marketplaceCategory");
const marketplaceGrid = document.getElementById("marketplaceGrid");
const installedGrid = document.getElementById("installedGrid");
const installedSummary = document.getElementById("installedSummary");
const topologyCanvas = document.getElementById("topologyCanvas");

const PROJECT_ID = "drop";

// Billing mode display labels
const BILLING_LABELS = {
  included: "Included",
  tom_metered: "Tom Metered",
  vendor_billed: "Vendor Billed",
  enterprise_license: "Enterprise License",
  bring_your_own_account: "BYO Account"
};

async function loadMarketplace() {
  if (!marketplaceGrid) return;

  marketplaceGrid.innerHTML = '<div class="marketplace-loading">Loading catalog...</div>';

  try {
    const response = await fetch("/plugins");
    if (!response.ok) throw new Error("Failed to load catalog");

    marketplaceAllPlugins = await response.json();

    // Load categories
    const catResponse = await fetch("/plugins/categories");
    const categories = catResponse.ok ? await catResponse.json() : [];

    // Populate category dropdown
    if (marketplaceCategorySelect) {
      categories.forEach(cat => {
        const opt = document.createElement("option");
        opt.value = cat;
        opt.textContent = cat.charAt(0).toUpperCase() + cat.slice(1);
        marketplaceCategorySelect.appendChild(opt);
      });
    }

    // Load install state for current project
    try {
      const installResp = await fetch(`/projects/${PROJECT_ID}/plugins`);
      if (installResp.ok) {
        const installData = await installResp.json();
        const installMap = {};
        installData.forEach(p => { installMap[p.id] = p; });
        marketplaceAllPlugins = marketplaceAllPlugins.map(p => {
          if (installMap[p.id]) {
            return { ...p, installed: true, enabled: installMap[p.id].enabled, status: installMap[p.id].status };
          }
          return { ...p, installed: false, enabled: false, status: "available" };
        });

        const installedPlugins = marketplaceAllPlugins.filter(plugin => plugin.installed);
        const statusResults = await Promise.all(installedPlugins.map(async plugin => {
          const statusResponse = await fetch(`/projects/${PROJECT_ID}/plugins/${plugin.id}/status`);
          return statusResponse.ok ? statusResponse.json() : null;
        }));
        statusResults.filter(Boolean).forEach(status => {
          const plugin = marketplaceAllPlugins.find(item => item.id === status.id);
          if (plugin) Object.assign(plugin, {
            installed: status.installed,
            enabled: status.enabled,
            status: status.status
          });
        });
      }
    } catch (e) { /* Ignore */ }

    marketplaceFiltered = [...marketplaceAllPlugins];
    renderMarketplacePlugins();
    refreshProjectPluginViews();
  } catch (error) {
    marketplaceGrid.innerHTML = `<div class="marketplace-error">Failed to load catalog: ${error.message}</div>`;
  }
}

function renderMarketplacePlugins() {
  if (!marketplaceGrid) return;

  if (marketplaceFiltered.length === 0) {
    marketplaceGrid.innerHTML = '<div class="marketplace-empty">No plugins found matching your search.</div>';
    return;
  }

  marketplaceGrid.innerHTML = "";
  marketplaceFiltered.forEach(plugin => {
    const card = createPluginCard(plugin);
    marketplaceGrid.appendChild(card);
  });
}

// Brand assets are centralized so manifests remain metadata-only.
const MARKETPLACE_BRAND_ASSETS = {
  vscode: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/visualstudiocode.svg",
  visualstudio: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/visualstudio.svg",
  intellij: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/intellijidea.svg",
  pycharm: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/pycharm.svg",
  webstorm: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/webstorm.svg",
  git: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/git.svg",
  github: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/github.svg",
  gitlab: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/gitlab.svg",
  bitbucket: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/bitbucket.svg",
  jira: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/jira.svg",
  aws: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/amazonaws.svg",
  azure: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/microsoftazure.svg",
  databricks: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/databricks.svg",
  postgresql: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/postgresql.svg",
  docker: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/docker.svg",
  kubernetes: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/kubernetes.svg",
  slack: "https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/slack.svg"
};

function renderPluginIcon(container, plugin, size = "compact") {
  container.replaceChildren();
  container.classList.add(`plugin-icon-${size}`);

  const assetUrl = MARKETPLACE_BRAND_ASSETS[plugin.id];
  if (assetUrl) {
    const image = document.createElement("img");
    image.src = assetUrl;
    image.alt = "";
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.replaceWith(createFallbackIcon());
    }, { once: true });
    container.appendChild(image);
    return;
  }

  container.appendChild(createFallbackIcon());
}

function createFallbackIcon() {
  const fallback = document.createElement("span");
  fallback.className = "tom-icon-fallback";
  fallback.textContent = "T";
  fallback.setAttribute("aria-hidden", "true");
  return fallback;
}

function createPluginCard(plugin) {
  const card = document.createElement("div");
  card.className = "marketplace-card compact";
  card.dataset.pluginId = plugin.id;

  // Compact view: only icon and name, with optional installed indicator
  let installedIndicator = "";
  if (plugin.installed) {
    installedIndicator = `<span class="installed-indicator" title="Installed">&#10003;</span>`;
  }

  const content = document.createElement("div");
  content.className = "marketplace-card-content";

  const icon = document.createElement("span");
  icon.className = "marketplace-icon";
  renderPluginIcon(icon, plugin);
  content.appendChild(icon);

  const name = document.createElement("span");
  name.className = "marketplace-name";
  const nameText = document.createElement("strong");
  nameText.textContent = plugin.name;
  name.appendChild(nameText);
  if (installedIndicator) {
    const indicator = document.createElement("span");
    indicator.className = "installed-indicator";
    indicator.title = "Installed";
    indicator.textContent = "✓";
    name.appendChild(indicator);
  }
  content.appendChild(name);
  card.appendChild(content);

  // Entire card is clickable to open detail view
  card.addEventListener("click", () => showPluginDetail(plugin));

  return card;
}

function getStatusClass(status) {
  switch (status) {
    case "connected": return "healthy";
    case "available": return "neutral";
    case "installed": return "healthy";
    case "configuration_required": return "warning";
    case "disconnected": return "warning";
    case "degraded": return "warning";
    case "disabled": return "neutral";
    case "error": return "error";
    default: return "neutral";
  }
}

function getStatusLabel(status) {
  return {
    available: "Available",
    installed: "Installed",
    configuration_required: "Setup required",
    connected: "Connected",
    degraded: "Degraded",
    disconnected: "Disconnected",
    disabled: "Disabled",
    error: "Error"
  }[status] || status || "Unknown";
}

function getInstalledPlugins() {
  return marketplaceAllPlugins.filter(plugin => plugin.installed === true);
}

function createStatusBadge(plugin) {
  const status = document.createElement("span");
  status.className = `plugin-status-badge ${getStatusClass(plugin.status)}`;
  status.textContent = getStatusLabel(plugin.status);
  return status;
}

function createInstalledCard(plugin) {
  const card = document.createElement("article");
  card.className = "installed-card";
  card.dataset.pluginId = plugin.id;
  card.tabIndex = 0;

  const header = document.createElement("div");
  header.className = "installed-card-header";
  const icon = document.createElement("span");
  icon.className = "marketplace-icon";
  renderPluginIcon(icon, plugin);
  header.appendChild(icon);

  const copy = document.createElement("div");
  copy.className = "installed-card-copy";
  const name = document.createElement("strong");
  name.textContent = plugin.name;
  const vendor = document.createElement("span");
  vendor.textContent = plugin.vendor || "Unknown vendor";
  copy.append(name, vendor);
  header.appendChild(copy);
  header.appendChild(createStatusBadge(plugin));
  card.appendChild(header);

  const meta = document.createElement("div");
  meta.className = "installed-card-meta";
  meta.textContent = `${plugin.category || "Uncategorized"} · ${plugin.connectionType || "integration"}`;
  card.appendChild(meta);

  const openDetail = () => showPluginDetail(plugin);
  card.addEventListener("click", openDetail);
  card.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openDetail();
    }
  });
  return card;
}

function renderInstalledView() {
  if (!installedGrid) return;
  const installed = getInstalledPlugins();
  installedGrid.replaceChildren();
  if (installedSummary) {
    installedSummary.textContent = `${installed.length} installed integration${installed.length === 1 ? "" : "s"}`;
  }
  if (installed.length === 0) {
    installedGrid.innerHTML = '<div class="marketplace-empty">No plugins are installed for this project.</div>';
    return;
  }
  installed.forEach(plugin => installedGrid.appendChild(createInstalledCard(plugin)));
}

function renderTopologyView() {
  window.TomTopology?.refresh();
}

function refreshProjectPluginViews() {
  renderInstalledView();
  renderTopologyView();
}

function handleMarketplaceSearch() {
  const query = marketplaceSearchInput?.value || "";
  const category = marketplaceCategorySelect?.value || "all";

  if (query.trim() === "") {
    marketplaceFiltered = [...marketplaceAllPlugins];
  } else {
    const lowerQuery = query.toLowerCase();
    marketplaceFiltered = marketplaceAllPlugins.filter(p => {
      const text = [p.name, p.description, p.vendor, p.category, ...(p.capabilities || []).map(c => c.name)]
        .join(" ").toLowerCase();
      return text.includes(lowerQuery);
    });
  }

  if (category !== "all") {
    marketplaceFiltered = marketplaceFiltered.filter(p => p.category === category);
  }

  renderMarketplacePlugins();
}

async function handlePluginAction(plugin, action) {
  const card = document.querySelector(`.marketplace-card[data-plugin-id="${plugin.id}"]`);
  const btn = document.getElementById("detailActionButton");

  const setLoading = (text) => {
    if (btn) { btn.disabled = true; btn.textContent = text; }
  };

  try {
    if (action === "install") {
      setLoading("Installing...");
      const resp = await fetch(`/projects/${PROJECT_ID}/plugins/${plugin.id}/install`, { method: "POST" });
      if (resp.ok) {
        const state = await resp.json();
        Object.assign(plugin, state);
        refreshPluginState(plugin, card);
        renderPluginDetail(plugin);
        refreshProjectPluginViews();
      } else {
        setLoading("Failed");
      }
    } else if (action === "enable") {
      setLoading("Enabling...");
      const resp = await fetch(`/projects/${PROJECT_ID}/plugins/${plugin.id}/enable`, { method: "POST" });
      if (resp.ok) {
        const state = await resp.json();
        Object.assign(plugin, state);
        refreshPluginState(plugin, card);
        renderPluginDetail(plugin);
        refreshProjectPluginViews();
      } else {
        setLoading("Failed");
      }
    } else if (action === "disable") {
      setLoading("Disabling...");
      const resp = await fetch(`/projects/${PROJECT_ID}/plugins/${plugin.id}/disable`, { method: "POST" });
      if (resp.ok) {
        const state = await resp.json();
        Object.assign(plugin, state);
        refreshPluginState(plugin, card);
        renderPluginDetail(plugin);
        refreshProjectPluginViews();
      } else {
        setLoading("Failed");
      }
    }
  } catch (error) {
    setLoading("Failed");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function refreshPluginState(plugin, card) {
  const dot = card?.querySelector(".status-dot");
  if (dot) {
    dot.className = `status-dot ${getStatusClass(plugin.status)}`;
    dot.title = plugin.status;
  }
}

// Wire up marketplace event listeners
if (marketplaceSearchInput) {
  marketplaceSearchInput.addEventListener("input", handleMarketplaceSearch);
}
if (marketplaceCategorySelect) {
  marketplaceCategorySelect.addEventListener("change", handleMarketplaceSearch);
}

// Auto-load marketplace if already active
if (marketplacePage && marketplacePage.classList.contains("active")) {
  loadMarketplace();
}

// Shared plugin detail template state
let currentPluginDetail = null;
let marketplaceHistoryPushed = false;
let detailReturnPage = "marketplace";
let marketplaceSearchText = "";
let marketplaceSelectedCategory = "all";
let marketplaceScrollTop = 0;

const DETAIL_STATUS_LABELS = {
  available: "Available",
  installed: "Installed",
  configuration_required: "Setup required",
  connected: "Connected",
  degraded: "Degraded",
  disconnected: "Disconnected",
  disabled: "Disabled",
  error: "Error"
};

function saveMarketplaceState() {
  marketplaceSearchText = marketplaceSearchInput?.value || "";
  marketplaceSelectedCategory = marketplaceCategorySelect?.value || "all";
  marketplaceScrollTop = marketplaceGrid?.scrollTop || 0;
}

function restoreMarketplaceState() {
  if (marketplaceSearchInput) marketplaceSearchInput.value = marketplaceSearchText;
  if (marketplaceCategorySelect) marketplaceCategorySelect.value = marketplaceSelectedCategory;
}

function setDetailText(id, value, fallback = "Not provided") {
  const element = document.getElementById(id);
  if (element) element.textContent = value || fallback;
}

function renderDetailList(container, items, formatter) {
  container.replaceChildren();
  if (!items || items.length === 0) {
    const empty = document.createElement("span");
    empty.className = "detail-empty";
    empty.textContent = "Not provided by this manifest";
    container.appendChild(empty);
    return;
  }
  items.forEach(item => container.appendChild(formatter(item)));
}

function createDetailTag(label, description = "") {
  const item = document.createElement("div");
  item.className = "detail-item";
  const title = document.createElement("strong");
  title.textContent = label;
  item.appendChild(title);
  if (description) {
    const body = document.createElement("span");
    body.textContent = description;
    item.appendChild(body);
  }
  return item;
}

function renderPluginDetail(plugin) {
  const detailStatus = plugin.status || (plugin.installed ? "installed" : "available");
  const statusElement = document.getElementById("detailStatus");
  const statusGroup = document.getElementById("detailStatusGroup");
  const actionButton = document.getElementById("detailActionButton");

  renderPluginIcon(document.getElementById("detailIcon"), plugin, "detail");
  setDetailText("detailPluginName", plugin.name, "Plugin detail");
  setDetailText("detailFullName", plugin.name);
  setDetailText("detailVendor", plugin.vendor);
  setDetailText("detailCategory", plugin.category);
  setDetailText("detailDescription", plugin.description);
  setDetailText("detailBilling", BILLING_LABELS[plugin.billingMode] || plugin.billingMode);
  setDetailText("detailStatus", DETAIL_STATUS_LABELS[detailStatus] || detailStatus);
  statusElement.className = `detail-status-label status-${getStatusClass(detailStatus)}`;
  statusGroup.dataset.status = detailStatus;

  renderDetailList(
    document.getElementById("detailCapabilities"),
    plugin.capabilities,
    capability => createDetailTag(capability.name, capability.description)
  );
  renderDetailList(
    document.getElementById("detailAuth"),
    plugin.supportedAuth,
    auth => createDetailTag(auth)
  );
  renderDetailList(
    document.getElementById("detailRisk"),
    plugin.riskLevels,
    risk => createDetailTag(risk, "Manifest permission level")
  );

  const metadata = document.getElementById("detailMetadata");
  metadata.replaceChildren();
  [
    ["Connection", plugin.connectionType],
    ["Availability", plugin.availability],
    ["Installable", plugin.installable === true ? "Yes" : "No"]
  ].forEach(([label, value]) => metadata.appendChild(createDetailTag(label, value)));

  actionButton.disabled = detailStatus === "connected";
  actionButton.textContent = detailStatus === "connected"
    ? "Connected"
    : (!plugin.installed ? "Install" : (detailStatus === "configuration_required" ? "Configure" : (plugin.enabled ? "Disable" : "Enable")));
  actionButton.onclick = () => {
    if (!actionButton.disabled) {
      handlePluginAction(plugin, !plugin.installed ? "install" : (plugin.enabled ? "disable" : "enable"));
    }
  };
}

function showPluginDetail(plugin) {
  currentPluginDetail = plugin;
  const activePage = document.querySelector(".page.active");
  detailReturnPage = activePage && activePage.id !== "marketplaceDetail"
    ? activePage.id
    : "marketplace";
  saveMarketplaceState();
  document.querySelectorAll(".page").forEach(page => page.classList.remove("active"));
  const detailPage = document.getElementById("marketplaceDetail");
  detailPage.removeAttribute("hidden");
  detailPage.classList.add("active");
  const backLabel = document.querySelector("#detailBackButton span:last-child");
  if (backLabel) {
    backLabel.textContent = detailReturnPage === "topology"
      ? "Back to Workspace Topology"
      : detailReturnPage === "installed"
        ? "Back to Installed"
        : "Back to Marketplace";
  }
  renderPluginDetail(plugin);

  if (!marketplaceHistoryPushed) {
    history.pushState({ marketplaceDetail: plugin.id }, "", `#plugin/${encodeURIComponent(plugin.id)}`);
    marketplaceHistoryPushed = true;
  }
}

function hidePluginDetail(fromHistory = false) {
  const detailPage = document.getElementById("marketplaceDetail");
  detailPage.classList.remove("active");
  detailPage.setAttribute("hidden", "");
  const returnPage = document.getElementById(detailReturnPage) || marketplacePage;
  returnPage.classList.add("active");
  currentPluginDetail = null;
  if (detailReturnPage === "marketplace") {
    restoreMarketplaceState();
    handleMarketplaceSearch();
    requestAnimationFrame(() => {
      if (marketplaceGrid) marketplaceGrid.scrollTop = marketplaceScrollTop;
    });
  } else {
    refreshProjectPluginViews();
  }

  if (!fromHistory && marketplaceHistoryPushed) {
    marketplaceHistoryPushed = false;
    history.back();
  } else {
    marketplaceHistoryPushed = false;
  }
}

const detailBackButton = document.getElementById("detailBackButton");
if (detailBackButton) detailBackButton.addEventListener("click", () => hidePluginDetail());
window.addEventListener("popstate", event => {
  if (marketplaceHistoryPushed && !event.state?.marketplaceDetail) hidePluginDetail(true);
});

window.TomTopology.init({
  projectId: PROJECT_ID,
  renderIcon: renderPluginIcon,
  viewDetails: node => {
    const plugin = marketplaceAllPlugins.find(item => item.id === node.pluginId);
    showPluginDetail(plugin || { ...node, id: node.pluginId, name: node.label, status: node.rawStatus });
  }
});
