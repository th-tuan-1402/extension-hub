// Options tab of the capture module. Export null to have no tab.
export default {
  title: "Chụp màn hình",
  async render(el, api) {
    const s = await api.getSettings();
    el.append(api.ui.card("Chụp màn hình", api.ui.row("Bật", "Module đang được xây dựng.", api.ui.switch(s.enabled, (v) => api.save({ enabled: v })))));
  },
};
