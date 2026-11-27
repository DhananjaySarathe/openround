#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distEntry = join(__dirname, '..', 'dist', 'server', 'index.js');

if (!existsSync(distEntry)) {
  console.error(
    '\x1b[31m[OpenRound] Built server bundle not found at dist/server/index.js.\x1b[0m\n' +
      'Run `npm run build` first if running from source.'
  );
  process.exit(1);
}

await import(pathToFileURL(distEntry).href);
