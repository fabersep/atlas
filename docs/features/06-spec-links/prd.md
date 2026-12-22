---
id: feature.spec_links.prd
type: prd
feature: spec_links
status: verified
last_updated: 2026-12-22
---

# Spec Links — Product Requirements Document (PRD)

> **Purpose:** Defines the intended behavior, user goals, functional requirements (`FR-XX`), boundaries, and edge cases for **Spec Links** in FaberSEP Atlas (**WHAT** and **WHY**). Verification scenarios live in [acceptance_criteria.md](acceptance_criteria.md).

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Markdown files in the index (outline, declared IDs, named paths)** | Next minor release | `P0 (Must Have)` | AI Coding Agent | `Implemented` |
| **`search` by rule or scenario ID** | Next minor release | `P0 (Must Have)` | AI Coding Agent / Developer | `Implemented` |
| **Spec lines in `investigate`, in both directions** | Next minor release | `P1 (Should Have)` | AI Coding Agent | `Implemented` |

### Checked Concerns

| Concern | Mark | Evidence or Reason |
| :--- | :--- | :--- |
| Personal data and metrics | `N/A` | Nothing new is logged; local metrics hold no paths, names or IDs |
| Access and permissions | `N/A` | A local, read-only query over files the scan already reads |

---

## 2. Problem Statement & Value

### 2.1 Problem
Markdown is among the most read file types in agent sessions, but Atlas lists it without reading it. An agent that finds the code does not learn which rule governs it, and an agent that holds a rule or scenario ID has to search the whole repository for the code and tests behind it. IDs such as `AC-02` repeat in every feature, so a plain text search mixes unrelated features.

### 2.2 Expected Outcome
- One lookup by ID returns the spec line, the files it names and the tests that name it, each with its place.
- A code question also shows the few spec lines that name the files it found.
- A link is only ever what a document or a test name states. When the text is not clear, the answer says so instead of choosing.

---

## 3. Explicit Non-Goals

- **NG-01:** Tags or comments in source code, sidecar files, or a registry kept by hand.
- **NG-02:** Links inferred from similar names, generated summaries, model runs, and new package dependencies.
- **NG-03:** A statement that a scenario is covered. A link says only where a name or path was found.
- **NG-04:** Searching documents by heading or body text. Code search stays about code.
- **NG-05:** Changes to setup or hooks.

---

## 4. Functional Requirements

### FR-01: Markdown files in the index
- A scan reads `.md` files. The brief of one is its heading outline with line ranges; the map shows only the file's name.
- **IDs.** An ID is an upper-case prefix, a hyphen and a number (`ARC-03`, `FR-01`, `AC-12`). It is declared where it opens a heading (also after the word `Scenario`, `Requirement`, `Rule` or `Decision`), the first cell of a table row, or a list item in bold. A cell that holds several IDs is a reference, not a declaration. Names of common standards (`UTF-8`, `SHA-256`, `ISO-8601`) are not IDs.
- **Paths.** A declaration carries the repository paths written in backticks in it, each with its line. A heading also carries the paths of its section, except those that belong to a declaration inside the section.
- Text in fenced code and in the frontmatter is ignored. Documents in test folders declare nothing.
- Code health and the import graph leave Markdown out.

### FR-02: Identity
- An ID belongs to its feature: the nearest folder named with a number and a slug (`05-output-hygiene`), or a folder directly under `features`. The same ID in the PRD and in the acceptance criteria of one feature is one identity with several places. In any other document an ID belongs to that document.
- A declaration that carries a feature number (`03/AC-01`) counts only when the number is its own folder's.

### FR-03: Links from explicit text
- **Spec to files:** a named path links to that file or folder. It is shown as `missing` when nothing is there, and as `not scanned` when the scan leaves it out or it lies in Atlas's own output folder. Atlas never follows a link in the file system or leaves the project to find out.
- **What counts as a path.** Text in backticks with a slash that ends in a slash or a file extension, or starts with `./`. Other text with a slash (`src/queries`, `and/or`) counts only while its first folder is in the project, and a bare file name only while that file is in the project root. A closing position (`:12`, `:12:5`, `#L12`) or `#heading` is dropped. Text with spaces, wildcards, placeholders or a web address, and paths that leave the project, are not paths.
- The state of every path is worked out again on each scan, also for documents that did not change.
- **Spec to tests:** a test links to an ID its name contains as a whole word (`AC-1` is not in `AC-12`). The feature number stands before a slash (`05/AC-07`), or before a space at the start of the name or of a list entry (`04 AC-02`). It also holds for the IDs that follow in the same list, joined by a comma, `&`, `+`, a slash or `and` (`04 AC-02, AC-27`), until another number is written.
- **Never guess:** without a number, a test links only when exactly one feature or document declares the ID. Otherwise it is listed as ambiguous with the candidates. A number that fits two folders is ambiguous too, and a numbered feature that does not declare the ID is reported as not declared.
- Every link states how it was found: the place of the path in the document, or the test name.
- Test names are the literal names in these calls: `test`, `it`, `specify` and `t.test`, and the groups `describe`, `suite`, `context` and `test.describe` in TypeScript and JavaScript, also with modifiers such as `.only`, `.skip` or `.each(...)`; `test`, `testWidgets`, `testGoldens`, `blocTest` and the group `group` in Dart; and the display name in a C# test attribute. Names built at run time are not read. A group of tests is labeled as a group.

### FR-04: `search` by ID
- `AC-02` returns every feature or document that declares it; `05 AC-02`, `05/AC-02` and `05-output-hygiene/AC-02` return the features with that number or name.
- The answer holds the spec line with its place, its files, its tests, and the tests that name the ID but could not be linked. A query that is only an ID gets no keyword matches; other words in the query get their normal matches next to it.
- An ID that no document declares is searched exactly as before.
- The `folder` and test options filter keyword matches only, never the identity of an ID. Long lists are cut with a count of the rest.

### FR-05: Spec lines in `investigate`
- For a code question, a short section lists at most five spec lines that name the files found, the exact file first, then the deepest folder that holds it.
- For an ID, the section holds the spec line and its links, and the excerpts come from the linked tests and files.
- The whole answer stays within the token budget. When a finished answer is over the budget, parts are cut in this order: excerpts, spec lines, call chains, related tests, matches. The answer says what was cut. An answer to an ID always keeps its first spec line; the order applies to the rest.

### FR-06: Nothing else changes
- Documents add no matches to a code search beyond the file-name match they already had.
- In a repository without declared IDs, answers stay as they were, apart from Markdown files being counted and listed by name.
- The same files give the same output.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["search or investigate"] --> B{"Query holds a declared ID?"}
    B -->|Yes| C["Spec line, named files, tests"]
    C --> D{"Feature clear?"}
    D -->|Yes| E["Linked, with how it was found"]
    D -->|No| F["Listed as ambiguous with candidates"]
    B -->|No| G["Normal code matches"]
    G --> H["investigate: spec lines that name the files found"]
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Named file was deleted** | Shown as missing with the place that names it |
| **A bare root file name, or a path without extension whose whole first folder is gone** | No longer shown: the text alone does not say that it is a path. This is the one exception to showing a deleted file as missing; `./package.json` or `src/queries/` is always recognized (`OQ-04`) |
| **Named path is ignored by the scan (build output, secrets, dot folder)** | Shown as not scanned, without looking at the disk |
| **Two feature folders with the same number** | A test that uses the number is ambiguous |
| **ID declared only in another feature than the one asked for** | Says so and names the features that declare it |
| **Very long spec line** | Cut to one bounded line |
| **A file was replaced by a link after the scan** | The spec line stays; an excerpt is never read through a link, wherever it leads |
| **A document over the size limit** | Declares nothing; code answers do not mention it |
| **An index from before a document reader existed** | The document is read again on the next scan |
| **Damaged stored index** | Rebuilt by the next scan, also when only the spec or test entries are damaged |
| **Test file with a syntax error** | Test names inside the broken part are left out |

---

## 7. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| Documents have no declarations in code search | Headings as searchable symbols | A code search would fill up with documentation | `private` |
| New optional fields, same schema version | A new major schema version | Project rule: an added optional field updates the schema lock only | `private` |
| A bare file name is never called missing | Reporting every absent name, or requiring `./` before root files | `prd.md` or `index.ts` in prose usually means a file elsewhere | `private` |

---

## 8. Open Questions & Dependencies

Assumptions the owner confirmed at the pull request:

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **OQ-01** | A bold ID that opens a list item is a declaration, next to headings and tables. Features 01 to 03 are written this way. | Scope | `Resolved (owner, 2026-12-22): yes` |
| **OQ-02** | A table row or list item without an ID is not a spec line, even when it names a path. | Scope | `Resolved (owner, 2026-12-22): yes` |
| **OQ-04** | `package.json` and `src/queries` link while they exist but are not shown as missing once the file, or the whole first folder, is gone. The guarantee holds for `./package.json` and `src/queries/`. | Scope | `Resolved (owner, 2026-12-22): yes` |
| **OQ-03** | ID ranges (`AC-01..AC-05`) are not expanded; only written IDs count. | Scope | `Resolved (owner, 2026-12-22): yes` |

---

## 9. Review & Approval Record

> One row per event, appended at the end, never rewritten. **Kind:** `discussion`, `waiver` or `approval`. **Scope:** the requirement and scenario IDs covered, an ID-less item by section and first words, or `whole spec`. **Outcome** of a discussion: `done`, `cap`, `budget`, `stalemate`, `stopped` or `error` (only `done` qualifies); a waiver holds the owner's reason, an approval the approver. **Ledger:** a publishable reference, or `private`. Rules: `rules/documentation-rules.md` §6.

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-22 | discussion | whole spec | claude-opus-5-6 | gpt-6.2-sol | done | private |
| 2026-12-22 | waiver | FR-03 "What counts as a path", closing position and `#heading` | claude-opus-5-6 | — | owner accepted the sentence changed after the discussion | private |
| 2026-12-22 | approval | whole spec | claude-opus-5-6 | — | owner | private |
