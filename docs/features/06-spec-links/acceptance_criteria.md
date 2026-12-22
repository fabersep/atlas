---
id: feature.spec_links.acceptance_criteria
type: acceptance_criteria
feature: spec_links
status: in_review
last_updated: 2026-12-22
---

# Spec Links — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioral contract for **Spec Links** using atomic **GIVEN / WHEN / THEN** scenarios. Discussions and approvals of these scenarios are recorded in the PRD's **Review & Approval Record** ([prd.md](prd.md)), not here. Test names start with `06/AC-NN`.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `AC-01` | `FR-01` | Happy Path | The brief of a document is its outline | `Verified` | `test/feature06.test.ts`, `06/AC-01` |
| `AC-02` | `FR-01` | Happy Path | A heading declares an ID | `Verified` | `test/feature06.test.ts`, `06/AC-02` |
| `AC-03` | `FR-01` | Happy Path | The first cell of a table row declares an ID | `Verified` | `test/feature06.test.ts`, `06/AC-03` |
| `AC-04` | `FR-01` | Happy Path | A bold list item declares an ID | `Verified` | `test/feature06.test.ts`, `06/AC-04` |
| `AC-05` | `FR-01` | Edge Case | Fenced code declares nothing | `Verified` | `test/feature06.test.ts`, `06/AC-05` |
| `AC-06` | `FR-01` | Edge Case | References and standards are not declarations | `Verified` | `test/feature06.test.ts`, `06/AC-06` |
| `AC-07` | `FR-01` | Edge Case | Code health ignores documents | `Verified` | `test/feature06.test.ts`, `06/AC-07` |
| `AC-08` | `FR-02` | Happy Path | The same ID in two features stays apart | `Verified` | `test/feature06.test.ts`, `06/AC-08` |
| `AC-09` | `FR-02` | Edge Case | One feature, several places | `Verified` | `test/feature06.test.ts`, `06/AC-09` |
| `AC-10` | `FR-02` | Edge Case | Another feature's number is not a declaration | `Verified` | `test/feature06.test.ts`, `06/AC-10` |
| `AC-11` | `FR-03` | Edge Case | An unnumbered test name of a repeated ID is ambiguous | `Verified` | `test/feature06.test.ts`, `06/AC-11` |
| `AC-12` | `FR-03` | Happy Path | An unnumbered test name of a unique ID links | `Verified` | `test/feature06.test.ts`, `06/AC-12` |
| `AC-13` | `FR-03` | Happy Path | A feature number holds for its whole list | `Verified` | `test/feature06.test.ts`, `06/AC-13` |
| `AC-14` | `FR-03` | Edge Case | A new number in a list replaces the one before | `Verified` | `test/feature06.test.ts`, `06/AC-14` |
| `AC-15` | `FR-03` | Edge Case | Part of an ID is not the ID | `Verified` | `test/feature06.test.ts`, `06/AC-15` |
| `AC-16` | `FR-03` | Edge Case | Two folders with one number are ambiguous | `Verified` | `test/feature06.test.ts`, `06/AC-16` |
| `AC-17` | `FR-03` | Error Handling | A deleted file is shown as missing | `Verified` | `test/feature06.test.ts`, `06/AC-17` |
| `AC-18` | `FR-03` | Edge Case | A file that is added is found without editing the spec | `Verified` | `test/feature06.test.ts`, `06/AC-18` |
| `AC-19` | `FR-03` | Edge Case | A path the scan leaves out is not called missing | `Verified` | `test/feature06.test.ts`, `06/AC-19` |
| `AC-20` | `FR-03` | Edge Case | A link in the file system is never followed by a scan | `Verified` | `test/feature06.test.ts`, `06/AC-20` |
| `AC-21` | `FR-03` | Error Handling | An excerpt is never read through a link | `Verified` | `test/feature06.test.ts`, `06/AC-21` |
| `AC-22` | `FR-03` | Edge Case | Text that is not a repository path is left out | `Verified` | `test/feature06.test.ts`, `06/AC-22` |
| `AC-23` | `FR-03` | Happy Path | Test names are read in every code language | `Verified` | `test/feature06.test.ts`, `06/AC-23` |
| `AC-24` | `FR-03` | Error Handling | A damaged spec entry is rebuilt | `Verified` | `test/feature06.test.ts`, `06/AC-24` |
| `AC-25` | `FR-04` | Happy Path | An ID gives its spec line | `Verified` | `test/feature06.test.ts`, `06/AC-25` |
| `AC-26` | `FR-04` | Happy Path | An ID gives the files it names | `Verified` | `test/feature06.test.ts`, `06/AC-26` |
| `AC-27` | `FR-04` | Happy Path | An ID gives its tests | `Verified` | `test/feature06.test.ts`, `06/AC-27` |
| `AC-28` | `FR-04` | Edge Case | Only an ID gets no keyword matches | `Verified` | `test/feature06.test.ts`, `06/AC-28` |
| `AC-29` | `FR-04` | Edge Case | Other words keep their matches | `Verified` | `test/feature06.test.ts`, `06/AC-29` |
| `AC-30` | `FR-04` | Edge Case | An ID the asked feature does not declare | `Verified` | `test/feature06.test.ts`, `06/AC-30` |
| `AC-31` | `FR-04` | Edge Case | Filters do not settle an ambiguity | `Verified` | `test/feature06.test.ts`, `06/AC-31` |
| `AC-32` | `FR-05` | Happy Path | Code to spec | `Verified` | `test/feature06.test.ts`, `06/AC-32` |
| `AC-33` | `FR-05` | Edge Case | The most specific spec line comes first | `Verified` | `test/feature06.test.ts`, `06/AC-33` |
| `AC-34` | `FR-05` | Happy Path | Spec to code in one call | `Verified` | `test/feature06.test.ts`, `06/AC-34` |
| `AC-35` | `FR-05` | Edge Case | A code question stays within the budget | `Verified` | `test/feature06.test.ts`, `06/AC-35` |
| `AC-36` | `FR-05` | Edge Case | An ID question stays within the budget | `Verified` | `test/feature06.test.ts`, `06/AC-36` |
| `AC-37` | `FR-05` | Edge Case | An ID whose files are all missing still answers | `Verified` | `test/feature06.test.ts`, `06/AC-37` |
| `AC-38` | `FR-05` | Edge Case | Spec lines are cut after the excerpts | `Verified` | `test/feature06.test.ts`, `06/AC-38` |
| `AC-39` | `FR-06` | Edge Case | A code search is not crowded by documents | `Verified` | `test/feature06.test.ts`, `06/AC-39` |
| `AC-40` | `FR-06` | Edge Case | An unknown ID is searched as before | `Verified` | `test/feature06.test.ts`, `06/AC-40` |
| `AC-41` | `FR-06` | Edge Case | Investigate answers as before without specs | `Verified` | `test/feature06.test.ts`, `06/AC-41` |
| `AC-42` | `FR-06` | Edge Case | A very large document adds no note to a code answer | `Verified` | `test/feature06.test.ts`, `06/AC-42` |
| `AC-43` | `FR-06` | Edge Case | The map grows by the file entry only | `Verified` | `test/feature06.test.ts`, `06/AC-43` |
| `AC-44` | `FR-06` | Happy Path | The same files give the same output | `Verified` | `test/feature06.test.ts`, `06/AC-44` |
| `AC-45` | `FR-06` | Edge Case | Hook answers do not change | `Verified` | `test/feature06.test.ts`, `06/AC-45` |
| `AC-46` | `FR-03` | Edge Case | A bare root file name is a link only while the file exists | `Verified` | `test/feature06.test.ts`, `06/AC-46` |
| `AC-47` | `FR-03` | Edge Case | Atlas's own output is not a linked file | `Verified` | `test/feature06.test.ts`, `06/AC-47` |
| `AC-48` | `FR-05` | Edge Case | The first spec line of an ID outlives a call chain | `Verified` | `test/feature06.test.ts`, `06/AC-48` |

---

## 2. Detailed BDD Scenarios

### Group A: Markdown Files in the Index

#### Scenario AC-01: The brief of a document is its outline
- **GIVEN:** A document with nested headings
- **WHEN:** The agent asks for its brief
- **THEN:** It gets the headings with their line ranges

#### Scenario AC-02: A heading declares an ID
- **GIVEN:** A document with a heading `Scenario AC-01: ...` and a path in its section
- **WHEN:** The project is scanned
- **THEN:** The index file lists the ID with its section's line range and the path

#### Scenario AC-03: The first cell of a table row declares an ID
- **GIVEN:** A table row that opens with an ID and names a path in another cell
- **WHEN:** The project is scanned
- **THEN:** The index file lists the ID with that line and the path

#### Scenario AC-04: A bold list item declares an ID
- **GIVEN:** A list item that opens with a bold ID
- **WHEN:** The project is scanned
- **THEN:** The index file lists the ID with the item's line range

#### Scenario AC-05: Fenced code declares nothing
- **GIVEN:** A document with an ID and a path inside fenced code
- **WHEN:** The project is scanned
- **THEN:** The index file lists neither

#### Scenario AC-06: References and standards are not declarations
- **GIVEN:** A cell with two IDs, a mention in running text, and a heading that starts with `UTF-8`
- **WHEN:** The project is scanned
- **THEN:** The index file lists none of them as a declaration

#### Scenario AC-07: Code health ignores documents
- **GIVEN:** A project with code and documents
- **WHEN:** The health report runs
- **THEN:** Documents are neither measured nor listed as not measured

### Group B: Identity

#### Scenario AC-08: The same ID in two features stays apart
- **GIVEN:** Two features that both declare `AC-02`, each with a numbered test
- **WHEN:** The agent searches `AC-02`
- **THEN:** Each feature is listed with only its own test

#### Scenario AC-09: One feature, several places
- **GIVEN:** An ID in a feature's PRD and in its acceptance criteria
- **WHEN:** The agent searches it
- **THEN:** One result names both places

#### Scenario AC-10: Another feature's number is not a declaration
- **GIVEN:** A document of feature 03 with a bold list item that opens with `04/AC-01`
- **WHEN:** The project is scanned
- **THEN:** The index file lists no declaration for it

### Group C: Links from Explicit Text

#### Scenario AC-11: An unnumbered test name of a repeated ID is ambiguous
- **GIVEN:** An ID two features declare and a test that names it without a number
- **WHEN:** The agent searches the ID
- **THEN:** The test is listed as ambiguous with both features and linked to neither

#### Scenario AC-12: An unnumbered test name of a unique ID links
- **GIVEN:** An ID exactly one feature declares and a test that names it without a number
- **WHEN:** The agent searches the ID
- **THEN:** The test is linked

#### Scenario AC-13: A feature number holds for its whole list
- **GIVEN:** Features 04 and 05 that both declare `AC-02` and `AC-27`, and a test named `04 AC-02, AC-27: the report is complete`
- **WHEN:** The agent searches `04 AC-27`
- **THEN:** The test is linked

#### Scenario AC-14: A new number in a list replaces the one before
- **GIVEN:** Features 03 and 04 that both declare `AC-05`, `AC-06` and `AC-07`, and a test named `03/AC-05, 04/AC-06 & AC-07: both reports`
- **WHEN:** The agent searches `04 AC-07`
- **THEN:** The test is linked

#### Scenario AC-15: Part of an ID is not the ID
- **GIVEN:** A test named `AC-12: totals` and a declared `AC-1`
- **WHEN:** The agent searches `AC-1`
- **THEN:** The test is not listed

#### Scenario AC-16: Two folders with one number are ambiguous
- **GIVEN:** Two feature folders numbered 05 that both declare `AC-01`, and a test named `05/AC-01: x`
- **WHEN:** The agent searches `AC-01`
- **THEN:** The test is listed as ambiguous with both folders

#### Scenario AC-17: A deleted file is shown as missing
- **GIVEN:** A scanned project whose spec line names `src/orders/total.ts`
- **WHEN:** The file is deleted, the project scanned again and the ID searched
- **THEN:** The path is shown as missing with the line that names it

#### Scenario AC-18: A file that is added is found without editing the spec
- **GIVEN:** A spec line that names a file that does not exist yet
- **WHEN:** The file is added, the project scanned again and the ID searched
- **THEN:** The path is shown as a link to the file

#### Scenario AC-19: A path the scan leaves out is not called missing
- **GIVEN:** A spec line that names a build output path
- **WHEN:** The agent searches its ID
- **THEN:** The path is shown as not scanned

#### Scenario AC-20: A link in the file system is never followed by a scan
- **GIVEN:** A spec line that names a path through a symbolic link
- **WHEN:** The agent searches its ID
- **THEN:** The path is shown as not scanned

#### Scenario AC-21: An excerpt is never read through a link
- **GIVEN:** A scanned file that a spec line names, replaced after the scan by a link
- **WHEN:** The agent investigates the ID on the stored index
- **THEN:** The spec line is shown without an excerpt of the link's target

#### Scenario AC-22: Text that is not a repository path is left out
- **GIVEN:** A spec line with a web address, a wildcard, a placeholder and `and/or` in backticks
- **WHEN:** The agent searches its ID
- **THEN:** None of them is shown as a path

#### Scenario AC-23: Test names are read in every code language
- **GIVEN:** A TypeScript test, a TypeScript test with a modifier, a Dart test and a C# test that each name an ID
- **WHEN:** The project is scanned
- **THEN:** The index file lists each name with its line range

#### Scenario AC-24: A damaged spec entry is rebuilt
- **GIVEN:** A stored index whose spec or test entries are not valid
- **WHEN:** The project is scanned
- **THEN:** The index file holds the entries again

### Group D: `search` by ID

#### Scenario AC-25: An ID gives its spec line
- **GIVEN:** A declared scenario ID
- **WHEN:** The agent searches the feature number and ID
- **THEN:** It gets the spec line with its place

#### Scenario AC-26: An ID gives the files it names
- **GIVEN:** A spec line that names a file
- **WHEN:** The agent searches its ID
- **THEN:** It gets the file with the line that names it

#### Scenario AC-27: An ID gives its tests
- **GIVEN:** A test whose name holds a declared ID
- **WHEN:** The agent searches the ID
- **THEN:** It gets the test's name and place

#### Scenario AC-28: Only an ID gets no keyword matches
- **GIVEN:** A declared ID and code with similar words
- **WHEN:** The agent searches the ID alone
- **THEN:** The answer has no keyword matches

#### Scenario AC-29: Other words keep their matches
- **GIVEN:** A declared ID and a function name in one query
- **WHEN:** The agent searches both
- **THEN:** The answer has the spec line and the function

#### Scenario AC-30: An ID the asked feature does not declare
- **GIVEN:** An ID that only another feature declares
- **WHEN:** The agent searches it with the wrong feature number
- **THEN:** The answer says so and names the feature that declares it

#### Scenario AC-31: Filters do not settle an ambiguity
- **GIVEN:** An ambiguous test name
- **WHEN:** The agent searches the ID within one folder
- **THEN:** The test stays ambiguous

### Group E: Spec Lines in `investigate`

#### Scenario AC-32: Code to spec
- **GIVEN:** A spec line that names a file
- **WHEN:** The agent investigates a function of that file
- **THEN:** The pack has the spec line with its place

#### Scenario AC-33: The most specific spec line comes first
- **GIVEN:** Spec lines that name a file, its folder and the folder above
- **WHEN:** The agent investigates a function of that file
- **THEN:** They are listed in that order

#### Scenario AC-34: Spec to code in one call
- **GIVEN:** A scenario linked to a test and a file
- **WHEN:** The agent investigates the ID
- **THEN:** The pack has excerpts of the test and the file

#### Scenario AC-35: A code question stays within the budget
- **GIVEN:** Many long spec lines that name the files found
- **WHEN:** The agent investigates at 400 and at 3000 tokens
- **THEN:** The answer is within the budget

#### Scenario AC-36: An ID question stays within the budget
- **GIVEN:** An ID with many tests and long lines
- **WHEN:** The agent investigates the ID alone and with other words at 400 tokens
- **THEN:** Each answer is within the budget and has the first spec line

#### Scenario AC-37: An ID whose files are all missing still answers
- **GIVEN:** A spec line that names only missing files
- **WHEN:** The agent investigates its ID at 400 tokens
- **THEN:** The answer has the spec line and the missing paths

#### Scenario AC-38: Spec lines are cut after the excerpts
- **GIVEN:** A finished pack for a code question that is over its budget
- **WHEN:** It is cut
- **THEN:** No spec line is dropped while an excerpt is left, and no call chain while a spec line is left

### Group F: Nothing Else Changes

#### Scenario AC-39: A code search is not crowded by documents
- **GIVEN:** Many documents full of a code word
- **WHEN:** The agent searches the word
- **THEN:** The answer is the same as when documents were not read

#### Scenario AC-40: An unknown ID is searched as before
- **GIVEN:** A project whose documents declare no ID
- **WHEN:** The agent searches `ABC-12`
- **THEN:** The answer is the same as when documents were not read

#### Scenario AC-41: Investigate answers as before without specs
- **GIVEN:** A project whose documents declare no ID
- **WHEN:** The agent investigates a function
- **THEN:** The answer is the same as when documents were not read

#### Scenario AC-42: A very large document adds no note to a code answer
- **GIVEN:** A document over the size limit
- **WHEN:** The agent searches a function
- **THEN:** The answer does not mention the document

#### Scenario AC-43: The map grows by the file entry only
- **GIVEN:** A project with a long document
- **WHEN:** The agent asks for the map
- **THEN:** The document takes one line with its name

#### Scenario AC-44: The same files give the same output
- **GIVEN:** An unchanged project
- **WHEN:** It is scanned twice
- **THEN:** The index files are identical apart from times

#### Scenario AC-45: Hook answers do not change
- **GIVEN:** A prompt that holds a declared ID
- **WHEN:** The prompt hook runs
- **THEN:** Its context has no spec section

### Group G: Later Additions

#### Scenario AC-46: A bare root file name is a link only while the file exists
- **GIVEN:** A spec line that names `package.json` in a project without that file
- **WHEN:** The agent searches its ID
- **THEN:** The name is not shown as a path

#### Scenario AC-47: Atlas's own output is not a linked file
- **GIVEN:** A spec line that names a file in a custom output folder inside the project
- **WHEN:** The agent searches its ID after two scans
- **THEN:** The path is shown as not scanned

#### Scenario AC-48: The first spec line of an ID outlives a call chain
- **GIVEN:** A query with an ID and a function whose call chain does not fit the budget next to the spec line
- **WHEN:** The agent investigates it at 400 tokens
- **THEN:** The answer has the spec line and says that the chain was cut
