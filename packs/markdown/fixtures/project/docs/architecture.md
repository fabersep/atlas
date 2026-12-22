---
id: shop.architecture
# FR-99: a comment in the frontmatter, not a heading
---

# Shop architecture

## Rules

| ID | Rule | Where |
| :--- | :--- | :--- |
| `ARC-01` | Totals are computed in one place | `shop/cart.ts:3`, `shop/` |
| ARC-02 | Reports are generated, never edited | `build/report.html`, `docs/<name>.md`, `https://example.com/a.html` |
| AC-01, AC-02 | Two IDs in a cell are a reference | `shop/cart.ts` |

Running text may mention ARC-01 without declaring it.

## UTF-8 everywhere

```md
### ARC-09: only an example
`shop/example.ts`
```
