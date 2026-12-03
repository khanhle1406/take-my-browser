import { spawnSync } from "node:child_process";

/**
 * Shared availability checker for external CLI/npm binaries without triggering slow remote fetches.
 * @param {string} bin
 * @param {string[]} [versionArgs]
 * @returns {{available:boolean, detail?:string}}
 */
export function probeBinary(bin, versionArgs = ["--version"]) {
  const which = spawnSync("which", [bin], { encoding: "utf8", timeout: 2_000 });
  if (which.status !== 0 || !which.stdout.trim()) {
    return { available: false, detail: `${bin} not found in PATH` };
  }
  const resolved = which.stdout.trim().split("\n")[0];
  const ver = spawnSync(resolved, versionArgs, { encoding: "utf8", timeout: 2_500 });
  const text = (ver.stdout || ver.stderr || "").trim().split("\n")[0];
  return { available: true, detail: text || resolved };
}
