import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCANNER = '@n8n/scan-community-package@1.8.1';

/** Findings n8n verified the package with, so the scanner may keep reporting them. */
export const ACCEPTED_FINDINGS = [
  {
    file: 'nodes/Fireflies/resources/aiApp.fields.ts',
    rule: 'n8n-nodes-base/node-param-default-wrong-for-limit',
  },
  {
    file: 'nodes/Fireflies/resources/bite.fields.ts',
    rule: 'n8n-nodes-base/node-param-default-wrong-for-limit',
  },
  {
    file: 'nodes/Fireflies/resources/index.ts',
    rule: 'n8n-nodes-base/node-param-resource-with-plural-option',
  },
];

const keyOf = (finding) => `${finding.rule}\0${finding.file}`;

/** Check scanner findings against the accepted list, one finding per accepted entry. */
export function compareFindings(report, accepted = ACCEPTED_FINDINGS) {
  if (!report || typeof report !== 'object') {
    return { ok: false, errors: ['The scanner wrote no report.'] };
  }
  if (report.status === 'error') {
    return {
      ok: false,
      errors: [`The scanner could not scan: ${report.message ?? 'unknown error'}`],
    };
  }
  if (!Array.isArray(report.findings)) {
    return { ok: false, errors: ['The scan report has no findings list.'] };
  }

  const errors = [];
  const expected = new Map(accepted.map((entry) => [keyOf(entry), 1]));

  for (const finding of report.findings) {
    const key = keyOf(finding);
    if (!expected.has(key)) {
      errors.push(
        `Unexpected finding: ${finding.file}:${finding.line} ${finding.rule}\n  ${finding.message}`,
      );
      continue;
    }
    if (expected.get(key) === 0) {
      errors.push(
        `Accepted finding occurred more than once: ${finding.file}:${finding.line} ${finding.rule} (only one is accepted)\n  ${finding.message}`,
      );
      continue;
    }
    expected.set(key, 0);
  }

  for (const entry of accepted) {
    if (expected.get(keyOf(entry)) === 1) {
      errors.push(
        `Accepted finding no longer occurs: ${entry.rule} in ${entry.file}; delete it from the accepted list in .github/scan-community.mjs`,
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

function readReport(reportPath, scannerStatus) {
  let text;
  try {
    text = readFileSync(reportPath, 'utf8');
  } catch (error) {
    return {
      error: `No readable scan report at ${reportPath} (scanner exit ${scannerStatus}): ${error.message}`,
    };
  }
  try {
    return { report: JSON.parse(text) };
  } catch (error) {
    return { error: `The scan report at ${reportPath} is not valid JSON: ${error.message}` };
  }
}

function main() {
  const scratch = mkdtempSync(path.join(tmpdir(), 'fireflies-n8n-scan-'));
  const reportPath = path.join(scratch, 'report.json');
  try {
    const result = spawnSync('pnpm', ['dlx', SCANNER, '.', '--output', reportPath], {
      stdio: 'inherit',
      // The scanner is a pinned CLI tool, not a package dependency: a fresh
      // release must not wait out the workspace's 24-hour minimumReleaseAge.
      env: { ...process.env, PNPM_CONFIG_MINIMUM_RELEASE_AGE: '0' },
    });
    if (result.error) {
      console.error(`Could not start the n8n scanner: ${result.error.message}`);
      return 1;
    }

    const { report, error } = readReport(reportPath, result.status);
    if (error) {
      console.error(error);
      return 1;
    }

    const comparison = compareFindings(report);
    if (!comparison.ok) {
      console.error('The n8n community scan found problems:');
      for (const problem of comparison.errors) console.error(`- ${problem}`);
      return 1;
    }
    if (result.status !== 0 && result.status !== 2) {
      console.error(`The n8n scanner exited with code ${result.status} despite its report.`);
      return 1;
    }

    console.info(`n8n community scan passed with ${report.findings.length} accepted finding(s).`);
    return 0;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = main();
}
