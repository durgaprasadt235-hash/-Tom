'use strict';

/**
 * NVIDIA Provider Adapter
 *
 * Wraps the existing nvidia-router.js without changing its fallback,
 * model rotation, or retry mechanics. Conforms to the Provider Gateway interface.
 */

const nvidiaRouter = require('../nvidia-router');

class NvidiaAdapter {
  constructor(options = {}) {
    this.name = 'nvidia-direct';
    this.router = options.router || nvidiaRouter;
  }

  /**
   * Check if NVIDIA is configured.
   * Never leaks API key contents.
   */
  async checkHealth() {
    const isConfigured = Boolean(process.env.NVIDIA_API_KEY && process.env.NVIDIA_API_KEY.trim().length > 0);
    return {
      provider: this.name,
      configured: isConfigured,
      available: isConfigured,
      status: isConfigured ? 'configured' : 'missing_configuration'
    };
  }

  /**
   * Generate chat completion from messages.
   * Propagates AbortSignal to the underlying router.
   */
  async generateChat(messages, options = {}) {
    const routerFn = this.router.askNvidia || nvidiaRouter.askNvidia;
    const result = await routerFn(messages, options);
    return {
      provider: this.name,
      model: result.model,
      content: result.content
    };
  }

  /**
   * Generate patch proposal from messages.
   * Conforms to the standard patch proposal signature.
   */
  async generatePatchProposal(messages, options = {}) {
    const result = await this.generateChat(messages, {
      ...options,
      temperature: 0
    });
    return {
      provider: this.name,
      model: result.model,
      content: result.content
    };
  }
}

module.exports = NvidiaAdapter;
