#!/usr/bin/env node
/**
 * Bin entry. `hygiene` loads only its own light modules, so the wrapper stays within its memory bound (05/FR-01);
 * every other command loads the full CLI.
 */
if (process.argv[2] === 'hygiene') {
  // A small young generation keeps peak memory low while large outputs stream through.
  (await import('node:v8')).setFlagsFromString('--max-semi-space-size=1');
  const { hygieneCli } = await import('./hygiene/cli.js');
  process.exitCode = await hygieneCli(process.argv.slice(3)).catch((err: Error) => {
    console.error(`faber-atlas: ${err.message}`);
    return 1;
  });
} else {
  await import('./cli.js');
}
