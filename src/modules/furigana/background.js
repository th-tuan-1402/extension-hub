// Per-tab on/off state + routing to the offscreen tokenizer.
let hub = null;

const key = (tabId) => `furigana:tab:${tabId}`;

async function isOn(tabId) {
  const k = key(tabId);
  const r = await chrome.storage.session.get(k);
  return k in r ? r[k] : (await hub.getSettings()).autoStart;
}

async function setOn(tabId, on) {
  await chrome.storage.session.set({ [key(tabId)]: on });
  await hub.sendTab(tabId, "set", { on }).catch(() => {});
  if (on) await hub.injectContent(tabId); // frames without the content script yet
  return on;
}

async function toggle(tabId) {
  return setOn(tabId, !(await isOn(tabId)));
}

export default {
  init(h) {
    hub = h;
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "loading") chrome.storage.session.remove(key(tabId));
    });
    chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(key(tabId)));
    chrome.commands.onCommand.addListener(async (command, tab) => {
      if (command === "toggle-furigana" && tab?.id != null) await toggle(tab.id);
    });
  },
  handlers: {
    tokenize: (payload) => hub.offscreen("tokenize", payload),
    wordAt: (payload) => hub.offscreen("wordAt", payload),
    tokens: (payload) => hub.offscreen("tokens", payload),
    state: (_p, sender) => (sender.tab ? isOn(sender.tab.id) : false),
    setOn: ({ on }, sender) => setOn(sender.tab.id, on),
    toggle: (_p, sender) => toggle(sender.tab.id),
  },
};
