import readline from 'node:readline';
import type { EngineName } from './init.js';

/** The interactive tool picker of `init`: arrows move, Space toggles, Enter confirms, q / Esc / Ctrl+C cancels. */

export interface PickerState {
  items: EngineName[];
  cursor: number;
  selected: Set<EngineName>;
}

export type PickerStep = PickerState | 'confirm' | 'cancel';

export const startPicker = (detected: EngineName[]): PickerState => ({ items: detected, cursor: 0, selected: new Set(detected) });

export function pressKey(state: PickerState, key: { name?: string; ctrl?: boolean }): PickerStep {
  const count = state.items.length;
  if (key.name === 'return' || key.name === 'enter') return 'confirm';
  if (key.name === 'q' || key.name === 'escape' || (key.ctrl && key.name === 'c')) return 'cancel';
  if (key.name === 'up') return { ...state, cursor: (state.cursor + count - 1) % count };
  if (key.name === 'down') return { ...state, cursor: (state.cursor + 1) % count };
  if (key.name !== 'space') return state;
  const selected = new Set(state.selected);
  const item = state.items[state.cursor];
  if (!selected.delete(item)) selected.add(item);
  return { ...state, selected };
}

export const renderPicker = (state: PickerState): string[] =>
  state.items.map((item, i) => `${i === state.cursor ? '>' : ' '} [${state.selected.has(item) ? 'x' : ' '}] ${item}`);

/** The picked tools in list order; null when cancelled or nothing is picked. */
export function pickEngines(detected: EngineName[], input = process.stdin, output = process.stdout): Promise<EngineName[] | null> {
  let state = startPicker(detected);
  const draw = () => output.write(`${renderPicker(state).join('\n')}\n`);
  output.write('Set up Atlas for (arrows move, Space toggles, Enter confirms, q cancels):\n');
  draw();
  readline.emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  return new Promise((resolve) => {
    const onKey = (_text: string | undefined, key: { name?: string; ctrl?: boolean }) => {
      const next = pressKey(state, key);
      if (typeof next === 'string') {
        input.off('keypress', onKey);
        input.setRawMode(false);
        input.pause();
        const picked = state.items.filter((i) => state.selected.has(i));
        resolve(next === 'confirm' && picked.length ? picked : null);
        return;
      }
      state = next;
      readline.moveCursor(output, 0, -state.items.length);
      readline.clearScreenDown(output);
      draw();
    };
    input.on('keypress', onKey);
  });
}
