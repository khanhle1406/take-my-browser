import { existsSync } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";

export const DRIVER_MODES = Object.freeze(["auto", "extension", "cdp", "bidi", "safari"]);
export const BROWSER_FAMILIES = Object.freeze({
  auto: "auto",
  chrome: "chromium",
  edge: "chromium",
  brave: "chromium",
  arc: "chromium",
  opera: "chromium",
  vivaldi: "chromium",
  comet: "chromium",
  dia: "chromium",
  chromium: "chromium",
  firefox: "firefox",
  zen: "firefox",
  floorp: "firefox",
  safari: "safari",
});

export const FIREFOX_ADDON_ID = "bridge@take-my-browser.dev";

/** @param {string} browser */
export function resolveBrowserFamily(browser = "auto") {
  const key = String(browser || "auto").trim().toLowerCase();
  return BROWSER_FAMILIES[key] || "auto";
}

/**
 * Locate user data directories (containing `DevToolsActivePort` when remote debugging is active)
 * across Chromium-family browsers on macOS / Linux / Windows.
 * @returns {Array<{id:string, label:string, family:string, userDataDirs:string[], activePortFiles:string[]}>}
 */
export function discoverChromiumUserDataDirs() {
  const home = homedir();
  const candidates = [];
  if (process.platform === "darwin") {
    const appSupport = path.join(home, "Library", "Application Support");
    candidates.push(
      { id: "chrome", label: "Google Chrome", dirs: [path.join(appSupport, "Google", "Chrome"), path.join(appSupport, "Google", "Chrome Beta"), path.join(appSupport, "Google", "Chrome Canary")] },
      { id: "chromium", label: "Chromium", dirs: [path.join(appSupport, "Chromium")] },
      { id: "edge", label: "Microsoft Edge", dirs: [path.join(appSupport, "Microsoft Edge")] },
      { id: "brave", label: "Brave", dirs: [path.join(appSupport, "BraveSoftware", "Brave-Browser")] },
      { id: "arc", label: "Arc", dirs: [path.join(appSupport, "Arc", "User Data")] },
      { id: "opera", label: "Opera", dirs: [path.join(appSupport, "com.operasoftware.Opera")] },
      { id: "vivaldi", label: "Vivaldi", dirs: [path.join(appSupport, "Vivaldi")] },
      { id: "comet", label: "Comet", dirs: [path.join(appSupport, "Comet")] },
      { id: "dia", label: "Dia", dirs: [path.join(appSupport, "Dia")] },
    );
  } else if (process.platform === "linux") {
    candidates.push(
      { id: "chrome", label: "Google Chrome", dirs: [path.join(home, ".config", "google-chrome"), path.join(home, ".config", "google-chrome-beta")] },
      { id: "chromium", label: "Chromium", dirs: [path.join(home, ".config", "chromium")] },
      { id: "edge", label: "Microsoft Edge", dirs: [path.join(home, ".config", "microsoft-edge")] },
      { id: "brave", label: "Brave", dirs: [path.join(home, ".config", "BraveSoftware", "Brave-Browser")] },
      { id: "opera", label: "Opera", dirs: [path.join(home, ".config", "opera")] },
      { id: "vivaldi", label: "Vivaldi", dirs: [path.join(home, ".config", "vivaldi")] },
    );
  } else if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    const roaming = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    candidates.push(
      { id: "chrome", label: "Google Chrome", dirs: [path.join(local, "Google", "Chrome", "User Data")] },
      { id: "edge", label: "Microsoft Edge", dirs: [path.join(local, "Microsoft", "Edge", "User Data")] },
      { id: "brave", label: "Brave", dirs: [path.join(local, "BraveSoftware", "Brave-Browser", "User Data")] },
      { id: "opera", label: "Opera", dirs: [path.join(roaming, "Opera Software", "Opera Stable")] },
      { id: "vivaldi", label: "Vivaldi", dirs: [path.join(local, "Vivaldi", "User Data")] },
    );
  }

  return candidates.map((entry) => {
    const existing = entry.dirs.filter((d) => existsSync(d));
    const activePortFiles = existing
      .map((d) => path.join(d, "DevToolsActivePort"))
      .filter((f) => existsSync(f));
    return {
      id: entry.id,
      label: entry.label,
      family: "chromium",
      userDataDirs: existing,
      activePortFiles,
    };
  });
}

/**
 * Detect installed browser families & available automation transports for `doctor`.
 */
export function detectInstalledBrowsers() {
  const home = homedir();
  const chromium = discoverChromiumUserDataDirs().filter((c) => c.userDataDirs.length > 0);
  const firefox = [];
  const safari = [];

  if (process.platform === "darwin") {
    const appSupport = path.join(home, "Library", "Application Support");
    if (existsSync("/Applications/Firefox.app") || existsSync(path.join(appSupport, "Firefox"))) {
      firefox.push({ id: "firefox", label: "Mozilla Firefox", family: "firefox" });
    }
    if (existsSync("/Applications/Zen Browser.app") || existsSync("/Applications/Zen.app") || existsSync(path.join(appSupport, "zen"))) {
      firefox.push({ id: "zen", label: "Zen Browser", family: "firefox" });
    }
    if (existsSync("/Applications/Floorp.app") || existsSync(path.join(appSupport, "Floorp"))) {
      firefox.push({ id: "floorp", label: "Floorp", family: "firefox" });
    }
    if (existsSync("/usr/bin/safaridriver")) {
      safari.push({ id: "safari", label: "Apple Safari", family: "safari", driver: "/usr/bin/safaridriver" });
    }
  } else if (process.platform === "linux") {
    if (existsSync(path.join(home, ".mozilla", "firefox"))) {
      firefox.push({ id: "firefox", label: "Mozilla Firefox", family: "firefox" });
    }
    if (existsSync(path.join(home, ".zen"))) {
      firefox.push({ id: "zen", label: "Zen Browser", family: "firefox" });
    }
  }

  return { chromium, firefox, safari };
}

/**
 * Standard driver capability block returned by `getInfo`.
 * @param {{type:string, family:string, name:string, version?:string, batch?:boolean, isolatedWorld?:boolean, visibilityGuard?:boolean}} opts
 */
export function createDriverInfo({
  type,
  family,
  name,
  version = "5.0.0",
  batch = false,
  isolatedWorld = false,
  visibilityGuard = false,
}) {
  return {
    type,
    family,
    name,
    version,
    protocolVersion: 1,
    apiSupportOverrides: {
      ...(batch ? { "Bridge.executeCdpBatch": true } : {}),
      ...(isolatedWorld ? { "Bridge.isolatedWorld": true } : {}),
      ...(visibilityGuard ? { "Bridge.visibilityGuard": true } : {}),
    },
  };
}
