import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import manifest from '../package.json';

describe('n8n community lint', () => {
  it('rejects the n8n starter package name during community lint', () => {
    const scratch = mkdtempSync(path.join(tmpdir(), 'fireflies-n8n-lint-'));

    try {
      const invalidManifest = path.join(scratch, 'invalid.json');
      writeFileSync(invalidManifest, JSON.stringify({ ...manifest, name: 'n8n-nodes-<...>' }));

      const result = spawnSync('pnpm', ['run', 'lint:n8n', invalidManifest], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toContain('community-package-json-name-still-default');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
