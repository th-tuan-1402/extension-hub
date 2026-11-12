// Options tab of the highlight module. Export null to have no tab.
export default {
  title: "Highlight",
  async render(el, api) {
    const s = await api.getSettings();
    el.append(api.ui.card("Highlight", api.ui.row("Bật", "Module đang được xây dựng.", api.ui.switch(s.enabled, (v) => api.save({ enabled: v })))));
  },
};
