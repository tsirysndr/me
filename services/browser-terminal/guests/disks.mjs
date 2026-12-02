// SPDX-License-Identifier: Apache-2.0
export async function digest(bytes) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}

const imageCache = globalThis.caches?.open("portfolio-guest-blobs-v1").catch(
  () => null,
);
async function verified(response, hash, compile) {
  const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
  const [bytes, wasm] = compile ? stream.tee() : [stream, null];
  const [data, module] = await Promise.all([
    new Response(bytes).arrayBuffer(),
    wasm &&
    WebAssembly.compileStreaming(
      new Response(wasm, { headers: { "Content-Type": "application/wasm" } }),
    ),
  ]);
  if (await digest(data) !== hash) throw new Error("Image checksum mismatch");
  return module || new Uint8Array(data);
}

export async function blob(hash, compile = false) {
  const url = new URL("blocks/" + hash + ".gz", self.location.href);
  const cache = await imageCache;
  const saved = await cache?.match(url).catch(() => null);
  if (saved) {
    try {
      return await verified(saved, hash, compile);
    } catch { /* Retry a damaged cache entry from the immutable origin. */ }
  }
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Cannot load image block: HTTP " + response.status);
  }
  const copy = cache ? response.clone() : null;
  const data = await verified(response, hash, compile);
  if (copy) await cache.put(url, copy).catch(() => {});
  return data;
}

export function compileKernel(manifest) {
  if (!manifest.kernelParts) return blob(manifest.kernel, true);
  let i = 0;
  const pending = [];
  const stream = new ReadableStream({
    async pull(controller) {
      while (i < manifest.kernelParts.length && pending.length < 4) {
        pending.push(
          blob(manifest.kernelParts[i++]).catch((error) => ({ error })),
        );
      }
      if (!pending.length) return controller.close();
      const bytes = await pending.shift();
      if (bytes.error) throw bytes.error;
      controller.enqueue(bytes);
    },
  });
  return WebAssembly.compileStreaming(
    new Response(stream, { headers: { "Content-Type": "application/wasm" } }),
  );
}

export function packedBase(manifest) {
  const recent = new Map(), hot = new Map();
  async function block(index) {
    const id = manifest.blocks[index];
    if (!id) return null;
    if (!recent.has(id)) {
      if (recent.size >= 32) recent.delete(recent.keys().next().value);
      recent.set(id, blob(id));
    }
    return recent.get(id);
  }
  return {
    size: manifest.size,
    prefetch() {
      const queue = [];
      for (const [hash, runs] of manifest.bootPacks ?? []) {
        let resolve;
        const ready = new Promise((r) => {
          resolve = r;
        });
        let offset = 0;
        for (const [first, count] of runs) {
          for (let n = 0; n < count; n++) {
            hot.set(first + n, { ready, offset });
            offset += 4096;
          }
        }
        queue.push(async () => {
          try {
            resolve(await blob(hash));
          } catch {
            resolve(null);
          }
        });
      }
      const jobs = queue.values();
      async function warm() {
        for (const job of jobs) await job();
      }
      for (let n = 0; n < 4; n++) void warm();
    },
    async range(offset, count) {
      const out = new Uint8Array(count);
      for (let pos = 0; pos < count;) {
        const addr = offset + pos, within = addr % manifest.chunk;
        const page = hot.get(Math.floor(addr / 4096));
        const warm = page && await page.ready;
        if (warm) {
          const inPage = addr % 4096,
            len = Math.min(count - pos, 4096 - inPage);
          out.set(
            warm.subarray(page.offset + inPage, page.offset + inPage + len),
            pos,
          );
          pos += len;
          continue;
        }
        const len = Math.min(count - pos, manifest.chunk - within);
        const bytes = await block(Math.floor(addr / manifest.chunk));
        if (bytes) out.set(bytes.subarray(within, within + len), pos);
        pos += len;
      }
      return out;
    },
  };
}

export function readonly(base) {
  return {
    size: base.size,
    readOnly: true,
    async read(offset, views) {
      for (const view of views) {
        view.set(await base.range(offset, view.length));
        offset += view.length;
      }
    },
    write() {
      throw new Error("Read-only disk");
    },
  };
}

// Only changed pages enter OPFS. Atomic file replacement keeps an interrupted
// first write from masking a good base page. The worker holds a Web Lock per OS.
export async function privateDisk(dir, base) {
  const page = 65536, changed = new Set();
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind === "file") changed.add(name);
  }
  let pending = Promise.resolve();
  async function range(offset, count) {
    const out = new Uint8Array(count);
    for (let pos = 0; pos < count;) {
      const addr = offset + pos, within = addr % page;
      const name = String(Math.floor(addr / page));
      const len = Math.min(count - pos, page - within);
      const file = changed.has(name) &&
        await (await dir.getFileHandle(name)).getFile();
      const bytes = file && file.size
        ? new Uint8Array(await file.slice(within, within + len).arrayBuffer())
        : await base.range(addr, len);
      if (bytes.length !== len) throw new Error("Incomplete disk page");
      out.set(bytes, pos);
      pos += len;
    }
    return out;
  }
  return {
    size: base.size,
    flags: 2,
    async read(offset, views) {
      await pending;
      await readonly({ range, size: base.size }).read(offset, views);
    },
    write(offset, views) {
      const data = new Uint8Array(views.reduce((n, v) => n + v.length, 0));
      let pos = 0;
      for (const v of views) {
        data.set(v, pos);
        pos += v.length;
      }
      const job = pending.then(async () => {
        for (let pos = 0; pos < data.length;) {
          const addr = offset + pos,
            within = addr % page,
            start = addr - within;
          const len = Math.min(data.length - pos, page - within);
          const name = String(start / page);
          const bytes = await range(start, Math.min(page, base.size - start));
          bytes.set(data.subarray(pos, pos + len), within);
          const file = await dir.getFileHandle(name, { create: true });
          const writer = await file.createWritable();
          await writer.write(bytes);
          await writer.close();
          changed.add(name);
          pos += len;
        }
      });
      pending = job;
      return job;
    },
    flush() {
      return pending;
    },
  };
}
