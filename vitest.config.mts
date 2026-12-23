import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { coverageConfigDefaults, defineConfig } from 'vitest/config';

// Importing the settings module opens, migrates and cleans ~/.deposium. Tests
// must never do that in the developer's own home directory.
process.env.HOME = process.env.USERPROFILE = mkdtempSync(path.join(tmpdir(), 'deposium-tests-'));

export default defineConfig({
  test: {
    // Many test files mock chalk/inquirer/MCPClient at module level. With 25+
    // files running in parallel + dynamic `await import('../chat')` inside
    // tests, the import phase can spike under load. 15s leaves headroom for
    // CI runners without masking real hangs.
    coverage: {
      exclude: [...coverageConfigDefaults.exclude, 'src/__tests__/**'],
    },
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
