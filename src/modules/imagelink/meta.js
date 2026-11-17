export default {
  id: "imagelink",
  title: "Ảnh → link",
  description: "kéo thả ảnh vào chú heo → upload (Catbox, ImgBB) hoặc base64, link tự vào clipboard",
  offscreenReasons: ["CLIPBOARD"], // copy from the offscreen page when the tab has no focus
  defaults: {
    enabled: true,
    order: ["catbox", "imgbb", "dataurl"], // tried in this order, next on failure (providers.js)
    off: [], // providers switched off
    copyAs: "url", // url | markdown | html
    stripExif: true, // JPEG re-encoded before upload: GPS / camera data dropped
    catboxMode: "catbox", // catbox (permanent) | litterbox (deleted after litterTime)
    litterTime: "72h", // 1h | 12h | 24h | 72h
    imgbbExpire: 0, // seconds until ImgBB deletes the image, 0 = never
    dataMaxKB: 300, // base64: bigger images are converted to WebP when that is smaller
    catboxUrl: "https://catbox.moe/user/api.php",
    litterboxUrl: "https://litterbox.catbox.moe/resources/internals/api.php",
    imgbbUrl: "https://api.imgbb.com/1/upload",
    historySize: 50,
  },
};
