// Tab "Lưu trữ & đồng bộ" — placeholder until profiles / channels / export land.
export default {
  title: "Lưu trữ",
  async render(el, api) {
    const { h, ui } = api;
    const stats = await api.call("collections");
    el.append(
      ui.card(
        "Dữ liệu trên máy này",
        ...Object.entries(stats).map(([c, s]) => ui.row(c, `${s.total - s.deleted} mục (${s.deleted} đã xoá chờ đồng bộ)`, h("span"))),
        Object.keys(stats).length ? null : h("p", { class: "hint" }, "Chưa có dữ liệu."),
      ),
    );
  },
};
