import type { ProviderId } from '../../shared/contracts.js'
import { requestJson, requireSuccess } from './http.js'
import { mapClaude, mapCodex, mapCopilot, mapGrok, mapOpenRouter, mapZai } from './mappers.js'
import type { CredentialDiscovery } from './discovery.js'
import type { FetchLike, ProviderAdapter, ProviderCredential, ProviderResult } from './types.js'
import { ProviderRequestError } from './types.js'
import { createParityAdapters } from './parity-adapters.js'
import { refreshOAuthCredential, withOAuthRefresh } from './oauth-refresh.js'

function withPersistenceWarning(result: ProviderResult, warning?: string): ProviderResult {
  return warning ? { ...result, warning } : result
}

abstract class BaseAdapter implements ProviderAdapter {
  abstract readonly id: ProviderId
  abstract readonly displayName: string

  constructor(
    protected readonly discovery: CredentialDiscovery,
    protected readonly fetcher: FetchLike
  ) {}

  discover(): Promise<ProviderCredential | null> {
    return this.discovery.forProvider(this.id)
  }

  abstract fetch(credential: ProviderCredential): Promise<ProviderResult>
}

class OpenRouterAdapter extends BaseAdapter {
  readonly id = 'openrouter' as const
  readonly displayName = 'OpenRouter'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const init = { headers: { Authorization: `Bearer ${credential.accessToken}` } }
    const [credits, key] = await Promise.allSettled([
      requestJson(this.fetcher, 'https://openrouter.ai/api/v1/credits', init),
      requestJson(this.fetcher, 'https://openrouter.ai/api/v1/key', init)
    ])
    const creditsResponse = credits.status === 'fulfilled' && credits.value.status >= 200 && credits.value.status < 300
      ? credits.value.body
      : null
    const keyResponse = key.status === 'fulfilled' && key.value.status >= 200 && key.value.status < 300
      ? key.value.body
      : null
    if (creditsResponse === null && keyResponse === null) {
      for (const result of [credits, key]) {
        if (result.status === 'fulfilled') requireSuccess(result.value, this.displayName)
      }
      throw new ProviderRequestError('OpenRouter usage endpoints were unavailable.')
    }
    return mapOpenRouter(creditsResponse, keyResponse)
  }
}

class ZaiAdapter extends BaseAdapter {
  readonly id = 'zai' as const
  readonly displayName = 'Z.ai'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const init = { headers: { Authorization: `Bearer ${credential.accessToken}` } }
    const [quota, subscription] = await Promise.allSettled([
      requestJson(this.fetcher, 'https://api.z.ai/api/monitor/usage/quota/limit', init),
      requestJson(this.fetcher, 'https://api.z.ai/api/biz/subscription/list', init)
    ])
    if (quota.status === 'rejected') throw quota.reason
    requireSuccess(quota.value, this.displayName)
    const subscriptionPayload = subscription.status === 'fulfilled' && subscription.value.status >= 200 && subscription.value.status < 300
      ? subscription.value.body
      : undefined
    return mapZai(quota.value.body, subscriptionPayload)
  }
}

class ClaudeAdapter extends BaseAdapter {
  readonly id = 'claude' as const
  readonly displayName = 'Claude'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    if (credential.metadata?.inferenceOnly === true) {
      throw new ProviderRequestError('Claude credential lacks user:profile. Sign in interactively with Claude Code.')
    }
    const result = await withOAuthRefresh(
      credential,
      (current) => requestJson(this.fetcher, 'https://api.anthropic.com/api/oauth/usage', {
        headers: {
          Authorization: `Bearer ${current.accessToken}`,
          'anthropic-beta': 'oauth-2025-04-20',
          'User-Agent': 'claude-code/2.1.69'
        }
      }, 10_000),
      (current) => refreshOAuthCredential(current, { fetcher: this.fetcher })
    )
    requireSuccess(result.response, this.displayName)
    return withPersistenceWarning(
      mapClaude(result.response.body, result.credential.metadata),
      result.persistenceWarning
    )
  }
}

class CodexAdapter extends BaseAdapter {
  readonly id = 'codex' as const
  readonly displayName = 'Codex'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const result = await withOAuthRefresh(
      credential,
      (current) => {
        const headers: Record<string, string> = { Authorization: `Bearer ${current.accessToken}` }
        if (current.accountId) headers['ChatGPT-Account-Id'] = current.accountId
        return requestJson(this.fetcher, 'https://chatgpt.com/backend-api/wham/usage', { headers }, 10_000)
      },
      (current) => refreshOAuthCredential(current, { fetcher: this.fetcher })
    )
    requireSuccess(result.response, this.displayName)
    const resetHeaders: Record<string, string> = {
      Authorization: `Bearer ${result.credential.accessToken}`,
      'OpenAI-Beta': 'codex-1',
      originator: 'Codex Desktop'
    }
    if (result.credential.accountId) resetHeaders['ChatGPT-Account-Id'] = result.credential.accountId
    const resetCredits = await requestJson(
      this.fetcher,
      'https://chatgpt.com/backend-api/wham/rate-limit-reset-credits',
      { headers: resetHeaders },
      10_000
    ).catch(() => null)
    const resetCreditsBody = resetCredits && resetCredits.status >= 200 && resetCredits.status < 300
      ? resetCredits.body
      : undefined
    return withPersistenceWarning(
      mapCodex(result.response.body, result.response.headers, new Date(), resetCreditsBody),
      result.persistenceWarning
    )
  }
}

class CopilotAdapter extends BaseAdapter {
  readonly id = 'copilot' as const
  readonly displayName = 'Copilot'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const response = await requestJson(this.fetcher, 'https://api.github.com/copilot_internal/user', {
      headers: {
        Authorization: `token ${credential.accessToken}`,
        'Editor-Version': 'vscode/1.96.2',
        'Editor-Plugin-Version': 'copilot-chat/0.26.7',
        'X-Github-Api-Version': '2025-04-01'
      }
    })
    requireSuccess(response, this.displayName)
    return mapCopilot(response.body)
  }
}

class GrokAdapter extends BaseAdapter {
  readonly id = 'grok' as const
  readonly displayName = 'Grok'

  async fetch(credential: ProviderCredential): Promise<ProviderResult> {
    const result = await withOAuthRefresh(
      credential,
      (current) => requestJson(this.fetcher, 'https://cli-chat-proxy.grok.com/v1/billing?format=credits', {
        headers: {
          Authorization: `Bearer ${current.accessToken}`,
          'X-XAI-Token-Auth': 'xai-grok-cli'
        }
      }, 10_000),
      (current) => refreshOAuthCredential(current, { fetcher: this.fetcher })
    )
    requireSuccess(result.response, this.displayName)
    const settings = await requestJson(this.fetcher, 'https://cli-chat-proxy.grok.com/v1/settings', {
      headers: {
        Authorization: `Bearer ${result.credential.accessToken}`,
        'X-XAI-Token-Auth': 'xai-grok-cli'
      }
    }, 10_000).catch(() => null)
    const settingsPayload = settings && settings.status >= 200 && settings.status < 300
      ? settings.body
      : undefined
    return withPersistenceWarning(mapGrok(result.response.body, settingsPayload), result.persistenceWarning)
  }
}

export function createProviderAdapters(
  discovery: CredentialDiscovery,
  fetcher: FetchLike = globalThis.fetch
): ProviderAdapter[] {
  return [
    ...createParityAdapters(fetcher),
    new ClaudeAdapter(discovery, fetcher),
    new CodexAdapter(discovery, fetcher),
    new CopilotAdapter(discovery, fetcher),
    new GrokAdapter(discovery, fetcher),
    new OpenRouterAdapter(discovery, fetcher),
    new ZaiAdapter(discovery, fetcher)
  ]
}
