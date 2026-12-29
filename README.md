<h1><img src="docs/assets/logo.svg" alt="" width="28" height="28" align="absmiddle"> FaberSEP Atlas</h1>

[![npm](https://img.shields.io/npm/v/@fabersep/atlas.svg)](https://www.npmjs.com/package/@fabersep/atlas)
[![Tests](https://github.com/fabersep/atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/fabersep/atlas/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)

**Less noise for your AI coding assistant.** Atlas brings two local tools: a **code map** that finds the right code in one step instead of file after file, and **output hygiene** that keeps long test, build and CI logs out of the chat. It works with Claude Code, Antigravity, Cursor and Codex, runs on your computer, calls no model and sends your code nowhere.

<p align="center">
  <img src="docs/assets/how-it-works.svg" alt="Without Atlas an assistant needs many search and read steps to answer a code question; with Atlas one call returns the whole call chain." width="920">
</p>

---

## The problem you already know

You ask: *"When a user changes their password, where do their other sessions get logged out?"* Your assistant searches, opens five full files, and still misses the event handler in another folder. Then it runs the tests, and 800 lines of output land in the chat.

All of that stays in the conversation. Every next turn reads it again, so the work gets slower and more expensive, and the assistant runs out of room sooner.

## What changes

| | Without Atlas | With Atlas |
| :--- | :--- | :--- |
| **"How does X work?"** | Many searches and full-file reads | One call returns the chain, with file and line |
| **"What breaks if I change X?"** | A text search for the name | The callers, routes, events, jobs and tests that reach it |
| **Links that a text search misses** | Event handlers and background jobs in other folders | Followed like normal calls |
| **A passing test run** | Hundreds of lines in the chat | One `PASS` line |
| **A failing build** | Thousands of lines in the chat | The errors and the end of the log; the full log is saved on your disk |

### Code map

Your assistant asks with small tools: `search` finds a symbol or full-text match, `read` opens a declaration with line numbers, `map` shows the layout, `flow` follows what a function calls, `impact` shows what a change (or your current `git diff`) can break, and `investigate` combines them. This is the answer to the password question:

```text
AuthController.changePassword (src/controllers/auth.controller.ts:121) [POST /change-password]
  ──calls──▶ AuthService.changePassword (src/services/auth.service.ts:169)
    ──calls──▶ UserRepository.update (src/repositories/user.repository.ts:195)
    ──emits──▶ event:AuthChangePassword
      ──handles──▶ SessionService.onAuthChangePassword (src/services/session.service.ts:91)
        ──calls──▶ SessionRepository.invalidateAll (src/repositories/session.repository.ts:104)
```

Work mostly in small projects, or edit one file at a time? Then plain search is already fast, and you gain little.

### Output hygiene

Your assistant starts a noisy command through Atlas. The command runs in full on your computer, and the chat gets only what the assistant needs. `init` tells Claude Code and Antigravity to do this; for Cursor and Codex it prints a rule that you add by hand. It is an instruction, so the assistant can forget it. Automatic wrapping is off by default; in Claude Code, `faber-atlas init --output-hook` turns it on.

<p align="center">
  <img src="docs/assets/output-hygiene.svg" alt="The assistant runs npm test through Atlas. Atlas keeps all 1,596 lines on your computer and returns one PASS line to the chat. Other long output, such as builds and CI logs, becomes one line or a short preview." width="920">
</p>

## Why you can trust it

- **Your code stays with you.** No account, no telemetry, no network calls. Your assistant still sends what it reads, Atlas's answers included, to its own provider.
- **No guessing by a model.** Atlas parses the code itself, so the same code always gives the same map.
- **Nothing is lost.** Atlas saves the full log of a long command on your disk (up to 10 MB per run) and masks known secret patterns first.
- **Easy to take back.** `init` backs up every settings file before it edits it, and `faber-atlas init --undo` removes only what Atlas added.

[Trust, privacy and cost](docs/trust-privacy-cost.md) has the details: what is stored, what a pattern scan can miss, and what stays after removal.

## Get started

You need Node.js 20+. `init` changes the settings of the AI tools you select, for all your projects.

```bash
npm install -g @fabersep/atlas
faber-atlas init      # once per computer; add --preview to see the changes first
faber-atlas doctor    # inside a project: checks the setup
```

`init` sets up Claude Code, Antigravity, Cursor and Claude Desktop. For Codex it prints the steps to do by hand.

Now open a **new** chat in one of your projects and ask a question that crosses files, for example *"What happens when a user signs up?"* The first question builds the map; there is nothing else to run.

## A normal day with it

You keep working as before. This happens in the background:

1. **You ask how something works.** The assistant can ask Atlas for the call chain and open only the lines it needs. In Claude Code and Antigravity it can hand a larger search to the **Scout**, a cheaper helper model that reports back with files and lines.
2. **It searches by itself.** In Claude Code, matches from the map are added to your prompt and to its `grep` and `rg` searches when they name something in your code. In our own use of Claude Code, Atlas works mostly this way; the assistant seldom calls the Atlas tools by itself. For a full call chain, ask for it: *"Use Atlas to show what happens when a user signs up."*
3. **It edits code.** Before a change it can ask what depends on that code. Afterwards Atlas reads only the changed files again.
4. **It runs the tests.** A long run that passes becomes one line:

   ```text
   PASS | exit=0 | 482 lines (31.4 KB) | 4.2s | npm test | log: .faber-atlas/logs/20261215T090000123Z-4210-1-npm-test.log
   ```

   When it fails, the assistant sees the errors and opens the saved log only where it needs more.
5. **You want to know if it helps.** `faber-atlas stats` shows, for this project, how often Atlas was used and how much output stayed out of the chat.

## What we measured

- **Claude Code**, six questions in one session on [Immich](https://github.com/immich-app/immich): 19% lower cost, 21% less time, 1 file read instead of 9, all answers correct with and without Atlas.
- **Antigravity**, four tasks in one session on two production apps: 21% to 46% fewer tokens.
- **With the Scout** in Claude Code: 17% lower cost on [n8n](https://github.com/n8n-io/n8n) and 37% lower in an earlier test, but the work took about 1.4 to 2 times as long. On n8n a cheap helper without Atlas saved almost as much (14%). With an already cheap main model, the Scout used more tokens in total.
- **Long logs**, on this project's own test suite: a passing run of 64 KB became one line, and a failing run of 70 KB became a 1.1 KB preview with the first errors and the totals.

The assistant tests are small and used earlier versions, so expect different numbers on your code. [Every table, setup and raw result](docs/benchmarks.md)

## Everyday commands

| You want to | Run |
| :--- | :--- |
| Check that everything is connected | `faber-atlas doctor` |
| See what Atlas did in this project | `faber-atlas stats` (`--share` for a card without names or paths) |
| Run a noisy command yourself | `faber-atlas hygiene run -- <command>` |
| Change the Scout's model | `faber-atlas scout` |
| Update | `npm install -g @fabersep/atlas@latest`, then `faber-atlas init` |
| Remove it from your AI tools | `faber-atlas init --undo` |

## Common questions

**Which languages does it know?** TypeScript and JavaScript (with React), Python (with FastAPI, Flask and Celery), Dart/Flutter and C#/.NET. It also reads JSON, YAML and the rule IDs in Markdown specs. [Adding a language](CONTRIBUTING.md) is one folder.

**Does it add anything to my repository?** Only a `.faber-atlas/` folder that git ignores by itself. Your teammates notice nothing.

**Does it cost tokens?** Yes, a little: its instructions and tool descriptions are part of every chat. [See how much](docs/trust-privacy-cost.md#5-what-does-it-cost).

**Will it ask for permission all the time?** Not in Claude Code. In Antigravity, choose "Always allow" the first time.

**Which tools have you tried it with?** We use it daily in Claude Code and measured it in Antigravity. In Codex we tried a few questions: it worked, but Codex needs the project text from `faber-atlas init --agents-md` to use Atlas by itself. In Cursor and Claude Desktop, only the setup is tested, not a real session.

**Does it run on Windows?** We have not tested it there. The tests run on Linux and macOS.

**Will it block my commands?** No. Your assistant is told to start noisy commands through Atlas; `faber-atlas init --output-hook` makes that automatic in Claude Code. [More questions](docs/how-it-works.md#common-questions)

---

## Learn more

- **[How it works](docs/how-it-works.md):** the map, the search tools, the hooks and output hygiene, step by step.
- **[Trust, privacy and cost](docs/trust-privacy-cost.md):** read this before you use it on a private repository.
- **[Output Hygiene guide](docs/output-hygiene-guide.md)** and **[Scout guide](docs/scout-guide.md):** settings, models, and when to skip them.
- **[Command, MCP and library reference](docs/cli-reference.md):** every command, option and tool, and setup by hand.
- **[Benchmarks](docs/benchmarks.md)**, **[Feature specs](docs/features/README.md)**, **[Roadmap](ROADMAP.md)**, **[Contributing](CONTRIBUTING.md)**, **[Changelog](CHANGELOG.md)**.

Free and open source. Works well with [FaberSEP Spec](https://github.com/fabersep/spec) and [FaberSEP Memory](https://github.com/fabersep/memory). Part of [FaberSEP](https://github.com/fabersep).

## License

[Apache-2.0](LICENSE)
