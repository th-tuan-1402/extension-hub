// Service-worker side of the highlight module. Network calls belong here (no page CORS/CSP).
let hub = null;

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    // async lookup(query, sender) { … }
  },
};
