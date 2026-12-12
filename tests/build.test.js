// Loads every real backend module (no stand-ins), so a syntax error in a
// file the flow tests replace can't slip through.
import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dirs = ['src/backend/core', 'src/backend/services', 'src/backend/handlers'];

describe('backend modules load', () => {
  for (const dir of dirs) {
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.js'))) {
      it(`${dir}/${file}`, async () => {
        const mod = await import(join(process.cwd(), dir, file));
        expect(Object.keys(mod).length).toBeGreaterThan(0);
      });
    }
  }
});
