#!/usr/bin/env node
/**
 * Build store-ready extension bundles:
 * - dist/chrome-webstore.zip (MV3 Chromium / Chrome Web Store package)
 * - dist/firefox-addon.xpi   (MV3 Gecko / Firefox AMO package)
 */
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mcpRoot = fileURLToPath(new URL("..", import.meta.url));
const repoRoot = path.dirname(mcpRoot);
const distDir = path.join(repoRoot, "dist");
const chromeSrc = path.join(mcpRoot, "extension");
const firefoxSrc = path.join(mcpRoot, "extension-firefox");

function createZip(sourceDir, outFile) {
  execFileSync("zip", ["-r", "-q", outFile, "."], { cwd: sourceDir });
}

export async function buildExtensions() {
  const chromeManifest = JSON.parse(await readFile(path.join(chromeSrc, "manifest.json"), "utf8"));
  const firefoxManifest = JSON.parse(await readFile(path.join(firefoxSrc, "manifest.json"), "utf8"));
  if (chromeManifest.version !== firefoxManifest.version) {
    throw new Error(`Extension manifest versions diverge: chrome=${chromeManifest.version}, firefox=${firefoxManifest.version}`);
  }

  await mkdir(distDir, { recursive: true });
  const chromeZip = path.join(distDir, "chrome-webstore.zip");
  const firefoxXpi = path.join(distDir, "firefox-addon.xpi");
  await Promise.all([
    rm(chromeZip, { force: true }),
    rm(firefoxXpi, { force: true }),
  ]);

  // Stage Chrome package without OS metadata
  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "bu-ext-pack-"));
  try {
    const chromeStage = path.join(tmpRoot, "chrome");
    await cp(chromeSrc, chromeStage, {
      recursive: true,
      filter: (src) => path.basename(src) !== ".DS_Store",
    });
    createZip(chromeStage, chromeZip);

    const firefoxStage = path.join(tmpRoot, "firefox");
    await mkdir(firefoxStage, { recursive: true });
    await cp(path.join(chromeSrc, "background.js"), path.join(firefoxStage, "background.js"));
    await cp(path.join(chromeSrc, "icons"), path.join(firefoxStage, "icons"), {
      recursive: true,
      filter: (src) => path.basename(src) !== ".DS_Store",
    });
    await cp(path.join(firefoxSrc, "manifest.json"), path.join(firefoxStage, "manifest.json"));
    createZip(firefoxStage, firefoxXpi);
  } finally {
    await rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  }

  const [chromeStat, firefoxStat] = await Promise.all([stat(chromeZip), stat(firefoxXpi)]);
  return {
    version: chromeManifest.version,
    chromeZip: { path: chromeZip, bytes: chromeStat.size },
    firefoxXpi: { path: firefoxXpi, bytes: firefoxStat.size },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(fileURLToPath(new URL(process.argv[1], "file://"))).href) {
  buildExtensions()
    .then((report) => {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
