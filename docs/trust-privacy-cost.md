# Trust, privacy and cost

Read this before you install FaberSEP Atlas or use it on a private repository. It answers seven questions: who can see your code, what Atlas stores, what changes on your machine, what it costs, and what stays behind. It reflects the current v2 index and MCP layout.

**Short answer.** Atlas reads your code on your machine and sends it nowhere: no telemetry, no server, no account, no model calls. Your AI assistant still sends what it reads to its own provider, and that includes Atlas's answers. Starting Atlas makes no request: the setup runs the global `faber-atlas` command, not `npx`. Atlas keeps an index and saved command logs inside each project, in a folder that git ignores. Setup changes the settings of the AI tools you select, for every project.

## The parts at a glance

| What you do | Who reads your work | What it writes | What stays afterwards |
| :--- | :--- | :--- | :--- |
| **Install the package** (`npm install -g`) | npm downloads the package; none of your project is sent | The global `faber-atlas` command | The global npm package |
| **Set up your tools** (`faber-atlas init`) | Runs only on your machine | Settings of the selected AI tools, in your home folder | Everything until `faber-atlas init --undo` |
| **Code Discovery** (MCP tools, search hooks) | Atlas on your machine; your assistant's provider receives the answers | The index in `<project>/.faber-atlas/` | The index, until you delete the folder |
| **Scout** (`atlas-scout`, `atlas-log-scout`) | A smaller model, run by your assistant on the same account | Nothing itself | Your assistant's own history |
| **Output Hygiene** (`faber-atlas hygiene run`) | Atlas on your machine; your assistant's provider receives the short result and any log lines it opens | Large outputs in `<project>/.faber-atlas/logs/` | The newest logs (by default up to 20 files and 20 MB) |
| **Local statistics** (`faber-atlas stats`) | Only you | Counters in `<project>/.faber-atlas/metrics.jsonl` | Up to 90 days or 10 MB |

## 1. Does my code leave my machine?

**Not through Atlas.** It has no code that opens a network connection. `faber-atlas scout --discover` runs the `agy models` command of Antigravity, only when you ask for it.

**Through your assistant, as before.** An Atlas answer becomes part of the conversation, and your assistant sends the conversation to its provider. `investigate` and `read` include excerpts of your source, comments and literal values included. The other tools return names, signatures and line numbers. If a repository must stay in an approved environment, use Atlas only with an assistant that is approved for it.

**Starting Atlas makes no request.** `init` configures the tools to run the global `faber-atlas` command, for the MCP server and for the hooks, and stops when that command is missing. A version is only fetched when you install or update the package yourself (`npm install -g @fabersep/atlas`). Earlier versions (0.3.0 and before) wrote `npx -y @fabersep/atlas ...` instead. We recorded the requests of that form with npm 11.2 (December 2026): each start asked the npm registry which version is current, also with a global install, and a newer published version ran **without asking**. Run `faber-atlas init` again to replace those entries; `faber-atlas doctor` warns while one is left. The version you run now changes only when you update it.

## 2. What does the index store?

A scan reads the source, JSON, YAML and Markdown files of the project and writes `<project>/.faber-atlas/`. The index is not encrypted, and it uses your system's default file permissions.

| Stored | Not stored |
| :--- | :--- |
| File paths, sizes and change times | Raw full source files |
| Names and signatures of classes, functions and fields | Values in JSON and YAML files beyond short indexed literals |
| **Default parameter values, enum values and literal types**, because they are part of a signature | Plain Markdown prose |
| Stemmed BM25F search terms and up to 24 notable lowercase string literals/routes/keys per chunk (`search_index.json`) | |
| Identifier, JSX, type and test call occurrences (`refs_index.json`) | |
| Imports, calls, routes, event and job names | |
| Dependency names and versions, as written in `package.json`, `pubspec.yaml` or .NET project files | |
| Markdown headings, and lines that declare a rule or scenario ID | |
| Test names that contain such an ID | |
| For a file that cannot be parsed: the parser's message, which can quote a few characters of the file | |

So a password written as a default parameter value, or a token inside a dependency URL, ends up in the index. **Secrets are masked only in Output Hygiene, never in the index or in Atlas's answers.**

A scan leaves out dot files such as `.env`, common secret files (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, `secrets.json`, service account keys), dependency and build folders, and everything in `.gitignore`. Add a `.contextignore` file, with the same syntax, to leave out more, or to take a folder that Atlas leaves out by its name back in (`!/src/build/`). It never brings back dot files, secret files or what `.gitignore` leaves out. Symbolic links are not followed.

Atlas never maps your home folder or the file system root. Any other folder can be mapped: a tool call may name another project with `root`, and Atlas then reads that project and writes an index there.

## 3. What do saved logs contain?

`faber-atlas hygiene run -- <command>` runs the command you give it, with your permissions. Output of at most 40 lines and 4 KB, and a file read such as `cat` of up to 30,000 bytes, is printed and not saved. Larger output is saved, and your assistant gets one line or a short preview.

Before anything is printed or saved, known secret patterns are masked: common API keys and tokens, bearer tokens, private key blocks, passwords in URLs, and lines such as `API_TOKEN=...`. **This is a pattern scan and can miss values.** It does not mask personal data, customer records or internal names. Binary output is saved as it is. `--no-redact`, or `"redact_secrets": false` in a config file, turns masking off.

Log files are readable only by you (`0600`). The oldest are deleted when there are more than 20 files or 20 MB; both limits [can be changed](output-hygiene-guide.md#configuration).

## 4. Which settings change on my computer?

`faber-atlas init` runs once per computer. It writes to the AI tools you select, and to no project unless you add `--agents-md`.

| Tool | What changes |
| :--- | :--- |
| **Claude Code** | The MCP server in `~/.claude.json`; two marked blocks in `~/.claude/CLAUDE.md`; a permission and hooks in `~/.claude/settings.json`; two agents and one skill under `~/.claude/` |
| **Antigravity** | The MCP server and a hook in `~/.gemini/config/`; two marked blocks in `~/.gemini/GEMINI.md` |
| **Cursor** | The MCP server in `~/.cursor/mcp.json` |
| **Claude Desktop** | The MCP server in `claude_desktop_config.json`, for one project folder |
| **Codex** | Nothing. `init` prints what to add by hand, and an optional line that you should read about below |

These changes apply to **every project** you open in those tools. Three of them affect what runs without a question:

- **Atlas's MCP tools** are allowed in Claude Code without a prompt. They cannot change your source files or run commands. `--no-allow` leaves this out.
- **The search hook** in Claude Code adds Atlas matches to searches. It only adds context: it never answers "allow", so Claude Code asks about a search exactly as it would without the hook. `--no-hooks` leaves out all default hooks.
- **The output hook** is off unless you add `--output-hook`, and it exists for Claude Code only. It rewrites single shell commands so that they run through Output Hygiene. It never answers "allow", so Claude Code asks as usual. Antigravity gets no such hook, because a rewritten command could run there without asking you. Atlas 0.3.5 and earlier installed one in Antigravity with `--output-hook`; run `faber-atlas init` once to remove it.

Codex asks before each Atlas call. You can turn that off with `default_tools_approval_mode = "approve"` in the server's entry in `~/.codex/config.toml`. Atlas can then also read other projects on your computer, and write its index there, without a question, because a call can name another project with `root` ([what a call can reach](#2-what-does-the-index-store)).

Before you set up:

- `faber-atlas init --preview --details` shows every change and writes nothing.
- An existing file gets a backup next to it, `<file>.faber-atlas.bak`, with the same permissions. The backup holds whatever the original held, including any keys.
- A settings file with comments or broken JSON is left alone, and `init` prints what to add by hand.

Exact paths and flags are in the [CLI reference](cli-reference.md#where-init-writes).

## 5. What does it cost?

Atlas is free and calls no model. It does add text to your conversations, and the Scout uses tokens on your account.

**Added text.** Measured with `chars / 3.8` on the current MCP surface (10 tools total; 6 `alwaysLoad`, 4 deferred). Real counts vary slightly by tokenizer.

| Text | When | Estimated tokens |
| :--- | :--- | ---: |
| 6 `alwaysLoad` MCP tool schemas + `SERVER_INSTRUCTIONS` | Every session (4 deferred tools load only on demand; all 10 tools + instructions = ~935 tok) | 648 |
| Rules in `~/.claude/CLAUDE.md` (`--no-scout` / default full `init`) | Every Claude Code session | 130 / 289 |
| Total fixed overhead (Claude Code `--no-scout`: `alwaysLoad` + instructions + rules) | Every session | **778** |
| Scout agent file (`~/.claude/agents/atlas-scout.md`) | Only when a Scout subagent is invoked | 399 |
| Matches from the hooks | On a prompt (up to 6 matches) or a search (up to 4 matches) | Varies |

**The Scout.** It uses a cheaper model (`haiku` in Claude Code, `flash` in Antigravity) and is billed like your other usage. In our two Claude Code tests, total cost with the Scout was 17% and 37% lower, and the work took about 1.4 and 2 times as long. In another test, with an already cheap main model, total tokens went up. All were measured with earlier versions; see [Benchmarks](benchmarks.md). `--no-scout` leaves it out.

Whether Atlas saves you anything depends on your projects. Small repositories and single-file edits gain little. `faber-atlas stats` shows local counts for your own project: sizes and numbers, not your bill.

**Disk and time.** An index is rebuilt only for changed files. On an 848-file app, the first scan took 1.3 seconds and an update 55 milliseconds.

## 6. What remains after removal?

Run `faber-atlas init --undo` **first**, then `npm uninstall -g @fabersep/atlas`.

| Item | After `faber-atlas init --undo` |
| :--- | :--- |
| MCP entries, rule blocks, permission, hooks, agents and skill | Removed. Your own entries stay. A file you wrote yourself is kept and named in the output |
| Settings files that `init` created | Stay, empty or with an empty list |
| Backups of settings files (`*.faber-atlas.bak`) | Stay. Delete them when you no longer need them |
| What you added by hand for Codex or Cursor | Stays. For Codex, run `codex mcp remove faber-atlas` |
| The block from `--agents-md` | Stays. Run `faber-atlas init --undo --agents-md` in that project |
| `.faber-atlas/` in each project (index, logs, counters) | Stays. Delete the folder; Atlas rebuilds the index if you use it again |
| `.faber-atlas.json` in a project and `~/.faber/atlas/config.json` | Stay, if you created them |
| The `faber-atlas` command and npm's cache | Stay, until you remove them with npm |
| History at your AI provider | Governed by that provider and your account |

Do not delete the whole `~/.faber/` folder: other FaberSEP tools may keep their data there.

## 7. What do teammates get?

Nothing changes for them. The index, the logs and the counters stay on your machine, because `.faber-atlas/` ignores itself in git, and your tool settings are your own. Each person who wants Atlas installs it.

Two things are shared, and only if you commit them: `.faber-atlas.json` (Output Hygiene settings) and the short navigation block that `--agents-md` adds to `AGENTS.md`.

`faber-atlas stats --share` prints a card for you to post. It holds numbers and language names, without paths, names or code. Atlas does not send it anywhere.

## Reporting a problem

Open a [public issue](https://github.com/fabersep/atlas/issues) for ordinary bugs. Use a small made-up example; [Contributing](../CONTRIBUTING.md#report-a-bug) has a short template. Never post index files or saved logs. Report security problems and anything sensitive [privately](https://github.com/fabersep/atlas/security/advisories/new); see the [security policy](../SECURITY.md).
