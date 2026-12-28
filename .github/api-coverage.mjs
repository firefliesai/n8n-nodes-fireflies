import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Kind, parse } from 'graphql';

import * as documents from '../nodes/Fireflies/helpers/queries.ts';

export const LLMS_URL = 'https://docs.fireflies.ai/llms.txt';
export const DOCS_BASE_URL = 'https://docs.fireflies.ai/graphql-api';
export const ISSUE_MARKER = '<!-- fireflies-api-coverage -->';
export const ISSUE_TITLE = 'Missing Fireflies API operations in the n8n node';
export const ISSUE_AUTHOR = 'github-actions[bot]';

const FETCH_TIMEOUT_MS = 30_000;
const MAX_LLMS_BYTES = 2 * 1024 * 1024;
const MAX_OPERATIONS = 500;
const MIN_OPERATIONS = 30;
const SLUG_PATTERN = /^[a-z\d_-]+$/;
const LINK_PATTERN =
  /\]\(https:\/\/docs\.fireflies\.ai\/graphql-api\/(query|mutation)\/([^()\s]+)\.md\)/g;
const REPOSITORY_PATTERN = /^[\w.-]+\/[\w.-]+$/;

/** Operations the node leaves out on purpose, keyed by docs slug. */
export const LEFT_OUT = [
  { slug: 'scheduler-profile', reason: 'Not supported yet' },
  { slug: 'scheduler-booking-links', reason: 'Not supported yet' },
  { slug: 'scheduler-available-slots', reason: 'Not supported yet' },
  { slug: 'scheduler-bookings', reason: 'Not supported yet' },
  { slug: 'scheduler-busy-times', reason: 'Not supported yet' },
  { slug: 'scheduler-create-booking', reason: 'Not supported yet' },
  { slug: 'scheduler-cancel-booking', reason: 'Not supported yet' },
  { slug: 'transcript-import', reason: 'Not supported yet' },
  { slug: 'create-transcript-import', reason: 'Not supported yet' },
  { slug: 'add-transcript-import-part', reason: 'Not supported yet' },
];

/** Docs slugs whose page name differs from the node's operation name. */
export const ALIASES = {
  'add-to-live': 'addToLiveMeeting',
};

export function normalizeOperationName(name) {
  return name.toLowerCase().replaceAll(/[^a-z\d]/g, '');
}

export function parseLlms(text) {
  const operations = new Map();
  for (const match of text.matchAll(LINK_PATTERN)) {
    const kind = match[1];
    const slug = match[2];
    if (!SLUG_PATTERN.test(slug)) continue;
    const key = `${kind}/${slug}`;
    if (operations.has(key)) continue;
    operations.set(key, { kind, slug, link: `${DOCS_BASE_URL}/${kind}/${slug}.md` });
    if (operations.size > MAX_OPERATIONS) {
      throw new Error(`Found more than ${MAX_OPERATIONS} operations in ${LLMS_URL}.`);
    }
  }
  return [...operations.values()];
}

export function parseNodeOperations(queries = documents) {
  const names = new Set();
  for (const value of Object.values(queries)) {
    if (typeof value !== 'string' || !/^\s*(?:query|mutation)\b/.test(value)) continue;
    for (const definition of parse(value).definitions) {
      if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
      for (const selection of definition.selectionSet.selections) {
        if (selection.kind === Kind.FIELD) names.add(selection.name.value);
      }
    }
  }
  return [...names];
}

export function findMissingOperations(docsOperations, nodeOperationNames) {
  const leftOut = new Set(LEFT_OUT.map((entry) => entry.slug));
  const nodeNames = new Set(nodeOperationNames.map(normalizeOperationName));
  return docsOperations
    .filter((operation) => {
      if (leftOut.has(operation.slug)) return false;
      if (nodeNames.has(normalizeOperationName(operation.slug))) return false;
      const alias = ALIASES[operation.slug];
      return alias === undefined || !nodeNames.has(normalizeOperationName(alias));
    })
    .toSorted((a, b) => a.slug.localeCompare(b.slug) || a.kind.localeCompare(b.kind));
}

export function buildIssueBody(missing) {
  const lines = [
    ISSUE_MARKER,
    'The Fireflies public API documentation lists operations that this node does not support yet.',
    '',
  ];
  for (const operation of missing) {
    lines.push(`- [${operation.slug}](${operation.link}) (${operation.kind})`);
  }
  return `${lines.join('\n')}\n`;
}

export async function fetchLlms(fetchImpl = fetch) {
  const response = await fetchImpl(LLMS_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`Request failed with HTTP ${response.status}.`);
  }
  if (!response.body) return '';
  const decoder = new TextDecoder();
  let text = '';
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > MAX_LLMS_BYTES) {
      throw new Error(`Response is larger than ${MAX_LLMS_BYTES} bytes.`);
    }
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

async function githubRequest({ fetchImpl, url, token, method = 'GET', body }) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': 'fireflies-n8n-api-coverage',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetchImpl(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${method} ${url} returned HTTP ${response.status}.`);
  }
  return response;
}

async function findOpenIssue({ apiUrl, repo, token, fetchImpl }) {
  for (let page = 1; ; page += 1) {
    const url = `${apiUrl}/repos/${repo}/issues?state=open&per_page=100&page=${page}`;
    const response = await githubRequest({ fetchImpl, url, token });
    const issues = await response.json();
    if (!Array.isArray(issues)) {
      throw new TypeError('GitHub API returned an invalid issue list.');
    }
    const found = issues.find(
      (issue) =>
        issue.pull_request === undefined &&
        issue.user?.login === ISSUE_AUTHOR &&
        typeof issue.body === 'string' &&
        issue.body.includes(ISSUE_MARKER),
    );
    if (found) return found;
    if (issues.length < 100) return;
  }
}

export async function syncIssue({
  missing,
  repo,
  token,
  fetchImpl = fetch,
  apiUrl = 'https://api.github.com',
}) {
  if (!REPOSITORY_PATTERN.test(repo)) {
    throw new Error(`Invalid repository name: ${repo}.`);
  }
  const existing = await findOpenIssue({ apiUrl, repo, token, fetchImpl });
  const issuesUrl = `${apiUrl}/repos/${repo}/issues`;
  const closing = missing.length === 0;
  if (existing === undefined) {
    if (closing) return 'none';
    await githubRequest({
      fetchImpl,
      url: issuesUrl,
      token,
      method: 'POST',
      body: { title: ISSUE_TITLE, body: buildIssueBody(missing) },
    });
    return 'opened';
  }
  await githubRequest({
    fetchImpl,
    url: `${issuesUrl}/${existing.number}`,
    token,
    method: 'PATCH',
    body: closing ? { state: 'closed' } : { body: buildIssueBody(missing) },
  });
  return closing ? 'closed' : 'updated';
}

export async function run({
  fetchImpl = fetch,
  updateIssues = false,
  env = process.env,
} = {}) {
  let text;
  try {
    text = await fetchLlms(fetchImpl);
  } catch (error) {
    console.error(`Could not fetch ${LLMS_URL}: ${error.message}`);
    return 1;
  }
  let docsOperations;
  try {
    docsOperations = parseLlms(text);
  } catch (error) {
    console.error(`Could not read ${LLMS_URL}: ${error.message}`);
    return 1;
  }
  if (docsOperations.length < MIN_OPERATIONS) {
    console.error(
      `Only ${docsOperations.length} operations found in ${LLMS_URL}; expected at least ${MIN_OPERATIONS}.`,
    );
    return 1;
  }
  const nodeOperations = parseNodeOperations();
  const missing = findMissingOperations(docsOperations, nodeOperations);
  if (!updateIssues) {
    console.info(`Documented operations: ${docsOperations.length}`);
    console.info(`Node operations: ${nodeOperations.length}`);
    if (missing.length === 0) {
      console.info('No missing operations.');
      return 0;
    }
    console.info(`Missing operations (${missing.length}):`);
    for (const operation of missing) {
      console.info(`- ${operation.slug} (${operation.kind}): ${operation.link}`);
    }
    return 0;
  }
  const repo = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) {
    console.error('GITHUB_REPOSITORY and GITHUB_TOKEN are required to update the issue.');
    return 1;
  }
  try {
    const action = await syncIssue({
      missing,
      repo,
      token,
      fetchImpl,
      apiUrl: env.GITHUB_API_URL ?? 'https://api.github.com',
    });
    console.info(`Missing operations: ${missing.length}; issue ${action}.`);
    return 0;
  } catch (error) {
    console.error(`Could not update the issue: ${error.message}`);
    return 1;
  }
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = await run({ updateIssues: process.argv.includes('--update-issues') });
}
