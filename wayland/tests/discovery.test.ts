import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CredentialDiscovery } from '../src/main/providers/discovery.js'

describe('portable credential discovery', () => {
  it('reads Codex OAuth auth.json without surfacing the token in metadata', async () => {
    const home = await mkdtemp(join(tmpdir(), 'pulsequota-codex-'))
    await mkdir(home, { recursive: true })
    await writeFile(join(home, 'auth.json'), JSON.stringify({
      tokens: { access_token: 'access-secret', refresh_token: 'refresh-secret', account_id: 'account-1' }
    }))
    const discovery = new CredentialDiscovery({ get: async () => null }, { CODEX_HOME: home })
    const found = await discovery.forProvider('codex')
    expect(found).toMatchObject({ providerId: 'codex', accessToken: 'access-secret', accountId: 'account-1', sourceKind: 'local-file' })
  })

  it('prefers the encrypted store over environment keys', async () => {
    const discovery = new CredentialDiscovery({ get: async () => 'stored-key' }, { OPENROUTER_API_KEY: 'environment-key' })
    expect(await discovery.forProvider('openrouter')).toMatchObject({ accessToken: 'stored-key', sourceKind: 'encrypted-store' })
  })
})
