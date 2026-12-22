import type { Node, Query } from 'web-tree-sitter';
import type { TestName } from '../../src/model.js';
import { testNames } from '../../src/packs/specIds.js';

/** Test names in C#: the display name an attribute gives a test method (xUnit, NUnit, MSTest). */

export const TEST_ATTRIBUTES = `(method_declaration (attribute_list (attribute
  name: (_) @attribute (attribute_argument_list (attribute_argument) @argument)))) @method`;

const NAMED = new Set(['DisplayName', 'TestName']);
/** Attributes whose plain argument is the display name. */
const POSITIONAL = new Set(['TestMethod', 'DataTestMethod']);

export function csharpTests(root: Node, query: Query): TestName[] {
  return query.matches(root).flatMap(({ captures }) => {
    const node = (name: string) => captures.find((c) => c.name === name)!.node;
    const parts = node('argument').namedChildren.filter((c): c is Node => !!c);
    const value = parts[parts.length - 1];
    if (!value?.type.includes('string_literal')) return [];
    const isName = parts.length === 1 ? POSITIONAL.has(node('attribute').text) : NAMED.has(parts[0].text);
    if (!isName) return [];
    const method = node('method');
    return testNames(value.text.replace(/^@?"+|"+$/g, ''), method.startPosition.row + 1, method.endPosition.row + 1, false);
  });
}
