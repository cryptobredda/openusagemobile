# PulseQuota Wayland

PulseQuota Wayland is an unofficial, independently branded Linux desktop fork inspired by
[OpenUsage](https://github.com/robinebers/openusage). It puts AI subscription limits in a native
Wayland system tray, keeps a stale-while-revalidate dashboard on the desktop, and can optionally
serve the same normalized data to a phone on the local network.

It does **not** use the OpenUsage name or logo for the product, is not affiliated with Robin Ebers,
and is not endorsed by the upstream project. See [ATTRIBUTION.md](ATTRIBUTION.md).

## What works

- Native Electron `Tray`, which uses the Linux StatusNotifier/AppIndicator path when the desktop has
  a tray watcher. Electron 43 selects native Ozone/Wayland automatically in a Wayland session, and
  PulseQuota enables Wayland window decorations.
- A polished dashboard, provider desk, mobile-bridge screen, and desktop settings.
- Live usage for ten providers through portable Linux sources: Antigravity, Claude, Codex, Copilot,
  Cursor, Devin, Grok, OpenCode, OpenRouter, and Z.ai.
- XDG-native Cursor and OpenCode SQLite discovery, Devin TOML discovery, and running Antigravity/agy
  language-server discovery through `/proc` and loopback-only RPC.
- OpenUsage-compatible `openusage.limits.v1` JSON at `GET /v1/limits` and
  `GET /v1/limits/:providerId`. Unknown resource fields survive cache and bridge round-trips.
- Last-good cache with fixed five-minute public freshness, visible stale state, scheduled/manual
  refresh, and provider-scoped refresh.
- Default loopback API at `http://127.0.0.1:6736`.
- Optional LAN mode with a random 256-bit bearer token, constant-time comparison, per-client request
  limits, a 16-request concurrency ceiling, small header/body policy, and no credential fields in any
  response. Every detected private wired/Wi-Fi address is shown as a separately copyable phone URL.
- Context isolation, renderer sandboxing, no Node integration, an allowlisted preload API, exact main
  frame validation, navigation/window-open guards, a production `connect-src 'none'` CSP, and denied
  renderer permissions.
- Secret persistence through Electron `safeStorage`. On Linux this is accepted only when backed by a
  real Secret Service backend; Electron's insecure `basic_text` fallback is treated as session-only.

## Provider support

| Provider | Credential source | Live data |
| --- | --- | --- |
| Antigravity | Running Antigravity or `agy` language server discovered through `/proc` | Gemini and non-Gemini 5-hour and weekly pools |
| Claude | `$CLAUDE_CONFIG_DIR/.credentials.json` or `~/.claude/.credentials.json` | Session, weekly, Sonnet/Fable and extra usage |
| Codex | `$CODEX_HOME/auth.json`, `~/.config/codex/auth.json`, or `~/.codex/auth.json` | Session, weekly, Spark, reset credits and flex credits |
| Copilot | `~/.config/github-copilot/apps.json`, `hosts.json`, or `~/.config/gh/hosts.yml` | Credits, overage, chat and completions |
| Cursor | `$XDG_CONFIG_HOME/Cursor/User/globalStorage/state.vscdb` and release-channel variants | Plan, total/Auto/API usage, on-demand spend and credits |
| Devin | `$XDG_DATA_HOME/devin/credentials.toml` or `~/.local/share/devin/credentials.toml` | Daily, weekly and extra-usage balance |
| Grok | `$GROK_HOME/auth.json` or `~/.grok/auth.json` | Weekly shared pool and pay-as-you-go status |
| OpenCode | `$OPENCODE_DATA_DIR` or `$XDG_DATA_HOME/opencode`, including every `opencode*.db` | Go session/weekly/monthly caps plus hosted local spend |
| OpenRouter | Secret Service, compatibility config, or `OPENROUTER_API_KEY` | Credits, balance, key limit and period spend |
| Z.ai | Secret Service, compatibility config, `ZAI_API_KEY`, or `GLM_API_KEY` | Session, weekly and web searches |

CLI credentials are read in place and are never copied into PulseQuota or returned through IPC.
Claude, Codex, Cursor, and Grok OAuth credentials can be renewed when a known expiry is near or the
primary authenticated request returns 401/403, with at most one rotation and one retry per refresh.
Rotation changes only supported token/expiry fields: JSON stores use an atomic, user-only replacement
and Cursor uses a conditional SQLite transaction so a concurrent CLI login wins; unrelated fields stay intact.
If safe persistence is impossible, the refreshed access token is used only for that in-flight request.
A write failure preserves the successful quota snapshot but adds a static sign-in warning; a concurrent
CLI rotation is treated as authoritative and is never overwritten.

Current boundaries are explicit:

- Antigravity requires a running local language server. Closed-app Google Secret Service/keyring token
  lookup is not implemented, and self-signed TLS is accepted only on hard-coded `127.0.0.1` targets.
- Devin currently uses the portable credentials TOML; its editor state-database fallback is not used.
- OpenCode caps are calculated from this machine's observed hosted message costs and can undercount
  account-wide usage from other machines.
- Copilot organization-wide billing fallback is not yet implemented; personal/free quota shapes work.

## Tray support on Wayland

PulseQuota creates a native Electron tray item; the compositor or desktop must expose a
StatusNotifier/AppIndicator watcher.

- KDE Plasma has a compatible watcher in its system tray.
- Sway/Hyprland panels need a configured tray module (for example, Waybar's `tray` module).
- GNOME Shell normally needs an AppIndicator/StatusNotifier extension.

Window backend selection and tray hosting are independent. Electron 43 leaves Ozone at its `auto`
default, which selects native Wayland when `XDG_SESSION_TYPE=wayland`; XWayland can still be selected
for window compatibility, but it does not provide a StatusNotifier watcher. PulseQuota enables
Wayland window decorations and disables Chromium's Vulkan path (EGL compositing remains enabled) for
broader Mesa compatibility. Force the current native backend while debugging with:

```bash
npm start -- -- --ozone-platform=wayland
# Packaged binary:
./pulsequota-wayland --ozone-platform=wayland
```

If the window runs but no tray icon appears, configure a StatusNotifier/AppIndicator watcher in the
desktop panel regardless of whether the window is native Wayland or XWayland.

## Local API and phone bridge

Loopback is the default:

```text
GET http://127.0.0.1:6736/v1/limits
GET http://127.0.0.1:6736/v1/limits/openrouter
```

The response is read-only and never contains API keys, OAuth tokens, auth source paths, or the bridge
token:

```json
{
  "schema": "openusage.limits.v1",
  "generatedAt": "2026-07-14T12:00:00.000Z",
  "providers": {
    "openrouter": {
      "displayName": "OpenRouter",
      "fetchedAt": "2026-07-14T11:59:50.000Z",
      "expiresAt": "2026-07-14T12:04:50.000Z",
      "stale": false,
      "resources": {
        "balance": { "kind": "balance", "unit": "usd", "available": 42.17 }
      }
    }
  },
  "errors": []
}
```

LAN mode is off by default. Enabling it changes the bind address (typically `0.0.0.0`) and requires
this header on every data request:

```text
Authorization: Bearer <random-token-shown-in-the-desktop-app>
```

Unauthenticated loopback requests are for native clients only: any request carrying an `Origin`
header is rejected, and loopback responses emit no CORS headers or preflight grant. In authenticated
LAN mode, browser CORS preflight receives an empty `204`; it contains no usage data, and every actual
LAN request still requires the bearer token. The bridge screen lists a copy-ready `/v1/limits` URL
for every detected private wired/Wi-Fi address so the phone can use the interface it can reach.

Do not port-forward this service, publish it through a tunnel, or use it on an untrusted network. A
bearer token protects the read-only usage feed; it does not turn this into an internet-facing service.

## Development

Requirements: Node.js 22.13+ (the OpenCode adapter uses the built-in `node:sqlite` module), npm, and a
Linux Wayland session for runtime verification.

```bash
npm install
npm run check       # TypeScript + Vitest
npm run build       # checked production Electron bundles
npm run dev         # live Electron/Vite development
npm start           # production preview
```

The test suite covers all ten provider mappings/discovery paths, OpenCode window math, Antigravity
process/socket parsing, OAuth rotation persistence, XDG autostart, cache forward compatibility,
five-minute staleness, rate limits, hostile loopback origins, LAN bearer/CORS behavior, exact IPC
main-frame identity, and multi-address endpoint presentation.

## Packaging

```bash
npm run pack:dir     # unpacked Linux application
npm run pack:linux   # AppImage and deb
npm run pack:rpm     # rpm (requires the host `rpmbuild` executable)
```

Artifacts are written below `dist/`. The deb/rpm metadata declares the Secret Service runtime
library; the AppImage uses the host desktop's available Secret Service at runtime.
Unsigned local artifacts are suitable for testing. A public release should add a reproducible CI build,
artifact checksums, and signing appropriate to the target distribution.

## Data locations

Electron stores user data below `$XDG_CONFIG_HOME/PulseQuota Wayland` (normally
`~/.config/PulseQuota Wayland`). It contains:

- `settings.json` — non-secret desktop and bridge settings, mode `0600`.
- `usage-cache.json` — last-good normalized usage only, mode `0600`.
- `secrets.enc.json` — safeStorage ciphertext only, mode `0600`.

When launch-at-login is enabled, PulseQuota atomically writes
`$XDG_CONFIG_HOME/autostart/pulsequota-wayland.desktop` with mode `0600` and removes it when disabled.

No telemetry is implemented. Provider requests go only to the provider whose refresh is running.

## License and attribution

MIT. See [LICENSE](LICENSE), [ATTRIBUTION.md](ATTRIBUTION.md), and the bundled
[third-party notices](../THIRD_PARTY_NOTICES.md). The upstream OpenUsage repository is also MIT
licensed; its original copyright notice is retained for derived portions.
