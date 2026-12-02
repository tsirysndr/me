// SPDX-License-Identifier: Apache-2.0
import { WTerm } from "@wterm/dom";

export function consoleTabs(consoleTerm, send) {
  const strip = document.querySelector("#sessions"),
    buttons = document.querySelector("#session-list"),
    add = document.querySelector("#new-session"),
    terminal = document.querySelector("#terminal");
  const tabs = new Map(), primary = document.querySelector("#primary-tab");
  tabs.set(0, {
    pane: document.querySelector("#boot-console"),
    term: consoleTerm,
    button: primary,
  });
  let active = 0, next = 1, enabled = false;
  function select(id) {
    if (!tabs.has(id)) return;
    active = id;
    for (const [n, t] of tabs) {
      t.pane.hidden = n !== id;
      t.button.setAttribute("aria-pressed", String(n === id));
      t.term.setRenderingPaused(n !== id);
    }
    const t = tabs.get(id);
    requestAnimationFrame(() => {
      if (active === id) {
        t.term.fit();
        t.term.focus();
      }
    });
  }
  function remove(id) {
    const t = tabs.get(id);
    if (!id || !t) return;
    tabs.delete(id);
    send({ type: "close", tab: id });
    t.term.destroy();
    t.pane.remove();
    t.group.remove();
    if (active === id) select([...tabs.keys()].at(-1));
  }
  async function create() {
    if (!enabled) return;
    const id = next++;
    const pane = document.createElement("div");
    pane.className = "session-pane";
    terminal.append(pane);
    const group = document.createElement("span"),
      button = document.createElement("button"),
      close = document.createElement("button");
    group.className = "session-tab";
    button.textContent = "Shell " + id;
    close.textContent = "×";
    close.setAttribute("aria-label", "Close shell " + id);
    group.append(button, close);
    buttons.append(group);
    const input = (bytes) => {
      if (t.opened) send({ type: "input", tab: id, bytes });
    };
    const term = new WTerm(pane, {
      scrollbackLines: 2000,
      onData: (s) => input(new TextEncoder().encode(s)),
      onBinary: input,
      onResize: (cols, rows) => {
        if (t.started) send({ type: "resize", tab: id, size: [cols, rows] });
      },
    });
    const t = { term, pane, button, group, opened: false, started: false };
    tabs.set(id, t);
    button.onclick = () => select(id);
    close.onclick = () => remove(id);
    try {
      await term.init();
      if (!tabs.has(id)) return;
      select(id);
      term.fit();
      term.write("Opening shell…\r\n");
      t.started = true;
      send({ type: "open", tab: id, size: [term.cols || 80, term.rows || 24] });
    } catch (error) {
      remove(id);
      document.querySelector("output").value = error.message;
    }
  }
  primary.onclick = () => select(0);
  add.onclick = create;
  return {
    ready(value) {
      enabled = value;
      strip.hidden = false;
      add.disabled = !enabled;
    },
    receive(data) {
      const t = tabs.get(data.tab);
      if (!t) return;
      if (data.opened) {
        t.opened = true;
        t.term.write("\x1b[2J\x1b[H");
      }
      if (data.bytes) t.term.write(data.bytes);
      if (data.error) {
        t.failed = true;
        t.term.write("\r\n" + data.error + "\r\n");
      }
      if (data.ended) {
        t.opened = false;
        if (!t.failed) remove(data.tab);
      }
    },
  };
}
