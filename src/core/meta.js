export default {
  id: "core",
  title: "Chung",
  defaults: {
    lookupEnabled: true, // popup tra từ
    hoverKey: "shift", // shift | alt | ctrl | none (none = dừng chuột 400 ms)
    selectLookup: true, // bôi đen → tra
    showFab: true, // nút nổi
    fabPos: null, // { x, y } tỉ lệ 0..1 của viewport
    providerOrder: ["mazii", "translate", "ipa"], // thứ tự thẻ trong popup
    shortcuts: {}, // { "<module>:<id>": "Alt+Shift+S" | "" } — ghi đè meta.shortcuts[].default
  },
};
