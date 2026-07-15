# Architecture

This repository contains two independent applications that share one wire
contract rather than a runtime dependency.

## Mobile

`mobile/` is an Expo application for iOS, Android, and the web. It can query
OpenRouter and Z.ai directly from native builds, or consume the authenticated
desktop bridge for every provider represented by the `openusage.limits.v1`
contract. Provider values are normalized before they reach the UI. Non-secret
snapshots are cached so the last good result remains visible offline.

## Wayland desktop

`wayland/` is an Electron application whose main process owns credentials,
provider requests, cache files, the tray item, and HTTP servers. The sandboxed
React renderer only receives normalized snapshots through a validated preload
bridge. Electron selects its Ozone window backend automatically from the
session, so `XDG_SESSION_TYPE=wayland` uses native Wayland by default;
`--ozone-platform=x11` is an independent window-compatibility override. Tray
visibility still requires a StatusNotifier/AppIndicator watcher in the desktop
panel, which XWayland does not provide.

The desktop server has two modes:

1. A compatibility API on loopback for local tools.
2. An opt-in LAN listener protected by a generated bearer token for phones.

The LAN listener is disabled by default. Enabling it changes the threat model:
any device that obtains the token can read usage metadata until the token is
rotated or pairing is turned off.

## Compatibility contract

Both clients speak `openusage.limits.v1`: a timestamped provider map containing
typed consumption or balance resources. Unknown providers and resources must
be retained, not discarded, so new upstream providers remain visible without
requiring a mobile release.

Provider credentials are never part of this contract.
