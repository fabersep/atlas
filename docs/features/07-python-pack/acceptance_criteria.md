---
id: feature.python_pack.acceptance_criteria
type: acceptance_criteria
feature: python_pack
status: in_review
last_updated: 2026-12-28
---

# Python Language Pack — Acceptance Criteria (BDD)

> **Purpose:** Defines the testable behavioral contract for the Python language pack. Discussions and approvals of these scenarios are recorded in the PRD's **Review & Approval Record** ([prd.md](prd.md)), not here.

---

## 1. Scenario Coverage & Traceability Matrix

| Scenario ID | Requirement | Group | Summary | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `07/AC-01` | `FR-01` | Declarations | Classes, functions, members and constants are listed | `Verified` | `test/python.test.ts` "07/AC-01" |
| `07/AC-02` | `FR-01` | Declarations | Underscore names are private | `Verified` | `test/python.test.ts` "07/AC-02" |
| `07/AC-03` | `FR-01` | Declarations | A plain export list decides what is exported | `Verified` | `test/python.test.ts` "07/AC-03" |
| `07/AC-04` | `FR-01` | Declarations | A computed export list is ignored | `Verified` | `test/python.test.ts` "07/AC-04" |
| `07/AC-05` | `FR-02` | Imports | Relative imports resolve | `Verified` | `test/python.test.ts` "07/AC-05" |
| `07/AC-06` | `FR-02` | Imports | Absolute imports resolve in packages, namespace packages and a `src` layout | `Verified` | `test/python.test.ts` "07/AC-06" |
| `07/AC-07` | `FR-02` | Imports | Standard library and external packages are told apart | `Verified` | `test/python.test.ts` "07/AC-07" |
| `07/AC-08` | `FR-02` | Imports | A missing project module is unresolved | `Verified` | `test/python.test.ts` "07/AC-08" |
| `07/AC-09` | `FR-02` | Imports | A module named like the library it wraps does not import itself | `Verified` | `test/python.test.ts` "07/AC-09" |
| `07/AC-10` | `FR-03` | Calls | Flow follows a call into another Python file | `Verified` | `test/python.test.ts` "07/AC-10" |
| `07/AC-11` | `FR-03` | Calls | Impact finds callers in another Python file | `Verified` | `test/python.test.ts` "07/AC-11" |
| `07/AC-12` | `FR-03` | Calls | Typed parameters and constructor-assigned fields lead to the right class | `Verified` | `test/python.test.ts` "07/AC-12" |
| `07/AC-13` | `FR-03` | Calls | Built-in and standard library calls link to no project code | `Verified` | `test/python.test.ts` "07/AC-13" |
| `07/AC-14` | `FR-04` | Entry points | Routes are listed with method and path | `Verified` | `test/python.test.ts` "07/AC-14" |
| `07/AC-15` | `FR-04` | Entry points | A decorator that only looks like a route is ignored | `Verified` | `test/python.test.ts` "07/AC-15" |
| `07/AC-16` | `FR-04` | Entry points | Queuing a Celery task links to the task | `Verified` | `test/python.test.ts` "07/AC-16" |
| `07/AC-17` | `FR-04` | Exceptions | Raised exception classes are listed | `Verified` | `test/python.test.ts` "07/AC-17" |
| `07/AC-18` | `FR-05` | Tests | Python test files count as tests | `Verified` | `test/python.test.ts` "07/AC-18" |
| `07/AC-19` | `FR-06` | Broken files | Declarations outside a syntax error are kept | `Verified` | `test/python.test.ts` "07/AC-19" |
| `07/AC-20` | `FR-06` | Broken files | A declaration after an error is not put into the wrong class | `Verified` | `test/python.test.ts` "07/AC-20" |
| `07/AC-21` | `FR-07` | Boundary | Other languages' outputs stay the same | `Verified` | `test/packs.test.ts` "CIN-10" |
| `07/AC-22` | `FR-01` | Declarations | Stub files and type aliases are read | `Verified` | `test/python.test.ts` "07/AC-22" |
| `07/AC-23` | `FR-01` | Declarations | Constant values are not shown | `Verified` | `test/python.test.ts` "07/AC-23" |
| `07/AC-24` | `FR-02` | Imports | A name the package does not have is unresolved | `Verified` | `test/python.test.ts` "07/AC-24" |
| `07/AC-25` | `FR-03` | Calls | An imported function under an alias does not link to a local function | `Verified` | `test/python.test.ts` "07/AC-25" |
| `07/AC-26` | `FR-03` | Calls | A well-known external call is a boundary, not a project link | `Verified` | `test/python.test.ts` "07/AC-26" |
| `07/AC-27` | `FR-04` | Entry points | A path-like cache key is not a route | `Verified` | `test/python.test.ts` "07/AC-27" |
| `07/AC-28` | `FR-04` | Entry points | A route without a stated method is `route:` | `Verified` | `test/python.test.ts` "07/AC-28" |
| `07/AC-29` | `FR-06` | Broken files | A file with a syntax error is marked partial | `Verified` | `test/python.test.ts` "07/AC-29" |
| `07/AC-30` | `FR-01` | Queries | Search finds a Python function | `Verified` | `test/python.test.ts` "07/AC-30" |
| `07/AC-31` | `FR-01` | Queries | The brief shows a Python function | `Verified` | `test/python.test.ts` "07/AC-31" |
| `07/AC-32` | `FR-01` | Declarations | Bases and declared types are shown | `Verified` | `test/python.test.ts` "07/AC-32" |
| `07/AC-33` | `FR-02` | Imports | A name that `__init__` only mentions is unresolved | `Verified` | `test/python.test.ts` "07/AC-33" |
| `07/AC-34` | `FR-04` | Entry points | A path decorator on an imported object is a route | `Verified` | `test/python.test.ts` "07/AC-34" |
| `07/AC-35` | `FR-04` | Entry points | Tasks with the same function name are all linked | `Verified` | `test/python.test.ts` "07/AC-35" |
| `07/AC-36` | `FR-04` | Entry points | Queuing by explicit name reaches only that task | `Verified` | `test/python.test.ts` "07/AC-36" |
| `07/AC-37` | `FR-02` | Imports | A name provided through a star import resolves | `Verified` | `test/python.test.ts` "07/AC-37" |
| `07/AC-38` | `FR-02` | Imports | A name that no star import provides is unresolved | `Verified` | `test/python.test.ts` "07/AC-38" |
| `07/AC-39` | `FR-02` | Imports | Star imports in a circle end as unresolved | `Verified` | `test/python.test.ts` "07/AC-39" |
| `07/AC-40` | `FR-02` | Imports | An explicitly exported underscore name resolves through a star import | `Verified` | `test/python.test.ts` "07/AC-40" |
| `07/AC-41` | `FR-04` | Entry points | An empty route path is shown as `/` | `Verified` | `test/python.test.ts` "07/AC-41" |

---

## 2. Detailed BDD Scenarios

### Group A: Declarations

#### Scenario 07/AC-01: Declarations are listed
- **GIVEN:** A Python project with classes, a dataclass, an enumeration, properties, static, class and async methods, functions and constants
- **WHEN:** The project is scanned
- **THEN:** Each declaration is listed with its kind

#### Scenario 07/AC-02: Underscore names are private
- **GIVEN:** A module without an export list that has a function and a method with a leading underscore
- **WHEN:** The project is scanned
- **THEN:** Both are private and the other names are exported

#### Scenario 07/AC-03: A plain export list decides
- **GIVEN:** A module whose export list is a plain list that leaves out a public function
- **WHEN:** The project is scanned
- **THEN:** Only the listed names are exported

#### Scenario 07/AC-04: A computed export list is ignored
- **GIVEN:** A module that extends its export list in a second statement
- **WHEN:** The project is scanned
- **THEN:** Every name without a leading underscore is exported

### Group B: Imports

#### Scenario 07/AC-05: Relative imports resolve
- **GIVEN:** A module that imports a sibling module and a name from a module in the parent package with relative imports
- **WHEN:** The project is scanned
- **THEN:** Each import points at the file it names

#### Scenario 07/AC-06: Absolute imports resolve
- **GIVEN:** A project with a regular package under `src`, a folder of modules without an `__init__` file, and a test outside `src`
- **WHEN:** The project is scanned
- **THEN:** Absolute imports of modules and packages point at their files from all three places

#### Scenario 07/AC-07: Standard library and external packages
- **GIVEN:** A module that imports a standard library module and a package the project does not contain
- **WHEN:** The project is scanned
- **THEN:** The first is built-in and the second is an external package with its top-level name

#### Scenario 07/AC-08: A missing project module is unresolved
- **GIVEN:** A module that imports a module that does not exist from a regular package of the project
- **WHEN:** The project is scanned
- **THEN:** The import is unresolved

#### Scenario 07/AC-09: A wrapper does not import itself
- **GIVEN:** A module in a package that has the same name as the external library it imports
- **WHEN:** The project is scanned
- **THEN:** The import is an external package

### Group C: Calls

#### Scenario 07/AC-10: Flow across files
- **GIVEN:** A package `shop` with an `__init__` file. A route function in `shop/api/routes.py` constructs a local variable from a class imported with `from ..services.orders import OrderService` and calls its method, which calls a function through `from . import pricing`. Both imports resolve to their files, and no other function has these names
- **WHEN:** The developer asks for the flow of the route function
- **THEN:** The answer shows the chain from `shop/api/routes.py` through `shop/services/orders.py` to `shop/services/pricing.py`

#### Scenario 07/AC-11: Impact across files
- **GIVEN:** The same project
- **WHEN:** The developer asks for the impact of the last function in the chain
- **THEN:** The answer leads back to the route function

#### Scenario 07/AC-12: Types stated in the file are used
- **GIVEN:** Two classes with a method of the same name, one used through a typed parameter and the other through a field that the constructor assigns
- **WHEN:** The developer asks for the flow of each calling method
- **THEN:** Each call leads to the method of the stated class

#### Scenario 07/AC-13: No link for built-in and standard library calls
- **GIVEN:** A project function named like a Python built-in or a standard library function, and a file that calls the built-in and the standard library function
- **WHEN:** The developer asks for the impact of the project function
- **THEN:** The file is not listed as a caller

### Group D: Entry points and exceptions

#### Scenario 07/AC-14: Routes
- **GIVEN:** FastAPI routes and a Flask route with a method list
- **WHEN:** The project is scanned
- **THEN:** Each function lists every HTTP method with the path as written

#### Scenario 07/AC-15: Not a route
- **GIVEN:** A function decorated with a lookup such as `cache.get("key")` on an imported object
- **WHEN:** The project is scanned
- **THEN:** The function has no entry point

#### Scenario 07/AC-16: Celery tasks
- **GIVEN:** A Celery task and a function in another file that queues it with `delay`
- **WHEN:** The developer asks for the flow of that function
- **THEN:** The answer leads through the job to the task

#### Scenario 07/AC-17: Raised exceptions
- **GIVEN:** A function that raises one exception class, re-raises a caught variable and uses a bare `raise`
- **WHEN:** The project is scanned
- **THEN:** Only the exception class is listed for the function

### Group E: Tests, broken files and boundary

#### Scenario 07/AC-18: Test files
- **GIVEN:** Python files named `test_orders.py`, `orders_test.py`, `conftest.py` and `contest.py` in one source folder
- **WHEN:** The developer asks for the map without tests
- **THEN:** Only `contest.py` is shown

#### Scenario 07/AC-19: Declarations outside a syntax error
- **GIVEN:** A Python file with a syntax error in one function
- **WHEN:** The project is scanned
- **THEN:** The functions before and after the broken one are listed

#### Scenario 07/AC-20: No wrong nesting after an error
- **GIVEN:** A class with an unclosed bracket in a method, followed by an unindented function
- **WHEN:** The project is scanned
- **THEN:** The function is listed at the top level, not as a member of the class

#### Scenario 07/AC-21: Other languages stay the same
- **GIVEN:** The sample projects of the other language packs
- **WHEN:** They are scanned
- **THEN:** The normalized code map, topology and full map text equal the expected files from before this feature

### Group F: Further cases

#### Scenario 07/AC-22: Stub files and type aliases
- **GIVEN:** A stub file (`.pyi`) with a function and a type alias
- **WHEN:** The project is scanned
- **THEN:** Both are listed as Python declarations

#### Scenario 07/AC-23: Constant values are not shown
- **GIVEN:** A module constant that holds a text value
- **WHEN:** The project is scanned
- **THEN:** The value appears nowhere in the declarations of the file

#### Scenario 07/AC-24: A name the package does not have
- **GIVEN:** An import of one existing submodule and one name that neither exists as a submodule nor appears in the package's `__init__` file
- **WHEN:** The project is scanned
- **THEN:** The import links to the submodule and is also recorded as unresolved

#### Scenario 07/AC-25: An alias does not hide a local function
- **GIVEN:** A file with its own function `create` that imports another `create` as `make` and calls `make`
- **WHEN:** The developer asks for the impact of the file's own `create`
- **THEN:** The caller of `make` is not listed

#### Scenario 07/AC-26: A well-known external call is a boundary
- **GIVEN:** A project function named `get` and a file that calls `requests.get`
- **WHEN:** The developer asks for the flow of the caller
- **THEN:** The call is shown as an HTTP boundary and not as the project function

#### Scenario 07/AC-27: A path-like cache key
- **GIVEN:** A function decorated with `cache.get("/key")`, where the same file constructs `cache` from a class that is no application, router or blueprint
- **WHEN:** The project is scanned
- **THEN:** The function has no entry point

#### Scenario 07/AC-28: A route without a stated method
- **GIVEN:** A FastAPI websocket route
- **WHEN:** The project is scanned
- **THEN:** The entry point is `route:` with the path

#### Scenario 07/AC-29: The file is marked partial
- **GIVEN:** A Python file with a syntax error in one function
- **WHEN:** The project is scanned
- **THEN:** The scan summary lists the file as partial with the line of the first error

#### Scenario 07/AC-30: Search
- **GIVEN:** A scanned Python project
- **WHEN:** The developer searches for a Python function by name
- **THEN:** The first result is the function with its file and line

#### Scenario 07/AC-31: Brief
- **GIVEN:** A scanned Python project
- **WHEN:** The developer asks for the brief of a file
- **THEN:** The answer shows the signature of the file's function

#### Scenario 07/AC-32: Bases and declared types
- **GIVEN:** A dataclass with a base class and an annotated field
- **WHEN:** The project is scanned
- **THEN:** The class is listed with its base and the field with its type

#### Scenario 07/AC-33: A name that is only mentioned
- **GIVEN:** A package whose `__init__` file contains the word `missing` only inside a text, and a module that imports `missing` from it
- **WHEN:** The project is scanned
- **THEN:** The import is unresolved for that name

#### Scenario 07/AC-34: A decorator on an imported object
- **GIVEN:** A function decorated with `router.get("/items")`, where `router` is imported
- **WHEN:** The project is scanned
- **THEN:** The function has the entry point `GET /items`

#### Scenario 07/AC-35: Tasks with the same function name
- **GIVEN:** Two modules that each define a Celery task named `sync`, and a caller that queues one of them with `delay`
- **WHEN:** The developer asks for the flow of the caller
- **THEN:** Both tasks are shown below the job

#### Scenario 07/AC-36: Queuing by explicit name
- **GIVEN:** Two tasks with the function name `sync` and the explicit names `a.sync` and `b.sync`, and a caller that uses `send_task("a.sync")`
- **WHEN:** The developer asks for the flow of the caller
- **THEN:** Only the task named `a.sync` is shown below the job

#### Scenario 07/AC-37: A name provided through a star import
- **GIVEN:** A package whose `__init__` file has a star import of a module that defines `Order`, and a file that imports `Order` from the package
- **WHEN:** The project is scanned
- **THEN:** The import links to the package's `__init__` file

#### Scenario 07/AC-38: A name that no star import provides
- **GIVEN:** The same package, and a file that imports `Invoice`, which no module defines, from it
- **WHEN:** The project is scanned
- **THEN:** The import is unresolved for that name

#### Scenario 07/AC-39: Star imports in a circle
- **GIVEN:** A package whose `__init__` file and one of its modules import everything from each other, and a file that imports a name neither defines
- **WHEN:** The project is scanned
- **THEN:** The scan ends and the import is unresolved for that name

#### Scenario 07/AC-40: An explicitly exported underscore name
- **GIVEN:** A module whose plain export list names `_internal`, which it defines, and a package whose `__init__` file has a star import of that module
- **WHEN:** Another file imports `_internal` from the package and the project is scanned
- **THEN:** The import links to the package's `__init__` file

#### Scenario 07/AC-41: An empty route path
- **GIVEN:** A FastAPI `GET` route and a websocket route, each with an empty path
- **WHEN:** The project is scanned
- **THEN:** The path of both entry points is shown as `/`: `GET /` and `route:/`
