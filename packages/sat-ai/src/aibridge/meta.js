export default {
  id: "aibridge",
  title: "Cầu nối AI",
  description:
    "theo dõi khung chat AI đang mở (Gemini: trang gemini.google.com và Gemini in Chrome) và nối với một bridge chạy trên máy, để trợ lý bên ngoài (ví dụ Claude Code) gửi câu hỏi và đọc câu trả lời.",
  defaults: {
    enabled: true,
    // Local bridge (packages/sat-ai/src/aibridge/bridge/server.mjs). Whether THIS device connects is a local
    // switch (secret `connect`), never synced: chat text must not start flowing on another machine.
    bridgeUrl: "ws://127.0.0.1:8765/ext",
    sendText: true, // false = only counters / busy state leave the page, never the chat text
    maxChars: 20000, // cap for one answer sent to the bridge
    settleMs: 3000, // the page must be quiet this long before an answer counts as finished
    reactions: true, // the pig thinks (pose + speech bubble) while an ask from the bridge runs
    reactDoneMs: 4000, // how long the "done" bubble stays
    reactErrorMs: 6000, // … the "error" bubble
    reactCapMs: 300000, // upper bound for sent / working (a lost "done" must not leave the pig thinking)
    hosts: { gemini: ["gemini.google.com"] }, // pages watched per provider (hostname or host:port)
  },
};
