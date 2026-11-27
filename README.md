# ChatGPT Chat Saver: export ChatGPT conversations to HTML and Markdown

**A free, open-source Chrome extension (and CLI) that saves any ChatGPT conversation or ChatGPT share link as
one offline HTML file that looks exactly like ChatGPT, or as clean Markdown with images and Mermaid diagrams.**
Edit the chat and delete the questions and answers you don't want before you save. Everything runs locally in your
browser. No account, no server, no tracking.

[![Download the Chrome extension](https://img.shields.io/github/v/release/atiqbitstream/chatgpt-chat-saver?label=download%20extension&style=for-the-badge&color=10a37f)](https://github.com/atiqbitstream/chatgpt-chat-saver/releases/latest)
![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)
![MIT license](https://img.shields.io/github/license/atiqbitstream/chatgpt-chat-saver?style=for-the-badge)

**In short:** open a ChatGPT chat, click the extension (or press **Alt+Shift+S**), remove what you don't need,
click **Save HTML** or **⤓ Markdown**, and the page goes back to normal ChatGPT.

## Features

- **Save ChatGPT as HTML that looks like ChatGPT.** It keeps the real ChatGPT markup, CSS, fonts, tables, code
  blocks, cards, badges and colour-coded diagrams. Light and dark mode both work.
- **Works offline forever.** Images are embedded in the file, so it never breaks when links expire.
- **Interactive quizzes keep working.** ChatGPT's quiz answers and feedback are recorded and replayed with no
  network access.
- **Export ChatGPT to Markdown.** Choose a `.zip` (`.md` plus an images folder, ideal for Git, Obsidian or
  Notion) or a single `.md` file. Flow diagrams become **Mermaid** code blocks.
- **Edit before you save.** Delete whole Q&A pairs, single questions or answers, any highlighted text or images,
  and fix typos. Everything is undoable.
- **Jump to any question.** A rail of dashes on the right, like ChatGPT's own, takes you straight to each
  question.
- **Fast.** The editor opens in about 2–3 seconds, and quizzes are recorded in the background.
- **Works with live chats and share links,** whether you're logged in or not: `chatgpt.com/c/…`,
  `chatgpt.com/share/…` and project chats.
- **Survives ChatGPT redesigns.** It doesn't rely on ChatGPT's class names. It finds the messages by their
  user/assistant tags, scrolls through long chats that only load part of the conversation at a time, and if all
  else fails saves the whole visible conversation.
- **Private by design.** It only runs on ChatGPT when you click it, and your conversation never leaves your
  computer.

## Install the Chrome extension

1. **Download** `chatgpt-chat-saver-extension-v*.zip` from the
   [latest release](https://github.com/atiqbitstream/chatgpt-chat-saver/releases/latest) and unzip it.
2. Open `chrome://extensions` and switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped `chatgpt-chat-saver` folder.
4. Pin it: puzzle-piece icon → 📌 next to **ChatGPT Chat Saver**.

It also works in other Chromium browsers that can load unpacked extensions, such as Edge, Brave, Arc, Opera and
Vivaldi.

## How to export a ChatGPT conversation

1. Open the conversation on [chatgpt.com](https://chatgpt.com), either your own chat or a share link.
2. Click the **ChatGPT Chat Saver** button, or press **Alt+Shift+S**.
3. The tab turns into the editor in **about 2–3 seconds**. If the chat has quizzes, they finish recording in the
   background (a small *Getting quizzes ready…* pill shows progress), so you can start editing right away.
4. Delete what you don't want, then click **Save HTML** or **⤓ Markdown**. If quizzes are still recording, saving
   waits for them, so the saved file always has working quizzes.
5. Pick where to save. The tab then reloads back to normal ChatGPT. **✕ Close** leaves without saving.

### Editor toolbar

| Button | What it does |
| --- | --- |
| **Turns** | Jump to any question or answer. |
| **– – – rail** (right edge) | One dash per question, like ChatGPT. Hover it to read your questions, click one to jump straight there. The dash for the question you're reading is highlighted. |
| **✂︎ Edit** (or press `E`) | Makes the conversation editable: **highlight any text, or click an image, and press Backspace/Delete**. You can also type to fix text. Each message also gets **Delete Q&A**, **Delete question/answer** and a select box, which stay in view while you scroll. Quizzes keep working and can be removed as a whole block. Click **Edit** again when you're done. |
| **Delete selected** | Removes every turn you ticked. |
| **↶ Undo** (`Ctrl/⌘+Z`) | One shared history: undoes text edits and deleted messages in order. |
| **◐** | Switches the theme: system → light → dark. Uses ChatGPT's real dark palette. |
| **⤓ Markdown** | Exports **.zip** (`.md` plus an images folder, best for Git) or a single **.md**. Flow diagrams become **Mermaid**. Quizzes become task lists with a collapsible **Show answer**. |
| **Save HTML** (`Ctrl/⌘+S`) | Writes the edited conversation to a new HTML file that you can edit again later. |

Click the title in the toolbar to rename the file. A saved HTML file opens with the same editor, so you can edit
it again later.

## Command-line tool (optional)

The same saver can also run from the command line. It's useful for archiving share links in bulk or from scripts.
It uses your local Google Chrome headless with a throw-away profile.

```bash
git clone https://github.com/atiqbitstream/chatgpt-chat-saver.git
cd chatgpt-chat-saver
npm install                      # installs puppeteer-core only and reuses your installed Chrome

node save-chat.mjs "https://chatgpt.com/share/<id>" --md     # HTML + Markdown into ./saved
node save-chat.mjs saved/my-chat.html --md                    # Markdown from an edited saved file
node save-chat.mjs saved/my-chat.html --upgrade               # refresh the viewer in old saves
```

The options are `--out DIR`, `--name NAME`, `--no-mermaid`, `--no-quiz` (faster), `--show` and `--verbose`.

## FAQ

### How do I save a ChatGPT conversation as HTML or PDF?

Install ChatGPT Chat Saver, open the chat and click **Save HTML**. You get one self-contained `.html` file that
looks exactly like ChatGPT and opens in any browser, even offline. For a PDF, open the saved HTML and use the
browser's **Print → Save as PDF**.

### How do I export ChatGPT to Markdown with images?

Click **⤓ Markdown → .zip**. The zip has a `.md` file plus an `images/` folder. Diagrams become Mermaid blocks,
which GitHub, GitLab, Obsidian and many other Markdown editors render.

### Can I delete some questions before exporting?

Yes. Click **✂︎ Edit**, then use **Delete Q&A** on any message, or highlight text and press Backspace. **Undo**
brings it back.

### Why not just copy ChatGPT's answer as Markdown?

ChatGPT now draws many answers as interactive components, such as cards, diagrams, badges and quizzes, instead
of plain Markdown. Copying them loses that layout. This tool saves the real rendered page, so it keeps the look,
and it also produces the best Markdown it can for Git.

### Is it safe? Does it send my chats anywhere?

No. It doesn't use analytics, a server or an account, and it contains no remote code. The extension runs only on
`chatgpt.com` / `chat.openai.com` when you click it. Its only network requests download the chat's own images from
OpenAI so the saved file works offline. The editor runs in a sandboxed frame with no access to the browser. The
code is short and open source, so you can read it.

### Does it work with ChatGPT share links?

Yes. It works with shared links (`chatgpt.com/share/…`) and with your own conversations (`chatgpt.com/c/…`).

### It says "Could not save this conversation". What now?

This only happens when no conversation is found on the page. Press **Copy details** on the error card and paste the result into
a [new issue](https://github.com/atiqbitstream/chatgpt-chat-saver/issues/new). It contains only the page's structure
(element and attribute names), never your conversation text.

## Permissions explained

| Permission | Why |
| --- | --- |
| `activeTab`, `scripting` | Run the saver on the ChatGPT tab when you click the button. On other sites the button shows a red **!**. |
| `chatgpt.com`, `chat.openai.com` | The only sites the saver works on. |
| `*.openai.com`, `*.oaiusercontent.com`, `*.oaistatic.com` | Download the chat's images and fonts into the saved file. |
| `downloads` | Save the file through Chrome's normal Save dialog. |
| `storage` | Remember one setting: whether to ask where to save. |

## Development

```bash
npm install
npm run build:ext                  # copy src/ into extension/lib/, then click ↻ in chrome://extensions
npm run test:ext -- <chatgpt-url>  # end-to-end test in headless Chrome: open → edit → Save HTML, Markdown zip, Close
npm run test:layouts               # offline test against copies of ChatGPT page layouts (test/fixtures/)
npm run pack:ext                   # build the release zip in dist/
```

| Path | Purpose |
| --- | --- |
| `extension/` | The Chrome extension. `background.js` handles the button, image download and Save dialog. `content.js` handles the progress card, the overlay and the reload back to ChatGPT. `sandbox.html`/`sandbox.js` run the editor. `lib/` is generated from `src/`. |
| `src/capture.js` | Runs inside the ChatGPT page: DOM snapshot, CSS pruning, quiz recording. |
| `src/page.js` | Builds the final self-contained HTML file. The CLI and the extension share it. |
| `src/editor.js`, `src/editor.css` | The viewer and editor inside every saved file: edit and undo, question rail, theme, quiz replay, Markdown export. |
| `save-chat.mjs` | The CLI. |
| `scripts/` | Build, pack, end-to-end test and icon scripts. |

**Limitations:** quiz replay supports ChatGPT's standard quiz pattern (radio questions plus Check / Try again).
Other interactive widgets are saved in their starting state. Saved HTML is a few MB, mostly embedded images. If
ChatGPT changes its page structure, please [open an issue](https://github.com/atiqbitstream/chatgpt-chat-saver/issues).

Contributions and ⭐ stars are welcome. They help other people find the tool.

## License

[MIT](LICENSE). ChatGPT Chat Saver is an independent open-source project. It is not affiliated with, endorsed by,
or sponsored by OpenAI. "ChatGPT" is a trademark of OpenAI and is used here only to describe what the tool works
with.
