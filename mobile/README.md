# PulseQuota Mobile

PulseQuota Mobile is an independent, unofficial mobile fork and compatible client for the
[OpenUsage](https://github.com/robinebers/openusage) Limits v1 contract. It is not affiliated with,
endorsed by, or maintained by the OpenUsage project. It uses its own name and visual identity and does
not include the OpenUsage logo.

The app runs from one Expo/React Native codebase on iOS, Android, and the web. It is intentionally
phone-first: a high-signal dashboard, segmented quota meters, pull-to-refresh, stale last-good data,
offline/error states, source setup, and accessible controls all fit into the same compact interface.

## What works

- Normalized `openusage.limits.v1` model with forward-compatible resource extensions
- Direct OpenRouter adapter (`/api/v1/credits` and best-effort `/api/v1/key`)
- Direct Z.ai adapter (GLM Coding session, weekly, and monthly web-search quotas)
- Configurable authenticated desktop bridge adapter (`GET /v1/limits` with a bearer token)
- Provider enablement and a realistic no-network demo mode
- Last-good cache with stale-while-revalidate startup and periodic foreground refresh
- Pull-to-refresh, explicit source errors, empty state, and offline fallback copy
- Encrypted native credential storage; deliberately ephemeral web credentials
- Optional in-app refresh threshold notifications on iOS and Android
- Responsive web layout and screen-reader labels/state on core controls and readings

## Run locally

Requirements: a current Node.js release and npm. For device builds, install the normal Expo iOS or
Android toolchain.

```bash
cd mobile
npm install
npm start
```

Then press `i`, `a`, or `w` in the Expo terminal, or scan the development QR code with a compatible
development client.

Useful commands:

```bash
npm run ios
npm run android
npm run web
npm run check        # strict TypeScript + unit tests
npm run export:web   # production web output in dist/
npm run export:all   # production iOS, Android, and web JavaScript/assets
npm run prebuild:check # generate both native projects without installing toolchains
```

For store binaries, configure your own Apple/Google identifiers and signing, then use Expo Application
Services (`eas build --platform ios|android`) or generate native projects with `npx expo prebuild`.
PulseQuota does not ship somebody else's signing identity, analytics key, or distribution account.

## Connect sources

The first launch uses demo mode so the product is inspectable without credentials. In **Sources**,
turn demo mode off and enable one or more adapters.

### OpenRouter

Create a key at OpenRouter and save it in the OpenRouter source card. PulseQuota requests:

- `GET https://openrouter.ai/api/v1/credits` for lifetime credits/spend and balance
- `GET https://openrouter.ai/api/v1/key` for the tier and optional per-key limit

The two responses are mapped independently, so one usable response is not discarded because the other
endpoint failed.

### Z.ai

Save a Z.ai/GLM API key in the Z.ai source card. PulseQuota requests the same subscription and quota
endpoints used by the upstream provider. Token windows are classified by the server-supplied duration:
sub-daily is `session`, multi-day is `weekly`, and `TIME_LIMIT` becomes `webSearches`.

### Authenticated desktop bridge

PulseQuota Wayland includes the companion bridge this client expects. In the desktop app, open
**Mobile bridge**, explicitly enable LAN access, and copy the displayed URL and bearer token
into the mobile source card. Its unauthenticated compatibility API stays on
`http://127.0.0.1:6736`; never expose that loopback route directly to a LAN or the internet. The mobile
request to the authenticated bridge is:

```http
GET /v1/limits HTTP/1.1
Accept: application/json
Authorization: Bearer <pairing-token>
```

The body must be an OpenUsage envelope:

```json
{
  "schema": "openusage.limits.v1",
  "generatedAt": "2026-07-14T12:00:00.000Z",
  "providers": {},
  "errors": []
}
```

Use HTTPS whenever the bridge leaves the device. Native builds permit explicitly configured local
HTTP bridges for development/LAN pairing, but an HTTP bearer token can be read by other devices on an
untrusted network. A production HTTPS web deployment cannot call an HTTP bridge because browsers block
mixed content; the adapter rejects that combination with a clear error.

## Data and security model

- **iOS/Android secrets:** API keys and the bridge token use `expo-secure-store` (Keychain/Android
  Keystore-backed encrypted storage) and are not written to AsyncStorage.
- **Web secrets:** credentials are memory-only. They disappear on reload, are marked `autocomplete=off`,
  and are never written to localStorage or IndexedDB. Browser/password-manager policy ultimately remains
  under the user's control.
- **Non-secret storage:** provider enablement, refresh/alert preferences, bridge URL, and the last-good
  Limits v1 envelope use AsyncStorage.
- **Networking:** credentials go only to the selected provider endpoint or configured bridge. This app
  contains no PulseQuota account service, telemetry pipeline, ad SDK, or sync backend. Authenticated
  requests reject redirects, omit cookies, and stop streamed JSON responses at 4 MiB. Native builds use
  the streaming `expo/fetch` transport; a transport without a readable stream fails closed instead of
  buffering an unbounded body.
- **Caching:** failed refreshes retain last-good quota values and attach source errors. Clearing the cache
  also clears the in-memory snapshot, so an old response is not immediately written back.
- **Bridge changes:** a bridge URL is staged until **Apply & test URL** is pressed (or a token is
  explicitly saved/replaced). Partial input is never used for a background request.

Treat third-party API keys as sensitive. Prefer provider keys with the narrowest available permissions,
rotate anything exposed, and never commit real keys or bridge tokens to this repository.

## Notifications

Threshold alerts are optional and native-only. After permission is granted, PulseQuota emits a local
notification the first time a bounded meter crosses 50%, 70%, 80%, or 90% (your choice), and rearms it
after usage drops below the threshold. Checks happen after successful in-app refreshes. The app does not
promise background execution when suspended or killed; reliable background push would require a server,
which is intentionally outside this privacy-preserving client.

On iOS, background remote notifications are explicitly disabled and PulseQuota never requests a device
push token. Expo SDK 57's supported `expo-notifications` config plugin nevertheless always generates an
`aps-environment` entitlement; it has no local-notifications-only switch. The generated native project is
left intact rather than carrying a brittle manual entitlement patch.

## Architecture

```text
src/adapters/    direct OpenRouter/Z.ai and authenticated Limits v1 bridge
src/model/       normalized public contract and forward-compatible validation
src/storage/     secure secrets, non-secret preferences, last-good cache
src/services/    refresh aggregation/demo data and local threshold alerts
src/hooks/       generation-safe stale-while-revalidate state
src/components/  quota meters, provider cards, and app chrome
src/screens/     dashboard, source setup, and settings
```

Adapters return provider records plus structured per-source errors. Refreshing merges successful
snapshots into the last-good envelope, filters disabled sources, and only commits the newest refresh
generation, preventing an older request from restoring data after a source is disabled.

## Known limitations

- A phone cannot read desktop CLI credentials, local log files, or loopback-only APIs. Providers other
  than OpenRouter and Z.ai therefore require the authenticated desktop bridge.
- Z.ai endpoints are undocumented internal APIs and may change. Invalid or incomplete responses are
  reported rather than displayed as zero usage.
- Provider CORS policy can prevent direct OpenRouter/Z.ai calls from a browser. Native apps are the
  reliable direct-adapter target; web can use an HTTPS authenticated bridge with suitable CORS headers.
- Periodic refresh is foreground-only. Mobile operating systems may suspend timers.
- Cleartext LAN bridge support is a pairing convenience, not a secure remote deployment strategy.
- This is a client implementation, not a hosted bridge, App Store release, or upstream pull request.

## Testing

`npm run check` covers strict TypeScript plus pure model/adapter tests, including malformed Limits v1
data, expiry lists and unknown resource extensions, independent OpenRouter endpoint success, captured
Z.ai response mapping, no-plan handling, and bearer-authenticated bridge requests.

### Audited dependency exception

On 2026-07-14, `npm audit` reports 11 moderate entries and no high or critical entries. They collapse
to the transitive `xcode -> uuid <11.1.1` advisory in Expo's native config/build tooling; PulseQuota
does not import that tooling into its runtime bundle. npm's proposed remediation downgrades Expo to an
incompatible major version, so it is not applied. Re-check this exception when Expo updates its config
plugin dependency chain.

## License and attribution

The fork is provided under the MIT license in [LICENSE](LICENSE). The original OpenUsage copyright and
license notice are retained as required; bundled font, icon, and library notices are in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). “OpenUsage” is used only to identify upstream
compatibility; PulseQuota Mobile has separate branding and makes no endorsement claim.
