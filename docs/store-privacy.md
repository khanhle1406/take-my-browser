# Portable Browser Bridge — Privacy & Permission Justification (v0.8.0)

`take-my-browser` / **Portable Browser Bridge** is a 100% local automation bridge. **No telemetry, analytics, crash reports, credentials, cookies, or browsing history ever leave your computer.**

## Data Flow & Privacy Guarantees
- **Local-only IPC**: The extension connects solely to your local Native Messaging host (`com.portable_browser_use.bridge`) over OS stdio / local Unix domain socket (mode `0600`) or named pipe — never to any remote server.
- **Zero telemetry**: The extension contains zero remote scripts, tracking pixels, external network fetches, or remote logging endpoints.
- **CDP & URL Firewall (v0.8.0 / MCP v5.0.0)**:
  - Sensitive storage & cross-site cookie methods (`Network.getCookies`, `Network.getAllCookies`, `Storage.*`, `IndexedDB.*`, `DOMStorage.*`, `CacheStorage.*`, `Target.createBrowserContext`, `Target.attachToBrowserTarget`) are **blocked by default**.
  - Privileged browser schemes (`chrome://`, `chrome-extension://`, `edge://`, `brave://`, `arc://`, `opera://`, `vivaldi://`, `moz-extension://`, `view-source:`, extension stores, and `file://` unless explicitly enabled) are excluded from `listTabs` and rejected by `claimTab` / navigation guards.
  - Detached/discarded tabs (`discarded === true`) are skipped instead of waking sleeping background pages unexpectedly.

## Justification of Extension Permissions
- `nativeMessaging`: Required to communicate exclusively with the user-installed local MCP host binary.
- `tabs`: Required to open background agent tabs, read tab URLs/titles for task routing, and clean up temporary tabs on turn end without stealing active tab focus.
- `debugger`: Required to execute standard accessibility snapshots, input dispatch, network timing/response inspection, and screenshots on explicitly claimed or agent-created tabs.
- `tabGroups`: Required (Chromium) to isolate agent tabs into named visual Tab Groups separate from personal tabs.
- `scripting`: Required to extract read-only page text/markdown context from user-permitted tabs without attaching the Chrome debugger.
- `downloads`: Required to track agent-initiated file downloads (`await page.waitForEvent("download")`) reliably.
- `favicon`, `storage`, `alarms`: Required to preserve session badge status, local bridge configuration state, and MV3 service-worker keepalive without polling.
- `<all_urls>` host permission: Required so users can instruct their local coding agent to test arbitrary `localhost`, staging, or public web applications during development.
