// SPDX-License-Identifier: Apache-2.0
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
const here = fileURLToPath(new URL(".", import.meta.url)),
  out = resolve(here, "../../../static/terminal/guests");
await mkdir(out, { recursive: true });
const versionHash = createHash("sha256");
for (
  const path of [
    "index.html",
    "linux-guests.json",
    "guests.css",
    "guest-marks.svg",
    "main.mjs",
    "worker.mjs",
    "../icmp-network.mjs",
    "../../terminal-relay/icmp-policy.mjs",
    "sessions.mjs",
    "tabs.mjs",
    "disks.mjs",
    "build.mjs",
    "boot-profile.json",
    "pack.py",
  ]
) {
  versionHash.update(await readFile(resolve(here, path)));
}
const version = versionHash.digest("hex").slice(0, 16);
await build({
  define: { __GUEST_VERSION__: JSON.stringify(version) },
  absWorkingDir: here,
  entryPoints: ["main.mjs", "worker.mjs"],
  outdir: out,
  alias: {
    "unkernel/web": resolve(
      process.env.UNKERNEL_SOURCE || resolve(here, "../../../../unkernel"),
      "js/web.ts",
    ),
  },
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  external: ["*.wasm"],
});
await copyFile(resolve(here, "guests.css"), resolve(out, "guests.css"));
const linuxGuests = JSON.parse(await readFile(resolve(here, "linux-guests.json"), "utf8"));
const html = (await readFile(resolve(here, "index.html"), "utf8"))
  .replace("<!-- linux-options -->", Object.entries(linuxGuests).map(([id, name]) =>
    `<option value="${id}">${name}</option>`
  ).join(""))
  .replace(
    "<!-- guest-marks -->",
    await readFile(resolve(here, "guest-marks.svg"), "utf8"),
  )
  .replace("./main.js", "./main.js?v=" + version).replace(
    "./guests.css",
    "./guests.css?v=" + version,
  );
await writeFile(resolve(out, "index.html"), html);
