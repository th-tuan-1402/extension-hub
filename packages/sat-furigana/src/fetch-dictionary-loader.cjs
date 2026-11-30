// Replaces kuromoji's XHR loader (aliased at build time) with fetch +
// the native DecompressionStream, so the tokenizer runs in any extension context.
"use strict";

const DictionaryLoader = require("kuromoji/src/loader/DictionaryLoader");

function FetchDictionaryLoader(dicPath) {
  DictionaryLoader.apply(this, [dicPath]);
}

FetchDictionaryLoader.prototype = Object.create(DictionaryLoader.prototype);

FetchDictionaryLoader.prototype.loadArrayBuffer = function (url, callback) {
  fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    })
    .then((buf) => callback(null, buf), (err) => callback(err, null));
};

module.exports = FetchDictionaryLoader;
