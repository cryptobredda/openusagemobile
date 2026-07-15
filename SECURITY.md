# Security policy

PulseQuota handles provider credentials and usage metadata. Please do not put
real API keys in bug reports, screenshots, fixtures, logs, or commits.

## Design boundaries

- Mobile secrets are stored with the native secure-store implementation. The
  web build intentionally does not persist provider secrets.
- Desktop renderer code cannot access Node.js directly. Privileged work is
  performed through a narrow, validated IPC bridge.
- The desktop HTTP API binds to loopback unless the user explicitly enables
  phone pairing. LAN access requires a bearer token and never exposes provider
  credentials.
- Cached data contains usage totals, plan names, and reset times. Treat backups
  of that cache as private even though they do not contain API keys.

If you discover a vulnerability, use the fork's
[private vulnerability report](https://github.com/cryptobredda/openusagemobile/security/advisories/new).
Do not open a public issue containing exploit details or secrets.
