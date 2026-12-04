// Entry point for `node --test test/`. On Node 22 a directory passed to --test is run as one module
// (this file), so load every *.test.mjs from here. When the runner finds the test files itself
// (`node --test` with no arguments, or a glob), it runs each of them directly and this file must
// not load them a second time, so it only does so when started through the directory.
import { readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
if (basename(process.argv[1] || '') !== 'index.js') {
  for (const f of readdirSync(here).filter((n) => n.endsWith('.test.mjs')).sort()) {
    await import(pathToFileURL(join(here, f)).href);
  }
}
