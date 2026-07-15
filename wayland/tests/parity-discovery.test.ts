import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import {
  discoverAntigravity,
  discoverCursor,
  discoverDevin,
  discoverOpenCode,
  scanOpenCodeUsage
} from '../src/main/providers/parity-discovery.js'

describe('Linux parity discovery', () => {
  it('reads Cursor auth from the XDG state database without modifying it', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pulsequota-cursor-'))
    const directory = join(root, 'Cursor', 'User', 'globalStorage')
    await mkdir(directory, { recursive: true })
    const path = join(directory, 'state.vscdb')
    const database = new DatabaseSync(path)
    database.exec('CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)')
    database.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('cursorAuth/accessToken', 'cursor-access')
    database.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)').run('cursorAuth/refreshToken', 'cursor-refresh')
    database.close()

    const credential = await discoverCursor({ XDG_CONFIG_HOME: root })
    expect(credential).toMatchObject({ accessToken: 'cursor-access', refreshToken: 'cursor-refresh', filePath: path })
  })

  it('parses Devin TOML and rejects a plaintext server override', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pulsequota-devin-'))
    const directory = join(root, 'devin')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'credentials.toml'), [
      'windsurf_api_key = "devin-session-token$cli"',
      'api_server_url = "http://not-secure.example"'
    ].join('\n'))

    const credential = await discoverDevin({ XDG_DATA_HOME: root })
    expect(credential?.accessToken).toBe('devin-session-token$cli')
    expect(credential?.metadata?.apiServerUrl).toBe('https://server.codeium.com')
  })

  it('finds an Antigravity language-server socket from a bounded fake proc tree', async () => {
    const proc = await mkdtemp(join(tmpdir(), 'pulsequota-proc-'))
    const base = join(proc, '4276')
    await mkdir(join(base, 'fd'), { recursive: true })
    await mkdir(join(base, 'net'), { recursive: true })
    await writeFile(join(base, 'cmdline'), Buffer.from([
      '/opt/Antigravity/language_server', '--override_ide_name', 'antigravity', '--csrf_token', 'csrf', ''
    ].join('\0')))
    await symlink('socket:[12345]', join(base, 'fd', '7'))
    await writeFile(join(base, 'net', 'tcp'), [
      '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
      '   0: 0100007F:CBC8 00000000:0000 0A 00000000:00000000 00:00000000 00000000 1000 0 12345'
    ].join('\n'))
    await writeFile(join(base, 'net', 'tcp6'), '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n')

    const credential = await discoverAntigravity({}, proc)
    expect(credential).toMatchObject({ accessToken: 'csrf', sourceKind: 'local-process' })
    expect(credential?.metadata?.ports).toEqual([52_168])
  })

  it('discovers and scans all OpenCode databases read-only', async () => {
    const root = await mkdtemp(join(tmpdir(), 'pulsequota-opencode-'))
    const directory = join(root, 'opencode')
    await mkdir(directory, { recursive: true })
    await writeFile(join(directory, 'auth.json'), JSON.stringify({ 'opencode-go': { key: 'go-key' } }))
    const path = join(directory, 'opencode.db')
    const database = new DatabaseSync(path)
    database.exec('CREATE TABLE message (time_created INTEGER, data TEXT)')
    database.prepare('INSERT INTO message (time_created, data) VALUES (?, ?)').run(
      new Date('2026-07-14T11:00:00Z').getTime(),
      JSON.stringify({ role: 'assistant', providerID: 'opencode-go', cost: 2.25, tokens: { total: 123 }, modelID: 'big-pickle' })
    )
    database.close()

    const credential = await discoverOpenCode({ XDG_DATA_HOME: root })
    expect(credential?.metadata?.hasGoKey).toBe(true)
    const scan = await scanOpenCodeUsage(directory, new Date('2026-07-14T12:00:00Z'))
    expect(scan.databaseCount).toBe(1)
    expect(scan.rows).toHaveLength(1)
    expect(scan.rows[0]).toMatchObject({ cost: 2.25, tokens: 123, providerId: 'opencode-go' })
  })
})
