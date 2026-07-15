# Security model

## Reporting

Do not publish a credential leak or LAN authentication bypass in a public issue. Use the fork's
[private vulnerability report](https://github.com/cryptobredda/openusagemobile/security/advisories/new)
and include the affected version, platform, and a minimal reproduction with all tokens redacted.

## Renderer boundary

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- The preload exposes an allowlisted set of typed operations; it never exposes `ipcRenderer`, the
  filesystem, a shell, or provider credentials.
- IPC checks the exact renderer main-frame object, URL, and owning `webContents`; a same-URL subframe
  is not trusted.
- New windows, webviews, unexpected navigation, and renderer permission requests are denied.
- Production content security policy uses `connect-src 'none'`; provider networking happens in main.

## Secrets

Provider keys saved in the app and the LAN bearer token use Electron `safeStorage`. On Linux,
PulseQuota persists them only when the selected backend is not Electron's `basic_text` fallback. With
no usable Secret Service, newly entered secrets live in process memory and disappear at exit. Secret
files contain ciphertext only, with user-only permissions.

CLI auth stores are read in place. For Claude, Codex, Cursor, and Grok only, OAuth renewal may update
the owning token fields: JSON files are identity-checked and replaced atomically at mode `0600`, while
Cursor uses a conditional SQLite write transaction. A concurrent CLI login is never overwritten.
Renewal runs at most once per provider refresh, only for a known near-expiry or after the primary
authenticated request returns 401/403; unrelated document and database fields are preserved.
If a redeemed refresh token cannot be persisted, the successful quota snapshot is retained alongside
a path- and token-free sign-in warning. A concurrently changed CLI file wins without being overwritten.
OpenCode databases remain strictly read-only. Auth source paths and token values are not returned to
the renderer or HTTP clients. Logs and public errors are length-limited and redact common token patterns.

Antigravity discovery is limited to matching local processes and socket inodes in `/proc`. Its RPC
client always targets literal `127.0.0.1`; certificate verification is relaxed only for those local
self-signed language-server connections and never for a remote host.

## HTTP surface

- Default bind: `127.0.0.1:6736`.
- LAN bind is explicit opt-in and bearer authentication is mandatory for every data route.
- Token comparison is constant-time.
- Per-address fixed-window rate limiting, 16 active-request ceiling, 8 KiB header limit, five-second
  request/header timeouts, and no request bodies.
- Responses use `no-store`, MIME-sniffing protection, a deny-all CSP, and never include credentials.
- Unauthenticated loopback rejects every request carrying `Origin`, emits no CORS headers, and does
  not grant OPTIONS preflight, preventing a hostile web page from reading the native-client feed.
- CORS exists only in bearer-authenticated LAN mode and does not enable credentials. Empty OPTIONS
  preflight is public because browsers cannot attach Authorization to preflight; the subsequent GET
  remains authenticated.

The LAN bridge is intended for a trusted private network. It is not hardened as an internet service.
