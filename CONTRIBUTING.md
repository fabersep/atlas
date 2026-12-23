# Contributing

Improvements to a language pack and new packs are the most welcome contributions.

## Report a bug

Issues are public. Before you post, remove secrets, private code, real file paths, and user and account names. Reproduce the problem with a small made-up example where you can.

[Open an issue](https://github.com/fabersep/atlas/issues) with:

```text
Version:        (output of `faber-atlas --version`)
AI tool and OS: (for example: Claude Code on macOS 15, Node.js 22)
What I ran:     (the command or prompt, with private details replaced)
Expected:
What happened:  (the relevant lines only, with paths and names replaced)
```

Paste only the lines of `faber-atlas doctor` that show the problem. Do not attach files from `.faber-atlas/`: the index holds names and signatures from your code, and saved logs can hold anything a command printed.

**Security problems and anything sensitive:** do not post them in a public issue. [Report them privately](https://github.com/fabersep/atlas/security/advisories/new) instead; see the [security policy](SECURITY.md).

## A language pack

A pack is one folder, `packs/<id>/`, and one entry in `packs/index.ts`. Nothing else changes.

| File | Purpose |
| :--- | :--- |
| `symbols.scm` | A Tree-sitter query that captures each declaration as `@symbol`: top-level declarations, and members inside class bodies |
| `imports.scm` | A query that captures each module specifier as `@source` |
| `pack.ts` | The `LanguagePack` (`src/packs/pack.ts`): which files it claims, `parse`, `resolve` |
| a describe module | Reads one captured node: kind, name, signature, visibility, static, `extends` / `implements` |
| `resolve.ts` | Turns a specifier into a project file, a package or a built-in |
| `fixtures/project/` | Sample sources that cover the language's declarations |
| `fixtures/expected/` | The outputs for the sample, written by `npm run golden:update` |

The core nests members into their containers by syntax range and renders every output, so a pack never formats text. Grammars come from `tree-sitter-wasms` and load through WebAssembly, so every machine uses the same grammar file.

A pack is accepted only with fixtures. CI scans each pack's fixture project and compares the outputs with `fixtures/expected/`. After a deliberate change, run `npm run golden:update` and review the diff of the expected files in your pull request.

## Checks

```bash
npm install
npm test
```

## Try setup safely

`faber-atlas init` changes the settings of your real AI tools, for all projects. Run a local build against a throwaway home folder instead:

```bash
npm run build
FABER_USER_HOME="$(mktemp -d)" node dist/src/bin.js init --engine claude-code
```

The settings it writes start the global `faber-atlas` command, so init needs `npm install -g @fabersep/atlas` (or a `faber-atlas` on the `PATH` of your own, for example from `npm link`); they do not start your checkout unless that command points to it.

## Sign your commits (DCO)

Contributions are accepted under the Apache License 2.0 (`LICENSE`) and the [Developer Certificate of Origin](https://developercertificate.org/). Sign off every commit:

```bash
git commit -s -m "feat(pack): add the go pack"
```
