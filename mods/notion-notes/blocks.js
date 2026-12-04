// Splits a note's markdown into blocks for the read view. Pure and free of Herdr imports, so
// the self-check runs it under plain node. Blocks only describe the text: uploads always send
// the editor's text, never one rebuilt from blocks.
import { canonicalId, plainText } from "./notion.js";

const depthOf = (indent) => indent.replace(/\t/g, "  ").length >> 1;

const todoLine = (l) => {
  // Notion writes an empty to-do without the space after `[ ]`.
  const m = /^(\s*)[-*+] \[([ xX])\](?: (.*))?$/.exec(l);
  return m && { done: m[2] !== " ", label: m[3] ?? "", depth: depthOf(m[1]) };
};

// Containers whose children the read view draws; any other tag stays opaque.
const CONTAINERS = new Set(["callout", "details"]);

/**
 * The inside of a callout or toggle block as `{ icon, summary, blocks }`: `blocks` are its body
 * parsed again with `from`/`to` as line numbers of the full text, `summary` is a toggle's
 * `<summary>` line and `icon` the callout's attribute (both null if absent). Null for any other
 * block, and for one whose opening or closing tag shares a line with text, which is drawn whole.
 * `nest` is the children's smallest list depth, the container's own indentation.
 */
export function children(block) {
  if (typeof block !== "object" || !block) return null;
  if (!inners.has(block)) inners.set(block, inside(block));
  return inners.get(block);
}

// Blocks are kept until the text changes, so a container is split once, not on every render.
const inners = new WeakMap();

function inside(block) {
  const tag = block?.type === "raw" && block.tag;
  if (!CONTAINERS.has(tag)) return null;
  const lines = block.raw.split("\n");
  const open = lines.findIndex((l) => l.includes(">")), last = lines.length - 1;
  if (open < 0 || open === last || lines[open].slice(lines[open].indexOf(">") + 1).trim() || lines[open].trimEnd().endsWith("/>")) return null;
  const closed = new RegExp(`^\\s*</${tag}>\\s*$`).test(lines[last]);
  if (!closed && lines[last].includes(`</${tag}`)) return null;
  const inner = lines.slice(open + 1, closed ? last : lines.length);
  const k = inner.findIndex((l) => l.trim()), sum = /^\s*<summary>(.*)<\/summary>\s*$/.exec(inner[k] ?? "");
  const skip = sum ? k + 1 : 0, shift = block.from + open + 1 + skip;
  const blocks = parseBlocks(inner.slice(skip).join("\n")).map((b) => ({ ...b, from: b.from + shift, to: b.to + shift }));
  const depths = blocks.filter((b) => b.depth !== undefined).map((b) => b.depth);
  return {
    icon: /(?:^|\s)icon="([^"]*)"/.exec(lines.slice(0, open + 1).join(" "))?.[1] ?? null,
    summary: sum ? sum[1] : null,
    blocks,
    nest: depths.length ? Math.min(...depths) : 0,
  };
}

const walk = (blocks) => blocks.flatMap((b) => (b.type === "todo" ? [b] : walk(children(b)?.blocks ?? [])));

/** The note's to-do blocks (outside fenced code and tags other than callouts and toggles) as `{ line, done, label, depth }`. */
export function todos(text) {
  return walk(parseBlocks(text)).map((b) => ({ line: b.from, done: b.done, label: b.label, depth: b.depth }));
}

/** Flips the to-do at `line`, or returns null if that line is no longer the to-do `label`. */
export function toggleTodo(text, line, label) {
  const t = todos(text).find((x) => x.line === line);
  if (!t || t.label !== label) return null;
  const lines = text.split("\n");
  lines[line] = lines[line].replace(/\[[ xX]\]/, t.done ? "[ ]" : "[x]");
  return lines.join("\n");
}

const URL_ATTR = /(?:^|\s)url="([^"]*)"/;
const SOURCE_ATTR = /(?:^|\s)data-source-url="collection:\/\/([^"]*)"/;
const LINKS = Object.fromEntries(["page", "database"].map((n) => [n, new RegExp(`^<${n}\\s([^>]*)>((?:(?!</${n}>).)*)</${n}>$`)]));
// A page id, dashed or not, not part of a longer hex run.
const PAGE_ID = /(?<![0-9a-f])[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(?![0-9a-f])/gi;

// A line that is exactly `<name url="…" …>Title</name>`, or null. The id is the last one in
// the URL's path: a query such as `?v=<view id>` names a view, not the page.
function link(t, name) {
  const m = LINKS[name].exec(t);
  const url = m && URL_ATTR.exec(m[1])?.[1];
  if (url == null) return null;
  const hex = [...url.split(/[?#]/)[0].matchAll(PAGE_ID)].at(-1)?.[0];
  return { attrs: m[1], url, title: m[2], id: canonicalId(hex) };
}

// Elements that never have a closing tag; without this `<img>` would swallow the rest of the note.
const VOID = new Set(["hr", "img", "input", "wbr"]);

// Last line of the element opened on line `i`: open and close tags of the same name are
// counted, so a nested `<details>` does not end the outer one early. Tags inside fenced code
// are text, and an opening tag may end (or self-close) on a later line. An unclosed one runs to the end.
function tagEnd(lines, i, tag) {
  const re = new RegExp(`<(/?)${tag}(?=[\\s/>]|$)([^>]*)(>|$)`, "g");
  let depth = 0, open = false, fence = false;
  for (let end = i; end < lines.length; end++) {
    let l = lines[end];
    if (end > i && /^\s*(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (fence) continue;
    if (open) {
      const gt = l.indexOf(">");
      if (gt < 0) continue;
      open = false;
      if (l[gt - 1] === "/") depth--;
      l = l.slice(gt + 1);
    }
    for (const [, close, rest, gt] of l.matchAll(re)) {
      if (close) depth--;
      else if (!gt) { depth++; open = true; }
      else if (!rest.endsWith("/")) depth++;
    }
    if (depth <= 0 && !open) return end;
  }
  return lines.length - 1;
}

// [type, last line, data] of the block that starts at line `i`.
function block(lines, i) {
  const l = lines[i], t = l.trim();
  let m;
  if ((m = /^\s*(```|~~~)/.exec(l))) {
    let end = i + 1;
    while (end < lines.length && !lines[end].trimStart().startsWith(m[1])) end++;
    return ["code", Math.min(end, lines.length - 1), { lang: t.slice(3).trim() }];
  }
  if (t === "<empty-block/>") return ["empty", i, {}];
  if ((m = link(t, "page"))) return ["page", i, { url: m.url, title: m.title, id: m.id }];
  if ((m = link(t, "database"))) {
    return ["database", i, { url: m.url, title: m.title, id: m.id, source: canonicalId(SOURCE_ATTR.exec(m.attrs)?.[1]) }];
  }
  // A line that starts with Notion's `<br>` line break is a paragraph whose text starts on a new line.
  if ((m = /^<([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/.exec(t)) && m[1].toLowerCase() !== "br") {
    return ["raw", VOID.has(m[1]) ? i : tagEnd(lines, i, m[1]), { tag: m[1] }];
  }
  if (/^(---|\*\*\*|___)$/.test(t)) return ["divider", i, {}];
  // A markdown table spans lines, so its rows stay one block.
  if (t.startsWith("|")) {
    let end = i;
    while (end + 1 < lines.length && lines[end + 1].trim().startsWith("|")) end++;
    return ["table", end, {}];
  }
  if ((m = /^(#{1,3}) (.*)$/.exec(l))) return ["heading", i, { level: m[1].length, text: m[2] }];
  if ((m = todoLine(l))) return ["todo", i, m];
  if ((m = /^(\s*)[-*+] (.*)$/.exec(l))) return ["bullet", i, { depth: depthOf(m[1]), text: m[2] }];
  if ((m = /^(\s*)(\d+[.)]) (.*)$/.exec(l))) return ["numbered", i, { depth: depthOf(m[1]), marker: m[2], text: m[3] }];
  if (t.startsWith(">")) {
    let end = i;
    while (end + 1 < lines.length && lines[end + 1].trimStart().startsWith(">")) end++;
    const text = lines.slice(i, end + 1).map((q) => q.replace(/^\s*> ?/, "")).join("\n");
    return ["quote", end, { text }];
  }
  if (!t) return ["blank", i, {}];
  const indent = /^\s*/.exec(l)[0];
  return ["paragraph", i, { text: l.slice(indent.length), depth: depthOf(indent) }];
}

/**
 * The note as blocks `{ type, from, to, raw, ...data }`: `from`/`to` are 0-based line indexes
 * (`to` inclusive) and `raw` is those lines. Every line is in exactly one block, so joining the
 * blocks' `raw` with "\n" gives `text` back.
 */
export function parseBlocks(text) {
  if (text === "") return [];
  const lines = text.split("\n");
  const blocks = [];
  for (let i = 0; i < lines.length;) {
    const [type, to, data] = block(lines, i);
    blocks.push({ type, from: i, to, raw: lines.slice(i, to + 1).join("\n"), ...data });
    i = to + 1;
  }
  return blocks;
}

// The lines of `text` when `b`'s span still holds `b.raw`, else null: the page changed underneath.
function linesOf(text, b) {
  if (typeof text !== "string") return null;
  const lines = text.split("\n");
  const ok = Number.isInteger(b?.from) && Number.isInteger(b.to) && b.from >= 0 && b.from <= b.to && b.to < lines.length
    && lines.slice(b.from, b.to + 1).join("\n") === b.raw;
  return ok ? lines : null;
}

/** `text` with the lines of `block` replaced by `raw` (several lines; "" is one empty line, null removes them), or null if `block` is stale. */
export function replaceBlock(text, block, raw) {
  const lines = linesOf(text, block);
  if (!lines) return null;
  lines.splice(block.from, block.to - block.from + 1, ...(raw === null ? [] : [raw]));
  return lines.join("\n");
}

/**
 * `text` with `raw` added as new lines after `block`, or null if `block` is stale. An empty note
 * has no block to insert after, so the caller never gets here with `text === ""`.
 */
export function insertAfter(text, block, raw) {
  const lines = linesOf(text, block);
  if (!lines) return null;
  lines.splice(block.to + 1, 0, raw);
  return lines.join("\n");
}

/**
 * `text` with the lines of `block` moved to just before line `before` of `text` (`before` is the
 * `from` of the block it lands above, or the line count to land at the end). `text` itself when
 * `before` is within or right after `block`; null if `block` is stale, `before` is out of range, or
 * the move would join two blocks into one (two quotes or two tables left next to each other).
 */
export function moveBlock(text, block, before) {
  const lines = linesOf(text, block);
  if (!lines || !Number.isInteger(before) || before < 0 || before > lines.length) return null;
  if (before >= block.from && before <= block.to + 1) return text;
  const moved = lines.splice(block.from, block.to - block.from + 1);
  lines.splice(before > block.to ? before - moved.length : before, 0, ...moved);
  const out = parseBlocks(lines.join("\n"));
  if (out.length !== parseBlocks(text).length) return null;
  // `---` under a paragraph line reads as a setext heading, so such a divider is written `***`.
  out.forEach((b, i) => { if (b.type === "divider" && b.raw.trim() === "---" && out[i - 1]?.type === "paragraph") lines[b.from] = b.raw.replace("---", "***"); });
  return lines.join("\n");
}

/**
 * `text` with `block` and the deeper blocks right below it (its children) one level further in
 * (`step` 1) or out (-1). `text` itself when the block cannot nest (only paragraphs and list items
 * do), has no block above to go under, or is already at the left edge; null if `block` is stale.
 */
export function indentBlock(text, block, step) {
  const lines = linesOf(text, block);
  if (!lines) return null;
  const blocks = parseBlocks(text), i = blocks.findIndex((b) => b.from === block.from), b = blocks[i];
  if (b?.depth === undefined || (step > 0 ? !(blocks[i - 1]?.depth >= b.depth) : b.depth === 0)) return text;
  let end = i;
  while (blocks[end + 1]?.depth > b.depth) end++;
  for (let l = b.from; l <= blocks[end].to; l++) lines[l] = step > 0 ? `\t${lines[l]}` : lines[l].replace(/^(\t| {1,2})/, "");
  return lines.join("\n");
}

const indentOf = (l) => /^\s*/.exec(l)[0];
const PREFIX = { paragraph: "", h1: "# ", h2: "## ", h3: "### ", todo: "- [ ] ", bullet: "- ", numbered: "1. ", quote: "> " };
// Only these keep their indentation: the parser reads a heading or a quote only when unindented.
const KEEPS_INDENT = new Set(["paragraph", "todo", "bullet", "numbered"]);
// The one-line block types that can be retyped and edited in place.
const ONE_LINE = new Set(["paragraph", "heading", "todo", "bullet", "numbered", "quote"]);

/**
 * Gives a one-line block another type (`paragraph`, `h1`–`h3`, `todo`, `bullet`, `numbered` or
 * `quote`), keeping its text. A done to-do loses its `[x]` and a blank line becomes the bare
 * marker. `raw` is returned unchanged when it is not one of those one-line blocks, or when
 * `type` is unknown.
 */
export function retype(raw, type) {
  if (typeof raw !== "string" || raw.includes("\n") || !Object.hasOwn(PREFIX, type)) return raw;
  const [kind, , data] = block([raw], 0);
  if (kind === "blank") return PREFIX[type];
  if (!ONE_LINE.has(kind)) return raw;
  return (KEEPS_INDENT.has(type) ? indentOf(raw) : "") + PREFIX[type] + (data.text ?? data.label);
}

/**
 * The prefix of the block Enter creates after `block`, with its indentation: the same bullet
 * marker, an open to-do, or the next number with the same `.` or `)`. Anything else gives "".
 */
export function continuation(block) {
  const indent = indentOf(block?.raw ?? "");
  switch (block?.type) {
    case "bullet": return indent + block.raw.trimStart()[0] + " ";
    case "todo": return indent + PREFIX.todo;
    case "numbered": return indent + (parseInt(block.marker) + 1) + block.marker.slice(-1) + " ";
    default: return "";
  }
}

/**
 * How a block is edited in place: `prefix` is the markdown that stays out of the field and
 * `text` is what the field holds, so `prefix + text` is the raw line. A blank or empty block has
 * an empty prefix (typing replaces the whole line). Null for anything that spans lines (a
 * multi-line quote, code, tables), raw tags, dividers, pages and databases.
 */
export function editParts(block) {
  const type = block?.type;
  if (type === "blank" || type === "empty") return { prefix: "", text: "" };
  if (!ONE_LINE.has(type) || block.to !== block.from) return null;
  const text = type === "todo" ? block.label : block.text;
  const prefix = block.raw.slice(0, block.raw.length - text.length);
  return { prefix: type === "todo" && !prefix.endsWith(" ") ? `${prefix} ` : prefix, text };
}

const BR = /<br\s*\/?>/gi;

/** A block's text with Notion's `<br>` line breaks as newlines, as the edit field holds it. */
export const fromBreaks = (text) => text.replace(BR, "\n");

/** The edit field's text as one markdown line again: each newline becomes Notion's `<br>`. */
export const toBreaks = (value) => value.replace(/\r?\n/g, "<br>");

// Markup a TextView draws nothing for: a link's brackets and target, HTML tags, emphasis and code marks, escapes.
const HIDDEN = /\[(?=[^\]\n]*\]\([^)\n]*\))|\]\([^)\n]*\)|<\/?[a-z][\w-]*(?:\s[^>\n]*)?\/?>|\*+|~~|`+|\\(?=.)|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/giu;

/**
 * The offset in an open block's field `text` for a click at `x`, `y` in the `width` × `height` box
 * that drew the same text as Markdown at `size` px. Nothing measures drawn text, so it is estimated:
 * markup that draws nothing is skipped, a glyph is taken as `0.45 * size` wide (a little under the
 * system font's average, so a click just past a line's end still reaches it), lines wrap every
 * whole glyph that fits the width and share the height. A click past the end of a line lands at
 * that line's end.
 */
export function clickOffset(text, { x, y, width, height }, size) {
  const glyph = 0.45 * size, cols = Math.max(1, Math.floor(width / glyph)), hidden = new Set();
  for (const m of text.matchAll(HIDDEN)) for (let i = m.index; i < m.index + m[0].length; i++) hidden.add(i);
  // Each line: the raw offsets of its drawn characters, and the offset of its end.
  const lines = [{ at: [], end: text.length }];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\n") { lines.at(-1).end = i; lines.push({ at: [], end: text.length }); } else if (!hidden.has(i)) lines.at(-1).at.push(i);
  }
  const rows = lines.map((l) => Math.max(1, Math.ceil(l.at.length / cols))), total = rows.reduce((a, b) => a + b);
  let row = Math.min(total - 1, Math.max(0, Math.floor((y / height) * total))), n = 0;
  while (row >= rows[n]) row -= rows[n++];
  const v = row * cols + Math.min(cols, Math.max(0, Math.round(x / glyph)));
  return lines[n].at[v] ?? lines[n].end;
}

/** The closest block before (`step` -1) or after (1) line `from` that `editParts` accepts, or undefined. */
export function nextEditable(blocks, from, step) {
  return step < 0 ? blocks.findLast((b) => b.from < from && editParts(b)) : blocks.find((b) => b.from > from && editParts(b));
}

/**
 * Where the `/word` under the cursor starts, as `{ start, query }`, given the field's value
 * before and after one change; null when the change is not one typed or deleted character, or
 * the cursor is not at the end of a `/word` that starts the text or follows whitespace. The
 * field does not report its cursor, so it is taken from the common prefix: in a run of equal
 * characters it lands at the end of the run, which only matters when word characters follow.
 */
export function slashQuery(prev, next) {
  if (typeof prev !== "string" || typeof next !== "string") return null;
  const grew = next.length - prev.length;
  if (Math.abs(grew) !== 1) return null;
  const [short, long] = grew > 0 ? [prev, next] : [next, prev];
  let p = 0;
  while (p < short.length && short[p] === long[p]) p++;
  if (short.slice(p) !== long.slice(p + 1)) return null;
  const pos = grew > 0 ? p + 1 : p;
  const m = /(?:^|\s)\/([\p{L}\p{N}]*)$/u.exec(next.slice(0, pos));
  return m && { start: pos - m[1].length - 1, query: m[1] };
}

// In menu order. `id` is a `retype` type, or "divider"; keywords are matched by prefix.
const COMMANDS = [
  ["paragraph", "Text", "text texto paragraph parrafo"],
  ["h1", "Heading 1", "h1 heading title titulo"],
  ["h2", "Heading 2", "h2 heading title titulo"],
  ["h3", "Heading 3", "h3 heading title titulo"],
  ["todo", "To-do", "todo to-do task tarea checkbox"],
  ["bullet", "Bulleted list", "bullet bulleted list lista"],
  ["numbered", "Numbered list", "number numbered list lista numerada"],
  ["quote", "Quote", "quote cita"],
  ["divider", "Divider", "divider hr separator separador line"],
  ["page", "Page", "page subpage pagina subpagina"],
].map(([id, label, words]) => ({ id, label, words: words.split(" ") }));
const MENU_ROWS = 8;
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The `/` menu commands matching `query` as `{ id, label }`, at most 8, in menu order. */
export function commands(query) {
  const q = fold(query);
  return COMMANDS.filter((c) => c.words.some((w) => w.startsWith(q))).slice(0, MENU_ROWS).map(({ id, label }) => ({ id, label }));
}

/**
 * The `<page>` line Notion appended to the parent when it created page `id`, or null unless
 * `remote` is exactly `base` plus that one line (the parent changed in some other way).
 */
export function appendedPage(remote, base, id) {
  const sep = base === "" || base.endsWith("\n") ? "" : "\n";
  if (!remote.startsWith(base + sep)) return null;
  const line = remote.slice(base.length + sep.length);
  const want = canonicalId(id);
  return want && link(line, "page")?.id === want ? line : null;
}

/** `text` without the top-level `<page>` line of page `id`; `text` itself when it has none. */
export function withoutPage(text, id) {
  const want = canonicalId(id), b = parseBlocks(text).find((x) => x.type === "page" && x.id === want);
  return b ? replaceBlock(text, b, null) : text;
}

/**
 * What the block menu offers for a top-level block, as booleans: `turn` (Turn into) for the one-line
 * text blocks `retype` takes, `open` for a page, `delete` for a page or any block holding no page or
 * database tag, `duplicate` and `move` for blocks holding none and not blank (a copied tag would
 * not copy its page). A page moves itself, so it also gets `move`. A database gets nothing.
 */
export function blockActions(block) {
  const page = block.type === "page" && Boolean(block.id), holds = /<(page|database)[\s>]/.test(block.raw);
  const text = !holds && block.type !== "blank" && block.type !== "empty";
  return { open: page, turn: ONE_LINE.has(block.type) && block.from === block.to, duplicate: text, move: page || text, delete: page || !holds };
}

/**
 * A database row's property as `{ text, color? }`; `color` is a Notion colour name, only for
 * status and select (a multi-select shows its names as plain text). Unsupported types and
 * malformed properties give "—"; it never throws.
 */
export function cell(property) {
  try {
    const v = property[property.type];
    if (v === undefined) return { text: "—" };
    switch (property.type) {
      case "title":
      case "rich_text": return { text: plainText(v) };
      case "status":
      case "select": return v ? { text: v.name, color: v.color } : { text: "" };
      case "multi_select":
      case "people": return { text: v.map((x) => x.name).join(", ") };
      case "checkbox": return { text: v ? "✓" : "" };
      case "number": return { text: v === null ? "" : String(v) };
      case "date":
        if (v && typeof v.start !== "string") break;
        return { text: v ? (v.end ? `${v.start} → ${v.end}` : v.start) : "" };
      case "url":
      case "email":
      case "phone_number": return { text: v ?? "" };
    }
  } catch { /* falls through to the dash */ }
  return { text: "—" };
}

const EDITABLE_CELLS = new Set(["checkbox", "select", "status", "title", "rich_text", "number", "url", "email", "phone_number"]);
const PLAIN = Object.entries({ bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" });

/**
 * Whether the read view may edit this cell. A title or rich text is editable only when every
 * segment is unlinked, unformatted text on one line: the one-line field would drop the rest.
 */
export function editableCell(column, property) {
  if (!EDITABLE_CELLS.has(column.type)) return false;
  if (column.type !== "title" && column.type !== "rich_text") return true;
  return (property?.[column.type] ?? []).every((t) => t.type === "text" && !t.text?.link && !t.href && !t.plain_text?.includes("\n")
    && PLAIN.every(([k, v]) => (t.annotations?.[k] ?? v) === v));
}
