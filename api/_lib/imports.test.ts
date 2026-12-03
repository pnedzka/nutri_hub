import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Vercel runs the API's TypeScript as JavaScript, so a file the server loads must import others as `.js`: an import
// of `./x.ts` fails at start with ERR_MODULE_NOT_FOUND and takes the whole function down (3.12.2026, 26.17).

const root = resolve(__dirname, '../..');
// `import type` is erased when compiled, so its path does not matter.
const local = /^(?:import|export)\s+(?!type\b)[^;]*?from '(\.{1,2}\/[^']+)'/gm;

function serverFiles(): string[] {
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, spec] of readFileSync(file, 'utf8').matchAll(local)) visit(resolve(dirname(file), spec.replace(/\.js$/, '.ts')));
  };
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) visit(path);
    }
  };
  walk(join(root, 'api'));
  return [...seen];
}

describe('server imports', () => {
  it('every file the API loads imports local files as .js', () => {
    const bad = serverFiles().flatMap((file) => [...readFileSync(file, 'utf8').matchAll(local)].filter(([, spec]) => !spec.endsWith('.js')).map(([, spec]) => `${file.slice(root.length + 1)}: ${spec}`));
    expect(bad).toEqual([]);
  });
});
