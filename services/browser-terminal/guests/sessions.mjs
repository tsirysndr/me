// SPDX-License-Identifier: Apache-2.0
import linuxGuests from "./linux-guests.json" with { type: "json" };
import { spawnLoginPty } from "unkernel/web";

// Match once per terminal, including prompts split across output chunks.
export function loginPrompt(os) {
  let user = { xnu: "mac", freebsd: "unkernel", netbsd: "unkernel", openbsd: "unkernel" }[os];
  const decoder = new TextDecoder();
  let tail = "";
  return (bytes) => {
    if (!user) return;
    tail = (tail + decoder.decode(bytes, { stream: true })).slice(-256);
    if (!/(?:^|[\r\n])[^\r\n]*\blogin: *$/.test(tail)) return;
    const line = user + "\r";
    user = undefined;
    return line;
  };
}

// Each tab owns one PTY connection. Closing a pending tab cancels its OPEN.
export function guestSessions(vm, os) {
  const sessions = new Map();
  const linux = Object.hasOwn(linuxGuests, os);
  async function open(id, size) {
    const state = { abort: new AbortController(), size };
    sessions.set(id, state);
    const options = {
      cols: size[0],
      rows: size[1],
      timeout: 90000,
      signal: state.abort.signal,
    };
    let pty;
    try {
      pty = linux
        ? await vm.spawn(undefined, [], { ...options, user: "user" })
        : await spawnLoginPty(vm.vsock, options);
      if (state.abort.signal.aborted) return;
      state.pty = pty;
      pty.ended.catch(() => {}); // transport failures also reach the output reader
      await pty.resize(...state.size);
      postMessage({ tab: id, opened: true });
      const reader = pty.output.getReader();
      const login = loginPrompt(os);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const line = login(value);
        if (line) await pty.write(line);
        const bytes = value.slice();
        postMessage({ tab: id, bytes }, [bytes.buffer]);
      }
      await pty.ended;
    } catch (error) {
      if (!state.abort.signal.aborted) {
        postMessage({ tab: id, error: error.message });
      }
    } finally {
      sessions.delete(id);
      await pty?.close().catch(() => {});
      postMessage({ tab: id, ended: true });
    }
  }
  function close(id) {
    const s = sessions.get(id);
    s?.abort.abort();
    s?.pty?.close().catch(() => {});
  }
  return {
    handle(data) {
      const id = data.tab, s = sessions.get(id);
      if (data.type === "open") { if (!s) void open(id, data.size); }
      else if (data.type === "close") close(id);
      else if (data.type === "input") s?.pty?.write(data.bytes).catch(() => {});
      else if (data.type === "resize" && s) {
        s.size = data.size;
        s.pty?.resize(...data.size);
      }
    },
    closeAll() {
      for (const id of sessions.keys()) close(id);
    },
  };
}
