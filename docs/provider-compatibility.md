# Provider compatibility

The upstream project currently exposes ten providers through
`openusage.limits.v1`. PulseQuota treats bridge data as an open contract, so
unknown provider IDs and resource fields continue through the mobile client.

| Provider | Mobile direct | Mobile through bridge | Wayland local/live adapter |
| --- | --- | --- | --- |
| Claude | — | Yes | Yes — Claude Code credential file |
| Codex | — | Yes | Yes — Codex CLI auth file |
| Cursor | — | Yes | Yes — XDG Cursor SQLite state |
| Antigravity | — | Yes | Yes — running local language server |
| Copilot | — | Yes | Yes — editor or `gh` token files |
| Devin | — | Yes | Yes — XDG Devin credentials TOML |
| Grok | — | Yes | Yes — Grok CLI auth file |
| OpenCode | — | Yes | Yes — XDG OpenCode SQLite history |
| OpenRouter | Yes | Yes | Yes — encrypted key, config, or environment |
| Z.ai | Yes | Yes | Yes — encrypted key, config, or environment |

“Mobile through bridge” means that a compatible desktop bridge supplies the
provider in a Limits v1 envelope. A phone cannot safely read desktop CLI files,
SQLite databases, application keyrings, or local logs, so those sources are not
pretended to be direct mobile integrations.

The Wayland application has live adapters for all ten upstream provider IDs,
with platform boundaries kept explicit. Antigravity requires a running local
language server because closed-app keyring discovery is not implemented.
OpenCode totals are calculated from this machine's observed hosted usage and
can undercount account-wide activity on other machines. Copilot's
organization-wide billing fallback is not implemented; personal/free quota
shapes work. These boundaries are surfaced as errors or qualifications, never
silently reported as zero usage.

## Authentication behavior

PulseQuota reads discovered CLI credentials without copying them into its own
secret file. Claude, Codex, Cursor, and Grok access tokens can be renewed once
when a known expiry is near or a request returns 401/403. Supported token fields
are updated with race checks while unrelated JSON or SQLite fields are
preserved; if persistence is unsafe, the renewed token is used only for that
request. A persistence write failure retains the fresh snapshot and reports a
sanitized sign-in warning; a concurrent CLI login is left authoritative.
OpenRouter and Z.ai keys entered in the app are stored only when
Electron reports a secure Secret Service-backed encryption backend.

This matrix describes adapter coverage, not a guarantee that undocumented
provider endpoints will remain stable. Mapping tests use anonymized response
fixtures and malformed payloads fail closed instead of becoming invented zero
values.
