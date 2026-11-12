// Exporters (pure): Markdown, JSON (re-importable backup), HTML, CSV.
// Input: groups = [{ page, items }] — page = highlight.pages record (or a stub { key, url, title }),
// items = highlight.items records of that page.

export const FORMATS = {
  markdown: { label: "Markdown", ext: "md", mime: "text/markdown" },
  json: { label: "JSON (sao lưu)", ext: "json", mime: "application/json" },
  html: { label: "HTML", ext: "html", mime: "text/html" },
  csv: { label: "CSV", ext: "csv", mime: "text/csv" },
};

const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");

/** Highlights in reading order: top frame first, then by position. */
export function sortItems(items) {
  return [...items].sort((a, b) => (a.frame || "").localeCompare(b.frame || "") || (a.start ?? 0) - (b.start ?? 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

function itemText(it) {
  if (it.kind === "image") return it.image?.alt ? `[Ảnh: ${it.image.alt}]` : "[Ảnh]";
  return it.text ?? "";
}

export function toMarkdown(groups, { notes = true } = {}) {
  const out = [];
  for (const { page, items } of groups) {
    const title = page.title || page.url || page.key;
    out.push(`## [${title.replace(/[[\]]/g, "\\$&")}](${page.url || page.key})`);
    const meta = [day(page.createdAt), `${items.length} highlight`, page.bookmarked ? "★ đã lưu" : ""].filter(Boolean).join(" · ");
    out.push(`_${meta}_`);
    if (page.tags?.length) out.push(`Tags: ${page.tags.map((t) => `#${t}`).join(" ")}`);
    if (notes && page.note) out.push("", `**Ghi chú trang:** ${page.note.trim()}`);
    if (page.summary?.text) out.push("", "**Tóm tắt AI:**", "", page.summary.text.trim());
    out.push("");
    for (const it of sortItems(items)) {
      if (it.kind === "image") out.push(`![${it.image?.alt ?? ""}](${it.image?.src ?? ""})`);
      else out.push(...itemText(it).trim().split(/\r?\n/).map((l) => `> ${l}`));
      if (it.tags?.length) out.push(`> — ${it.tags.map((t) => `#${t}`).join(" ")}`);
      if (notes && it.note) out.push("", `Ghi chú: ${it.note.trim()}`);
      out.push("");
    }
    out.push("---", "");
  }
  return out.join("\n");
}

export function toJson(groups) {
  return JSON.stringify(
    {
      format: "lens-hub-highlight",
      version: 1,
      exportedAt: new Date().toISOString(),
      pages: groups.map((g) => g.page).filter((p) => p.collection),
      items: groups.flatMap((g) => g.items),
    },
    null,
    2,
  );
}

/** Records from a JSON export (ours) → store.merge input. Throws on unknown formats. */
export function fromJson(text) {
  const data = JSON.parse(text);
  if (data?.format !== "lens-hub-highlight") throw new Error("Không phải file JSON highlight của Lens Hub");
  const ok = (r, c) => r && typeof r.id === "string" && r.collection === c && typeof r.updatedAt === "number";
  return [...(data.pages ?? []).filter((r) => ok(r, "highlight.pages")), ...(data.items ?? []).filter((r) => ok(r, "highlight.items"))];
}

export const escapeHtml = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const safeUrl = (u) => (/^(https?|file|ftp):/i.test(u ?? "") ? u : "#");
const safeColor = (c) => (/^#[0-9a-f]{3,8}$/i.test(c ?? "") ? c : "#ffe066");

export function toHtml(groups, { notes = true, title = "Highlight — Lens Hub" } = {}) {
  const body = groups
    .map(({ page, items }) => {
      const head = `<h2><a href="${escapeHtml(safeUrl(page.url || page.key))}">${escapeHtml(page.title || page.url || page.key)}</a></h2>
<p class="meta">${escapeHtml([day(page.createdAt), `${items.length} highlight`, ...(page.tags ?? []).map((t) => "#" + t)].filter(Boolean).join(" · "))}</p>`;
      const pnote = notes && page.note ? `<p class="pnote"><b>Ghi chú trang:</b> ${escapeHtml(page.note)}</p>` : "";
      const sum = page.summary?.text ? `<div class="sum"><b>Tóm tắt AI</b><p>${escapeHtml(page.summary.text)}</p></div>` : "";
      const list = sortItems(items)
        .map((it) => {
          const quote =
            it.kind === "image"
              ? `<img src="${escapeHtml(safeUrl(it.image?.src))}" alt="${escapeHtml(it.image?.alt ?? "")}">`
              : `<mark style="background:${safeColor(it.color)}">${escapeHtml(it.text)}</mark>`;
          const note = notes && it.note ? `<p class="note">${escapeHtml(it.note)}</p>` : "";
          return `<blockquote>${quote}${note}</blockquote>`;
        })
        .join("\n");
      return `<section>${head}${pnote}${sum}${list}</section>`;
    })
    .join("\n<hr>\n");
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:24px auto;padding:0 16px;color:#1f1f1f}
.meta{color:#666;font-size:13px}blockquote{margin:12px 0;padding:0 0 0 12px;border-left:3px solid #ddd}
mark{color:#1a1a1a;padding:0 2px;border-radius:2px;white-space:pre-wrap}.note{color:#444;font-size:14px;margin:4px 0}
.pnote,.sum{background:#f6f5f2;padding:8px 12px;border-radius:8px}img{max-width:100%}</style></head>
<body><h1>${escapeHtml(title)}</h1>
${body}
</body></html>`;
}

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s;
};

export function toCsv(groups) {
  const rows = [["page_title", "url", "text", "note", "color", "tags", "page_tags", "created"]];
  for (const { page, items } of groups) {
    for (const it of sortItems(items)) {
      rows.push([page.title, page.url || page.key, itemText(it), it.note, it.color, (it.tags ?? []).join(" "), (page.tags ?? []).join(" "), new Date(it.createdAt ?? 0).toISOString()]);
    }
  }
  return "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export function exportAs(format, groups, opts) {
  switch (format) {
    case "json":
      return toJson(groups);
    case "html":
      return toHtml(groups, opts);
    case "csv":
      return toCsv(groups);
    default:
      return toMarkdown(groups, opts);
  }
}

/** Group item records by page key, joining page records (stub when the page has none). */
export function groupByPage(items, pages) {
  const byKey = new Map(pages.map((p) => [p.key ?? p.id, p]));
  const groups = new Map();
  for (const it of items) {
    if (!groups.has(it.key)) groups.set(it.key, { page: byKey.get(it.key) ?? { key: it.key, url: it.url, title: it.title, createdAt: it.createdAt }, items: [] });
    groups.get(it.key).items.push(it);
  }
  for (const p of pages) if (!groups.has(p.key ?? p.id)) groups.set(p.key ?? p.id, { page: p, items: [] });
  return [...groups.values()];
}
