// Tab "Cầu nối AI": the device-local switch, the bridge address, link status and the chat sessions seen.
import META from "./meta.js";

const D = META.defaults;
const LINK = { off: "Đang tắt", connecting: "Đang kết nối…", open: "Đã kết nối", closed: "Chưa kết nối được" };

export default {
  title: "Cầu nối AI",
  group: "general",
  order: 25, // before "Phím tắt" and "Giới thiệu", which close the menu
  enableHint: "Theo dõi khung chat Gemini đang mở và nối với bridge chạy trên máy, để trợ lý bên ngoài gửi câu hỏi và đọc câu trả lời.",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const statusLine = h("span", { class: "hint", "data-aib": "status" });
    const list = h("div", { "data-aib": "sessions" });

    async function refresh() {
      let st;
      try {
        st = await api.call("status");
      } catch (e) {
        statusLine.textContent = `Lỗi: ${e.message}`;
        return;
      }
      statusLine.textContent = `${LINK[st.link.state] ?? st.link.state}${st.link.error ? ` — ${st.link.error}` : ""} · ${st.sessions.length} khung chat`;
      list.replaceChildren(
        ...(st.sessions.length
          ? st.sessions.map((x) =>
              h(
                "div",
                { class: "row" },
                h("div", { class: "row-text" }, h("div", { class: "label" }, `${x.kind === "glic" ? "Gemini in Chrome" : "Gemini"} · ${x.title || x.url || ""}`), h("div", { class: "hint" }, `mã ${x.sid} · ${x.queries ?? 0} câu hỏi / ${x.responses ?? 0} câu trả lời${x.busy ? " · đang trả lời" : ""}`)),
              ),
            )
          : [h("p", { class: "hint" }, "Chưa thấy khung chat nào. Mở gemini.google.com hoặc cửa sổ Gemini in Chrome (trang mở từ trước khi bật cần tải lại).")]),
      );
    }

    const urlInput = ui.text(
      s.bridgeUrl,
      async (v) => {
        s = await api.save({ bridgeUrl: v.trim() || D.bridgeUrl });
        setTimeout(refresh, 600);
      },
      { style: { width: "100%" }, "data-aib": "url" },
    );
    const connect = ui.switch((await api.getSecret()).connect === true, async (on) => {
      await api.call("setConnect", { on });
      setTimeout(refresh, 600);
    });
    connect.dataset?.aib || connect.setAttribute("data-aib", "connect");

    el.append(
      ui.card(
        "Kết nối trên máy này",
        ui.row("Nối với bridge", "Chỉ áp dụng cho máy này, không đồng bộ sang máy khác. Khi bật, trạng thái và nội dung khung chat được gửi tới bridge chạy trên chính máy này.", connect),
        ui.row("Địa chỉ bridge", "Chạy bridge: node packages/sat-ai/src/aibridge/bridge/server.mjs (trong thư mục mã nguồn Lens Hub).", null),
        urlInput,
        h("div", { class: "row" }, h("div", { class: "row-text" }, statusLine), h("div", {}, h("button", { class: "btn", type: "button", "data-aib": "check", onclick: refresh }, "Kiểm tra kết nối"))),
      ),
      ui.card(
        "Nội dung gửi đi",
        ui.row("Gửi nội dung chat", "Tắt: chỉ gửi số câu hỏi / câu trả lời và trạng thái, không gửi chữ.", ui.switch(s.sendText !== false, async (v) => (s = await api.save({ sendText: v })))),
      ),
      ui.card(
        "Chú heo",
        ui.row("Chú heo phản ứng khi trợ lý làm việc", "Khi trợ lý bên ngoài gửi câu hỏi: chú heo đưa tay gãi cằm suy nghĩ, bong bóng trên đầu báo đã gửi, đang trả lời, xong hoặc lỗi. Chat bạn tự gõ không có phản ứng.", ui.switch(s.reactions !== false, async (v) => (s = await api.save({ reactions: v })))),
      ),
      h("div", { class: "card" }, h("h2", {}, "Khung chat đang theo dõi"), list),
    );
    await refresh();
  },
};
