# FaberSEP Atlas

[![npm](https://img.shields.io/npm/v/@fabersep/atlas.svg)](https://www.npmjs.com/package/@fabersep/atlas)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Tests](https://github.com/fabersep/atlas/actions/workflows/ci.yml/badge.svg)](https://github.com/fabersep/atlas/actions/workflows/ci.yml)

**Your AI coding assistant spends much of its time, and your money, looking for code. FaberSEP Atlas gives it a map of your project, so it finds the right place in one step instead of twenty.**

---

## The problem you already know

You ask your assistant: *"When a user changes their password, where do their other sessions get logged out?"*

It starts searching. It greps for `password`, opens five files, reads them top to bottom, greps again. Ten turns later it has an answer, and it is often incomplete: it missed the part where one service sends an event and another one, in a different folder, reacts to it. Meanwhile every file it read stays in the chat, making each next answer slower and more expensive.

On a bigger change it gets worse: it can invent a helper that doesn't exist, or forget the tests that call the code it just changed.

## What changes with FaberSEP Atlas

Atlas reads your project on your computer and keeps a map of it: every file, every class and function with its signature, who calls whom, and which events and background jobs connect them. When files change, it updates the map in milliseconds.

Your assistant asks the map instead of searching:

1. **"Show me the project."** It gets the folders and what they do in about 200 words, even for a project with hundreds of files.
2. **"What happens when `changePassword` runs?"** It gets the whole chain in one answer, with the exact file and line of each step:

   ```text
   AuthController.changePassword (src/controllers/auth.controller.ts:121) [POST /change-password]
     ──calls──▶ AuthService.changePassword (src/services/auth.service.ts:169)
       ──calls──▶ UserRepository.update (src/repositories/user.repository.ts:195)
       ──emits──▶ event:AuthChangePassword
         ──handles──▶ SessionService.onAuthChangePassword (src/services/session.service.ts:91)
           ──calls──▶ SessionRepository.invalidateAll (src/repositories/session.repository.ts:104)
   ```

3. **"What breaks if I change this?"** Before a refactor it gets every caller, every web route and job that reaches that code, and the tests to update.

Atlas also sets up a **Scout**: a small, cheap helper model (Haiku in Claude Code, Flash in Antigravity) that does this looking-up for your main model and hands back only the files and lines that matter. Your expensive model spends its effort on the change itself.

## Why you can trust it

- **Nothing leaves your computer.** No account, no server, no telemetry. Atlas never calls an AI model: the map comes from reading the code's structure, so the same code always gives the same map.
- **It only tells what it can see.** Every answer points at a real file and line. A file it cannot read is listed as such, not guessed.
- **Your projects stay clean.** The map lives in a `.faber-atlas/` folder that git ignores on its own.
- **Easy to undo.** Setup keeps a backup of every file it edits, never rewrites a settings file it cannot read safely, and `npx @fabersep/atlas init --undo` removes only what it added.
- **Works with the tools you already use:** Claude Code, Antigravity, Cursor and Claude Desktop.
- **Free and open source** (Apache-2.0).

---

## Get started (about 2 minutes)

You need **Node.js 20 or newer**. To check, run `node -v` in a terminal.

**1. Set it up**

Open a terminal and run:

```bash
npx @fabersep/atlas init
```

You do this **once per computer**, in any folder. It finds the AI tools on your computer, connects Atlas to each of them, adds the Scout helper, and prints what it changed. From then on Atlas works in every project you open: it sees which project your tool has open and maps that one. Want to see first? Add `--preview`: nothing is written.

**2. Check it**

```bash
npx @fabersep/atlas doctor
```

Run it inside a project. Right after setup it says the map is not built yet. That is expected: it is built the first time your assistant uses it in that project (or run `npx @fabersep/atlas scan .` now).

**3. Start a new chat in your AI tool and ask normally**

> *"Where do we send the order confirmation email, and what triggers it?"*

You don't need special commands: setup tells your assistant to look at the map before searching, and lets Atlas's tools run without asking each time (in Antigravity, choose "Always allow" the first time it asks). It is still the assistant's choice: in our first measurement it used the map in about a third of plain questions, mostly the "what calls this" and "trace this" kind, and searched as before when you name an exact word. If you want the map, say so: *"use Atlas to …"*.

---

## Measured on real projects

On the open-source [Immich](https://github.com/immich-app/immich) server (775 files): four real questions and edit tasks, each run with the main model alone and with the main model plus an Atlas Scout.

| | Main model alone | With Atlas Scout |
| :--- | ---: | ---: |
| Main model's tokens | 119,415 | **76,757** (-36%) |
| Main model's time | 61.8 s | **31.5 s** (-49%) |
| Tasks done correctly | 3 of 4 | **4 of 4** |

In the task it got wrong, the main model alone used a property that doesn't exist; with the Scout it found the real call and the test mocks to update. Four tasks is a small sample: the [Scout guide](docs/scout-guide.md) has every run, and `npx @fabersep/atlas stats` measures your own project.

On a private app with a Flutter client, a TypeScript API and a React admin (848 files), the map is 83% smaller than the code it describes; the first scan takes 1.3 s and an update after a change 55 ms (Apple M4 Pro).

## Languages

TypeScript and JavaScript (including React), Dart and Flutter, C# and .NET, plus .NET project files (`.csproj`, `.sln`), JSON and YAML. Python is next. A new language is one folder: see [Contributing](CONTRIBUTING.md).

---

## Common questions

**Will it ask for permission every time?**
In Claude Code, no: setup allows Atlas's tools, which only read your code. In Antigravity, choose "Always allow" the first time it asks.

**Does it slow my assistant down or cost more?**
It is meant to do the opposite: one short answer from the map replaces many file reads. Its tool descriptions add about 1,200 tokens to a chat.

**What does it put in my project?**
Only a `.faber-atlas/` folder with the map, which git ignores. The setup itself lives in your user folder (your AI tools' settings and the Scout), not in your projects.

**I use it in several projects. Do I set it up in each one?**
No. One `init` covers all of them: each time you open a project in your AI tool, Atlas maps that project and keeps its map in that project's `.faber-atlas/` folder. If you open the tool in your home folder, outside any project, Atlas says so instead of mapping your whole disk. (Claude Desktop has no project folder; there you pick one with `init --engine claude-desktop --root <folder>`.)

**Can I pick a different Scout model?**
Yes: `npx @fabersep/atlas scout` shows the choices. See the [Scout guide](docs/scout-guide.md).

**How do I see what it saves me?**
`npx @fabersep/atlas stats`. Add `--share` for a card with numbers only (no names, paths or code) that you can post.

**How do I remove it?**
Run `npx @fabersep/atlas init --undo`, then delete the `.faber-atlas/` folders in your projects.

**Something went wrong.**
Run `npx @fabersep/atlas doctor` first, then [open an issue](https://github.com/fabersep/atlas/issues).

---

## Going further

- **[CLI, MCP and library reference](docs/cli-reference.md):** every command and flag, where `init` writes for each tool, manual setup, the MCP tools.
- **[Scout guide](docs/scout-guide.md):** how the Scout works, choosing its model, the full benchmark.
- **[How this project is specified](docs/features/README.md):** [Master PRD](docs/master-prd.md), [architecture](docs/architecture.md) and feature specs.
- **[Roadmap](ROADMAP.md)**, **[Contributing](CONTRIBUTING.md)** and **[Changelog](CHANGELOG.md)**.

Works well with **[FaberSEP Spec](https://github.com/fabersep/spec)** (your assistant writes down what you mean before it builds) and **[FaberSEP Memory](https://github.com/fabersep/memory)** (it remembers the rules you approve, across tools). Each one also works on its own.

FaberSEP Atlas is part of [FaberSEP](https://github.com/fabersep), open-source tools that help AI coding assistants work with more discipline.

## License

[Apache-2.0](LICENSE)
