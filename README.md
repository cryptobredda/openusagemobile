# PulseQuota

AI quota visibility without being tied to one desktop.

PulseQuota is a two-app, independently branded
[fork of OpenUsage](https://github.com/cryptobredda/openusagemobile): a universal phone client
and a separate Linux desktop client designed for Wayland. The apps exchange
only the stable `openusage.limits.v1` usage envelope—never provider
credentials.

> PulseQuota is an unofficial derivative. It is not endorsed by or affiliated
> with OpenUsage. See [NOTICE.md](NOTICE.md) for attribution and the audited
> upstream revision.

## Preview

| PulseQuota Mobile | PulseQuota Wayland |
| --- | --- |
| <img src="artifacts/mobile-dashboard.png" alt="PulseQuota Mobile quota dashboard" width="280"> | <img src="artifacts/wayland-dashboard.png" alt="PulseQuota Wayland desktop dashboard" width="720"> |

## Projects

### `mobile/` — PulseQuota Mobile

One Expo codebase targets iOS, Android, and the web. Native phone builds can
query API-key providers directly and can pair with PulseQuota Wayland to see
all usage collected on a computer. Last-good snapshots remain available when
the phone is offline.

```sh
cd mobile
npm install
npm run start
```

Use `npm run android`, `npm run ios`, or `npm run web` for a specific local
target. The mobile README covers store builds and the web build's intentional
secret-storage restrictions.

### `wayland/` — PulseQuota Wayland

The desktop project uses a privileged Electron main process for provider
access, caching, tray integration, and its HTTP bridge. Its React renderer is
sandboxed and communicates through a narrow preload API. Electron selects the
Ozone window backend independently: Wayland sessions default to native
Wayland, while `--ozone-platform=x11` remains a window-compatibility fallback.
Tray visibility separately requires a StatusNotifier/AppIndicator watcher in
the desktop panel; XWayland does not provide one.

```sh
cd wayland
npm install
npm run dev
```

The desktop README documents all ten provider adapters, packaging, supported
credential sources, and compositor-specific tray requirements.

## Pair a phone

1. Open **Mobile bridge** in the Wayland app.
2. Explicitly enable LAN access and keep the shown bearer token private.
3. In the mobile app, open **Sources** → **Desktop bridge**, enter the displayed
   URL and token, then test the connection.
4. Disable pairing or rotate the token when it is no longer needed.

The desktop bridge binds to loopback by default. LAN listening is opt-in,
authenticated, rate-limited, and returns normalized usage values only. It
never returns API keys, OAuth tokens, local file contents, or raw provider
responses.

## Verify both projects

After installing each project's dependencies:

```sh
npm run verify
```

The root command validates the shared contract fixture, then runs each
project's type checks and test suite. Release builds are separate because the
mobile native/web exports and Electron packages have different toolchains.

## Repository map

```text
mobile/       Expo application for iOS, Android, and web
wayland/      Electron desktop application and Linux packages
contracts/    Forward-compatible limits schema and fixtures
docs/         Architecture and delivery evidence
scripts/      Repository-level verification helpers
```

## Privacy

- Provider credentials stay on the device that uses them.
- Mobile native secrets use the operating system's secure credential store.
- The web build does not persist provider keys.
- The desktop renderer has no direct filesystem or credential access.
- Telemetry is not included.

Review [SECURITY.md](SECURITY.md) before enabling the LAN bridge.

## License

MIT. The original OpenUsage copyright notice and the fork's notice are both
preserved in [LICENSE](LICENSE). Bundled font, icon, and library terms are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
