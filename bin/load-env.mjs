// Loads ANTHROPIC_API_KEY (and anything else) from a .env file in the repo root, if there is one.
// A variable already set in the shell (export ANTHROPIC_API_KEY=...) wins over the file.
// Preloaded by the npm scripts with --import; works on every Node 22.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const file = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(file)) process.loadEnvFile(file);
