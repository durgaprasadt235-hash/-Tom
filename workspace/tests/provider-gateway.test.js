const { test } = require('node:test');
const assert = require('node:assert/strict');

const ProviderGateway = require('../providers/provider-gateway');
const NvidiaAdapter = require('../providers/nvidia-adapter');

function fakeAdapter(name, overrides = {}) {
  const calls = [];
  return {
    name,
    calls,
    async checkHealth() {
      return { provider: name, configured: true, available: true, status: 'configured' };
    },
    async generateChat(messages, options) {
      calls.push({ method: 'generateChat', messages, options });
      return { model: options.model || `${name}-default`, content: `chat:${name}` };
    },
    async generatePatchProposal(messages, options) {
      calls.push({ method: 'generatePatchProposal', messages, options });
      return { model: `${name}-default`, content: `patch:${name}` };
    },
    ...overrides
  };
}

const MESSAGES = [{ role: 'user', content: 'hello' }];

test('routes to the default provider and stamps the provider on results', async () => {
  const nvidia = fakeAdapter('nvidia-direct');
  const codex = fakeAdapter('codex-cli');
  const gateway = new ProviderGateway({ adapters: [nvidia, codex], defaultProvider: 'nvidia-direct' });

  const result = await gateway.generateChat(MESSAGES);
  assert.equal(result.provider, 'nvidia-direct');
  assert.equal(result.content, 'chat:nvidia-direct');
  assert.equal(codex.calls.length, 0);
  assert.equal(gateway.defaultProvider, 'nvidia-direct');
});

test('explicit provider option routes to that adapter without leaking routing keys', async () => {
  const nvidia = fakeAdapter('nvidia-direct');
  const codex = fakeAdapter('codex-cli');
  const gateway = new ProviderGateway({ adapters: [nvidia, codex] });

  const result = await gateway.generateChat(MESSAGES, {
    provider: 'codex-cli',
    capability: 'chat',
    model: 'gpt-5-codex',
    temperature: 0
  });
  assert.equal(result.provider, 'codex-cli');
  assert.equal(nvidia.calls.length, 0);
  assert.equal(codex.calls.length, 1);
  const { options } = codex.calls[0];
  assert.equal(options.model, 'gpt-5-codex');
  assert.equal(options.temperature, 0);
  assert.equal(Object.hasOwn(options, 'provider'), false);
  assert.equal(Object.hasOwn(options, 'capability'), false);
});

test('codex/ model prefix selects the codex adapter and strips the prefix', async () => {
  const nvidia = fakeAdapter('nvidia-direct');
  const codex = fakeAdapter('codex-cli');
  const gateway = new ProviderGateway({ adapters: [nvidia, codex] });

  const result = await gateway.generateChat(MESSAGES, { model: 'codex/gpt-5-codex' });
  assert.equal(result.provider, 'codex-cli');
  assert.equal(nvidia.calls.length, 0);
  assert.equal(codex.calls[0].options.model, 'gpt-5-codex');
});

test('unknown explicit provider fails closed instead of falling through', async () => {
  const gateway = new ProviderGateway({ adapters: [fakeAdapter('nvidia-direct')] });
  await assert.rejects(
    () => gateway.generateChat(MESSAGES, { provider: 'ghost-provider' }),
    /Unknown provider: ghost-provider/
  );
});

test('gateway construction fails closed on an unknown default provider', () => {
  assert.throws(
    () => new ProviderGateway({ adapters: [fakeAdapter('codex-cli')], defaultProvider: 'nvidia-direct' }),
    /Unknown provider: nvidia-direct/
  );
  const envBackup = process.env.TOM_DEFAULT_PROVIDER;
  try {
    process.env.TOM_DEFAULT_PROVIDER = 'nope';
    assert.throws(() => new ProviderGateway({ adapters: [fakeAdapter('nvidia-direct')] }), /Unknown provider: nope/);
  } finally {
    if (envBackup === undefined) delete process.env.TOM_DEFAULT_PROVIDER;
    else process.env.TOM_DEFAULT_PROVIDER = envBackup;
  }
});

test('patch proposals route to the adapter patch path, never the chat path', async () => {
  const nvidia = fakeAdapter('nvidia-direct');
  const codex = fakeAdapter('codex-cli');
  const gateway = new ProviderGateway({ adapters: [nvidia, codex] });

  const result = await gateway.generatePatchProposal(MESSAGES, {
    provider: 'codex-cli',
    capability: 'patch-proposal',
    temperature: 0
  });
  assert.equal(result.content, 'patch:codex-cli');
  assert.equal(codex.calls[0].method, 'generatePatchProposal');
  assert.equal(nvidia.calls.length, 0);
});

test('adapter results without a provider field are stamped by the gateway', async () => {
  const bare = fakeAdapter('nvidia-direct', {
    async generateChat() { return { model: 'm', content: 'bare' }; }
  });
  const gateway = new ProviderGateway({ adapters: [bare] });
  const result = await gateway.generateChat(MESSAGES);
  assert.equal(result.provider, 'nvidia-direct');
  assert.equal(result.content, 'bare');
});

test('empty adapter output fails closed at the gateway', async () => {
  const broken = fakeAdapter('nvidia-direct', {
    async generateChat() { return { model: 'm', content: '' }; }
  });
  const gateway = new ProviderGateway({ adapters: [broken] });
  await assert.rejects(() => gateway.generateChat(MESSAGES), /empty response/);
});

test('checkHealth aggregates per provider and contains individual failures', async () => {
  const healthy = fakeAdapter('nvidia-direct');
  const unreachable = fakeAdapter('codex-cli', {
    async checkHealth() { throw new Error('probe blew up: secret-token'); }
  });
  const gateway = new ProviderGateway({ adapters: [healthy, unreachable] });

  const health = await gateway.checkHealth();
  assert.equal(health.status, 'ok');
  assert.equal(health.defaultProvider, 'nvidia-direct');
  assert.equal(health.providers['nvidia-direct'].available, true);
  assert.equal(health.providers['codex-cli'].status, 'unreachable');
  assert.equal(JSON.stringify(health).includes('secret-token'), false);

  const allDown = new ProviderGateway({
    adapters: [fakeAdapter('nvidia-direct', {
      async checkHealth() { return { provider: 'nvidia-direct', available: false, configured: false, status: 'missing_configuration' }; }
    })],
    defaultProvider: 'nvidia-direct'
  });
  assert.equal((await allDown.checkHealth()).status, 'degraded');
});

test('registration validates adapter shape', () => {
  const gateway = new ProviderGateway({ adapters: [fakeAdapter('nvidia-direct')] });
  assert.throws(() => gateway.register({ name: '' }), /expose a name/);
  assert.throws(() => gateway.register({ name: 'x', checkHealth() {} }), /missing generateChat/);
  assert.throws(() => gateway.register(fakeAdapter('nvidia-direct')), /already registered/);
  gateway.register(fakeAdapter('codex-cli'));
  assert.deepEqual(gateway.list(), ['nvidia-direct', 'codex-cli']);
});

test('NvidiaAdapter patch proposals force temperature 0 through the router', async () => {
  const seen = [];
  const router = {
    askNvidia: async (messages, options) => {
      seen.push(options);
      return { model: 'stub-model', content: '{"edits":[]}' };
    }
  };
  const adapter = new NvidiaAdapter({ router });
  const result = await adapter.generatePatchProposal(MESSAGES, { temperature: 0.7 });
  assert.equal(seen[0].temperature, 0);
  assert.equal(result.provider, 'nvidia-direct');
  assert.equal(result.content, '{"edits":[]}');
});

test('NvidiaAdapter health reports configuration without leaking the key', async () => {
  const adapter = new NvidiaAdapter();
  const backup = process.env.NVIDIA_API_KEY;
  try {
    process.env.NVIDIA_API_KEY = '';
    const missing = await adapter.checkHealth();
    assert.equal(missing.configured, false);
    assert.equal(missing.status, 'missing_configuration');

    process.env.NVIDIA_API_KEY = 'super-secret-key-123';
    const configured = await adapter.checkHealth();
    assert.equal(configured.configured, true);
    assert.equal(JSON.stringify(configured).includes('super-secret-key-123'), false);
  } finally {
    if (backup === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = backup;
  }
});
