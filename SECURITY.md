# Security policy

## Reporting a vulnerability

Please report security problems privately through [GitHub private vulnerability reporting](https://github.com/fabersep/atlas/security/advisories/new) (the **Report a vulnerability** button on the repository's Security tab). Do not open a public issue for them.

Include the version (`faber-atlas --version`), your AI tool and operating system, and the smallest steps that show the problem. Use made-up data: leave out real secrets, private code, file paths, account names, index files and saved logs.

## Supported versions

Fixes go into the latest release on npm. Update with `npm install -g @fabersep/atlas@latest`, then run `faber-atlas init` again.

## What is in scope

The `faber-atlas` command, its MCP server, the hooks, rules and agents that `init` installs, and the documents in this repository. Examples: a secret file that ends up in the index, a secret pattern that Output Hygiene should mask but saves, a write outside the project folder, or `init --undo` removing something Atlas did not add.

Problems in the AI tools, model providers or npm itself belong with those projects. What Atlas stores and who can read it is described in [Trust, privacy and cost](docs/trust-privacy-cost.md).
