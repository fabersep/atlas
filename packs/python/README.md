# Python pack

Reads `.py` and `.pyi` files with the `python` grammar of `tree-sitter-wasms`. Behavior and limits: [feature 07](../../docs/features/07-python-pack/prd.md).

| File | Purpose |
| :--- | :--- |
| `declarations.ts` | Classes, functions, fields, constants, `__all__`, and the indentation check after a syntax error |
| `imports.ts` | Import statements; `from a.b import c, d` becomes the specifier `a.b:c,d` |
| `resolve.ts` | Specifier to project file, standard library (`stdlib.ts`), external package or unresolved |
| `names.ts`, `types.ts` | What names, annotations and fields stand for, from the same file only |
| `calls.ts` | Calls for `flow` and `impact`; a call is given only when the file shows what it reaches |
| `syntax.ts` | Identifiers, argument lists, plain strings and logical lines, shared by the files above |
| `signals.ts` | Routes, Celery tasks, raised exceptions, roles |

`requirements.txt` and `pyproject.toml` are not read: TOML needs a parser this project does not have, and distribution names differ from import names (`PyYAML` is imported as `yaml`), so the dependency audit would be wrong.
