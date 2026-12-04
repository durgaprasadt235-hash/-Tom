'use strict';

/**
 * Provider Gateway (Phase 2.1)
 *
 * The single deterministic routing layer between TOM's control plane and the
 * registered model providers (NVIDIA Direct, OpenAI Codex CLI). TOM remains
 * authoritative: the gateway only produces candidate model output — every
 * downstream validation, approval, and task gate in server.js is unchanged.
 *
 * Routing rules (checked in order, fail closed):
 *   1. options.provider  — explicit adapter name; unknown name throws.
 *   2. options.model     — a "codex/<model>" prefix selects the codex-cli
 *                          adapter (prefix stripped before the adapter sees it);
 *                          every other model belongs to the default provider
 *                          (NVIDIA model ids like "nvidia/..." or "org/model"
 *                          can never collide with this rule).
 *   3. default           — TOM_DEFAULT_PROVIDER (validated at construction).
 *
 * Adapters implement: name, checkHealth(), generateChat(), generatePatchProposal().
 */

const NvidiaAdapter = require('./nvidia-adapter');
const CodexAdapter = require('./codex-adapter');

const CODEX_MODEL_PREFIX = 'codex/';

class ProviderGateway {
  constructor({ adapters = [], defaultProvider } = {}) {
    this.adapters = new Map();
    for (const adapter of adapters) this.register(adapter);
    const requested = defaultProvider || process.env.TOM_DEFAULT_PROVIDER || 'nvidia-direct';
    if (!this.adapters.has(requested)) {
      throw new Error(`Unknown provider: ${requested}`);
    }
    this.defaultProvider = requested;
  }

  register(adapter) {
    if (!adapter || typeof adapter.name !== 'string' || !adapter.name) {
      throw new Error('Provider adapter must expose a name');
    }
    for (const method of ['checkHealth', 'generateChat', 'generatePatchProposal']) {
      if (typeof adapter[method] !== 'function') {
        throw new Error(`Provider adapter "${adapter.name}" is missing ${method}()`);
      }
    }
    if (this.adapters.has(adapter.name)) {
      throw new Error(`Provider already registered: ${adapter.name}`);
    }
    this.adapters.set(adapter.name, adapter);
    return adapter;
  }

  list() {
    return [...this.adapters.keys()];
  }

  get(name) {
    return this.adapters.get(name) || null;
  }

  /**
   * Resolve which adapter serves this call. Throws on any unknown reference
   * so a bad provider/model can never silently fall through.
   */
  resolve(options = {}) {
    const model = typeof options.model === 'string' ? options.model : '';
    let name;
    if (options.provider) {
      name = String(options.provider);
    } else if (model.startsWith(CODEX_MODEL_PREFIX)) {
      name = 'codex-cli';
    } else {
      name = this.defaultProvider;
    }
    const adapter = this.adapters.get(name);
    if (!adapter) throw new Error(`Unknown provider: ${name}`);
    let resolvedModel = model || undefined;
    if (adapter.name === 'codex-cli' && resolvedModel && resolvedModel.startsWith(CODEX_MODEL_PREFIX)) {
      resolvedModel = resolvedModel.slice(CODEX_MODEL_PREFIX.length);
    }
    return { adapter, model: resolvedModel };
  }

  async generateChat(messages, options = {}) {
    return this._invoke('generateChat', messages, options);
  }

  async generatePatchProposal(messages, options = {}) {
    return this._invoke('generatePatchProposal', messages, options);
  }

  async _invoke(method, messages, options) {
    // Routing keys are consumed here; adapters receive only their own options
    // (model, temperature, maxTokens, signal, cwd, threadId, ...).
    const { provider, capability, model, ...adapterOptions } = options;
    const { adapter, model: resolvedModel } = this.resolve({ provider, model });
    const callOptions = resolvedModel !== undefined
      ? { ...adapterOptions, model: resolvedModel }
      : adapterOptions;
    const result = await adapter[method](messages, callOptions);
    if (!result || typeof result.content !== 'string' || !result.content.trim()) {
      throw new Error(`Provider "${adapter.name}" returned an empty response`);
    }
    return { ...result, provider: result.provider || adapter.name };
  }

  /**
   * Aggregate health across registered adapters. Each adapter's failure is
   * contained to its own entry — one broken provider never hides the others.
   */
  async checkHealth() {
    const providers = {};
    for (const [name, adapter] of this.adapters) {
      try {
        providers[name] = await adapter.checkHealth();
      } catch {
        providers[name] = {
          provider: name,
          configured: false,
          available: false,
          status: 'unreachable'
        };
      }
    }
    const anyAvailable = Object.values(providers).some((entry) => entry && entry.available);
    return {
      status: anyAvailable ? 'ok' : 'degraded',
      defaultProvider: this.defaultProvider,
      providers
    };
  }
}

module.exports = ProviderGateway;
module.exports.ProviderGateway = ProviderGateway;
module.exports.NvidiaAdapter = NvidiaAdapter;
module.exports.CodexAdapter = CodexAdapter;