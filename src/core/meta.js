export default {
  id: "core",
  title: "Chung",
  shortcuts: [
    { id: "lookupSelection", label: "Tra từ vùng đang chọn", default: "", hint: "Mở popup tra từ cho đoạn đang bôi đen (kể cả khi tắt “Bôi đen để tra”)." },
    { id: "lookupToggle", label: "Bật / tắt popup tra từ", default: "" },
  ],
  defaults: {
    lookupEnabled: true, // popup tra từ
    hoverKey: "shift", // shift | alt | ctrl | none (none = dừng chuột 400 ms)
    selectLookup: true, // bôi đen → tra
    selectKey: "none", // none | shift | alt | ctrl — phím phải giữ khi thả chuột sau khi bôi đen
    hiddenParts: [], // ["mazii:example", …] — phần nội dung ẩn trong popup (chip ở đầu popup)
    showFab: true, // nút nổi
    fabStyle: "bare", // bare = heo bay không nền · dark = heo trong vòng tròn tối
    fabPos: null, // { x, y } tỉ lệ 0..1 của viewport
    providerOrder: ["mazii", "translate", "ipa"], // thứ tự thẻ trong popup
    shortcuts: {}, // { "<module>:<id>": "Alt+Shift+S" | "" } — ghi đè meta.shortcuts[].default
    menu: {}, // { "<module>:<id>": "main" | "group" | "hidden" } — vị trí nút trong menu nổi (menu-layout.js)
  },
};
