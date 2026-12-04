// Self-check for mods/notion-notes/notion.js against tests/fake-ntn.mjs: `node tests/self-check.mjs`.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { client, upload, serial, titleOf, refreshDecision, pages, ago, pageUrl, readable, mappedPage, sourceNames, canonicalId, propertyValue } from "../mods/notion-notes/notion.js";
import { ui, setSizes, TEXT, BOX, ICON } from "../mods/notion-notes/ui.js";
import { parseBlocks, children, todos, toggleTodo, cell, replaceBlock, insertAfter, moveBlock, retype, continuation, slashQuery, commands, editParts, nextEditable, appendedPage, editableCell, fromBreaks, toBreaks, withoutPage, blockActions, indentBlock, clickOffset } from "../mods/notion-notes/blocks.js";

const here = dirname(fileURLToPath(import.meta.url));
const ntn = join(here, "fake-ntn.mjs");
chmodSync(ntn, 0o755);
const tmp = mkdtempSync(join(tmpdir(), "notion-notes-"));
const stateFile = join(tmp, "state.json");
process.env.FAKE_NTN_STATE = stateFile;

// Same shape as Herdr's exec: resolves with the exit code, rejects only when it cannot start.
const exec = (cmd, args) => new Promise((resolve, reject) =>
  execFile(cmd, args, (err, stdout, stderr) => {
    if (err && typeof err.code !== "number") return reject(err);
    resolve({ code: err ? err.code : 0, stdout, stderr });
  }));
const write = async (path, text) => writeFileSync(path, text);
const state = () => JSON.parse(readFileSync(stateFile, "utf8"));
const reset = (s) => writeFileSync(stateFile, JSON.stringify(s));
const ID = "c0ffee00-1234-4abc-8def-0123456789ab";
const file = join(tmp, "up.md");
const api = client(exec, ntn);

test("parses pages get, search and datasources query", async () => {
  reset({ pages: { [ID]: { title: "Herdr notes", markdown: "hello" } } });
  assert.deepEqual(await api.get(ID), { id: ID, title: "Herdr notes", icon: null, url: null, markdown: "hello", partial: false });
  reset({ pages: { [ID]: { title: "Herdr notes", icon: "📓", markdown: "hello" } } });
  assert.equal((await api.get(ID)).icon, "📓");
  reset({ pages: { [ID]: { title: "Herdr notes", markdown: "hello" } } });
  const row = { id: ID, title: "Herdr notes", edited: "2026-11-14T19:13:00.000Z", parent: null, parentIds: [] };
  assert.deepEqual(await api.search("herdr"), [row]);
  assert.deepEqual(await api.search("nothing"), []);
  assert.deepEqual(await api.list("ds"), [row]);
  assert.equal(titleOf({ properties: {} }), "Untitled");
});

test("picker rows carry title, last edit and the parent's name when the response has it", () => {
  // Shaped like `ntn api v1/search` / `ntn datasources query --json` results.
  const page = (id, title, parent, edited) => ({
    object: "page", id, last_edited_time: edited, parent,
    properties: { Name: { id: "title", type: "title", title: [{ plain_text: title, type: "text" }] } },
  });
  const rows = pages({ object: "list", has_more: false, results: [
    page("p1", "Projects", { type: "workspace", workspace: true }, "2026-11-14T19:00:00.000Z"),
    page("p2", "Standup", { type: "page_id", page_id: "p1" }, "2026-11-12T10:00:00.000Z"),
    page("p3", "Standup", { type: "data_source_id", data_source_id: "ds9", database_id: "db9" }, "2026-10-01T08:30:00.000Z"),
  ] });
  assert.deepEqual(rows, [
    { id: "p1", title: "Projects", edited: "2026-11-14T19:00:00.000Z", parent: "Workspace", parentIds: [] },
    { id: "p2", title: "Standup", edited: "2026-11-12T10:00:00.000Z", parent: "Projects", parentIds: ["p1"] },
    { id: "p3", title: "Standup", edited: "2026-10-01T08:30:00.000Z", parent: null, parentIds: ["ds9", "db9"] },
  ]);
  // The once-per-session data-source lookup names the third row's parent.
  const names = sourceNames({ results: [
    { object: "data_source", id: "ds9", parent: { type: "database_id", database_id: "db9" }, title: [{ plain_text: "Meetings" }] },
    { object: "data_source", id: "ds8", parent: { type: "database_id", database_id: "db8" }, title: [] },
  ] });
  assert.equal(rows[2].parentIds.map((id) => names.get(id)).find(Boolean), "Meetings");
  assert.equal(names.get("db8"), "Untitled");
  const now = Date.parse("2026-11-14T19:30:00.000Z");
  assert.deepEqual(rows.map((r) => ago(r.edited, now)), ["30m", "2d", "2026-10-01"]);
  assert.equal(ago("2026-11-14T16:30:00.000Z", now), "3h");
  assert.equal(ago(undefined, now), "");
});

test("Open in Notion uses the app link, a Notion https URL, or one built from the id", () => {
  const own = "https://app.notion.com/p/notion-herdr-test-c0ffee0012344abc8def0123456789ab";
  assert.equal(pageUrl(ID, own, true), "notion://www.notion.so/c0ffee0012344abc8def0123456789ab");
  assert.equal(pageUrl(ID, own, false), own);
  assert.equal(pageUrl(ID, "https://acme.notion.site/Page-1", false), "https://acme.notion.site/Page-1");
  for (const bad of ["https://evil.example/notion.so", "http://www.notion.so/x", "file:///etc/passwd", "https://notion.so.evil.com/x", null])
    assert.equal(pageUrl(ID, bad, false), "https://www.notion.so/c0ffee0012344abc8def0123456789ab");
  assert.equal(pageUrl("../../etc", own, true), null);
});

test("notion-note-append finds the mapped folder upwards and refuses an unmapped folder, empty stdin or unsent Herdr edits", async () => {
  assert.equal(mappedPage({ "/w/repo": "a" }, "/w/repo/src/deep", "/h"), "a");
  assert.equal(mappedPage({ "~": "h" }, "/h/x", "/h"), "h");
  assert.equal(mappedPage({ "/w/repo": "a", "vps:/w": "r" }, "/w/other", "/h"), null);

  const home = join(tmp, "app");
  mkdirSync(join(home, "notion-notes"), { recursive: true });
  mkdirSync(join(home, "mods/notion-notes"), { recursive: true });
  writeFileSync(join(home, "notion-notes/map.json"), JSON.stringify({ [join(tmp, "repo")]: ID }));
  writeFileSync(join(home, "mods/notion-notes/mod.json"), JSON.stringify({ settings: { ntn } }));
  mkdirSync(join(tmp, "repo/src"), { recursive: true });
  reset({ pages: { [ID]: { title: "t", markdown: "old" } } });
  const run = (args, input) => new Promise((ok) => {
    const child = execFile(join(here, "../bin/notion-note-append"), args, { env: { ...process.env, HERDR_APP_HOME: home } },
      (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr }));
    child.stdin.end(input);
  });
  const r = await run(["--folder", join(tmp, "repo/src")], "## Agent summary\n- did things\n");
  assert.equal(r.code, 0, r.stderr);
  assert.equal(state().pages[ID].markdown, "old\n## Agent summary\n- did things");
  const none = await run(["--folder", tmp], "text");
  assert.equal(none.code, 1);
  assert.match(none.stderr, /no note is mapped/);
  const empty = await run(["--folder", join(tmp, "repo")], "  \n");
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /stdin is empty/);
  writeFileSync(join(home, `notion-notes/${ID}.json`), JSON.stringify({ pending: true }));
  const busy = await run(["--folder", join(tmp, "repo")], "text");
  assert.equal(busy.code, 1);
  assert.match(busy.stderr, /not yet uploaded/);
  // An id typed without dashes or in capitals still finds the note's local state.
  const typed = await run(["--page", ID.replace(/-/g, "").toUpperCase()], "text");
  assert.match(typed.stderr, /not yet uploaded/);
  assert.equal(canonicalId(ID.replace(/-/g, "").toUpperCase()), ID);
  assert.equal(canonicalId("nope"), null);
  assert.equal(state().pages[ID].markdown, "old\n## Agent summary\n- did things");
});

test("create passes a quoted title and the parent", async () => {
  reset({ pages: {} });
  const p = await api.create('a: "b"', "page:abc");
  assert.equal(p.title, 'a: "b"');
  assert.equal(state().pages[p.id].parent, "page:abc");
});

test("create under an existing page appends its tag as the parent's last line", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "a\nb" } } });
  const p = await api.create("Child", `page:${ID}`);
  assert.equal(state().pages[ID].markdown, `a\nb\n<page url="https://app.notion.com/p/${p.id.replace(/-/g, "")}">Child</page>`);
});

const NEW_ID = "00000000-0000-0000-0000-000000000001";
const TAG = '<page url="https://app.notion.com/p/00000000000000000000000000000001">Child</page>';

test("appendedPage returns the line Notion appended for the new page, with or without a newline after base", () => {
  assert.equal(appendedPage(`a\nb\n${TAG}`, "a\nb", NEW_ID), TAG);
  assert.equal(appendedPage(`a\nb\n${TAG}`, "a\nb", NEW_ID.replace(/-/g, "").toUpperCase()), TAG);
  assert.equal(appendedPage(`a\nb\n${TAG}`, "a\nb\n", NEW_ID), TAG);
  assert.equal(appendedPage(TAG, "", NEW_ID), TAG);
});

test("appendedPage is null unless the remote is base plus exactly that one line", () => {
  const other = "00000000-0000-0000-0000-000000000002";
  assert.equal(appendedPage(`a\nb\n${TAG}`, "a\nb", other), null);
  assert.equal(appendedPage("a\nb", "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nchanged\n${TAG}`, "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\nmore\n${TAG}`, "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\n${TAG}\nmore`, "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\n\n${TAG}`, "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\n${TAG}`, "a\nb\n\n", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\n  ${TAG}`, "a\nb", NEW_ID), null);
  assert.equal(appendedPage(`a\nb\n<database url="https://app.notion.com/p/00000000000000000000000000000001">Child</database>`, "a\nb", NEW_ID), null);
});

test("after creating a page, the block's text is replaced by its tag and the upload moves it into place without a conflict", async () => {
  const base = "intro\n/page\noutro";
  reset({ pages: { [ID]: { title: "t", markdown: base } } });
  const slash = parseBlocks(base)[1];
  const made = await api.create("Child", `page:${ID}`);
  const remote = await api.get(ID);
  const tag = appendedPage(remote.markdown, base, made.id);
  assert.ok(tag);
  const text = replaceBlock(base, slash, tag);
  assert.equal(text, `intro\n${tag}\noutro`);
  assert.deepEqual(await upload(api, ID, text, remote.markdown, file, write), { base: text });
  assert.equal(state().pages[ID].markdown, text);
});

test("withoutPage takes out only the top-level line of that page", () => {
  const other = '<page url="https://app.notion.com/p/00000000000000000000000000000002">Other</page>';
  const nested = `<callout>\n\t${TAG}\n</callout>`;
  assert.equal(withoutPage(`a\n${TAG}\n${other}\n${nested}`, NEW_ID), `a\n${other}\n${nested}`);
  assert.equal(withoutPage(nested, NEW_ID), nested);
  assert.equal(withoutPage("a\nb", NEW_ID), "a\nb");
  assert.equal(withoutPage(TAG, NEW_ID.replace(/-/g, "")), "");
});

test("trashing a subpage takes its tag out of the parent, so base follows and the note uploads without a conflict", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "intro" } } });
  const made = await api.create("Child", `page:${ID}`);
  const base = (await api.get(ID)).markdown;
  assert.equal(await api.parent(made.id), ID);
  assert.equal(await api.parent(ID), null);
  await api.trash(made.id);
  const remote = (await api.get(ID)).markdown;
  assert.equal(withoutPage(base, made.id), remote);
  assert.deepEqual(await upload(api, ID, withoutPage(base, made.id), remote, file, write), { base: "intro" });
  await assert.rejects(api.trash("nope"), /Invalid page id/);
});

test("moving a subpage puts its tag under the new parent", async () => {
  const OTHER = "c0ffee00-1234-4abc-8def-0123456789ac";
  reset({ pages: { [ID]: { title: "t", markdown: "a" }, [OTHER]: { title: "o", markdown: "b" } } });
  const made = await api.create("Child", `page:${ID}`);
  await api.move(made.id, OTHER);
  assert.equal(await api.parent(made.id), OTHER);
  assert.equal(state().pages[ID].markdown, "a");
  assert.equal(state().pages[OTHER].markdown, `b\n<page url="https://app.notion.com/p/${made.id.replace(/-/g, "")}">Child</page>`);
  await assert.rejects(api.move(made.id, "../x"), /Invalid page id: \.\.\/x/);
});

test("an upload without the new page's tag is refused by Notion", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "intro\noutro" } } });
  await api.create("Child", `page:${ID}`);
  const remote = await api.get(ID);
  await assert.rejects(upload(api, ID, "intro\noutro", remote.markdown, file, write), /would delete 1 child page/);
});

test("when the parent also changed elsewhere, no tag is found and an upload from the old base is a conflict", async () => {
  const base = "intro\n/page\noutro";
  reset({ pages: { [ID]: { title: "t", markdown: base } } });
  const made = await api.create("Child", `page:${ID}`);
  const s = state();
  s.pages[ID].markdown = s.pages[ID].markdown.replace("outro", "outro, edited elsewhere");
  reset(s);
  const remote = await api.get(ID);
  assert.equal(appendedPage(remote.markdown, base, made.id), null);
  const r = await upload(api, ID, "intro\nlocal\noutro", base, file, write);
  assert.equal(r.conflict.markdown, remote.markdown);
  assert.equal(state().edits, undefined);
});

test("uploads when Notion still has the base, and keeps Notion's normalized markdown as base", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "old" } } });
  const r = await upload(api, ID, "new _text_", "old", file, write);
  assert.deepEqual(r, { base: "new *text*" });
  assert.equal(state().pages[ID].markdown, "new *text*");
});

test("a body that starts with frontmatter-like lines survives", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "old" } } });
  await upload(api, ID, "---\nfoo: 1\n---\nbar", "old", file, write);
  assert.equal(state().pages[ID].markdown, "---\nfoo: 1\n---\nbar");
});

test("the base after an upload is the edit's own result, not a later read", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "old" } } });
  let gets = 0;
  const counted = { ...api, get: (id) => { gets++; return api.get(id); } };
  assert.deepEqual(await upload(counted, ID, "new _text_", "old", file, write), { base: "new *text*" });
  assert.equal(gets, 1);
});

test("a page changed in Notion is a conflict and is not edited", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "edited elsewhere" } } });
  const r = await upload(api, ID, "mine", "old", file, write);
  assert.equal(r.conflict.markdown, "edited elsewhere");
  assert.equal(state().edits, undefined);
  assert.deepEqual(await upload(api, ID, "mine", "old", file, write, true), { base: "mine" });
});

test("serial runs uploads in order and survives a failed job", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "v0" } } });
  const queue = serial(), order = [];
  let base = "v0";
  const job = (text) => queue(async () => { order.push(text); base = (await upload(api, ID, text, base, file, write)).base; });
  const failed = queue(async () => { throw new Error("boom"); });
  await Promise.all([job("v1"), failed.catch(() => {}), job("v2")]);
  assert.deepEqual(order, ["v1", "v2"]);
  assert.equal(state().pages[ID].markdown, "v2");
});

test("refresh applies a Notion change, keeps an unchanged one, and is dropped after typing", () => {
  const base = "old";
  assert.equal(refreshDecision({ typed: false, remote: "new", base }), "apply");
  assert.equal(refreshDecision({ typed: false, remote: "old", base }), "same");
  assert.equal(refreshDecision({ typed: true, remote: "new", base }), "drop");
});

test("errors become one readable line", async () => {
  reset({ pages: {}, fail: "not logged in" });
  await assert.rejects(api.get(ID), { message: "error: not logged in" });
  await assert.rejects(client(exec, join(tmp, "missing-ntn")).get(ID), /^Error: Cannot run /);
});

test("an emptied note uploads as Notion's empty block", async () => {
  reset({ pages: { [ID]: { title: "t", markdown: "<empty-block/>" } } });
  assert.deepEqual(await upload(api, ID, "  \n", "<empty-block/>", file, write), { base: "<empty-block/>" });
});

test("read view turns Notion tags into markdown", () => {
  const md = '<page url="https://app.notion.com/p/a">General</page>\n<empty-block/>\n<database url="https://app.notion.com/p/b" inline="true" data-source-url="collection://x">Tasks</database>';
  assert.equal(readable(md), "📄 [General](https://app.notion.com/p/a)\n\n\n🗃️ [Tasks](https://app.notion.com/p/b)\n");
  // Consecutive child pages stay separate paragraphs instead of one run-on line.
  assert.equal(readable('<page url="u1">A</page>\n<page url="u2">B</page>'), "📄 [A](u1)\n\n📄 [B](u2)\n");
});

test("to-dos: nested items parse, code fences are ignored, a stale line is not flipped", () => {
  const text = "# Tasks\n- [ ] one\n\t- [x] nested\n```md\n- [ ] in code\n```\n* [X] star";
  assert.deepEqual(todos(text), [
    { line: 1, done: false, label: "one", depth: 0 },
    { line: 2, done: true, label: "nested", depth: 1 },
    { line: 6, done: true, label: "star", depth: 0 },
  ]);
  assert.equal(toggleTodo(text, 1, "one"), text.replace("- [ ] one", "- [x] one"));
  assert.equal(toggleTodo(text, 2, "nested"), text.replace("[x] nested", "[ ] nested"));
  assert.equal(toggleTodo(text, 4, "in code"), null);
  // A refresh inserted a line: index 1 now holds another to-do, so nothing flips.
  assert.equal(toggleTodo("# Tasks\n- [ ] new\n- [ ] one", 1, "one"), null);
  assert.equal(toggleTodo(text, 0, "one"), null);
});

// Notion's markdown for containers: children one tab deeper, a toggle titled by its <summary>.
const NESTED = [
  "# Plan",
  '<callout icon="💡" color="gray_bg">',
  "\tRemember this",
  "\t- [ ] in callout",
  "</callout>",
  "<details>",
  "<summary>Outer **toggle**</summary>",
  "\t- [x] in outer",
  "\t<details>",
  "\t<summary>Inner</summary>",
  "\t\t- [ ] in inner",
  "\t</details>",
  "</details>",
  "- [ ] top",
].join("\n");

test("to-dos inside a callout and inside a toggle nested in another toggle are found and flipped", () => {
  assert.deepEqual(todos(NESTED).map((t) => [t.line, t.done, t.label]), [[3, false, "in callout"], [7, true, "in outer"], [10, false, "in inner"], [13, false, "top"]]);
  assert.equal(toggleTodo(NESTED, 3, "in callout"), NESTED.replace("- [ ] in callout", "- [x] in callout"));
  assert.equal(toggleTodo(NESTED, 10, "in inner"), NESTED.replace("- [ ] in inner", "- [x] in inner"));
  assert.equal(toggleTodo(NESTED, 7, "in outer"), NESTED.replace("[x] in outer", "[ ] in outer"));
  assert.equal(toggleTodo(NESTED, 3, "in inner"), null);
});

test("containers do not change the top-level blocks or their round trip", () => {
  assert.deepEqual(parseBlocks(NESTED).map((b) => [b.type, b.from, b.to]), [["heading", 0, 0], ["raw", 1, 4], ["raw", 5, 12], ["todo", 13, 13]]);
  assert.equal(parseBlocks(NESTED).map((b) => b.raw).join("\n"), NESTED);
});

test("children are parsed again with line numbers of the full text, and recurse", () => {
  const [, callout, outer] = parseBlocks(NESTED);
  const c = children(callout);
  assert.equal(c.icon, "💡");
  assert.equal(c.summary, null);
  assert.deepEqual(c.blocks.map((b) => [b.type, b.from, b.to]), [["paragraph", 2, 2], ["todo", 3, 3]]);
  assert.equal(NESTED.split("\n")[c.blocks[1].from], c.blocks[1].raw);
  const o = children(outer);
  assert.deepEqual(o.blocks.map((b) => [b.type, b.from, b.to, b.tag]), [["todo", 7, 7, undefined], ["raw", 8, 11, "details"]]);
  const inner = children(o.blocks[1]);
  assert.equal(inner.summary, "Inner");
  assert.deepEqual(inner.blocks.map((b) => [b.type, b.from, b.label]), [["todo", 10, "in inner"]]);
});

test("a <summary> is the toggle's title, not a child, and is optional", () => {
  const c = children(parseBlocks("<details>\n<summary>Title</summary>\n- [ ] a\n</details>")[0]);
  assert.deepEqual([c.summary, c.blocks.map((b) => b.type)], ["Title", ["todo"]]);
  const bare = children(parseBlocks("<details>\n- [ ] a\n</details>")[0]);
  assert.deepEqual([bare.summary, bare.blocks.length], [null, 1]);
});

test("children without indentation, an unclosed container and an empty one are tolerated", () => {
  assert.deepEqual(todos("<callout>\n- [ ] flat\n</callout>").map((t) => t.line), [1]);
  assert.deepEqual(todos("<callout>\n- [ ] never closed").map((t) => t.line), [1]);
  assert.deepEqual(children(parseBlocks("<callout>\n</callout>")[0]).blocks, []);
});

test("children is null unless the block is a callout or toggle whose lines are all body", () => {
  const first = (t) => children(parseBlocks(t)[0]);
  assert.equal(first("plain"), null);
  assert.equal(first("<columns>\n<column>\n- [ ] a\n</column>\n</columns>"), null);
  assert.equal(first("<callout>one line</callout>"), null);
  assert.equal(first("<callout>text\n- [ ] a\n</callout>"), null);
  assert.equal(first("<details>\n- [ ] a\ntext</details>"), null);
});

test("a to-do in a fence inside a toggle, or inside another tag, does not count", () => {
  assert.deepEqual(todos("<details>\n<summary>s</summary>\n```\n- [ ] in code\n```\n- [ ] real\n</details>").map((t) => t.line), [5]);
  assert.deepEqual(todos("<columns>\n<column>\n- [ ] in column\n</column>\n</columns>"), []);
  assert.deepEqual(todos("<callout>\n<columns>\n- [ ] deep\n</columns>\n</callout>"), []);
});

// Shaped like the user's Tasks page: child page, empty block, inline database, then ordinary markdown.
const TASKS = [
  '<page url="https://app.notion.com/p/General-0e5e82c3128782a4a3c807e20e40ff01">General</page>',
  "<empty-block/>",
  '<database url="https://app.notion.com/p/0e5e82c3128782a4a3c807e20e40ff02" inline="true" data-source-url="collection://0e5e82c3-1287-82a4-a3c8-07e20e40ffea">Tasks</database>',
  "## Notes",
  "- [ ] call back",
  "\t- [x] nested done",
  "Some **bold** text",
].join("\n");

test("every line of a page belongs to exactly one block, in order", () => {
  const inputs = [
    TASKS, "", "\n", "# a\n\ntext\n", "a\r\nb\r\n",
    "```js\nunclosed fence\n- [ ] x",
    "<callout>\nnever closed\n- [ ] x",
    "<details>\n<summary>a</summary>\n<details>\ninner\n</details>\nstill outer\n</details>\nafter",
    "> a\n> b\n\n1. x\n2) y\n---\n#### four",
  ];
  for (const text of inputs) assert.equal(parseBlocks(text).map((b) => b.raw).join("\n"), text);
  assert.deepEqual(parseBlocks(""), []);
});

test("a Tasks-shaped page parses into typed blocks with their data", () => {
  const b = parseBlocks(TASKS);
  assert.deepEqual(b.map((x) => [x.type, x.from, x.to]), [
    ["page", 0, 0], ["empty", 1, 1], ["database", 2, 2], ["heading", 3, 3],
    ["todo", 4, 4], ["todo", 5, 5], ["paragraph", 6, 6],
  ]);
  assert.equal(b[0].title, "General");
  assert.equal(b[0].id, "0e5e82c3-1287-82a4-a3c8-07e20e40ff01");
  assert.equal(b[0].url, "https://app.notion.com/p/General-0e5e82c3128782a4a3c807e20e40ff01");
  assert.equal(b[2].title, "Tasks");
  assert.equal(b[2].id, "0e5e82c3-1287-82a4-a3c8-07e20e40ff02");
  assert.equal(b[2].source, "0e5e82c3-1287-82a4-a3c8-07e20e40ffea");
  assert.deepEqual([b[3].level, b[3].text], [2, "Notes"]);
  assert.deepEqual([b[4].done, b[4].label, b[4].depth], [false, "call back", 0]);
  assert.deepEqual([b[5].done, b[5].label, b[5].depth], [true, "nested done", 1]);
  assert.deepEqual([b[6].text, b[6].depth], ["Some **bold** text", 0]);
});

test("a fence swallows everything inside it", () => {
  const text = '```md\n- [ ] x\n<page url="https://www.notion.so/a-0e5e82c3128782a4a3c807e20e40ff01">A</page>\n```\nafter';
  const b = parseBlocks(text);
  assert.deepEqual(b.map((x) => [x.type, x.from, x.to]), [["code", 0, 3], ["paragraph", 4, 4]]);
  assert.equal(b[0].lang, "md");
});

test("a multi-line tag is one raw block through its matching close, or to the end if unclosed", () => {
  const nested = "<details>\n<summary>a</summary>\n<details>\ninner\n</details>\nstill outer\n</details>\nafter";
  assert.deepEqual(parseBlocks(nested).map((x) => [x.type, x.from, x.to, x.tag]), [["raw", 0, 6, "details"], ["paragraph", 7, 7, undefined]]);
  assert.deepEqual(parseBlocks("<callout>one line</callout>\nnext").map((x) => x.type), ["raw", "paragraph"]);
  assert.deepEqual(parseBlocks('<unknown a="1"/>\nnext').map((x) => x.type), ["raw", "paragraph"]);
  const open = parseBlocks("intro\n<callout>\n- [ ] inside\nmore");
  assert.deepEqual(open.map((x) => [x.type, x.from, x.to, x.tag]), [["paragraph", 0, 0, undefined], ["raw", 1, 3, "callout"]]);
});

test("a todo block agrees with todos() on its line, label, state and depth", () => {
  const text = "# T\n- [ ] a\n\t- [x] b\n```\n- [ ] no\n```\n+ [X] c";
  const fromBlocks = parseBlocks(text).filter((x) => x.type === "todo").map((x) => ({ line: x.from, done: x.done, label: x.label, depth: x.depth }));
  assert.deepEqual(fromBlocks, todos(text));
});

test("lists, quotes, dividers and look-alikes parse as their own types", () => {
  const b = parseBlocks("- a\n\t* b\n1. c\n2) d\n> q1\n> q2\n---\n#### four\nhttps://x <https://y>\n  \n\tindented");
  assert.deepEqual(b.map((x) => x.type), ["bullet", "bullet", "numbered", "numbered", "quote", "divider", "paragraph", "paragraph", "blank", "paragraph"]);
  assert.deepEqual([b[1].depth, b[1].text], [1, "b"]);
  assert.deepEqual([b[4].from, b[4].to, b[4].text], [4, 5, "q1\nq2"]);
  assert.deepEqual([b[9].text, b[9].depth], ["indented", 1]);
});

test("a page URL without 32 hex digits has no id, and a database without a data source has no source", () => {
  const [p, d] = parseBlocks('<page url="https://www.notion.so/short">P</page>\n<database url="https://www.notion.so/x-0e5e82c3128782a4a3c807e20e40ff02">D</database>');
  assert.deepEqual([p.type, p.id], ["page", null]);
  assert.deepEqual([d.type, d.source, d.id], ["database", null, "0e5e82c3-1287-82a4-a3c8-07e20e40ff02"]);
  // Attribute order does not matter.
  const [e] = parseBlocks('<database data-source-url="collection://0e5e82c3-1287-82a4-a3c8-07e20e40ffea" url="u">T</database>');
  assert.equal(e.source, "0e5e82c3-1287-82a4-a3c8-07e20e40ffea");
});

const STATES = [{ id: "a", name: "Todo", color: "gray" }, { id: "b", name: "Doing", color: "blue" }];
test("source returns the title column first, then the schema's order, with rows and the more flag", async () => {
  const props = (n, s) => ({ Nombre: { id: "title", type: "title", title: [{ plain_text: n }] }, Estado: { id: "s", type: "status", status: { name: s, color: "blue" } } });
  reset({ pages: {}, sources: { [ID]: {
    title: "Tasks",
    // The schema lists Estado before Nombre; the title column still comes first.
    properties: { Estado: { id: "s", name: "Estado", type: "status", status: { options: STATES } }, Fecha: { id: "d", name: "Fecha", type: "date" }, Nombre: { id: "title", name: "Nombre", type: "title" } },
    rows: [{ id: "r1", url: "https://www.notion.so/r1", properties: props("One", "Doing") }],
    more: true,
  } } });
  assert.deepEqual(await api.source(ID), {
    columns: [{ name: "Nombre", type: "title" }, { name: "Estado", type: "status", options: [{ name: "Todo", color: "gray" }, { name: "Doing", color: "blue" }] }, { name: "Fecha", type: "date" }],
    rows: [{ id: "r1", url: "https://www.notion.so/r1", properties: props("One", "Doing") }],
    more: true,
  });
});

test("source fails with one readable line for a missing data source, and never runs ntn for an invalid id", async () => {
  reset({ pages: {} });
  await assert.rejects(api.source(ID), { message: `error: Could not find data source with ID: ${ID}` });
  await assert.rejects(api.source("../search"), { message: "Invalid data source id: ../search" });
  // Existing pages keep answering a plain query when no source is registered.
  assert.deepEqual(await api.list("ds"), []);
});

const DB = "0e5e82c3-1287-82a4-a3c8-07e20e40ffea";
const ROW = "aaaaaaaa-0000-0000-0000-000000000001";
const col = (type, extra) => ({ id: type, name: type, type, [type]: extra ?? {} });
const dbState = () => ({ pages: {}, sources: { [DB]: { title: "DB", more: false,
  properties: {
    Name: col("title"), Note: col("rich_text"), Qty: col("number"), Done: col("checkbox"), Link: col("url"),
    Pick: col("select", { options: [{ name: "Alpha", color: "blue" }, { name: "Beta", color: "red" }] }),
    State: col("status", { options: [{ name: "Not started", color: "gray" }, { name: "Done", color: "green" }] }),
  },
  rows: [{ id: ROW, url: `https://www.notion.so/${ROW.replace(/-/g, "")}`, properties: {
    Name: { type: "title", title: [{ type: "text", text: { content: "One" }, plain_text: "One" }] }, Qty: { type: "number", number: 3 },
    Pick: { type: "select", select: { name: "Alpha", color: "blue" } },
  } }],
} } });
const column = async (name) => (await api.source(DB)).columns.find((c) => c.name === name);
const text = async (name) => cell((await api.source(DB)).rows.find((r) => r.id === ROW).properties[name]);

test("source gives select and status columns their options and no other column any", async () => {
  reset(dbState());
  const { columns } = await api.source(DB);
  assert.deepEqual(columns.find((c) => c.name === "Pick").options, [{ name: "Alpha", color: "blue" }, { name: "Beta", color: "red" }]);
  assert.deepEqual(columns.find((c) => c.name === "State").options, [{ name: "Not started", color: "gray" }, { name: "Done", color: "green" }]);
  assert.ok(columns.filter((c) => !["Pick", "State"].includes(c.name)).every((c) => !("options" in c)));
});

test("propertyValue builds the API value for each type and clears with the type's own empty value", () => {
  const opts = [{ name: "A", color: "red" }];
  const v = (type, value) => propertyValue({ name: "P", type, options: opts }, value);
  assert.deepEqual(v("checkbox", true), { checkbox: true });
  assert.deepEqual(v("number", "42"), { number: 42 });
  assert.deepEqual(v("number", " -1.5 "), { number: -1.5 });
  assert.deepEqual(v("number", 7), { number: 7 });
  assert.deepEqual(v("number", ""), { number: null });
  assert.deepEqual(v("number", null), { number: null });
  assert.deepEqual(v("select", "A"), { select: { name: "A" } });
  assert.deepEqual(v("select", null), { select: null });
  assert.deepEqual(v("status", "A"), { status: { name: "A" } });
  assert.deepEqual(v("title", "x"), { title: [{ text: { content: "x" } }] });
  assert.deepEqual(v("rich_text", "x"), { rich_text: [{ text: { content: "x" } }] });
  assert.deepEqual(v("rich_text", ""), { rich_text: [] });
  assert.deepEqual(v("title", ""), { title: [] });
  for (const type of ["url", "email", "phone_number"]) {
    assert.deepEqual(v(type, "a@b.c"), { [type]: "a@b.c" });
    assert.deepEqual(v(type, ""), { [type]: null });
  }
});

test("propertyValue rejects what Notion would misread or answer with an unreadable error", () => {
  const opts = [{ name: "A", color: "red" }];
  const bad = (type, value, message) => assert.throws(() => propertyValue({ name: "P", type, options: opts }, value), { message });
  bad("select", "Gamma", 'P: "Gamma" is not one of its options');
  bad("select", "a", 'P: "a" is not one of its options');
  bad("status", "Gamma", 'P: "Gamma" is not one of its options');
  bad("status", null, "P: a status cannot be empty");
  bad("number", "abc", 'P: "abc" is not a number');
  bad("number", "1,5", 'P: "1,5" is not a number');
  bad("number", Infinity, 'P: "Infinity" is not a number');
  bad("number", "Infinity", 'P: "Infinity" is not a number');
  bad("number", NaN, 'P: "NaN" is not a number');
  bad("number", true, 'P: "true" is not a number');
  bad("checkbox", "yes", "P: expected true or false");
  bad("title", 5, "P: expected text");
  bad("url", null, "P: expected text");
  bad("rich_text", "x".repeat(2001), "P: text is longer than 2000 characters");
  bad("date", "2026-01-01", "P: date properties are not editable");
  bad("multi_select", ["A"], "P: multi_select properties are not editable");
});

test("editableCell allows the simple types, and text only when rewriting it loses nothing", () => {
  const seg = (extra = {}, content = "x") => ({ type: "text", text: { content, link: null }, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: "default" }, plain_text: content, href: null, ...extra });
  const rich = (type, ...segs) => ({ type, [type]: segs });
  for (const type of ["checkbox", "select", "status", "number", "url", "email", "phone_number"]) assert.equal(editableCell({ type }, { type }), true, type);
  for (const type of ["date", "people", "relation", "formula", "rollup", "files", "multi_select", "created_time"]) assert.equal(editableCell({ type }, { type }), false, type);
  assert.equal(editableCell({ type: "title" }, rich("title", seg(), seg({}, "y"))), true);
  assert.equal(editableCell({ type: "rich_text" }, { type: "rich_text", rich_text: [] }), true);
  // A segment without annotations at all is plain.
  assert.equal(editableCell({ type: "rich_text" }, rich("rich_text", { type: "text", text: { content: "x" }, plain_text: "x" })), true);
  const no = (...segs) => assert.equal(editableCell({ type: "rich_text" }, rich("rich_text", ...segs)), false);
  no(seg({ annotations: { ...seg().annotations, bold: true } }));
  no(seg({ annotations: { ...seg().annotations, code: true } }));
  no(seg({ annotations: { ...seg().annotations, color: "red" } }));
  no(seg({ text: { content: "x", link: { url: "https://a.b" } } }));
  no(seg({ href: "https://a.b" }));
  no({ type: "mention", mention: { type: "page" }, plain_text: "Page", annotations: seg().annotations });
  no({ type: "equation", equation: { expression: "x" }, plain_text: "x" });
  no(seg(), seg({}, "two\nlines"));
});

test("setProperty rejects an invalid value without running ntn or touching Notion", async () => {
  reset(dbState());
  let calls = 0;
  const counted = client((...a) => { calls++; return exec(...a); }, ntn);
  const before = readFileSync(stateFile, "utf8");
  const cols = Object.fromEntries((await api.source(DB)).columns.map((c) => [c.name, c]));
  const bad = [["Pick", "Gamma"], ["State", null], ["State", "Nope"], ["Qty", "abc"], ["Qty", Infinity], ["Done", "yes"], ["Name", 5], ["Link", 5]];
  for (const [name, value] of bad) await assert.rejects(counted.setProperty(ROW, cols[name], value), { message: new RegExp(`^${name}: `) });
  await assert.rejects(counted.setProperty(ROW, { name: "When", type: "date" }, "2026-01-01"), { message: "When: date properties are not editable" });
  await assert.rejects(counted.setProperty("../x", cols.Qty, 1), { message: "Invalid page id: ../x" });
  assert.equal(calls, 0);
  // The fake creates unknown select options like Notion does, so an unchanged schema shows none was sent.
  assert.equal(readFileSync(stateFile, "utf8"), before);
});

test("renaming through the title property id works for a page and a database row", async () => {
  const title = { name: "title", type: "title" };
  reset({ ...dbState(), pages: { [ID]: { title: "Old", markdown: "x" } } });
  await api.setProperty(ID, title, "New name");
  assert.equal((await api.get(ID)).title, "New name");
  await api.setProperty(ROW, title, "Row name");
  assert.deepEqual(await text("Name"), { text: "Row name" });
});

test("setProperty writes each type and the next read shows it", async () => {
  reset(dbState());
  const cols = Object.fromEntries((await api.source(DB)).columns.map((c) => [c.name, c]));
  await api.setProperty(ROW, cols.Done, true);
  await api.setProperty(ROW, cols.Qty, "42");
  await api.setProperty(ROW, cols.Pick, "Beta");
  await api.setProperty(ROW, cols.State, "Done");
  await api.setProperty(ROW, cols.Note, "hello");
  await api.setProperty(ROW, cols.Name, "Renamed");
  await api.setProperty(ROW, cols.Link, "https://a.b");
  assert.deepEqual(await text("Done"), { text: "✓" });
  assert.deepEqual(await text("Qty"), { text: "42" });
  assert.deepEqual(await text("Pick"), { text: "Beta", color: "red" });
  assert.deepEqual(await text("State"), { text: "Done", color: "green" });
  assert.deepEqual(await text("Note"), { text: "hello" });
  assert.deepEqual(await text("Name"), { text: "Renamed" });
  assert.deepEqual(await text("Link"), { text: "https://a.b" });
  await api.setProperty(ROW, cols.Done, false);
  await api.setProperty(ROW, cols.Qty, null);
  await api.setProperty(ROW, cols.Pick, null);
  await api.setProperty(ROW, cols.Note, "");
  await api.setProperty(ROW, cols.Link, "");
  assert.deepEqual(await text("Done"), { text: "" });
  assert.deepEqual(await text("Qty"), { text: "" });
  assert.deepEqual(await text("Pick"), { text: "" });
  assert.deepEqual(await text("Note"), { text: "" });
  assert.deepEqual(await text("Link"), { text: "" });
  // No option was added to the schema along the way.
  assert.equal((await column("Pick")).options.length, 2);
});

test("setProperty fails with Notion's first line for a property the data source lacks", async () => {
  reset(dbState());
  await assert.rejects(api.setProperty(ROW, { name: "Nope", type: "number" }, 1), { message: "error: Nope is not a property that exists." });
  await assert.rejects(api.setProperty("bbbbbbbb-0000-0000-0000-000000000009", { name: "Qty", type: "number" }, 1), { message: /^error: Could not find page/ });
});

test("addRow creates a row under the data source and the next read has it", async () => {
  reset(dbState());
  const made = await api.addRow(DB, "Name", "Fresh");
  assert.match(made.id, /^[0-9a-f-]{36}$/);
  assert.match(made.url, /^https:\/\/www\.notion\.so\/[0-9a-f]{32}$/);
  const { rows } = await api.source(DB);
  assert.equal(rows.length, 2);
  assert.deepEqual(cell(rows.find((r) => r.id === made.id).properties.Name), { text: "Fresh" });
  assert.deepEqual(cell((await api.source(DB)).rows.find((r) => r.id === ROW).properties.Name), { text: "One" });
  await assert.rejects(api.addRow(DB, "Nope", "x"), { message: "error: Nope is not a property that exists." });
  await assert.rejects(api.addRow("0e5e82c3-1287-82a4-a3c8-07e20e40ff00", "Name", "x"), { message: /^error: Could not find data_source/ });
  await assert.rejects(api.addRow("../x", "Name", "x"), { message: "Invalid data source id: ../x" });
  assert.equal((await api.source(DB)).rows.length, 2);
});

test("cell shows each property type as text, with a colour for status and select", () => {
  const rich = (...t) => t.map((plain_text) => ({ plain_text }));
  assert.deepEqual(cell({ type: "title", title: rich("A", "B") }), { text: "AB" });
  assert.deepEqual(cell({ type: "title", title: [] }), { text: "" });
  assert.deepEqual(cell({ type: "rich_text", rich_text: rich("x ", "y") }), { text: "x y" });
  assert.deepEqual(cell({ type: "status", status: { name: "Doing", color: "blue" } }), { text: "Doing", color: "blue" });
  assert.deepEqual(cell({ type: "status", status: null }), { text: "" });
  assert.deepEqual(cell({ type: "select", select: { name: "High", color: "red" } }), { text: "High", color: "red" });
  assert.deepEqual(cell({ type: "select", select: null }), { text: "" });
  assert.deepEqual(cell({ type: "multi_select", multi_select: [{ name: "a", color: "red" }, { name: "b", color: "green" }] }), { text: "a, b" });
  assert.deepEqual(cell({ type: "multi_select", multi_select: [] }), { text: "" });
  assert.deepEqual(cell({ type: "checkbox", checkbox: true }), { text: "✓" });
  assert.deepEqual(cell({ type: "checkbox", checkbox: false }), { text: "" });
  assert.deepEqual(cell({ type: "number", number: 3.5 }), { text: "3.5" });
  assert.deepEqual(cell({ type: "number", number: 0 }), { text: "0" });
  assert.deepEqual(cell({ type: "number", number: null }), { text: "" });
  assert.deepEqual(cell({ type: "date", date: { start: "2026-11-14", end: null } }), { text: "2026-11-14" });
  assert.deepEqual(cell({ type: "date", date: { start: "2026-11-14", end: "2026-11-16" } }), { text: "2026-11-14 → 2026-11-16" });
  assert.deepEqual(cell({ type: "date", date: null }), { text: "" });
  assert.deepEqual(cell({ type: "people", people: [{ name: "Ana" }, { name: "Luis" }] }), { text: "Ana, Luis" });
  assert.deepEqual(cell({ type: "people", people: [] }), { text: "" });
  assert.deepEqual(cell({ type: "url", url: "https://x.test" }), { text: "https://x.test" });
  assert.deepEqual(cell({ type: "url", url: null }), { text: "" });
  assert.deepEqual(cell({ type: "email", email: "a@b.c" }), { text: "a@b.c" });
  assert.deepEqual(cell({ type: "phone_number", phone_number: null }), { text: "" });
});

test("cell shows a dash for unsupported or malformed properties and never throws", () => {
  assert.deepEqual(cell({ type: "formula", formula: { type: "string", string: "x" } }), { text: "—" });
  for (const bad of [undefined, null, "text", 3, {}, { type: "status" }, { type: "people", people: [null] }, { type: "date", date: {} }]) {
    assert.deepEqual(cell(bad), { text: "—" });
  }
});

test("block links take the page id from the URL path, dashed or not", () => {
  const hex = "0e5e82c3128782a4a3c807e20e40ff02", dashed = "0e5e82c3-1287-82a4-a3c8-07e20e40ff02";
  const [db] = parseBlocks(`<database url="https://www.notion.so/${hex}?v=${"b".repeat(32)}" data-source-url="collection://${dashed}">DB</database>`);
  assert.equal(db.id, dashed);
  assert.equal(parseBlocks(`<page url="https://www.notion.so/${dashed}">P</page>`)[0].id, dashed);
  assert.equal(parseBlocks(`<page url="https://www.notion.so/Cafe-${hex}">P</page>`)[0].id, dashed);
});

test("a tag closes across lines and ignores tags inside fenced code; table rows stay one block", () => {
  const types = (text) => parseBlocks(text).map((b) => [b.type, b.from, b.to]);
  assert.deepEqual(types('<video\n src="x"\n/>\n- [ ] t'), [["raw", 0, 2], ["todo", 3, 3]]);
  assert.deepEqual(types("<details>\n```\n</details>\n```\n</details>\nafter"), [["raw", 0, 4], ["paragraph", 5, 5]]);
  assert.deepEqual(types("| a | b |\n|---|---|\n| 1 | 2 |\nnext"), [["table", 0, 2], ["paragraph", 3, 3]]);
});

test("readable() finds the url attribute in any position", () => {
  assert.equal(readable('<page color="gray" url="u">T</page>'), "📄 [T](u)\n");
});

test("replaceBlock swaps a block's lines, removes them for null, leaves an empty line for an empty string, and refuses a stale block", () => {
  const text = "# Title\nfirst\n> a\n> b\nlast";
  const [h, p, q, l] = parseBlocks(text);
  for (const b of parseBlocks(text)) assert.equal(replaceBlock(text, b, b.raw), text);
  assert.equal(replaceBlock(text, p, "- first\n- second"), "# Title\n- first\n- second\n> a\n> b\nlast");
  assert.equal(replaceBlock(text, q, "quote"), "# Title\nfirst\nquote\nlast");
  assert.equal(replaceBlock(text, h, null), "first\n> a\n> b\nlast");
  assert.equal(replaceBlock(text, l, null), "# Title\nfirst\n> a\n> b");
  assert.equal(replaceBlock("only", parseBlocks("only")[0], null), "");
  assert.equal(replaceBlock(text, h, ""), "\nfirst\n> a\n> b\nlast");
  // The page changed underneath: a line was inserted above, or the block's text differs.
  assert.equal(replaceBlock("new\n" + text, p, "x"), null);
  assert.equal(replaceBlock(text.replace("first", "edited"), p, "x"), null);
  assert.equal(replaceBlock("# Title", p, "x"), null);
  assert.equal(replaceBlock(text, { from: 3, to: 9, raw: "> b\nlast" }, "x"), null);
  assert.equal(replaceBlock(text, { from: -1, to: 0, raw: "" }, "x"), null);
  assert.equal(replaceBlock(text, undefined, "x"), null);
});

test("moveBlock puts a block's lines before line N or at the end, is a no-op at its own place, and refuses a stale block or target", () => {
  const text = "# Title\n> a\n> b\n  - nested\nlast";
  const [h, q, n, l] = parseBlocks(text);
  assert.equal(moveBlock(text, q, 0), "> a\n> b\n# Title\n  - nested\nlast");
  assert.equal(moveBlock(text, h, 5), "> a\n> b\n  - nested\nlast\n# Title");
  assert.equal(moveBlock(text, h, 3), "> a\n> b\n# Title\n  - nested\nlast");
  assert.equal(moveBlock(text, n, 1), "# Title\n  - nested\n> a\n> b\nlast");
  assert.equal(moveBlock(text, l, 1), "# Title\nlast\n> a\n> b\n  - nested");
  for (const at of [1, 2, 3]) assert.equal(moveBlock(text, q, at), text);
  assert.equal(moveBlock("new\n" + text, q, 0), null);
  for (const at of [-1, 6, 1.5, undefined]) assert.equal(moveBlock(text, q, at), null);
  // Two quotes or two tables that end up next to each other would read back as one block.
  const split = "> a\npara\n> c\n| x |\nmid\n| y |";
  const [qa, para, , , mid] = parseBlocks(split);
  assert.equal(moveBlock(split, qa, 2), null);
  assert.equal(moveBlock(split, para, 6), null);
  assert.equal(moveBlock(split, mid, 0), null);
  assert.equal(moveBlock(split, qa, 4), "para\n> c\n| x |\n> a\nmid\n| y |");
  // A `---` divider left under a paragraph would read as a heading, so it becomes `***`.
  const rule = "a\n\n---\nb", [, , hr, b2] = parseBlocks(rule);
  assert.equal(moveBlock(rule, hr, 1), "a\n***\n\nb");
  assert.equal(moveBlock(rule, b2, 2), "a\n\nb\n***");
  assert.equal(moveBlock("# h\n\n---", parseBlocks("# h\n\n---")[2], 1), "# h\n---\n");
});

test("insertAfter adds lines below a block and refuses a stale block", () => {
  const text = "# Title\n> a\n> b\nlast";
  const [h, q, l] = parseBlocks(text);
  assert.equal(insertAfter(text, h, "- new"), "# Title\n- new\n> a\n> b\nlast");
  assert.equal(insertAfter(text, q, "one\ntwo"), "# Title\n> a\n> b\none\ntwo\nlast");
  assert.equal(insertAfter(text, l, "- [ ] "), text + "\n- [ ] ");
  assert.equal(insertAfter("new\n" + text, h, "x"), null);
  assert.equal(insertAfter("# Title", q, "x"), null);
});

test("retype rewrites the prefix of a one-line block and keeps its text", () => {
  const prefix = { paragraph: "", h1: "# ", h2: "## ", h3: "### ", todo: "- [ ] ", bullet: "- ", numbered: "1. ", quote: "> " };
  const sources = ["text", "# text", "## text", "### text", "- [ ] text", "- [x] text", "- text", "* text", "1. text", "7) text", "> text"];
  for (const from of sources) for (const [type, p] of Object.entries(prefix)) {
    assert.equal(retype(from, type), p + "text", `${from} -> ${type}`);
  }
  // Lists and paragraphs keep their indentation; headings and quotes drop it.
  const indented = { paragraph: "  ", todo: "  - [ ] ", bullet: "  - ", numbered: "  1. ", h2: "## ", quote: "> " };
  for (const from of ["  note", "  - note", "  * [x] note", "  3. note", "  4) note"]) {
    for (const [type, p] of Object.entries(indented)) assert.equal(retype(from, type), p + "note", `${from} -> ${type}`);
  }
  assert.equal(retype("\t- note", "bullet"), "\t- note");
  assert.equal(retype("\tnote", "todo"), "\t- [ ] note");
  assert.equal(retype("-  two  spaces ", "h1"), "#  two  spaces ");
  assert.equal(retype("- ", "h2"), "## ");
});

test("retype returns the input when it is not a one-line block or the type is unknown", () => {
  assert.equal(retype("a\nb", "bullet"), "a\nb");
  assert.equal(retype("> a\n> b", "paragraph"), "> a\n> b");
  assert.equal(retype("text", "code"), "text");
  assert.equal(retype("text", undefined), "text");
  for (const raw of ["---", "<empty-block/>", "| a |", "```"]) assert.equal(retype(raw, "bullet"), raw);
});

test("continuation gives the prefix of the block Enter creates, with the same indentation", () => {
  const next = (raw) => continuation(parseBlocks(raw)[0]);
  assert.equal(next("- a"), "- ");
  assert.equal(next("* a"), "* ");
  assert.equal(next("+ a"), "+ ");
  assert.equal(next("\t\t- nested"), "\t\t- ");
  assert.equal(next("  * nested"), "  * ");
  assert.equal(next("- [x] done"), "- [ ] ");
  assert.equal(next("  * [ ] open"), "  - [ ] ");
  assert.equal(next("1. a"), "2. ");
  assert.equal(next("9. a"), "10. ");
  assert.equal(next("3) a"), "4) ");
  assert.equal(next("  99) a"), "  100) ");
  for (const raw of ["# h", "text", "  text", "> q", "---", "```\ncode\n```", "| a |"]) assert.equal(next(raw), "", raw);
});

test("slashQuery finds a /word at the cursor after a one-character edit", () => {
  assert.deepEqual(slashQuery("", "/"), { start: 0, query: "" });
  assert.deepEqual(slashQuery("/", "/a"), { start: 0, query: "a" });
  assert.deepEqual(slashQuery("/a", "/as"), { start: 0, query: "as" });
  assert.deepEqual(slashQuery("buy milk ", "buy milk /"), { start: 9, query: "" });
  assert.deepEqual(slashQuery("buy  milk", "buy / milk"), { start: 4, query: "" });
  assert.deepEqual(slashQuery("/h", "/h1"), { start: 0, query: "h1" });
  assert.deepEqual(slashQuery("/títul", "/título"), { start: 0, query: "título" });
  // Inserting before text that follows: the cursor is right after the typed character.
  assert.deepEqual(slashQuery("a b", "a /b"), { start: 2, query: "" });
  assert.deepEqual(slashQuery("a\tb", "a\t/b"), { start: 2, query: "" });
  // Deleting back to the slash keeps the menu open; deleting the slash or going past it closes it.
  assert.deepEqual(slashQuery("/as", "/a"), { start: 0, query: "a" });
  assert.deepEqual(slashQuery("/a", "/"), { start: 0, query: "" });
  assert.equal(slashQuery("/", ""), null);
  assert.equal(slashQuery("x /", "x "), null);
  assert.equal(slashQuery("x /a", "x a"), null);
  assert.deepEqual(slashQuery("/as", "/s"), { start: 0, query: "" });
});

test("slashQuery gives null for a slash inside a word, a space, a paste or any other edit", () => {
  assert.equal(slashQuery("a", "a/"), null);
  assert.equal(slashQuery("a/", "a/b"), null);
  assert.equal(slashQuery("http:/", "http://"), null);
  assert.equal(slashQuery("/as", "/as "), null);
  assert.equal(slashQuery("/as", "/as-"), null);
  assert.equal(slashQuery("", "/ab"), null);
  assert.equal(slashQuery("x", "x/ab"), null);
  assert.equal(slashQuery("/a", "/abc"), null);
  assert.equal(slashQuery("/abc", "/"), null);
  assert.equal(slashQuery("/abc", "/x"), null);
  assert.equal(slashQuery("/a", "/b"), null);
  assert.equal(slashQuery("/a", "/a"), null);
  assert.equal(slashQuery("note", ""), null);
  assert.equal(slashQuery("hello world", "hello /"), null);
  assert.equal(slashQuery(undefined, "/"), null);
  assert.equal(replaceBlock(undefined, { from: 0, to: 0, raw: "" }, "x"), null);
});

test("commands filters by prefix of any keyword, in English or Spanish, ignoring case and accents", () => {
  const ids = (q) => commands(q).map((c) => c.id);
  assert.deepEqual(ids(""), ["paragraph", "h1", "h2", "h3", "todo", "bullet", "numbered", "quote"]);
  assert.deepEqual(ids("p"), ["paragraph", "page"]);
  assert.deepEqual(ids("pág"), ["page"]);
  assert.deepEqual(ids("subp"), ["page"]);
  assert.deepEqual(commands("page"), [{ id: "page", label: "Page" }]);
  assert.deepEqual(commands("")[1], { id: "h1", label: "Heading 1" });
  assert.deepEqual(ids("h"), ["h1", "h2", "h3", "divider"]);
  assert.deepEqual(ids("h2"), ["h2"]);
  assert.deepEqual(ids("tit"), ["h1", "h2", "h3"]);
  assert.deepEqual(ids("títu"), ["h1", "h2", "h3"]);
  assert.deepEqual(ids("TITULO"), ["h1", "h2", "h3"]);
  assert.deepEqual(ids("tarea"), ["todo"]);
  assert.deepEqual(ids("todo"), ["todo"]);
  assert.deepEqual(ids("lis"), ["bullet", "numbered"]);
  assert.deepEqual(ids("num"), ["numbered"]);
  assert.deepEqual(ids("q"), ["quote"]);
  assert.deepEqual(ids("sep"), ["divider"]);
  assert.deepEqual(ids("hr"), ["divider"]);
  assert.deepEqual(ids("Text"), ["paragraph"]);
  assert.deepEqual(ids("xyz"), []);
  assert.deepEqual(ids("headings"), []);
});

test("retype gives a blank line the new marker", () => {
  assert.equal(retype("foo", "h2"), "## foo");
  assert.equal(retype("- [x] foo", "bullet"), "- foo");
  assert.equal(retype("- ", "quote"), "> ");
  assert.equal(retype("", "todo"), "- [ ] ");
  assert.equal(retype("  ", "numbered"), "1. ");
  assert.equal(retype("", "paragraph"), "");
});

test("editParts splits an editable one-line block into its markdown prefix and its text", () => {
  const parts = (raw) => editParts(parseBlocks(raw)[0]);
  assert.deepEqual(parts("plain text"), { prefix: "", text: "plain text" });
  assert.deepEqual(parts("  indented"), { prefix: "  ", text: "indented" });
  assert.deepEqual(parts("## Title"), { prefix: "## ", text: "Title" });
  assert.deepEqual(parts("- item"), { prefix: "- ", text: "item" });
  assert.deepEqual(parts("\t* nested"), { prefix: "\t* ", text: "nested" });
  assert.deepEqual(parts("12) step"), { prefix: "12) ", text: "step" });
  assert.deepEqual(parts("- [x] done"), { prefix: "- [x] ", text: "done" });
  assert.deepEqual(parts("  - [ ] open"), { prefix: "  - [ ] ", text: "open" });
  assert.deepEqual(parts("> quoted"), { prefix: "> ", text: "quoted" });
  assert.deepEqual(parts("- "), { prefix: "- ", text: "" });
  assert.deepEqual(parts("- [ ] "), { prefix: "- [ ] ", text: "" });
  assert.deepEqual(parts("-  two spaces "), { prefix: "- ", text: " two spaces " });
});

test("an empty to-do as Notion writes it, without the space after the box, is a to-do whose prefix gets that space", () => {
  const [b] = parseBlocks("\t- [ ]");
  assert.deepEqual([b.type, b.label, b.done, b.depth], ["todo", "", false, 1]);
  assert.deepEqual(editParts(b), { prefix: "\t- [ ] ", text: "" });
  assert.equal(toggleTodo("\t- [ ]", 0, ""), "\t- [x]");
});

test("indentBlock nests a block and its children under the block above, and takes them out again", () => {
  const text = "- [ ] a\n- [ ] b\n\t- [ ] c\nplain\n# H\nafter";
  const at = (t, line) => parseBlocks(t).find((b) => b.from === line);
  const inner = "- [ ] a\n\t- [ ] b\n\t\t- [ ] c\nplain\n# H\nafter";
  assert.equal(indentBlock(text, at(text, 1), 1), inner);
  assert.equal(indentBlock(inner, at(inner, 1), -1), text);
  assert.equal(indentBlock("a\n  b", at("a\n  b", 1), -1), "a\nb");
  // Nothing above to go under, already one level below it, at the left edge, or not a block that nests.
  assert.equal(indentBlock(text, at(text, 0), 1), text);
  assert.equal(indentBlock(inner, at(inner, 2), 1), inner);
  assert.equal(indentBlock(text, at(text, 3), -1), text);
  assert.equal(indentBlock(text, at(text, 4), 1), text);
  assert.equal(indentBlock(text, at(text, 5), 1), text);
  assert.equal(indentBlock(text, { ...at(text, 1), raw: "- [ ] old" }, 1), null);
});

test("editParts gives blank and empty blocks an empty prefix, so typing replaces the whole line", () => {
  for (const raw of ["", "   ", "<empty-block/>"]) assert.deepEqual(editParts(parseBlocks("a\n" + raw)[1]), { prefix: "", text: "" }, JSON.stringify(raw));
});

test("editParts gives null for blocks that are not edited in place", () => {
  for (const raw of ["> a\n> b", "```\ncode\n```", "| a |\n| - |", "---", "<callout>\nx\n</callout>", '<page url="https://notion.so/c0ffee0012344abc8def0123456789ac">T</page>']) {
    assert.equal(editParts(parseBlocks(raw)[0]), null, raw);
  }
  assert.equal(editParts(undefined), null);
});

test("editParts prefix plus text is always the block's raw line", () => {
  const text = "# T\n- a\n  1. b\n- [ ] c\n> q\nplain\n\n   indented";
  for (const b of parseBlocks(text)) {
    const e = editParts(b);
    if (e && b.type !== "blank") assert.equal(e.prefix + e.text, b.raw);
  }
});

test("a <br> inside a block is a newline in the field and is written back as <br>, so the block stays one line", () => {
  const [b] = parseBlocks("- [ ] buy milk<br>and bread<br/>today");
  const { prefix, text } = editParts(b);
  assert.equal(fromBreaks(text), "buy milk\nand bread\ntoday");
  assert.equal(prefix + toBreaks(fromBreaks(text)), "- [ ] buy milk<br>and bread<br>today");
  assert.equal(fromBreaks("a<BR />b<br>c"), "a\nb\nc");
  assert.equal(toBreaks("a\r\nb\n"), "a<br>b<br>");
  assert.deepEqual(parseBlocks(`x\n${toBreaks("one\ntwo")}\ny`).map((x) => x.type), ["paragraph", "paragraph", "paragraph"]);
  // A paragraph that starts with a line break is still a paragraph, not a tag.
  const [lead] = parseBlocks(toBreaks("\nafter"));
  assert.deepEqual([lead.type, fromBreaks(editParts(lead).text)], ["paragraph", "\nafter"]);
});

test("the block menu offers what applies to each block, and its edits touch only that block's lines", () => {
  const db = '<database url="https://app.notion.com/p/00000000000000000000000000000003">D</database>';
  const text = `# T\n> a<br>b\n${TAG}\n${db}\n<callout>\n\t${TAG}\n</callout>\n\n\`\`\`\ncode\n\`\`\``;
  const [h, q, p, d, call, blank, code] = parseBlocks(text);
  const offers = (b) => Object.keys(blockActions(b)).filter((k) => blockActions(b)[k]);
  assert.deepEqual(offers(h), ["turn", "duplicate", "move", "delete"]);
  assert.deepEqual(offers(q), ["turn", "duplicate", "move", "delete"]);
  assert.deepEqual(offers(p), ["open", "move", "delete"]);
  assert.deepEqual([offers(d), offers(call)], [[], []]);
  assert.deepEqual(offers(blank), ["delete"]);
  assert.deepEqual(offers(code), ["duplicate", "move", "delete"]);
  assert.equal(insertAfter(text, code, code.raw), `${text}\n${code.raw}`);
  assert.equal(insertAfter(text, h, h.raw).split("\n").slice(0, 3).join("\n"), "# T\n# T\n> a<br>b");
  assert.equal(replaceBlock(text, q, null), text.replace("> a<br>b\n", ""));
  assert.equal(replaceBlock(text, q, retype(q.raw, "bullet")), text.replace("> a<br>b", "- a<br>b"));
});

test("nextEditable finds the closest editable block before or after a line", () => {
  const blocks = parseBlocks("# T\n```\nx\n```\ntext\n---\n| a |\n- last");
  const at = (b) => b?.from;
  assert.equal(at(nextEditable(blocks, 4, -1)), 0);
  assert.equal(at(nextEditable(blocks, 4, 1)), 7);
  assert.equal(nextEditable(blocks, 0, -1), undefined);
  assert.equal(nextEditable(blocks, 7, 1), undefined);
  assert.equal(at(nextEditable(blocks, 1, 1)), 4);
  assert.equal(nextEditable([], 0, 1), undefined);
});

test("clickOffset maps a click on the drawn block to the field text, a click past a line's end to that end", () => {
  // At size 10 a glyph is taken as 4.5 px wide, so x = 4.5 * n is visible character n.
  const at = (text, x, y = 5, width = 400, height = 20) => clickOffset(text, { x, y, width, height }, 10);
  assert.equal(at("hello world", 300), 11);
  assert.equal(at("hello world", 9), 2);
  assert.equal(at("", 50), 0);
  // Markup draws nothing: **, a link's brackets and target, code marks.
  assert.equal(at("**bold** text", 9), 4);
  assert.equal(at("**bold** text", 300), 13);
  const link = "see [docs](https://x.y/z) now";
  assert.equal(at(link, 27), 7);
  assert.equal(at(link, 4.5 * 9), link.indexOf("now"));
  assert.equal(at(link, 300), link.length);
  assert.equal(at("`x` y", 4.5 * 2), 4);
  assert.equal(at("snake_case _it_", 4.5 * 6), 6);
  // One row per line, sharing the height; past a line's end is that line's end.
  assert.equal(at("first\nsecond line", 999, 30, 400, 40), "first\nsecond line".length);
  assert.equal(at("first\nsecond line", 999, 5, 400, 40), 5);
  assert.equal(at("first\nsecond line", 9, 30, 400, 40), 8);
  // A line wider than the box wraps every 10 glyphs here (45 px).
  assert.equal(at("aaaaaaaaaabbbbb", 9, 30, 45, 40), 12);
  assert.equal(at("aaaaaaaaaabbbbb", 999, 30, 45, 40), 15);
  assert.equal(at("aaaaaaaaaabbbbb", 999, 5, 45, 40), 10);
});

test("font_size sets text and grows text-holding sizes; scale sets icons and heights, not text", () => {
  const schema = JSON.parse(readFileSync(join(here, "../mods/notion-notes/mod.schema.json"), "utf8")).properties.settings.properties;
  setSizes(schema.scale.default, schema.font_size.default);
  assert.deepEqual(ui, { text: TEXT, size: { ...BOX, ...ICON } });
  assert.deepEqual([ui.text.title, ui.text.body, ui.size.header, ui.size.row, ui.size.icon], [22, 13, 42, 26, 14]);
  setSizes(1, 16.25);
  assert.deepEqual([ui.text.title, ui.text.body, ui.size.header, ui.size.row, ui.size.icon], [27.5, 16.25, 53, 33, 14]);
  setSizes(1.25, 13);
  assert.deepEqual([ui.text.title, ui.text.body, ui.size.header, ui.size.row, ui.size.icon], [22, 13, 53, 33, 18]);
  assert.ok(Object.values(ui.size).every(Number.isInteger));
  setSizes(9, "big");
  assert.deepEqual([ui.text.body, ui.size.icon], [13, 22]);
  setSizes(1, 13);
});
