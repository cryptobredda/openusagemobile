import { beforeEach, describe, expect, it, vi } from 'vitest';
import { consumptionResource, makeProvider, type LimitsEnvelope } from '../model/limits';
import { DEFAULT_PREFERENCES } from '../storage/preferences';

const mocks = vi.hoisted(() => {
  class MockSecretStorageError extends Error {}
  return {
    MockSecretStorageError,
    getSecret: vi.fn(),
    fetchBridgeUsage: vi.fn(),
    fetchOpenRouterUsage: vi.fn(),
    fetchZaiUsage: vi.fn(),
  };
});

vi.mock('../storage/secrets', () => ({
  SecretStorageError: mocks.MockSecretStorageError,
  getSecret: mocks.getSecret,
}));
vi.mock('../adapters/bridge', () => ({ fetchBridgeUsage: mocks.fetchBridgeUsage }));
vi.mock('../adapters/openrouter', () => ({ fetchOpenRouterUsage: mocks.fetchOpenRouterUsage }));
vi.mock('../adapters/zai', () => ({ fetchZaiUsage: mocks.fetchZaiUsage }));

import { refreshUsage } from './usage';

const oldDate = new Date('2026-07-14T10:00:00Z');
const previousProvider = makeProvider(
  'OpenRouter',
  { credits: consumptionResource('usd', 10, 100) },
  oldDate,
);
const previous: LimitsEnvelope = {
  schema: 'openusage.limits.v1',
  generatedAt: oldDate.toISOString(),
  providers: { openrouter: previousProvider },
  errors: [],
};

describe('usage refresh credential failures', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('retains the affected last-good provider while publishing other successful sources', async () => {
    mocks.getSecret.mockImplementation(async (name: string) => {
      if (name === 'openrouter.apiKey') {
        throw new mocks.MockSecretStorageError('Could not read encrypted credentials from device storage.');
      }
      return 'zai-key';
    });
    const freshZai = makeProvider(
      'Z.ai',
      { session: consumptionResource('percent', 21, 100) },
      new Date(),
    );
    mocks.fetchZaiUsage.mockResolvedValue({
      ok: true,
      providers: { zai: freshZai },
      errors: [],
    });

    const preferences = {
      ...DEFAULT_PREFERENCES,
      demoMode: false,
      enabled: { bridge: false, openrouter: true, zai: true },
    };
    const result = await refreshUsage(preferences, previous);

    expect(result.providers.openrouter?.fetchedAt).toBe(previousProvider.fetchedAt);
    expect(result.providers.zai?.fetchedAt).toBe(freshZai.fetchedAt);
    expect(result.errors).toEqual([{
      providerId: 'openrouter',
      message: 'Could not read encrypted credentials from device storage.',
    }]);
    expect(mocks.fetchOpenRouterUsage).not.toHaveBeenCalled();
    expect(mocks.fetchZaiUsage).toHaveBeenCalledWith('zai-key');
  });
});
