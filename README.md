# Xedoc

**Codex, with the experience of today's leading AI coding assistants, right inside VS Code.** Every chat has its own editor tab and the side bar keeps all your chats in order. Answers stream live while each step folds into one calm line. Questions, approvals, running tasks and agents appear right where you work, and several chats can work at the same time.

**Quick chat** brings the AI chat you know from your web browser into VS Code: ask anything, explain, write, translate or brainstorm, with one click and without opening a project.

> Xedoc is an independent project. It is not made, sponsored or endorsed by OpenAI. Codex and OpenAI are trademarks of OpenAI. Xedoc does not include the Codex CLI; you install it yourself.

![Xedoc in VS Code: the chat list in the side bar and a chat with an answer, a table, code and the changed files](https://raw.githubusercontent.com/pegkosa/xedoc/main/media/screenshots/chat.png)

## What you get

- **Chats in editor tabs.** Open several chats side by side. Drafts survive a window reload.
- **Chat list in the side bar.** Pin chats, put them in coloured groups, search, archive, delete, and switch between *This folder* and *All folders*.
- **Live answers.** Markdown, tables, code blocks with Copy, and file links. Files that Codex mentions open on click: Xedoc asks Codex to write each file with its full path from the chat's folder. If a file is not there, a note offers to search the folder. A live line shows what Codex is doing (*Thinking…*, *Working… · running a command*, *Writing…*) and for how long.
- **When you sent it.** Hover over one of your messages to see when you sent it, at the right of the box (24-hour clock; the date for older days).
- **Your message stays in view.** While you scroll through a long answer, the message that started it stays at the top, shortened to 3 lines (**Show more** opens it).
- **Brief or Detailed steps.** Each step is one line with a dot on a thin line: what it did (**Run**, **Read**, **Search**, **Edit**) and with which command or file. Brief folds an answer's steps into one quiet line; Detailed shows every step with its result and time (for example `npm test → 296 passed · 1 min 5 s`). Click a step to see what went in and what came out.
- **Codex asks, you click.** When Codex asks you a question with choices (for example in `/plan`), the choices appear as rows to click, and **Other** takes your own words. Lists with boxes in an answer can be ticked; **Reply with ticked items** puts them in the message box.
- **Several chats at once.** Chats in the same folder work at the same time. While Codex works, pills right after **Brief** in the message box show **● 2 tasks** (running commands and tools) and **● 2 agents** (the agents of this answer). Click a pill to see each one with a short title of the work (for example *Running the tests*, *Searching the code*) and, under it, what exactly runs (`npm test`) or the agent's task, plus how long it runs. Click an entry to go to it. Commands Codex keeps running in the background stay listed; **×** stops only that one.
- **Quick chat**: the AI chat you know from your web browser, inside VS Code, for everyday questions without a project: explain an idea, write or improve a text, translate, brainstorm, ask about a technology. Start it with **⚡ Quick chat** at the top right of the Chats heading in the side bar. It has no folder and Codex gets no terminal or file tools there, so it cannot read or change your files; it can still ask you questions with choices and use your MCP servers. Quick chats are listed with your other chats, with a ⚡ before the name and on the tab.
- **Speak instead of typing** (with the free companion extension [**Xedoc Voice**](https://marketplace.visualstudio.com/items?itemName=pegkosa.xedoc-voice)): a microphone button in the message box, or **Ctrl+Alt+M**, records you (a live waveform shows your voice), and Xedoc puts the text in the box for you to check and send. **Settings → Voice** helps you get Xedoc Voice.
- **Steer or queue.** While Codex works, **Enter** adds your message to the running answer, and **Alt+Enter** queues it as a new message.
- **Edit, Undo and Fork** under your messages. Undo reverts the file edits Codex made after that message; you choose the files. Edit stops only that chat; Undo leaves a file alone if another chat changed the same lines later.
- **Changed files** after each answer, with a diff for each file.
- **Four modes**: Read only, Write, Auto and Full access, plus `/plan`.
- **MCP servers**: a view and a page with status, tools, Test, Reload and import from `~/.codex`.
- **Usage**: tokens today, this week and this month, per chat (also on the Settings card).
- **@ mentions** of workspace files (searches the whole folder while you type), the current file or the selected lines. Attach or paste images and files.
- **Sounds and notifications** when an answer finishes or Codex needs your approval.
- **Export** a chat to Markdown, and **find** text in a chat with Ctrl+F.
- **Memory, skills and hooks**: `#` saves a rule for every chat, `/memory` opens the rules, skills are in the `/` menu, and `/hooks` lets you trust your hooks.

![Codex asks a question with choices: one choice picked, the other answer written, and Send answer](https://raw.githubusercontent.com/pegkosa/xedoc/main/media/screenshots/questions.png)

![While Codex works: a running task and two agents as pills in the message box, with the list of agents open](https://raw.githubusercontent.com/pegkosa/xedoc/main/media/screenshots/tasks.png)

![A quick chat without a project folder: the Quick chat button in the side bar and the bolt on the tab](https://raw.githubusercontent.com/pegkosa/xedoc/main/media/screenshots/quickchat.png)

## Requirements

1. **VS Code 1.96** or newer. Remote windows (WSL, SSH) work too.
2. **Codex CLI** installed on the same machine as your workspace. Xedoc is tested with **0.173.0**:

   ```sh
   npm install -g @openai/codex@0.173.0
   codex --version
   ```

   `npm` comes with Node.js: install Node.js first. You can also use an official Codex release for your system instead. Other Codex versions work, but Xedoc shows a warning that they were not tested.
3. **An OpenAI API key.** Create one at https://platform.openai.com/api-keys. OpenAI bills the usage to that key. Xedoc signs in with an API key only. Codex stores the key; Xedoc shows only a short hidden hint (like `sk-…••••…`), never the full key, and never logs it.

## Getting started

1. Install Xedoc and click the Xedoc icon in the Activity Bar.
2. Click **Sign in** and paste your API key.
3. Click **New chat** (or press **Ctrl+Alt+X**, **Cmd+Alt+X** on macOS) and type your message. Without an open folder, Xedoc offers a quick chat or a folder.

If Xedoc cannot find the Codex CLI, it says why and offers **Set Codex path…**. It finds Codex in the `xedoc.codexPath` setting, then on `PATH`, then in global npm installs.

## Modes

Click the mode button or press **Shift+Tab** in the message box.

| Mode | What Codex may do | Codex settings (sandbox / approval / reviewer) |
|---|---|---|
| **Read only** (default) | Read files. Asks before anything else. | `read-only` / `on-request` / `user` |
| **Write** | Read and edit files in this folder and run commands. Asks before more. | `workspace-write` / `on-request` / `user` |
| **Auto** | Like Write, but Codex's AI reviewer answers requests for more access. | `workspace-write` / `on-request` / `auto_review` |
| **Full access** | Everything, without asking. Needs a one-time confirmation. | `danger-full-access` / `never` / `user` |

`/plan` makes Codex write a plan without changing anything; **Do it** then runs the plan in your previous mode. Auto's reviewer can make an extra, paid model request. A quick chat (no folder) is always read-only, so it has no mode button.

## Keyboard

| Key | Action |
|---|---|
| Enter | Send. While Codex works: add the message to the running answer. |
| Alt+Enter | While Codex works: queue the message as a new message. |
| Shift+Enter | New line. |
| Shift+Tab | Next mode. |
| @ | Mention a workspace file. |
| # and a space | At the start of a message: save it as a rule for every new chat (for example `# answer briefly`). |
| / | Commands. |
| Ctrl+F / Cmd+F | Find in this chat. |
| Ctrl+L | Clear the screen (the conversation continues). |
| ↑ / ↓ | On the first / last line of the message box: your earlier messages of this chat; after the newest, your unsent text returns. |
| Ctrl+Z / Ctrl+Y | Undo / redo in the message box, also for the changes Xedoc makes there (sent text, dictation, ↑ / ↓). |
| Esc | Cancel editing a message, a recording, or close a menu or the search. |
| Ctrl+Alt+X / Cmd+Alt+X | New chat. |
| Ctrl+Alt+M / Cmd+Alt+M | In a chat: start or stop dictation (with Xedoc Voice). Change it in **Keyboard Shortcuts** ("Xedoc: Start or Stop Dictation"). |

## Commands

Type `/` in the message box.

![The / menu with the commands and your skills](https://raw.githubusercontent.com/pegkosa/xedoc/main/media/screenshots/commands.png)

| Command | Action |
|---|---|
| `/new` | New chat. |
| `/compact` | Ask Codex to summarise the conversation so far, to free context. |
| `/review` | Codex reviews your uncommitted changes. |
| `/diff` | Show the folder's Git changes. |
| `/plan` | Next message in Plan mode. |
| `/init` | Ask Codex to create an AGENTS.md for this folder. |
| `/export` | Save the chat as Markdown. |
| `/cls` | Clear the screen; the conversation continues. |
| `/brief`, `/detailed` | Change how steps are shown. |
| `/status` | Model, effort, mode, context and account. |
| `/memory` | Open the rules Codex reads in every chat (for all projects or this project); turn automatic memory on or off. |
| `/hooks` | See your hooks and trust the ones that wait for approval. |
| `/mcp` | MCP servers. |
| `/help` | All commands. |

`/compact`, `/review`, `/init` and **Do it** start a model request and cost tokens.

## Memory, skills and hooks

**Memory.** Codex reads rules from `AGENTS.md` files at the start of every chat: `~/.xedoc/AGENTS.md` for all projects, and `AGENTS.md` files in your project. Start a message with `#` to add a rule without a model request (for example `# explain in simple terms`); Xedoc asks whether it is for all projects or only this project. You can also ask Codex to "remember this for next chats"; Codex then edits the file, and asks for your approval first when the current mode does not allow writing it. `/memory` opens the files. With **Automatic memory** on (`xedoc.autoMemory`, applies after a Codex restart), Codex also reads your recent chats in the background, keeps notes in `~/.xedoc/memories` and gives new chats a short summary. This makes extra model requests that the Usage page does not count. When an IT policy limits the models, automatic memory stays off.

**Skills.** A skill is a folder with a `SKILL.md` file: instructions for one kind of task. Codex uses skills from `~/.xedoc/skills` (yours), `.agents/skills` or `.codex/skills` in the project, and its built-in ones, when they fit the task. They are also in the `/` menu: choose one to make Codex follow it. Choose **Create a skill…** and describe it to let Codex write a new one; Codex asks for your approval before it writes outside the project.

**Hooks.** A hook is a script that Codex runs by itself at a moment you choose, for example after every answer. Hooks are set in `~/.xedoc/hooks.json` (all projects) or `.codex/hooks.json` (project). Codex runs a hook only after you trust it, and again asks when the hook changes: use `/hooks` to review and trust them. A hook that runs during an answer shows as one of its steps.

## MCP servers

Xedoc uses the MCP servers configured in its own Codex profile (see *Your data*). The **MCP servers** view (enable it from the Xedoc side bar's **…** menu) and the MCP page show each server:

- **OK**: you can use it. Codex starts it when a chat needs it.
- **In use**: one of its tools is running now.
- **Cannot reach the server**: the web address in its settings cannot be reached, for example because the VPN is off or the name is unknown.
- **Error**: the server program itself fails; a short reason, and **Copy details** gives the full text.
- Rarely **Sign in** (the server needs a login) or **Off** (turned off in the MCP settings).

To find servers that cannot be reached, Xedoc looks at the web addresses in each server's settings and checks them: a name lookup and a plain connection, without login and without sending data. It checks when the list refreshes (at most once a minute) and when you press Refresh or Test. A server without a web address in its settings is not checked.

**Add a server**: on the MCP page, click **Add server…**, enter a name and either the command of a program on this PC or a web address, then **Save and test**. Xedoc adds it to `~/.xedoc/config.toml` and tests it at once. You can also edit `config.toml` yourself (**Edit MCP settings**), in the same format as Codex's own configuration, then press **Reload settings**. For example:

```toml
[mcp_servers.my-server]
url = "https://mcp.example.com/mcp"        # a server on the web
# or a program on this PC:
# command = "npx"
# args = ["-y", "my-mcp-server"]
```

**Import servers you already have**: **Import from ~/.codex** copies servers from your normal Codex profile. **Import from Claude** reads the MCP servers of Claude Code (this folder, the project's `.mcp.json` and your user settings) and Claude Desktop. You choose the servers; their settings, including keys in them, are copied into Xedoc's `config.toml` on this PC. Servers that Codex cannot use (SSE) are not offered.

**Test** starts a server briefly and lists its tools, without a model request. **Reload settings** makes Codex read its MCP configuration again.

## Your data

- Xedoc runs Codex with its own profile folder, **`~/.xedoc`** (`%USERPROFILE%\.xedoc` on Windows), separate from your normal `~/.codex`. Codex keeps your API key, chats and configuration there. Change it with `xedoc.home`.
- **Xedoc has no telemetry** and sends no data anywhere. Its only own network use is the MCP reachability check above (a name lookup and a plain connection to the addresses in your MCP settings) and, only when you dictate with Xedoc Voice, the recording sent to OpenAI's speech-to-text service with your OpenAI key. Codex sends your messages and the files it reads to OpenAI to get answers; MCP servers make their own connections. Xedoc turns off Codex's analytics and feedback uploads.
- **Auto titles** (`xedoc.autoTitle`, on by default) make one small extra request after the first message of a new chat to give it a short name. Turn it off to keep the first line as the name.
- Attached files are copied into `~/.xedoc/attachments`. Deleting a chat deletes its copies.
- **Delete Chat** removes the chat from Codex, then compacts Codex's database files in `~/.xedoc`, so the deleted text cannot be read back from them. (This needs SQLite in VS Code's Node.js; without it the compaction is skipped.)
- **Dictation** (with Xedoc Voice): the microphone is open only between your two clicks. The recording stays in memory and is sent once to OpenAI's speech-to-text service; it is never saved to a file. If you sign in to Codex with an API key, that key is used. With a ChatGPT sign-in, Xedoc asks once for an OpenAI API key and keeps it in `~/.xedoc/voice.json`, readable only by you.
- **Import from Claude** reads only the MCP server parts of the Claude Code and Claude Desktop settings files, and only when you use it.
- Usage numbers are stored locally in VS Code, without message text.
- With automatic memory on, Codex keeps notes about your chats in `~/.xedoc/memories` (newer Codex versions: `~/.xedoc/memories_v2`). They stay there after you delete a chat; delete the folder to remove them.
- Xedoc hides common key, token and password patterns in what it shows, copies and exports. It cannot recognise every secret format.

## Settings

All settings start with `xedoc.`. The most useful ones are also on the **Xedoc Settings** page.

| Setting | Default | Meaning |
|---|---|---|
| `codexPath` | empty | Path to the Codex CLI. Empty: search automatically. |
| `home` | empty | Codex profile folder for Xedoc. Empty: `~/.xedoc`. |
| `defaultModel` | empty | Model for new chats. Empty: Codex's default model. |
| `defaultReasoningEffort` | `medium` | Reasoning effort for new chats. |
| `defaultMode` | `read-only` | Mode for new chats: `read-only`, `write`, `auto` or `full-access`. |
| `stepsView` | `brief` | `brief` or `detailed` for new chats. |
| `showReasoning` | `false` | Start reasoning steps unfolded. |
| `autoTitle` | `true` | Short background title for new chats. |
| `autoMemory` | `false` | Automatic memory: Codex reads your recent chats in the background and gives new chats a summary (extra requests; applies after a Codex restart). |
| `notifyOnFinish` | `true` | Notification when a hidden chat finishes. |
| `sound.*` | off | Sounds for finish, approval and error, with volume. |
| `maxSubAgents` | `Codex default` | How many sub-agents Codex may run at the same time per chat. |
| `usage.warningLimit` | off | Optional daily or weekly token warning. |

**For administrators:** `xedoc.policy.*` machine settings can limit models, the highest mode and sub-agents, and disable export. A protected policy file can enforce the same: `/etc/xedoc/policy.json` (Linux), `/Library/Application Support/Xedoc/policy.json` (macOS) or `C:\ProgramData\Xedoc\policy.json` (Windows), with the keys `allowedModels`, `highestMode`, `maxSubAgents`, `disableExport`, `lockAnalyticsOff` and `lockFeedbackOff`.

## Troubleshooting

- **"Codex CLI not found"**: install it as shown above, or use **Set Codex path…** and choose the `codex` program.
- **"This Codex version was not tested with Xedoc"**: Xedoc still works; some features may not.
- **"Could not connect"** or **"OpenAI did not answer in time"**: check your network, proxy or VPN. While Codex retries, the live line shows *Reconnecting… 2/5*.
- **An MCP server shows Cannot reach the server**: connect the VPN or network it needs, then press Refresh.
- **An MCP server shows Error**: read the short reason, or use **Copy details**.
- **Output → Xedoc** has a diagnostic log, with key-like values hidden.

## Source code

The source code is on GitHub: https://github.com/pegkosa/xedoc. To build Xedoc yourself, see [BUILDING.md](https://github.com/pegkosa/xedoc/blob/main/BUILDING.md).

## License

Xedoc is licensed under the **MIT license with the Commons Clause** (see the LICENSE file). In short: you may use, copy, change and share Xedoc for free, but you may not sell it or sell a service whose value comes mainly from it.
