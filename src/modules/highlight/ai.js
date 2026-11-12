// AI summary through any OpenAI-compatible chat-completions endpoint (pure helpers).
// Settings: aiBaseUrl, aiPath, aiModel, aiHeaders (JSON), aiLanguage, aiPrompt, aiMaxChars.

export const DEFAULT_PROMPT =
  "Bạn là trợ lý đọc. Tóm tắt ngắn gọn, chính xác, không bịa thêm. Trả lời bằng {lang}. " +
  "Dạng: 1 câu ý chính, rồi 3–7 gạch đầu dòng các ý quan trọng.";

export function endpointOf(s) {
  const base = String(s.aiBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const path = String(s.aiPath ?? "/chat/completions");
  return /^https?:\/\//i.test(path) ? path : base + (path.startsWith("/") ? path : `/${path}`);
}

export function headersOf(s, key) {
  const out = { "content-type": "application/json" };
  if (key) out.authorization = `Bearer ${key}`;
  if (s.aiHeaders) {
    try {
      const extra = JSON.parse(s.aiHeaders);
      if (extra && typeof extra === "object") for (const [k, v] of Object.entries(extra)) out[k.toLowerCase()] = String(v);
    } catch {
      // invalid JSON → ignored (the options tab validates on save)
    }
  }
  return out;
}

/** p = { kind: "page" | "highlights", title, url, text, highlights: [{ text, note }] } */
export function buildMessages(p, s) {
  const max = Number(s.aiMaxChars) || 24000;
  const system = (s.aiPrompt?.trim() || DEFAULT_PROMPT).replaceAll("{lang}", s.aiLanguage || "Tiếng Việt");
  let content;
  if (p.kind === "highlights") {
    const list = (p.highlights ?? [])
      .map((h, i) => `${i + 1}. ${String(h.text ?? "").trim()}${h.note ? `\n   (ghi chú: ${String(h.note).trim()})` : ""}`)
      .join("\n");
    content = `Tóm tắt các đoạn tôi đã highlight trong trang "${p.title ?? ""}" (${p.url ?? ""}):\n\n${list.slice(0, max)}`;
  } else {
    content = `Tóm tắt trang "${p.title ?? ""}" (${p.url ?? ""}):\n\n${String(p.text ?? "").slice(0, max)}`;
  }
  return [
    { role: "system", content: system },
    { role: "user", content },
  ];
}

/** Text of a chat-completions response body (also accepts a few common variants). */
export function parseReply(body) {
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    throw new Error("Phản hồi không phải JSON");
  }
  const c = j?.choices?.[0];
  const text = c?.message?.content ?? c?.text ?? j?.message?.content ?? j?.output_text;
  if (typeof text === "string" && text.trim()) return text.trim();
  if (Array.isArray(text)) return text.map((t) => t?.text ?? "").join("").trim();
  throw new Error(j?.error?.message ?? "Phản hồi trống");
}
