import { describe, expect, it } from 'vitest';

interface Finding {
  file: string;
  line: number;
  rule: string;
  message: string;
  origin: string;
}
interface Report {
  status: string;
  message?: string;
  findings?: Finding[];
}
interface Comparison {
  ok: boolean;
  errors: string[];
}
interface Scanner {
  ACCEPTED_FINDINGS: Array<{ file: string; rule: string }>;
  compareFindings: (report: Report) => Comparison;
}

const scannerUrl = new URL('../.github/scan-community.mjs', import.meta.url).href;
const loadScanner = async () => (await import(scannerUrl)) as Scanner;

const accepted: Finding[] = [
  {
    file: 'nodes/Fireflies/resources/aiApp.fields.ts',
    line: 36,
    rule: 'n8n-nodes-base/node-param-default-wrong-for-limit',
    message: 'Set 50 as default [autofixable]',
    origin: 'source',
  },
  {
    file: 'nodes/Fireflies/resources/bite.fields.ts',
    line: 120,
    rule: 'n8n-nodes-base/node-param-default-wrong-for-limit',
    message: 'Set 50 as default [autofixable]',
    origin: 'source',
  },
  {
    file: 'nodes/Fireflies/resources/index.ts',
    line: 42,
    rule: 'n8n-nodes-base/node-param-resource-with-plural-option',
    message: 'Use singular [autofixable]',
    origin: 'source',
  },
];

describe('n8n community scan comparison', () => {
  it('passes when exactly the three accepted findings are reported', async () => {
    const { compareFindings } = await loadScanner();

    const result = compareFindings({
      status: 'failed',
      message: 'ESLint violations found: 3 in the source',
      findings: accepted,
    });

    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('fails on an unexpected rule', async () => {
    const { compareFindings } = await loadScanner();
    const extra: Finding = {
      file: 'nodes/Fireflies/Fireflies.node.ts',
      line: 14,
      rule: '@n8n/community-nodes/node-usable-as-tool',
      message: 'Node class should have usableAsTool property.',
      origin: 'source',
    };

    const result = compareFindings({ status: 'failed', findings: [...accepted, extra] });

    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('Unexpected finding');
    expect(result.errors[0]).toContain(extra.rule);
    expect(result.errors[0]).toContain(extra.file);
  });

  it('fails on a second finding of an accepted rule in an accepted file', async () => {
    const { compareFindings } = await loadScanner();

    const result = compareFindings({
      status: 'failed',
      findings: [...accepted, { ...accepted[0], line: 99 }],
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('more than once');
    expect(result.errors[0]).toContain(accepted[0].rule);
    expect(result.errors[0]).toContain(accepted[0].file);
  });

  it('fails when an accepted finding no longer occurs and says to delete it', async () => {
    const { compareFindings } = await loadScanner();

    const result = compareFindings({ status: 'failed', findings: accepted.slice(0, 2) });

    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('no longer occurs');
    expect(result.errors[0]).toContain(accepted[2].rule);
    expect(result.errors[0]).toContain(accepted[2].file);
    expect(result.errors[0]).toContain('delete it');
  });

  it('fails when the scanner reports status error', async () => {
    const { compareFindings } = await loadScanner();

    const result = compareFindings({
      status: 'error',
      message: 'ESLint crashed',
      findings: accepted,
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(['The scanner could not scan: ESLint crashed']);
  });

  it('accepts exactly the three documented rule and file pairs', async () => {
    const { ACCEPTED_FINDINGS } = await loadScanner();

    expect(ACCEPTED_FINDINGS.map(({ file, rule }) => ({ file, rule }))).toEqual(
      accepted.map(({ file, rule }) => ({ file, rule })),
    );
  });
});
