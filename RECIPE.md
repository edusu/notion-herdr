# Notion notes

A Notion page as an editable note inside Herdr. A side panel shows the page mapped to the space you are in; you read and edit it block by block (text, to-dos, lists, callouts, toggles, subpages, inline databases) or as plain markdown, and edits upload to Notion a few seconds after you stop typing. A picker dialog searches the workspace, maps a page to the space or creates one, and any page can also open as a pane beside the terminals. Everything goes through the Notion CLI (`ntn`); nothing is overwritten when the page changed in Notion meanwhile.

![Notion notes](preview.png)

## What you see

All sizes are at the defaults (main text 13 px, scale 1); every color is a Herdr theme color by name, so it follows the person's theme.

**Panel** (a layout block), top to bottom, on `background`:

1. Header, 42 px high, 14 px side padding, 8 px gaps, 1 px `border` line below. Left: "Notes", semibold. Then the page title, right-aligned, 12 px, `muted` (`foreground` on hover), truncated; "Choose note" when the space has none. Then the status, 11 px `dim`: "Synced", "Not synced", "Syncing…", "Read-only: partial page" or "Read-only: open in another view". Then four buttons, shown once a note is open: refresh (circular arrows), "Markdown" / "Read", copy link, open in Notion. Buttons are 26 px high, radius 6, 1 px `input` border on `raised`, 12 px text; icon buttons hold a 14 px icon with 6 px side padding, text buttons 10 px. A primary button is `solid` with `solid_foreground` text. Hover dims a button to 0.88 opacity.
2. Error line, only when something failed: 11 px, `ansi1`, 14 px / 6 px padding.
3. Conflict bar, only on a conflict: `raised`, "Changed in Notion" in 12 px `blocked`, then "Reload" and a primary "Overwrite".
4. Page title: its emoji icon (if it has one) and the title, 22 px semibold, 14 px side padding, 12 px above; "Untitled" in `dim` when empty.
5. Body, scrolling. In **Read**: the blocks, 14 px side / 10 px vertical padding, 4 px apart. In **Markdown**: one markdown editor (no line numbers, soft wrap, the person's terminal font), 6 px padding.

With no note mapped the body is centered: "No note for this space" in `dim` over a primary "Choose note" button. While a note loads: "Loading note…".

**Read blocks.** Every top-level block has an 18 px gutter on its left with a six-dot handle (14 px, `muted`) that shows only while the pointer is on that block. Nested blocks indent 18 px per level.

- Headings: 22 / 18 / 15 px. Paragraphs: 13 px, with bold, inline code and links drawn.
- To-do: a 15 px box, radius 4, 1 px `border` on `background`; ticked it is `accent` with a "✓" in `accent_foreground`, and its text is `dim` and struck through.
- Bullets "•" and numbers in `muted`. Quote: 2 px `border` bar on the left, text `muted`. Code: `raised` box, radius 6. Divider: 1 px `border` line.
- Callout: `raised` box, radius 8, 10 px padding, its emoji icon on the left. Toggle: "▸" / "▾" in `muted` and its summary; the contents show indented when open.
- Subpage: a 28 px row "📄 Title", radius 6, `hover` background on hover. Database: a "🗃️ Title" row, and for an inline database a table under it: column names (12 px `muted`, line below), then up to 50 rows, 26 px high, the title column first and twice as wide. `select` and `status` values are pills (radius 10, 1 px border and text in the option's color, on `raised`); an unticked checkbox is "☐". Under the rows: "+ New", and "Showing first 50 · Open in Notion" when there are more.
- Under the last block, a clickable area at least 64 px high; an empty note shows "Click to write" there.
- Menus (the `/` menu, the block menu, a cell's options): 220 px wide (cell options 200), `popover`, radius 8, 1 px `border`; rows 26 px high, radius 4, `hover` when highlighted.

**Pane** (the same view for one page): Herdr's own pane header, then a 34 px row with status and the buttons, with a "To panel" button before "Markdown". No "Notes" label; the title shows only in the 22 px row.

**Picker** (dialog, 620 px wide, `popover`, 18 px padding): heading "Notion notes" (15 px semibold) with a hint on the right ("↵ panel · ⌘↵ pane", "Loading…", "Creating…"); a 36 px search field, radius 9, 1 px `accent` border; then rows, 32 px high, radius 7, the highlighted one on `hover`: a note icon, the title, and on the right the parent's name and the last edit ("Inbox · 5m", "3h", "2d", then a date) in 11 px `dim`. The page mapped to this space is semibold with an `accent` icon and "this space". The last row is "+ Create "<typed title>"". At most 11 rows show; more scroll.

## How it behaves

The mod shows no agents and reads no agent status: working, blocked, done and idle change nothing here.

**Which note.** The panel shows the page mapped to the active space's folder (or, for a local space, to the nearest mapped parent folder) and follows space changes. Clicking the header title or "Choose note" opens the picker.

**Picker.** Empty query: the configured data source's pages, or recently edited pages. Typing searches the workspace after 300 ms. ↑/↓ move, Enter maps the page to this space and shows it in the panel, ⌘Enter (or ⌘-click) opens it in a pane to the right, Esc closes. The Create row makes a page with the typed title ("Untitled" if empty); with more than one configured parent it first lists them under "Create "…" in…".

**Saving and sync.** Typing is saved locally every 0.8 s and uploaded 3 s after typing stops, and when the panel leaves the note. Before each upload the page is read and compared with what was last read; if Notion changed, nothing is written and the conflict bar appears: Reload takes Notion's version, Overwrite uploads anyway. A shown note is read again every 30 s (not while the Herdr window is hidden, nor while unsent edits or an open block exist); the refresh button reads at once. Edits left unsent when Herdr closes upload at the next start, one note at a time, with the same check. A failed upload shows an error and waits for the next edit before retrying.

**Read-only notes.** A page Notion returns truncated or with unsupported blocks, a note over 340,000 characters, and a page already open in another view open read-only: no handles, no block or title editing, to-dos not clickable. The second view takes over when the first closes.

**Read mode, text blocks.** A click on a paragraph, heading, list item, to-do, one-line quote or empty line opens it as a text field holding only its text (the marker stays outside), the cursor about where the click was (past a line's end: that end); ⌘-click is left alone. The field saves on blur or Esc.

- Enter saves and starts a block below, continuing a bullet, numbered or to-do list; on an empty list item it un-nests it or turns it into a paragraph. Shift+Enter is a line break inside the block.
- Tab nests the block (with the blocks nested under it) under the one above; Shift+Tab un-nests. Only paragraphs and list items nest.
- Backspace on an empty field turns a list item, heading or quote into a paragraph, and deletes an empty paragraph, moving to the end of the block above.
- ↑/↓ on the field's first/last line save and move to the previous/next editable block.
- A click below the last block writes at the end; the new line is only added once something is typed.
- If the block changed in Notion while open, the field stays with "This block changed in Notion; copy your text or discard it" and a Discard button. If the view goes away then, the text shows as a "Not saved" error in the next note view.

**`/` menu.** Typing `/` at the start of the field or after a space lists up to eight commands under the field: Text, Heading 1-3, To-do, Bulleted list, Numbered list and Quote at first; typing filters (English and Spanish words) and is how Divider (`/div`) and Page (`/page`) come up, ↑/↓ and Enter or a click pick, Esc closes. A type keeps the block's text; Divider adds a line below; Page creates a subpage titled with the block's text, puts its link in the block's place and opens it in a pane to the right.

**Handle.** Dragging it moves the block: a 2 px `accent` line shows where it lands and the block fades to 0.4; Esc or leaving the list cancels. A click on it opens the block menu with what applies: Open (a page), Turn into › (the eight text types), Duplicate, Move to… (the picker titled "Move to…", Enter moves the block to the end of that page), Delete. Delete on a subpage asks "Delete page?" in `ansi1` first, then moves it to Notion's trash.

**Other blocks.** A to-do's box ticks or unticks it. A toggle's row opens and closes it. A subpage or a database row opens in a pane to the right on click and in Notion on ⌘-click; a database title opens in Notion. In a table, a click on a cell edits it: a checkbox flips; `select` and `status` open their options (select also "Empty"); text, number, url, email and phone open a field (Enter or blur saves, Esc discards). A cell is at 0.5 opacity until Notion confirms; an error shows under its row. "+ New" asks for a title, creates the row and opens it in a pane.

**Header.** Click the 22 px title to rename the page (Enter or blur saves, Esc cancels). "Markdown" / "Read" switches view and is remembered. The link button copies the page's https URL, ⌘-click copies its id, with a toast. The open button opens the page in the Notion app, or in the browser if there is no app. "To panel" (pane only) maps the page to this space, shows the panel and closes the pane.

## Built from

One mod, `mods/notion-notes/`, no layout of its own and no shipped mods. One `View` class with three modes chosen at `init` from `props()`: `page` set → pane; `overlay` set → picker; neither → panel. Picker props: `query` (initial text), `move` (a token: list pages only and answer a Move to) and `from` (the page to leave out).

- `mod.json`: `{ "place": "none", "title": "Notion notes", "overlay": { "kind": "dialog", "width": 620 } }`, plus the person's `settings`: `parents` (`[{ name, ref }]`, ref `page:<id>` / `database:<id>` / `data-source:<id>`; default `[]`), `datasource` (default `""`), `ntn` (default `"ntn"`), `font_size` (9-24, default 13), `scale` (0.8-1.6, default 1). `mod.schema.json` describes them.
- `main.js`: the view, the save/upload/refresh chain, panel/pane header. `read.js`: Read mode. `picker.js`: the dialog. `blocks.js`: pure markdown → blocks parser and the text edits (replace, insert, move, indent, retype, toggle to-do, `/` query), every block as `{ type, from, to, raw }` over line numbers. `notion.js`: the `ntn` client, the upload decision, id checks; no Herdr imports. `store.js`: file paths, `map.json`, settings. `ui.js`: the size table scaled by `font_size` and `scale`.
- Art: five Lucide icons as SVG files (`file-text` as `notes.svg`, `external-link`, `link`, `refresh-cw` as `refresh.svg`, `grip-vertical`), ISC, with `LICENSE-lucide`.
- `gpui-kit`: `View`, `div`, `svg`. `gpui-base`: `v_flex`, `h_flex`, `Editor`/`EditorState` (Markdown view, `language: "md"`), `Textarea`/`TextareaState` (the open block, `set_auto_grow(1, 100)`), `Input`/`InputState`, `TextView.markdown(id, text).selectable(true)` per block, `Checkbox`, `Collapsible`, `Popup` (anchor `bottom_left`) for menus, `ScrollHandle`.
- `herdr`: `exec`, `theme`, `settings`, `props`, `run`, `shared`/`setShared`, `layout`, `panes`, `focused`, `spaces`, `window`, `home`, `appHome`, `readTextFile`, `writeTextFile`, `notify`, `openOverlay`, `closeOverlay`; `fs/promises` `mkdir` and `readdir`; `localStorage` key `view`. Commands: `mod.open {name}`, `pane.split {direction: "right", mod, props: {page}}`, `pane.close {pane}`, `layout.show {id}`, `layout.select {stack, child}`.
- Shared keys: `notion-notes.map` (bumped after `map.json` changes so every copy reads it again) and `notion-notes.move` (`{ token, id }`, the picker's answer to Move to).
- Programs, always with ids and titles as separate arguments and a 60 s timeout:
  - `ntn pages get <id> --json`: open, refresh, and before every upload.
  - `sh -c '"$1" pages edit "$2" --json < "$3"' sh <ntn> <id> <file>`: upload. Never `--allow-deleting-content`.
  - `ntn pages create --json --content=<frontmatter with title> [--parent <ref>]`.
  - `ntn datasources query <id> --limit 50 --json`; `ntn api v1/data_sources/<id>` (columns); `ntn api v1/search -d <json>` (pages, and once per session data sources, to name parents).
  - `ntn api v1/pages/<id> -X PATCH -d <json>` (a cell, the title, `in_trash: true`); `ntn api v1/pages -d <json>` (new row); `ntn api v1/pages/<id>` (parent check); `ntn api v1/pages/<id>/move -d <json>`; `ntn api v1/pages/<id>/markdown -X PATCH -d <json>` with `insert_content` at the end (Move to).
  - `open notion://www.notion.so/<id>`, falling back for the session to `open <https url>`.
- Files, all under `~/.config/herdr-app/notion-notes/`: `map.json` (space folder, `machine:folder` when remote, → page id), `<id>.md` (local copy), `<id>.json` (`{ base, title, icon, url, pending, partial }`), `<id>.upload.md`, `draft.txt`.
- `keys.json`: `"cmd-shift-n": "mod.open:notion-notes"` opens the picker.
- Layout: add a block `{ "id": "notion-notes", "type": "block", "content": { "mod": "notion-notes" } }` to the person's own side panel or stack.
- Outside the mod folder: `bin/notion-note-append` (node, appends stdin to a folder's mapped note; refuses while the note is `pending`) and `tests/self-check.mjs` with `tests/fake-ntn.mjs`, which run `notion.js` and `blocks.js` under plain node.

## Watch out

- Write state outside the mod folder: a save inside `mods/notion-notes/` hot-reloads the mod.
- `exec` has no stdin, so the upload goes through `sh` with the file redirected. Run from a shell, `ntn` waits on an open stdin: close it (`< /dev/null`).
- `ntn pages edit` strips a leading frontmatter block and rejects empty markdown: upload behind an empty `---\n---\n` block, and send `<empty-block/>` for an empty note. `ntn pages create` takes a separate `--content` value starting with `---` for a flag: join it with `=`.
- Compare content, not `last_edited_time`: Notion rounds it to the minute. Take the new base from the edit's own output; a separate read afterwards could adopt someone else's edit as base and the next upload would delete it.
- Uploads always send the editor's text, never text rebuilt from blocks. Every Read-mode change is a line edit on that text, and each one first checks the block's lines still hold its `raw` (else it is stale and nothing is written).
- Notion refuses an upload that drops a `<page>` or `<database>` tag. After creating, trashing or moving a subpage, read the parent again and adopt it as base only when it differs by exactly that one line.
- Notion silently creates an unknown `select` option and resets a cleared `status` to its default: accept only the schema's options, and offer "Empty" for `select` only.
- `readTextFile` reads at most 1 MiB: notes over 340,000 characters are read-only and never saved locally.
- Local files and Notion calls each run on their own serial queue, so a slow upload never holds back saving. Write the meta (with `pending`) before the text.
- A hidden layout block gets no renders and is told nothing when shown: the 800 ms timer checks `layout()` (each node's `hidden`, each stack's `active`) to know the panel is on screen. A mod pane is not told its own pane id: "To panel" closes the note pane of the focused tab, and with several it asks the person to close it.
- The app's Tab moves focus before a key handler runs: bind `tab` / `shift-tab` to actions in the field's own key context with `cx.bind_keys`. Enter arrives as a `change` (its newline) and then `submit`: strip the newline, and keep the `/` menu alive across that change.
- Release an input state about 300 ms after closing it: closing can run inside its own `submit` or `blur`. The press that closes a menu is followed by a click on what was under it: ignore a reopen within 400 ms.
- Module scope is shared by every copy of the mod: page owners, read times and the start-up sweep live there on purpose.
- A `---` divider right under a text line reads as a heading: write `***`.
- Limits: 50 database rows and no view filters, sorting or column order; 8 `/` menu rows; 11 picker rows; search returns 50 pages. Toggle open state is kept by line number and not saved.
- Not editable in Read (use Markdown): code blocks, multi-line quotes, tables, text inside callouts and toggles, columns and other tags (drawn as plain markdown). Only top-level blocks drag; the list does not scroll while dragging. Image page icons are not drawn. Database cells are last-write-wins, outside the conflict check.
- Untested: whether a whole-page upload drops comments attached to blocks.
- Assumes `ntn` is installed and logged in (`ntn whoami`), macOS `open`, and a layout the person adds the block to. The Better Tabs button in `README.md` is optional.

## Done when

- `herdr-app check mods/notion-notes` passes, and `node tests/self-check.mjs` passes.
- A space with no note shows "No note for this space"; choosing a page in the picker shows it in the panel, and switching space and back shows it again.
- Typing in a block shows "Not synced", then "Syncing…", then "Synced" about 3 s after the last key, and the text is in Notion.
- Editing the page in Notion and then typing in Herdr before the next refresh shows "Changed in Notion"; Reload and Overwrite each do what they say.
- Ticking a to-do strikes it through and it is ticked in Notion.
- `/` lists eight commands; "Heading 2" keeps the text; `/page` offers Page, which creates a subpage and opens it in a pane.
- Dragging a handle moves the block where the line shows; a click on it opens the block menu.
- ⌘Enter in the picker opens a pane; its "To panel" shows the note in the panel and closes the pane.
- The same page open in panel and pane reads "Read-only: open in another view" in the second.
- Quitting Herdr within 3 s of typing and starting it again uploads the edit without opening the note.
