/**
 * CDP security firewall & tab exposure rules for Chrome Extension and Direct-CDP drivers.
 * Blocks cross-site cookie/storage/target escapes by default while allowing controlled opt-in.
 */

export const CDP_DENIED_METHODS = new Set([
  "Network.getAllCookies",
  "Network.getCookies",
  "Network.setCookie",
  "Network.setCookies",
  "Network.deleteCookies",
  "Network.clearBrowserCookies",
  "Network.clearBrowserCache",
  "Network.loadNetworkResource",
  "Target.attachToBrowserTarget",
  "Target.createBrowserContext",
  "Target.disposeBrowserContext",
  "Target.exposeDevToolsProtocol",
  "Target.setRemoteLocations",
]);

export const CDP_DENIED_DOMAINS = new Set([
  "Storage",
  "IndexedDB",
  "CacheStorage",
  "DOMStorage",
]);

const EXPOSURE_BLOCKED_PROTOCOLS = new Set([
  "chrome:",
  "chrome-extension:",
  "chrome-untrusted:",
  "devtools:",
  "edge:",
  "brave:",
  "arc:",
  "opera:",
  "vivaldi:",
  "moz-extension:",
  "view-source:",
]);

const EXPOSURE_BLOCKED_STORE_PREFIXES = [
  "https://chromewebstore.google.com/",
  "https://chrome.google.com/webstore",
  "https://microsoftedge.microsoft.com/addons",
  "https://addons.opera.com/",
  "https://addons.mozilla.org/",
];

/** Extension IDs whose injected inline frames commonly block or detach `chrome.debugger`. */
export const KNOWN_BLOCKING_EXTENSIONS = Object.freeze({
  aeblfdkhhhdcdjpifhhbdiojplfjncoa: "1Password",
  nngceckbapebfimnlniiiahkandclblb: "Bitwarden",
  hdokiejnpimakedhajhdlcegeplioahd: "LastPass",
  fdjamakpfbbddfjaooikfcpapjohcfmg: "Dashlane",
  kbfnbcaeplbcioakkpcpgfkobkghlhen: "Grammarly",
});

/**
 * Return a rejection message if `method` violates default CDP isolation policy, or `null` if allowed.
 * @param {string} method
 * @param {{allowStorage?:boolean}} [options]
 * @returns {string|null}
 */
export function getDeniedCdpMessage(method, { allowStorage = false } = {}) {
  if (typeof method !== "string" || !method) return null;
  if (allowStorage) return null;
  const domain = method.split(".")[0];
  if (CDP_DENIED_METHODS.has(method) || CDP_DENIED_DOMAINS.has(domain)) {
    return `CDP policy blocks ${method}: cross-site cookies, storage, and global browser targets are disabled by default (set BROWSER_USE_ALLOW_STORAGE_CDP=1 to opt in).`;
  }
  return null;
}

/**
 * Determine whether a tab URL is safe and controllable by automation agents.
 * Allows `about:blank`, `http:`, `https:`, and `file:` (only when `fileAccess === true`).
 * Rejects internal browser schemes and extension stores.
 * @param {string|undefined|null} url
 * @param {{fileAccess?:boolean}} [options]
 * @returns {boolean}
 */
export function isExposedUrl(url, { fileAccess = false } = {}) {
  if (typeof url !== "string" || url.trim() === "") return true;
  const raw = url.trim();
  if (raw === "about:blank") return true;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol === "file:") return Boolean(fileAccess);
  if (EXPOSURE_BLOCKED_PROTOCOLS.has(parsed.protocol)) return false;
  if (EXPOSURE_BLOCKED_STORE_PREFIXES.some((prefix) => raw.startsWith(prefix))) return false;
  return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "data:";
}

/**
 * Inspect debugger attach failure text and return a helpful hint if a known password manager
 * or blocking extension iframe likely interfered.
 * @param {unknown} errorMessage
 * @returns {string|null}
 */
export function classifyBlockingExtensionError(errorMessage) {
  const msg = String(errorMessage || "");
  for (const [extId, label] of Object.entries(KNOWN_BLOCKING_EXTENSIONS)) {
    if (msg.includes(extId)) {
      return `${label} (${extId}) injected a privileged frame that blocked debugger attachment; close the inline ${label} popup or retry on a clean tab.`;
    }
  }
  if (/chrome-extension:\/\//i.test(msg) || /Another debugger is already attached/i.test(msg)) {
    return null;
  }
  return null;
}
