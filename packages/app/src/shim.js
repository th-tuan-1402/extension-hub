// First script of every document of the app except the shell (the build adds it to each page): takes this
// document's `chrome` from the host in the shell (host.js / shell.js), so the hub's code runs unchanged.
(() => {
  const root = new URL(".", document.currentScript.src).href;
  let host = null;
  try {
    host = window.top !== window ? window.top.__lensHubApp : null;
  } catch {
    /* framed by another origin: not ours */
  }
  if (!host) {
    // opened on its own (a reload, a deep link): the shell opens it in a tab
    location.replace(`${root}index.html#open=${encodeURIComponent(location.href.slice(root.length))}`);
    return;
  }

  const link = host.join(window);
  // Chromium has its own `window.chrome` (writable, not configurable); WebKit has none
  window.chrome = link.chrome;
  if (window.chrome !== link.chrome) Object.defineProperty(window, "chrome", { value: link.chrome, configurable: true, writable: true });
  // The app build compiles `location.href` & co. of the hub's code to `__lhLocation.…` and `window.top` to `__lhTop`
  // (scripts/build.mjs --app): a reader page sets the address of the page it shows (reader.js), every other
  // document keeps its own; the top frame of a tab is its page, not the app's shell.
  window.__lhLocation = window.location;
  window.__lhTop = link.tabTop ?? window.top;
  window.__lhApp = link;
  addEventListener("pagehide", () => link.dispose());

  // A page saves a file with <a download> (a click, or a.click() on a link that is not in the page): a WebView does
  // nothing with that, so the shell takes the file (shell.js › save). Read at once: pages revoke blob: URLs right after.
  const pageFetch = window.fetch.bind(window);
  const saveLink = (a) => link.save(pageFetch(a.href).then((r) => r.blob()), a.download || a.href.split(/[/?#]/).filter(Boolean).pop());
  const linkClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute("download") && this.href) saveLink(this);
    else linkClick.call(this);
  };

  // Extension contexts may fetch any site. On a device the shell's fetch goes through native HTTP (no CORS); a
  // reader page keeps the page rules, like a content script.
  if (link.native && link.kind !== "content") {
    const own = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      let url;
      try {
        url = new URL(input instanceof Request ? input.url : String(input), document.baseURI);
      } catch {
        return own(input, init);
      }
      if (!/^https?:$/.test(url.protocol) || url.href.startsWith(root)) return own(input, init);
      if (!(input instanceof Request)) return window.top.fetch(url.href, init);
      const body = /^(GET|HEAD)$/i.test(input.method) ? undefined : await input.clone().arrayBuffer();
      return window.top.fetch(url.href, { method: input.method, headers: Object.fromEntries(input.headers), body, ...init });
    };
  }

  // Links: a web address opens in the reader (same tab from a reader page, a new tab from an app page); the app has
  // no other windows.
  const real = () => String(window.__lhLocation.href).split("#")[0];
  addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button) return;
    const a = e.composedPath().find((n) => n?.tagName === "A" && n.href);
    if (!a) return;
    if (a.hasAttribute("download")) {
      e.preventDefault();
      return void saveLink(a);
    }
    let url;
    try {
      url = new URL(a.href, document.baseURI);
    } catch {
      return;
    }
    if (url.protocol === "blob:" || url.protocol === "data:") return;
    const inApp = url.href.startsWith(root);
    if (link.kind === "content") {
      e.preventDefault();
      if (url.hash && url.href.split("#")[0] === real()) {
        let id = url.hash.slice(1);
        try {
          id = decodeURIComponent(id);
        } catch {
          /* keep the raw fragment */
        }
        (document.getElementById(id) ?? document.getElementsByName(id)[0])?.scrollIntoView();
      } else link.open(url.href, { sameTab: true });
    } else if (!inApp) {
      e.preventDefault();
      link.open(url.href);
    } else if (a.target === "_blank") {
      e.preventDefault();
      link.open(url.href);
    }
  });
  window.open = (url) => {
    if (url) link.open(new URL(url, document.baseURI).href);
    return null;
  };
})();
