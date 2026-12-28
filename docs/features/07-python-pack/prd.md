---
id: feature.python_pack.prd
type: prd
feature: python_pack
status: verified
last_updated: 2026-12-28
---

# Python Language Pack — Product Requirements Document (PRD)

> **Purpose:** Defines what Atlas reads from Python projects, how it links files and calls, and what it leaves out. Verification scenarios live in `acceptance_criteria.md`.

---

## 1. Capability Scope Matrix

| Capability | Target Release | Priority | Primary User / Caller | Status |
| :--- | :--- | :--- | :--- | :--- |
| **Python declarations in map, brief and search** | 0.3.0 | `P0 (Must Have)` | AI coding agent, developer | `Implemented` |
| **Python import resolution** | 0.3.0 | `P0 (Must Have)` | AI coding agent, developer | `Implemented` |
| **Python calls in flow and impact** | 0.3.0 | `P0 (Must Have)` | AI coding agent, developer | `Implemented` |
| **Routes, Celery tasks and raised exceptions** | 0.3.0 | `P1 (Should Have)` | AI coding agent, developer | `Implemented` |
| **Python test files recognized as tests** | 0.3.0 | `P0 (Must Have)` | AI coding agent, developer | `Implemented` |

### Checked Concerns

| Concern | Mark | Evidence or Reason |
| :--- | :--- | :--- |
| Running or importing the analyzed code | N/A | Atlas only parses text; no Python interpreter is needed or started |
| New runtime dependency | None | The Python grammar is already part of an installed dependency |
| Published output format | None | No new output field or value; existing readers keep working |
| Large files | None | The scanner's existing size limit applies to every language |

---

## 2. Problem Statement & Value

### 2.1 Problem
Python is one of the most read file types in agent sessions, but before this pack Atlas listed Python files as unsupported. Agents fell back to text search and full-file reads in Python projects and in the Python part of mixed repositories.

### 2.2 Expected Outcome
A Python project gets the same map, brief, search, neighborhood, flow, impact and health answers as a TypeScript, Dart or C# project, without extra setup.

---

## 3. Explicit Non-Goals

- **NG-01:** Type inference across files. A receiver's type comes only from what the same file states.
- **NG-02:** Running Python, reading an installed environment, or reading `sys.path` changes.
- **NG-03:** Notebooks, Cython and other Python-like formats.
- **NG-04:** Declared dependencies from `requirements.txt` and `pyproject.toml`. TOML cannot be read safely without a new dependency, and a distribution's name often differs from its import name (`PyYAML` is imported as `yaml`), so the dependency audit would report used packages as dormant.
- **NG-05:** Django `urls.py`. A route there names a view in another file, which needs a link across files that a language pack cannot make.
- **NG-06:** Route prefixes. A route is shown as its decorator writes it (an empty path as `/`, FR-04); prefixes from routers, blueprints or application mounting are not added.
- **NG-07:** Matching a protocol or abstract base class to the classes that satisfy it. A base class is recorded as a base.

---

## 4. Functional Requirements

### FR-01: Files and declarations
- `.py` and `.pyi` files are read as Python.
- Top level: classes with their bases, functions, async functions, type aliases, and constants. A constant is a module-level assignment whose name is in upper case or is listed in the export list. Its value is never shown.
- Classes: constructors, methods, async, static and class methods, properties (reading and setting), class fields and dataclass fields with their declared type, fields assigned on the instance in the constructor, and nested classes. A field is listed once: a class-level declaration wins over the constructor, and the first assignment wins within the constructor.
- An enumeration (a class with a standard enum base) shows its members.
- Declarations inside a condition or `try` block at module or class level count as declarations of that level. Declarations inside a function are local and left out.
- A name with a leading underscore is private; names with two underscores on both sides are public.
- When a module states its export list (`__all__`) once as a plain list or tuple of strings, exactly those names are exported. Otherwise every name that is not private is exported.

### FR-02: Imports
- Relative imports resolve from the importing file's folder; one that goes above the scanned folder is unresolved.
- Absolute imports resolve to a module file, a package's `__init__` file, or a module inside a folder without `__init__` (namespace package). Source roots are the folders above the importing file that are not themselves packages, nearest first, and the `src` folder of each.
- An import of several names from a package links to each named submodule, and to the package itself for names its `__init__` file binds: an assignment, a function, a class or an import of that name. A star import there binds the names that the imported project module binds in the same way and exports (its plain export list when it has one, the underscore rule otherwise). Each module is looked at once per name, so star imports in a circle end the search. A module-level `__getattr__` binds nothing. A name found in neither way makes the import unresolved for that name, next to the links of the other names.
- When a module exists in several forms, a package wins over a module file and a `.py` file over a `.pyi` file.
- A standard library module (the public module names of Python 3.8 to 3.14) is built-in. When the first part of an absolute import is a regular package or module of the project and the rest does not exist, the import is unresolved. Any other absolute import is an external package.
- An import inside an `if TYPE_CHECKING:` block is marked as type-only.
- An import is never linked to the importing file itself unless the code names that file by its own package path.

### FR-03: Calls for flow and impact
- Followed calls: functions of the same file, imported functions (also under an alias), functions called through an imported module (the call names its import, and the flow graph looks in the files that import resolves to; an import of an external package links to no project function; feature 01 FR-04), methods on the own instance or class, methods of the base class through `super()` when the class has exactly one base, methods on a class name, and methods on a parameter, local variable or instance field whose type the same file states (an annotation, or a direct construction) and that never gets a second, different type.
- A class counts as known only when the file defines it or imports it from outside the standard library.
- An imported function whose original name is also a function of the calling file produces no link, because the link could lead to the wrong one.
- Annotations are understood when written as text, as optional, as a union with `None`, or as an annotated type.
- Creating an instance is a call of the class's constructor, its own or an inherited one; a class without a written constructor gets no link.
- Calls of Python built-ins, standard library functions, and names whose origin the file does not show produce no link to project code.
- Calls through an imported `requests`, `httpx`, `aiohttp` or `urllib` are marked as HTTP; `sqlite3`, `psycopg`, `psycopg2`, `asyncpg`, `pymongo` and `redis` as database; `shutil` and the built-in `open` as file access; queued Celery tasks as queue. The names Atlas already recognizes in other languages (such as a receiver called `db`) count too. A call marked as HTTP, database or file access never links to project code; a queued task links to the project's task.

### FR-04: Entry points and exceptions
- FastAPI and Flask route decorators give one entry point per HTTP method with the path as written; Flask's method list is honored and defaults to `GET`. When the methods or the kind of route (such as a websocket) cannot be stated as an HTTP method, the entry point is `route:` with the path. An empty path is shown as `/` in both forms.
- A decorator is a route only when its path is a plain string that is empty or starts with `/`. When the same file constructs the decorating object, it must be an application, router or blueprint; `cache.get("/key")` on a `Cache()` is not a route. An imported object's class is not visible, so a decorator on it with such a path counts as a route.
- Celery task decorators (`shared_task`, or `task` on an application object) give a `job:` entry point with the function's name, and a second one with the explicit task name when it is stated. Queuing with `delay` or `apply_async` links by the function name, so every task with that function name is shown. Queuing with `send_task` links by the text given, so it reaches the tasks with that explicit name or function name.
- Exceptions raised by class name are listed on the raising function. Re-raising a variable or a bare `raise` lists nothing.

### FR-05: Test files
- `test_*.py`, `*_test.py` and `conftest.py` count as test files wherever Atlas separates tests from code.

### FR-06: Broken files
- A syntax error keeps the declarations and imports that the parser recovers outside the broken part, and the file is marked partial. Text that the parser counts as part of the error, such as the lines after an unclosed bracket, is left out.
- After an error, a declaration is never shown inside a class or function whose indentation it does not have.

### FR-07: Language pack boundary
- The outputs of the other language packs do not change.

---

## 5. Primary User / Execution Flow

```mermaid
flowchart TD
    A["Agent asks about a Python project"] --> B["Atlas scans changed .py and .pyi files"]
    B --> C{"Syntax error?"}
    C -->|Yes| D["Keep declarations outside the broken part, mark the file partial"]
    C -->|No| E["Declarations, imports, calls, entry points"]
    D --> F["Map, search, brief, flow, impact, investigate"]
    E --> F
```

---

## 6. Edge Cases & Failure Modes

| Condition | Expected System Response |
| :--- | :--- |
| **Empty file (such as an empty `__init__.py`)** | Listed as Python without declarations; imports can resolve to it |
| **Export list built in steps or computed** | Ignored; the underscore rule decides |
| **Star import** | Links to the module; the names it brings are not listed |
| **A project folder shares its name with an external package and has no `__init__` file (such as `alembic/`)** | The import is an external package unless the named module exists in that folder |
| **A module named like the library it wraps (`integrations/stripe.py` importing `stripe`)** | The import is an external package, not the file itself |
| **A project module named like a standard library module** | An absolute import means the standard library; a relative import means the project file |
| **A function defined twice (condition branches, overloads)** | Every definition is listed; flow and impact use the last one |
| **A variable that gets two different types** | No type is assumed |

---

## 7. Decisions & Rejected Alternatives

| Decision | Rejected option(s) | Reason | Link |
| :--- | :--- | :--- | :--- |
| Leave declared dependencies out | A small line reader for `requirements.txt` only | Distribution names differ from import names, so the audit would call used packages dormant | `private` |
| The standard library wins over a project module of the same name for absolute imports | Prefer the project file | A folder such as `app/` with a `types.py` would capture every `import types` in it | `private` |
| Keep the change inside the pack and accept the limits of the shared call matching | Teach the shared flow graph about modules | Packs must not change the core; a module-aware call target is a separate change that would help every language. Superseded on 2026-12-24: that separate change was made in the core (feature 01 FR-04), and this pack now names the import a call goes through | `private` |

---

## 8. Open Questions & Dependencies

| ID | Question / Dependency | Impact | Status |
| :--- | :--- | :--- | :--- |
| **GAP-01** | Some calls are still linked by name, as in every language. (a) A method call on a value, on a new instance or through `super()` whose class is imported looks for the class by name in the calling file, then in the files it imports, then anywhere, so it can link to a class of the same name in another file, also when the class comes from an external package. (b) A base class is found by name in the same way, also for a class reached through an import, and inherited methods are searched depth first. (c) A call through an import goes back to the name when the import names a package of the project that resolves to no file; a name that a package passes on is looked for in the files the package imports (feature 01 FR-04). (d) Job names are compared without punctuation, and tasks with the same function name in different modules are all linked. | Wrong extra links in flow and impact when names collide | `Open` |
| **GAP-02** | Calls through an absolute import of a module that lies outside the importing file's own folders (`from shop import services` in a script next to `src/`) produce no link when the function is called through the module. | Missing link, never a wrong one | `Closed`: the call site names the import (feature 01 FR-04), tested for the `from shop import services` form |

---

## 9. Review & Approval Record

| Date | Kind | Scope | Author model | Reviewer model | Outcome | Ledger |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-12-22 | discussion | whole spec | claude-opus-5-6 | gpt-6.2-sol | done | `private` |
| 2026-12-24 | approval | FR-03 calls through an imported module, GAP-01, GAP-02 (feature 01 FR-04) | claude-opus-5-6 | — | owner | `private` |
| 2026-12-28 | discussion | NG-06, FR-04 (routes), GAP-01, AC-14, AC-41, target release, 2.1 Problem, "Keep the change inside the pack" decision | claude-opus-5-6 | gemini-4-neon-medium | done | `private` |
| 2026-12-28 | approval | whole spec | claude-opus-5-6 | — | owner | `private` |
| 2026-12-28 | discussion | GAP-01 (c), with feature 01 FR-04 | claude-opus-5-6 | gemini-4-neon-medium | done | `private` |
| 2026-12-28 | approval | GAP-01 (c), with feature 01 FR-04 | claude-opus-5-6 | — | owner | `private` |
