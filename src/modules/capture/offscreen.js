// Offscreen page helpers for capture (the service worker can't do these itself):
//   store  — forward a call to the store module (the SW can't message its own handlers)
//   blobUrl — blob: URL for chrome.downloads (data: URLs over 2 MB fail); revoked after 5 min
import { call } from "../../core/rpc.js";
import { dataUrlToBlob } from "./export.js";

export default {
  handlers: {
    store: ({ method, payload }) => call("store", method, payload),
    blobUrl: ({ dataUrl }) => {
      const url = URL.createObjectURL(dataUrlToBlob(dataUrl));
      setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
      return url;
    },
  },
};
