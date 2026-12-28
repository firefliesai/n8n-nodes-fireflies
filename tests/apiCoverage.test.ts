import { describe, expect, it, vi } from 'vitest';

interface Operation {
  kind: 'query' | 'mutation';
  slug: string;
  link: string;
}
interface ApiCall {
  method: string;
  url: string;
  body: unknown;
}
interface Script {
  ALIASES: Record<string, string>;
  LEFT_OUT: Array<{ slug: string; reason: string }>;
  normalizeOperationName: (name: string) => string;
  parseLlms: (text: string) => Operation[];
  parseNodeOperations: () => string[];
  findMissingOperations: (docs: Operation[], nodeNames: string[]) => Operation[];
  syncIssue: (options: {
    missing: Operation[];
    repo: string;
    token: string;
    fetchImpl: FetchLike;
  }) => Promise<string>;
  run: (options?: {
    fetchImpl?: FetchLike;
    updateIssues?: boolean;
    env?: Record<string, string | undefined>;
  }) => Promise<number>;
}
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const scriptUrl = new URL('../.github/api-coverage.mjs', import.meta.url).href;
const loadScript = async () => (await import(scriptUrl)) as Script;

const issueEnv = {
  GITHUB_REPOSITORY: 'firefliesai/n8n-nodes-fireflies',
  GITHUB_TOKEN: 'test-token',
};

const docsLine = (kind: 'query' | 'mutation', slug: string) =>
  `- [${slug}](https://docs.fireflies.ai/graphql-api/${kind}/${slug}.md): description`;

function stubGitHubApi(openIssues: Array<Record<string, unknown>>) {
  const calls: ApiCall[] = [];
  const fetchImpl: FetchLike = (url, init = {}) => {
    const method = init.method ?? 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    if (method === 'GET' && url.includes('/issues?')) {
      return Promise.resolve(Response.json(openIssues));
    }
    if (method === 'POST' && url.endsWith('/issues')) {
      return Promise.resolve(Response.json({ number: 42 }, { status: 201 }));
    }
    if (method === 'PATCH') {
      return Promise.resolve(Response.json({ number: 42 }));
    }
    return Promise.reject(new Error(`Unexpected request: ${method} ${url}`));
  };
  return { calls, fetchImpl };
}

describe('Fireflies API coverage', () => {
  it('reports a documented operation the node does not have', async () => {
    const { parseLlms, findMissingOperations } = await loadScript();
    const docs = parseLlms(
      [docsLine('query', 'upcoming-meetings'), docsLine('mutation', 'create-bite')].join('\n'),
    );

    const missing = findMissingOperations(docs, ['createBite']);

    expect(missing).toEqual([
      {
        kind: 'query',
        slug: 'upcoming-meetings',
        link: 'https://docs.fireflies.ai/graphql-api/query/upcoming-meetings.md',
      },
    ]);
  });

  it('matches slugs and node operations ignoring case and separators', async () => {
    const { parseLlms, findMissingOperations } = await loadScript();
    const docs = parseLlms(
      [docsLine('query', 'upcoming-meetings'), docsLine('mutation', 'create-bite')].join('\n'),
    );

    const missing = findMissingOperations(docs, ['upcoming_meetings', 'createBite']);

    expect(missing).toEqual([]);
  });

  it('does not report an operation covered by an alias', async () => {
    const { parseLlms, findMissingOperations } = await loadScript();
    const docs = parseLlms(docsLine('mutation', 'add-to-live'));

    expect(findMissingOperations(docs, ['addToLiveMeeting'])).toEqual([]);
  });

  it('does not report operations listed as left out', async () => {
    const { LEFT_OUT, parseLlms, findMissingOperations } = await loadScript();
    const docs = parseLlms(
      LEFT_OUT.map(({ slug }, index) =>
        docsLine(index % 2 === 0 ? 'query' : 'mutation', slug),
      ).join('\n'),
    );

    expect(docs).toHaveLength(LEFT_OUT.length);
    expect(findMissingOperations(docs, [])).toEqual([]);
    expect(LEFT_OUT.every(({ reason }) => reason === 'Not supported yet')).toBe(true);
  });

  it('ignores links with invalid slugs or another host', async () => {
    const { parseLlms } = await loadScript();
    const text = [
      '[Upper](https://docs.fireflies.ai/graphql-api/query/Upcoming-Meetings.md)',
      '[Space](https://docs.fireflies.ai/graphql-api/query/bad%20slug.md)',
      '[Path](https://docs.fireflies.ai/graphql-api/query/../secret.md)',
      '[Wrong host](https://example.com/graphql-api/query/evil.md)',
      '[Good](https://docs.fireflies.ai/graphql-api/query/good-slug.md)',
    ].join('\n');

    expect(parseLlms(text)).toEqual([
      {
        kind: 'query',
        slug: 'good-slug',
        link: 'https://docs.fireflies.ai/graphql-api/query/good-slug.md',
      },
    ]);
  });

  it('every alias points to an operation the node has', async () => {
    const { ALIASES, normalizeOperationName, parseNodeOperations } = await loadScript();
    const nodeOperations = new Set(parseNodeOperations().map(normalizeOperationName));

    for (const [slug, name] of Object.entries(ALIASES)) {
      expect(nodeOperations.has(normalizeOperationName(name)), `${slug} -> ${name}`).toBe(true);
    }
  });

  it('fails without touching issues when the docs page cannot be fetched', async () => {
    const { run } = await loadScript();
    const urls: string[] = [];
    const fetchImpl: FetchLike = (url) => {
      urls.push(url);
      return Promise.reject(new Error('network down'));
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await run({ fetchImpl, updateIssues: true, env: issueEnv });

      expect(code).toBe(1);
      expect(urls).toEqual(['https://docs.fireflies.ai/llms.txt']);
      expect(error).toHaveBeenCalledWith(
        'Could not fetch https://docs.fireflies.ai/llms.txt: network down',
      );
    } finally {
      error.mockRestore();
    }
  });

  it('fails without touching issues when fewer than 30 operations are found', async () => {
    const { run } = await loadScript();
    const urls: string[] = [];
    const llms = Array.from({ length: 29 }, (_, index) =>
      docsLine('query', `operation-${index}`),
    ).join('\n');
    const fetchImpl: FetchLike = (url) => {
      urls.push(url);
      return Promise.resolve(new Response(llms));
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await run({ fetchImpl, updateIssues: true, env: issueEnv });

      expect(code).toBe(1);
      expect(urls).toEqual(['https://docs.fireflies.ai/llms.txt']);
      expect(error).toHaveBeenCalledWith(
        'Only 29 operations found in https://docs.fireflies.ai/llms.txt; expected at least 30.',
      );
    } finally {
      error.mockRestore();
    }
  });

  it('dry run reports missing operations without touching issues', async () => {
    const { run } = await loadScript();
    const urls: string[] = [];
    const slugs = [
      'scheduler-profile',
      'upcoming-meetings',
      ...Array.from({ length: 29 }, (_, index) => `extra-op-${index}`),
    ];
    const llms = slugs.map((slug) => docsLine('query', slug)).join('\n');
    const fetchImpl: FetchLike = (url) => {
      urls.push(url);
      return Promise.resolve(new Response(llms));
    };
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const code = await run({ fetchImpl, env: issueEnv });

      expect(code).toBe(0);
      expect(urls).toEqual(['https://docs.fireflies.ai/llms.txt']);
      const output = info.mock.calls.flat().join('\n');
      expect(output).toContain('Missing operations (30):');
      expect(output).toContain(
        '- upcoming-meetings (query): https://docs.fireflies.ai/graphql-api/query/upcoming-meetings.md',
      );
      expect(output).not.toContain('scheduler-profile');
    } finally {
      info.mockRestore();
    }
  });

  it('opens an issue listing missing operations with their docs links', async () => {
    const { syncIssue } = await loadScript();
    const missing: Operation[] = [
      {
        kind: 'query',
        slug: 'upcoming-meetings',
        link: 'https://docs.fireflies.ai/graphql-api/query/upcoming-meetings.md',
      },
    ];
    const api = stubGitHubApi([]);

    const action = await syncIssue({
      missing,
      repo: issueEnv.GITHUB_REPOSITORY,
      token: issueEnv.GITHUB_TOKEN,
      fetchImpl: api.fetchImpl,
    });

    expect(action).toBe('opened');
    expect(api.calls).toEqual([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues?state=open&per_page=100&page=1',
        body: undefined,
      },
      {
        method: 'POST',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues',
        body: {
          title: 'Missing Fireflies API operations in the n8n node',
          body:
            '<!-- fireflies-api-coverage -->\n' +
            'The Fireflies public API documentation lists operations that this node does not support yet.\n' +
            '\n' +
            '- [upcoming-meetings](https://docs.fireflies.ai/graphql-api/query/upcoming-meetings.md) (query)\n',
        },
      },
    ]);
  });

  it('updates its own open issue found by marker and author', async () => {
    const { syncIssue } = await loadScript();
    const missing: Operation[] = [
      {
        kind: 'mutation',
        slug: 'new-thing',
        link: 'https://docs.fireflies.ai/graphql-api/mutation/new-thing.md',
      },
    ];
    const api = stubGitHubApi([
      { number: 1, user: { login: 'someone' }, body: '<!-- fireflies-api-coverage -->' },
      { number: 2, user: { login: 'github-actions[bot]' }, body: 'other issue' },
      {
        number: 3,
        user: { login: 'github-actions[bot]' },
        body: '<!-- fireflies-api-coverage -->',
        pull_request: {},
      },
      {
        number: 4,
        user: { login: 'github-actions[bot]' },
        body: '<!-- fireflies-api-coverage -->\nold list',
      },
    ]);

    const action = await syncIssue({
      missing,
      repo: issueEnv.GITHUB_REPOSITORY,
      token: issueEnv.GITHUB_TOKEN,
      fetchImpl: api.fetchImpl,
    });

    expect(action).toBe('updated');
    expect(api.calls).toEqual([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues?state=open&per_page=100&page=1',
        body: undefined,
      },
      {
        method: 'PATCH',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues/4',
        body: {
          body:
            '<!-- fireflies-api-coverage -->\n' +
            'The Fireflies public API documentation lists operations that this node does not support yet.\n' +
            '\n' +
            '- [new-thing](https://docs.fireflies.ai/graphql-api/mutation/new-thing.md) (mutation)\n',
        },
      },
    ]);
  });

  it('closes its own open issue when nothing is missing', async () => {
    const { syncIssue } = await loadScript();
    const api = stubGitHubApi([
      {
        number: 7,
        user: { login: 'github-actions[bot]' },
        body: '<!-- fireflies-api-coverage -->\nold list',
      },
    ]);

    const action = await syncIssue({
      missing: [],
      repo: issueEnv.GITHUB_REPOSITORY,
      token: issueEnv.GITHUB_TOKEN,
      fetchImpl: api.fetchImpl,
    });

    expect(action).toBe('closed');
    expect(api.calls).toEqual([
      {
        method: 'GET',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues?state=open&per_page=100&page=1',
        body: undefined,
      },
      {
        method: 'PATCH',
        url: 'https://api.github.com/repos/firefliesai/n8n-nodes-fireflies/issues/7',
        body: { state: 'closed' },
      },
    ]);
  });
});
