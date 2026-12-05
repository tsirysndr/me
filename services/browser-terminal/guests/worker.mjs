// SPDX-License-Identifier: Apache-2.0
import linuxGuests from "./linux-guests.json" with { type: "json" };
import {
  bundledBoot,
  createKernel,
  NetStack,
  openDataDisk,
  wispBackend,
} from "unkernel/web";
import { compileKernel, packedBase, privateDisk, readonly } from "./disks.mjs";

import { enableIcmpEcho } from "../icmp-network.mjs";
import { guestSessions, loginPrompt } from "./sessions.mjs";
let sessions;
let vm, input = [], size;
const status = (text) => postMessage({ text });
async function boot({ os }) {
  const linux = Object.hasOwn(linuxGuests, os);
  const zircon = os === "zircon";
  const xnu = os === "xnu";
  const res = await fetch(
    new URL(os + ".json?v=" + __GUEST_VERSION__, location.href),
    {
      cache: "no-cache",
    },
  );
  if (!res.ok) throw new Error("Guest image unavailable");
  const m = await res.json();
  const base = packedBase(m);
  if (new URL(location.href).searchParams.has("trace-boot")) {
    const seen = new Set(), read = base.range.bind(base);
    base.range = (off, len) => {
      const pages = [];
      for (
        let i = Math.floor(off / 4096);
        i < Math.ceil((off + len) / 4096);
        i++
      ) {
        if (!seen.has(i)) pages.push(i);
        seen.add(i);
      }
      if (pages.length) postMessage({ hot: pages });
      return read(off, len);
    };
  }
  base.prefetch();
  const kernel = await compileKernel(m);
  const disks = [];
  if (linux) {
    disks.push(await openDataDisk({
      backend: "opfs",
      name: "portfolio-" + os,
      template: bundledBoot(kernel).datadisk,
    }));
  } else if (!zircon) {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("portfolio-guests", { create: true });
    disks.push(await privateDisk(
      await dir.getDirectoryHandle(os + "-" + m.identity, { create: true }),
      base,
    ));
  }
  if (xnu && m.kexts) disks.push(readonly(packedBase(m.kexts)));
  const cmdline = linux ? "console=hvc0 rdinit=/init" : ({
    freebsd: "vfs.root.mountfrom=ufs:/dev/kwblk0",
    netbsd: "root=ld0a",
    openbsd: "",
    xnu: "fips_mode=64" +
      (m.bootUUID ? " rd=uuid boot-uuid=" + m.bootUUID : ""),
  })[os];
  const login = loginPrompt(os);
  status("Booting " + os);
  const echoUrl = new URL("/terminal/relay/", location.href);
  const relayUrl = new URL(echoUrl);
  relayUrl.protocol = echoUrl.protocol === "https:" ? "wss:" : "ws:";
  const backend = wispBackend([relayUrl.href]);
  const names = new Map();
  const lookup = backend.lookup.bind(backend);
  backend.lookup = async (name) => {
    const addresses = await lookup(name);
    for (const address of addresses) names.set(address, name);
    return addresses;
  };
  const network = enableIcmpEcho(new NetStack({ backend }), {
    url: echoUrl.href,
    hostnameForAddress: (address) => names.get(address),
  });
  vm = await createKernel({
    kernel,
    disks,
    cmdline,
    memoryMiB: zircon ? 1920 : xnu ? 2048 : os === "netbsd" ? 256 : 1024,
    ...(linux ? { distro: readonly(base) } : { initrd: zircon ? await base.range(0, base.size) : null }),
    net: network,
    consoleSize: { cols: size[0], rows: size[1] },
    onOutput(bytes) {
      const line = login(bytes);
      if (line) setTimeout(() => {
        const keys = new TextEncoder().encode(line);
        if (vm) vm.write(keys);
        else input.push(keys);
      }, 0);
      const copy = bytes.slice();
      postMessage({ bytes: copy }, [copy.buffer]);
    },
  });
  for (const bytes of input) vm.write(bytes);
  input = [];
  vm.resize(...size);
  if (!zircon) {
    sessions = guestSessions(vm, os);
    postMessage({ sessionsReady: true });
  }
  const result = await vm.exited;
  sessions?.closeAll();
  sessions = undefined;
  postMessage({ sessionsReady: false });
  status("Guest stopped (" + result.kind + ")");
}
self.onmessage = ({ data }) => {
  if (data.tab) {
    sessions?.handle(data);
    return;
  }
  if (data.type === "input") {
    if (vm) vm.write(data.bytes);
    else input.push(data.bytes);
  }
  if (data.type === "resize") {
    size = data.size;
    vm?.resize(...size);
  }
  if (data.type === "boot") {
    size = data.size;
    navigator.locks.request(
      "portfolio-guest-" + data.os,
      { ifAvailable: true },
      async (lock) => {
        if (!lock) throw new Error("This guest is already open in another tab");
        await boot(data);
      },
    ).catch((e) => status(e.message));
  }
};
