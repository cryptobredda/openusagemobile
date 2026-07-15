# Delivery checklist

This document maps the requested outcome to verifiable artifacts.

| Requirement | Evidence |
| --- | --- |
| Universal phone client | `mobile/` targets iOS, Android, and web from one Expo codebase |
| Real usage data | Mobile direct adapters and authenticated desktop bridge normalize live provider responses |
| Phone-safe credential handling | Native secure store; web builds do not persist secrets |
| Separate Wayland project | `wayland/` has its own manifest, runtime, packaging, tests, and documentation |
| Wayland desktop integration | Electron 43 auto-selects native Ozone/Wayland from the session; Linux tray support uses StatusNotifier/AppIndicator and requires a desktop watcher |
| Upstream provider coverage | Ten live Wayland adapters, with platform-specific limitations documented rather than hidden |
| Phone-to-desktop access | Opt-in bearer-authenticated LAN bridge; loopback is the default |
| Upstream fork obligations | MIT notice, different branding, explicit non-affiliation statement |

Run the root verification commands documented in `README.md` before a release.
