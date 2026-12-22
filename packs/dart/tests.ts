import type { Node, Query } from 'web-tree-sitter';
import type { TestName } from '../../src/model.js';
import { testNames } from '../../src/packs/specIds.js';

/** Test names in Dart and Flutter: the literal first argument of `test`, `testWidgets` and `group` calls. */

export const TEST_CALLS = '(expression_statement (identifier) @callee (selector (argument_part (arguments . (argument (string_literal) @name))))) @call';

const CALLS = new Set(['test', 'testWidgets', 'testGoldens', 'blocTest', 'group']);

export function dartTests(root: Node, query: Query): TestName[] {
  return query.matches(root).flatMap(({ captures }) => {
    const node = (name: string) => captures.find((c) => c.name === name)!.node;
    const callee = node('callee').text;
    if (!CALLS.has(callee)) return [];
    const written = node('name').text;
    // A name with an interpolation is built at run time; a raw string has none.
    if (!written.startsWith('r') && /(?:^|[^\\])\$[A-Za-z_{]/.test(written)) return [];
    const call = node('call');
    const name = written.replace(/^r?(?:'''|"""|['"])|(?:'''|"""|['"])$/g, '');
    return testNames(name, call.startPosition.row + 1, call.endPosition.row + 1, callee === 'group');
  });
}
