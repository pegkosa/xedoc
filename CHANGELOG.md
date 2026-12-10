# Changelog

## 0.7.7 - 2026-12-10

- Message box: **↑** on the first line shows your earlier messages of this chat, newest first; **↓** on the last line goes back, and after the newest one your unsent text returns.
- Message box: **Ctrl+Z** and **Ctrl+Y** also undo and redo the changes Xedoc makes in the box, for example the text it removes after sending, a chosen command or an edited message.
- Calmer steps: a thin line on the left with a dot for each step (green: done, red: failed, blue: running). Each step is one line that says what it did (**Run**, **Read**, **Search**, **List**, **Edit**) and with which command or file; an edit also shows its added and removed lines. Click a step to see what went in and what came out: in **Detailed** as IN and OUT boxes, in **Brief** as plain text.
- The "You" and "Xedoc" labels above the messages are gone (screen readers still read them).
- **Latest**: when you scroll up in a long chat, this button takes you back to the end.
- Code in answers is a little bigger, and the message box hint also mentions **@** for files.
- **Speak instead of typing**: with the new companion extension **Xedoc Voice** installed, a microphone button appears in the message box, above Send. Click it and speak (it turns blue, shows a timer, and a live waveform of your voice fills the box), click again, and Xedoc puts the text in the box; it replaces the box text, and **Ctrl+Z** brings the old text back. **Esc** cancels; while you dictate, the box is one row and nothing is sent. Xedoc sends the recording to OpenAI's speech-to-text service with your OpenAI key; with a ChatGPT sign-in it asks once for a key.
- **Ctrl+Alt+M** (Cmd+Alt+M on macOS) starts and stops dictation in a chat; change it in **Keyboard Shortcuts** with the command **Xedoc: Start or Stop Dictation**.
- **Settings → Voice**: without Xedoc Voice, **Get Xedoc Voice…** opens it in the Extensions view; with it, the card shows the shortcut and **Change shortcut…**.

## 0.7.6 - 2026-12-09

- While you scroll through an answer, the message that started it stays at the top of the chat, shortened to 3 lines; **Show more** and **Show less** open and close it.

## 0.7.5 - 2026-12-09

- File links open at once: Xedoc now asks Codex to write every file with its full path from the chat's folder (as a link, with the line), so a click opens it at once. A file that is not in the chat's folder is no longer searched by itself, which was slow in big folders: a note offers **Search the folder** instead.
- MCP page: **Add server…** opens a form. Enter a name and the command of a program on this PC, or a web address (with an optional token variable and headers), then **Save and test**: Xedoc checks the values, adds the server to its settings and tests it at once. Your typing is kept while the server list refreshes.
- **Import from Claude** (MCP page and Settings): reads the MCP servers of Claude Code (this folder, the project's `.mcp.json`, your user settings) and Claude Desktop, and adds the ones you choose. `${NAME}` values become environment variables that Codex passes through. SSE servers are not offered, because Codex cannot use them.
- Links in answers have no underline; it appears when the mouse is over them. A link to lines shows them in its text, `file.txt:50` or `file.txt:60-80`, and a range opens with the lines selected.
- Settings → MCP servers also has **Add server…**: it opens the MCP page with the form ready.
- After the Codex path changes, a late "Backend transport is closed." popup no longer appears.

## 0.7.4 - 2026-12-09

- File names in code open on click, like links: `src/app.ts:12` opens the file at line 12. A name alone (`app.service`) is searched in the chat's folder only when you click: one file opens at once, several let you choose, and a short note says when there is none.
- Enter right after choosing a skill or adding a file, while it is still being added, now sends the message as soon as it is ready (before, nothing happened).
- Settings: a missing Codex CLI also shows **Set Codex path…** in the error, and the button has the same name everywhere.
- Tests wait longer on slow build servers.

## 0.7.3 - 2026-12-08

- Codex CLI not installed, or it cannot start: no more error popups. The side bar says what is wrong, with **Try again** and **Set Codex path…**. A command such as New chat opens the side bar, so the message is easy to find. Other errors are not shown twice in a row.
- Changed files after an answer are shown inside the chat's folder (`src/app.ts` instead of the full path); the full path is in the tooltip.
- Settings: the **Copy** and **Try again** buttons of an error have space between them.
- The Marketplace page has screenshots and a link to the source code on GitHub. Build instructions are in BUILDING.md in the repository.
- Every file in the VSIX has the same fixed time, so the same sources always give the same VSIX.

## 0.7.2 - 2026-12-07

First public release. Xedoc is an independent project; it is not made, sponsored or endorsed by OpenAI. It is licensed under the MIT license with the Commons Clause. See the README for everything Xedoc does.

New in this release:

- Memory: start a message with `#` and a space to save a rule for every new chat ("# explain in simple terms"), for all projects or only this project; no model request. Saying "remember this for next chats" also works: Codex adds it to the memory file (with your approval when the mode does not allow writing it). `/memory` opens the rule files (`AGENTS.md` in the Xedoc home and in the project).
- Automatic memory (setting, off by default): Codex reads your recent chats in the background, keeps notes and gives new chats a short summary. It makes extra model requests that Usage does not count, and stays off when an IT policy limits the models.
- Skills: your skills (and Codex's built-in ones) appear in the `/` menu; choosing one adds it to the message, and Codex follows it. "Create a skill…" asks Codex to write a new skill. A personal and a project skill with the same name are both listed.
- Hooks: `/hooks` shows your hooks and lets you trust the ones that wait (Codex runs a hook only after you trust it). Before trusting, Xedoc shows every full command in a confirmation window. Errors in a hooks file are listed. A chat says when hooks wait for approval, and a hook that runs during an answer is one of its steps.
- When you open or switch to a chat, the cursor waits in the message box.
- MCP servers: fewer, clearer states (OK, In use, Cannot reach the server, Error; rarely Sign in and Off). Xedoc checks the web addresses in each server's settings, so a server behind a VPN that is down shows "Cannot reach the server" instead of looking connected. The tool count from a Test is plain text; its time is in the tooltip.
- Moving from a private test build (extension id `xedoc-local.xedoc`): your chats and groups stay where they are. Pins, chat preferences, usage numbers and drafts move to the new id `pegkosa.xedoc` automatically, after the last test build (0.6.1) has started once.

## Earlier versions

Versions before 0.7.2 were private test builds.
