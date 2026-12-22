import type { Node, Query } from 'web-tree-sitter';
import type { TestName } from '../../src/model.js';
import { testNames } from '../../src/packs/specIds.js';

/** Test names in TypeScript and JavaScript: the literal first argument of `test`, `it` and `describe` calls. */

export const TEST_CALLS = '(call_expression function: (_) @callee arguments: (arguments . [(string) (template_string)] @name)) @call';

const MODIFIERS = '(?:\\.(?:only|skip|todo|concurrent|sequential|serial|failing|fails|fixme|each|parallel))*';
const TEST = new RegExp(`^(?:(?:test|it|specify)${MODIFIERS}|t\\.test)$`);
const GROUP = new RegExp(`^(?:describe|suite|context|test\\.describe)${MODIFIERS}$`);

export function typeScriptTests(root: Node, query: Query): TestName[] {
  return query.matches(root).flatMap(({ captures }) => {
    const node = (name: string) => captures.find((c) => c.name === name)!.node;
    const callee = node('callee');
    // `test.each(rows)('name', ...)` calls the result of a call.
    const called = (callee.type === 'call_expression' ? callee.childForFieldName('function') ?? callee : callee).text;
    const group = GROUP.test(called);
    if (!group && !TEST.test(called)) return [];
    // A name with an interpolation is built at run time.
    if (node('name').namedChildren.some((c) => c?.type === 'template_substitution')) return [];
    const call = node('call');
    return testNames(node('name').text.slice(1, -1), call.startPosition.row + 1, call.endPosition.row + 1, group);
  });
}
