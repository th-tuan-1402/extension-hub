// Minimal `path` for kuromoji's DictionaryLoader: join URL segments without
// collapsing the `//` of `chrome-extension://`.
"use strict";

module.exports = {
  join: (...parts) => parts.map((p, i) => (i ? p.replace(/^\/+/, "") : p.replace(/\/+$/, ""))).join("/"),
};
