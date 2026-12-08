export default {
  id: "imagelink",
  title: "Ảnh → link",
  description: "kéo thả ảnh vào chú heo → base64 hoặc upload lên nguồn bạn thêm (Catbox, ImgBB…), link tự vào clipboard",
  offscreenReasons: ["CLIPBOARD"], // copy from the offscreen page when the tab has no focus
  // hub events this module listens to when it runs as a satellite (the options page redraws the upload history)
  subscribe: ["store:changed"],
  defaults: {
    enabled: true,
    // tried in this order, the next one on failure (providers.js). Zero config = Base64 only; the user adds
    // the others (Thêm nguồn). API keys / userhash live in the secret "s:imagelink" as `src.<id>`.
    sources: [{ id: "dataurl", type: "dataurl" }],
    copyAs: "url", // url | markdown | html
    stripExif: true, // JPEG re-encoded before upload: GPS / camera data dropped
    historySize: 50,
  },
};
