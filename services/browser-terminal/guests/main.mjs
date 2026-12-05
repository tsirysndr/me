// SPDX-License-Identifier: Apache-2.0
import { consoleTabs } from "./tabs.mjs";
import { WTerm } from "@wterm/dom";
const form = document.querySelector("form"),
  select = form.elements.os;
const message = document.querySelector("output"),
  host = document.querySelector("#boot-console");
let worker, size = [80, 24];
const term = new WTerm(host, {
  onData: (s) => send(new TextEncoder().encode(s)),
  onBinary: send,
  onResize: (cols, rows) => {
    size = [cols, rows];
    worker?.postMessage({ type: "resize", size });
  },
});
function send(bytes) {
  worker?.postMessage({ type: "input", bytes });
}
const tabs = consoleTabs(term, (msg) => worker?.postMessage(msg));
await term.init();
term.fit();
const guide = document.querySelector("#boot-guide");
select.onchange = () => {
  const name = select.selectedOptions[0].textContent +
    (["alpine", "debian"].includes(select.value) ? " Linux" : "");
  message.value = select.value === "zircon"
    ? "Debian on Zircon · changes last until shutdown."
    : "Changes are saved in this browser.";
  guide.querySelector("h1").textContent = name;
  for (
    const use of document.querySelectorAll(".header-mark use, #boot-guide use")
  ) {
    use.setAttribute("href", document.getElementById("mark-" + select.value) ? "#mark-" + select.value : "#mark-console");
  }
  document.querySelector(".header-mark").setAttribute("aria-label", name);
};
const initial = new URLSearchParams(location.search).get("os");
if ([...select.options].some((o) => o.value === initial)) {
  select.value = initial;
}
select.onchange();
form.onsubmit = (event) => {
  event.preventDefault();
  if (worker) return;
  if (
    !WebAssembly.Suspending || !navigator.storage?.getDirectory ||
    !navigator.locks
  ) {
    message.value =
      "Requires WebAssembly JSPI and OPFS in a secure browser context.";
    return;
  }
  const os = select.value;
  worker = new Worker("./worker.js?v=" + __GUEST_VERSION__, { type: "module" });
  worker.onmessage = ({ data }) => {
    if (data.sessionsReady !== undefined) tabs.ready(data.sessionsReady);
    if (data.tab) {
      tabs.receive(data);
      return;
    }
    if (data.bytes) {
      term.write(data.bytes);
      if (message.value.startsWith("Booting")) message.value = os;
    }
    if (data.text) message.value = data.text;
  };
  worker.onerror = (e) => {
    message.value = e.message;
  };
  guide.hidden = true;
  document.querySelector("#terminal").classList.remove("awaiting-boot");
  form.hidden = true;
  document.querySelector("#switch").hidden = false;
  message.value = "Loading " + os;
  term.focus();
  worker.postMessage({ type: "boot", os, size });
};
document.querySelector("#switch").onclick = () => {
  if (
    confirm(
      "Leave this guest? Shut down or run sync in the guest first to save buffered writes.",
    )
  ) location.reload();
};
