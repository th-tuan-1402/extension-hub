// Options tab of the annotate module. Export null to have no tab.
export default {
  title: "Chú thích",
  async render(el, api) {
    const s = await api.getSettings();
    el.append(api.ui.card("Chú thích", api.ui.row("Bật", "Module đang được xây dựng.", api.ui.switch(s.enabled, (v) => api.save({ enabled: v })))));
  },
};
