/** The sum of all lines. */
export function cartTotal(lines: number[]): number {
  return lines.reduce((sum, line) => sum + line, 0);
}
