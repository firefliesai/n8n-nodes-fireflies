import type { IExecuteFunctions, INode } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { resourceOperationsFunctions } from '../nodes/Fireflies/operations';

const node: INode = {
  id: 'node-1',
  name: 'Fireflies',
  type: '@firefliesai/n8n-nodes-fireflies.fireflies',
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};

const ok = (data: unknown) => ({ statusCode: 200, headers: {}, body: { data } });

/** Execute context that records each GraphQL request and answers from a script. */
function harness(parameters: Record<string, unknown>, responses: Array<unknown>) {
  const requests: Array<{ query: string; variables?: Record<string, any> }> = [];
  const httpRequestWithAuthentication = vi.fn(async (_cred: string, options: any) => {
    requests.push(options.body);
    if (!responses.length) throw new Error('no more responses scripted');
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const ef = {
    getNode: () => node,
    getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
      name in parameters ? parameters[name] : fallback,
    continueOnFail: () => false,
    helpers: { httpRequestWithAuthentication },
  } as unknown as IExecuteFunctions;
  return { ef, requests, httpRequestWithAuthentication };
}

const run = (resource: string, operation: string, ef: IExecuteFunctions) =>
  resourceOperationsFunctions[resource][operation](ef, 0);

const items = (prefix: string, from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${from + i}` }));

const transcriptsPage = (transcripts: unknown[]) => ok({ transcripts });
const bitesPage = (bites: unknown[] | null | undefined) => ok({ bites });

const rateLimited = () => ({
  statusCode: 429,
  headers: { 'retry-after': '3600' },
  body: {
    errors: [
      {
        message: 'Too many requests',
        extensions: {
          code: 'too_many_requests',
          metadata: { retryAfter: Date.now() + 3_600_000 },
        },
      },
    ],
  },
});

describe('list operations with Return All off', () => {
  it("sends main's single Transcript request when returnAll is absent", async () => {
    const data = [{ id: 't-1' }, { id: 't-2' }];
    const { ef, requests, httpRequestWithAuthentication } = harness(
      { resource: 'transcript', operation: 'getTranscriptsList' },
      [transcriptsPage(data)],
    );

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 50, skip: 0 });
    expect(output).toEqual([
      { json: { success: true, data: { id: 't-1' } } },
      { json: { success: true, data: { id: 't-2' } } },
    ]);
  });

  it('sends one request with raw Limit and Skip for 120, strings, non-numeric and empty values', async () => {
    const cases: Array<{
      operation: 'getTranscriptsList' | 'getBites';
      params: Record<string, unknown>;
      extra: Record<string, unknown>;
      response: (data: unknown[]) => unknown;
    }> = [
      {
        operation: 'getTranscriptsList',
        params: { filters: { title: 'Standup' } },
        extra: { title: 'Standup' },
        response: transcriptsPage,
      },
      {
        operation: 'getBites',
        params: { filterBy: 'mine' },
        extra: { mine: true },
        response: bitesPage,
      },
      {
        operation: 'getBites',
        params: { filterBy: 'myTeam' },
        extra: { myTeam: true },
        response: bitesPage,
      },
    ];

    for (const { operation, params, extra, response } of cases) {
      const resource = operation === 'getBites' ? 'bite' : 'transcript';
      for (const [limit, skip] of [
        [120, 20],
        ['20', '5'],
        ['abc', 'x'],
        [null, ''],
      ] as const) {
        const data = [{ id: 'x-1' }, { id: 'x-2' }];
        const { ef, requests } = harness({ ...params, returnAll: false, limit, skip }, [
          response(data),
        ]);

        const output = await run(resource, operation, ef);

        expect(requests).toHaveLength(1);
        expect(requests[0].variables).toEqual({ limit, skip, ...extra });
        expect(output).toEqual([
          { json: { success: true, data: { id: 'x-1' } } },
          { json: { success: true, data: { id: 'x-2' } } },
        ]);
      }
    }
  });

  it("sends main's single Mine request when returnAll is absent", async () => {
    const data = [{ id: 'b-1' }, { id: 'b-2' }];
    const { ef, requests } = harness({ filterBy: 'mine', limit: 20, skip: 5 }, [bitesPage(data)]);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 20, skip: 5, mine: true });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-1' } } },
      { json: { success: true, data: { id: 'b-2' } } },
    ]);
  });

  it("sends main's single My Team request when returnAll is absent", async () => {
    const data = [{ id: 'b-1' }, { id: 'b-2' }];
    const { ef, requests } = harness({ returnAll: false, filterBy: 'myTeam' }, [bitesPage(data)]);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 10, skip: 0, myTeam: true });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-1' } } },
      { json: { success: true, data: { id: 'b-2' } } },
    ]);
  });

  it('surfaces a stubbed API rejection as the node error', async () => {
    const rejection = new Error('limit must be between 1 and 50');
    const cases: Array<[string, Record<string, unknown>]> = [
      ['getTranscriptsList', { returnAll: false, limit: 120, skip: 0 }],
      ['getBites', { returnAll: false, filterBy: 'mine', limit: 'abc', skip: 'x' }],
      ['getBites', { returnAll: false, filterBy: 'myTeam', limit: 120, skip: 0 }],
    ];

    for (const [operation, params] of cases) {
      const { ef, requests } = harness(params, [rejection]);

      await expect(
        run(operation === 'getBites' ? 'bite' : 'transcript', operation, ef),
      ).rejects.toThrow('limit must be between 1 and 50');
      expect(requests).toHaveLength(1);
    }
  });
});

describe('Return All pagination', () => {
  it('walks 130 Transcripts at skip 0, 50 and 100', async () => {
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(items('t', 1, 50)),
      transcriptsPage(items('t', 51, 50)),
      transcriptsPage(items('t', 101, 30)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
      [100, 50],
    ]);
    expect(output).toHaveLength(130);
    expect(output[0].json).toEqual({ success: true, data: { id: 't-1' } });
    expect(output[129].json).toEqual({ success: true, data: { id: 't-130' } });
    expect(output.every((o: any) => !('page' in o.json))).toBe(true);
  });

  it('keeps a repeated id once when the Transcript list shifts between pages', async () => {
    const firstPage = items('t', 1, 50);
    const secondPage = [{ id: 't-50' }, ...items('t', 51, 49)];
    const thirdPage = items('t', 100, 10);
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(firstPage),
      transcriptsPage(secondPage),
      transcriptsPage(thirdPage),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100]);
    expect(output).toHaveLength(109);
    const ids = output.map((o: any) => o.json.data.id as string);
    expect(ids.filter((id: string) => id === 't-50')).toHaveLength(1);
    expect(new Set(ids).size).toBe(109);
    expect(output[108].json).toEqual({ success: true, data: { id: 't-109' } });
  });

  it('keeps items without an id', async () => {
    const page = [{ title: 'a' }, { title: 'b' }, { title: 'a' }];
    const { ef, requests } = harness({ returnAll: true }, [transcriptsPage(page)]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(1);
    expect(output).toEqual(page.map((data) => ({ json: { success: true, data } })));
  });

  it('stops Transcript pages at a short page', async () => {
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(items('t', 1, 50)),
      transcriptsPage(items('t', 51, 10)),
      transcriptsPage(items('t', 61, 50)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50]);
    expect(output).toHaveLength(60);
    expect(output[59].json).toEqual({ success: true, data: { id: 't-60' } });
  });

  it('walks Mine bites like Transcripts and stops at a short page', async () => {
    const { ef, requests } = harness({ filterBy: 'mine', returnAll: true }, [
      bitesPage(items('b', 0, 50)),
      bitesPage(items('b', 51, 10)),
      bitesPage(items('b', 61, 50)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
    ]);
    expect(requests[0].variables).toEqual({ limit: 50, skip: 0, mine: true });
    expect(output).toHaveLength(60);
    expect(output[59].json).toEqual({ success: true, data: { id: 'b-60' } });
  });

  it('makes one request for an empty Transcript or Mine list', async () => {
    const transcript = harness({ returnAll: true }, [transcriptsPage([])]);
    const mine = harness({ filterBy: 'mine', returnAll: true }, [bitesPage([])]);

    const transcriptOutput = await run('transcript', 'getTranscriptsList', transcript.ef);
    const mineOutput = await run('bite', 'getBites', mine.ef);

    expect(transcript.requests).toHaveLength(1);
    expect(transcriptOutput).toEqual([]);
    expect(mine.requests).toHaveLength(1);
    expect(mineOutput).toEqual([]);
  });

  it('ignores saved Limit and Skip values when Return All is on', async () => {
    for (const [limit, skip] of [
      ['abc', 'x'],
      [null, ''],
      [120, 20],
    ] as const) {
      const { ef, requests } = harness({ returnAll: true, limit, skip }, [
        transcriptsPage(items('t', 1, 50)),
        transcriptsPage(items('t', 51, 10)),
      ]);

      const output = await run('transcript', 'getTranscriptsList', ef);

      expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
        [0, 50],
        [50, 50],
      ]);
      expect(output).toHaveLength(60);
      expect(output[59].json).toEqual({ success: true, data: { id: 't-60' } });
    }
  });
});

describe('Return All on My Team', () => {
  it('returns the other 150 bites when #50-99 are missing from their page', async () => {
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, [
      bitesPage(items('b', 0, 50)),
      bitesPage([]),
      bitesPage(items('b', 100, 50)),
      bitesPage(items('b', 150, 50)),
      bitesPage([]),
      bitesPage([]),
      bitesPage([]),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100, 150, 200, 250, 300]);
    expect(output).toHaveLength(150);
    expect(new Set(output.map((o: any) => o.json.data.id)).size).toBe(150);
    expect(output[49].json).toEqual({ success: true, data: { id: 'b-49' } });
    expect(output[50].json).toEqual({ success: true, data: { id: 'b-100' } });
    expect(output[149].json).toEqual({ success: true, data: { id: 'b-199' } });
    expect(output.every((o: any) => !('page' in o.json))).toBe(true);
  });

  it('stops an empty list after three requests', async () => {
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, [
      bitesPage([]),
      bitesPage([]),
      bitesPage([]),
      bitesPage(items('b', 0, 50)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100]);
    expect(output).toEqual([]);
  });

  it('ends after three empty pages in a row unmarked though a later page has items', async () => {
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, [
      bitesPage(items('b', 0, 50)),
      bitesPage([]),
      bitesPage([]),
      bitesPage([]),
      bitesPage(items('b', 200, 50)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100, 150]);
    expect(output).toHaveLength(50);
    expect(output.every((o: any) => !('page' in o.json))).toBe(true);
  });
});

describe('Return All offset cap', () => {
  it('stops after 101 requests at skip 5000 and marks every item truncated', async () => {
    // The last page at skip 5000 still returned 50 items, so the list did not end by its rule.
    const pages = Array.from({ length: 101 }, (_, page) =>
      transcriptsPage(items('t', page * 50, 50)),
    );
    const { ef, requests } = harness({ returnAll: true }, pages);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(101);
    expect(requests[0].variables).toEqual({ limit: 50, skip: 0 });
    expect(requests[100].variables).toEqual({ limit: 50, skip: 5000 });
    expect(output).toHaveLength(5050);
    expect(output[0].json).toEqual({
      success: true,
      data: { id: 't-0' },
      page: { truncated: true },
    });
    expect(output[5049].json).toEqual({
      success: true,
      data: { id: 't-5049' },
      page: { truncated: true },
    });
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
  });

  it('does not mark Transcript results truncated when the page at skip 5000 is short', async () => {
    const pages = Array.from({ length: 100 }, (_, page) =>
      transcriptsPage(items('t', page * 50, 50)),
    );
    pages.push(transcriptsPage(items('t', 5000, 10)));
    const { ef, requests } = harness({ returnAll: true }, pages);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(101);
    expect(requests[100].variables).toEqual({ limit: 50, skip: 5000 });
    expect(output).toHaveLength(5010);
    expect(output.every((o: any) => !('page' in o.json))).toBe(true);
  });

  it('marks My Team results truncated at skip 5000 when the last page returns items', async () => {
    const pages = Array.from({ length: 100 }, (_, page) => bitesPage(items('b', page * 50, 50)));
    pages.push(bitesPage(items('b', 5000, 50).filter((item) => item.id !== 'b-5010')));
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, pages);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(101);
    expect(requests[100].variables).toEqual({ limit: 50, skip: 5000, myTeam: true });
    expect(output).toHaveLength(5049);
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
    expect(output[5048].json).toEqual({
      success: true,
      data: { id: 'b-5049' },
      page: { truncated: true },
    });
  });

  it('marks My Team results truncated at skip 5000 when the last page is empty', async () => {
    const pages = Array.from({ length: 100 }, (_, page) => bitesPage(items('b', page * 50, 50)));
    pages.push(bitesPage([]));
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, pages);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(101);
    expect(requests[100].variables).toEqual({ limit: 50, skip: 5000, myTeam: true });
    expect(output).toHaveLength(5000);
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
  });
});

describe('Return All rate limits', () => {
  it('keeps completed pages when a later page is rate limited', async () => {
    const firstPage = items('t', 1, 50);
    const secondPage = items('t', 51, 50);
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(firstPage),
      transcriptsPage(secondPage),
      rateLimited(),
    ]);
    (ef as any).continueOnFail = () => true;

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100]);
    expect(output).toHaveLength(1);
    expect(output[0].json.error).toMatchObject({
      code: 'too_many_requests',
      retryAfterSeconds: 3600,
      partial: {
        completed: [...firstPage, ...secondPage],
        rejected: [100],
        pending: [],
      },
    });
    expect(output[0].json.error.details).toContain(
      'Before the limit was reached, 100 records were fetched over 2 pages; the run stopped early. Turn Return All off and set Skip to 100 to continue.',
    );
    expect(output[0].json.error.details).not.toContain('set it as the Skip value');
  });

  it('propagates a rate limit on the first page unchanged', async () => {
    const { ef, requests } = harness({ returnAll: true }, [rateLimited()]);
    (ef as any).continueOnFail = () => true;

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(1);
    expect(output[0].json.error).toMatchObject({
      code: 'too_many_requests',
      retryAfterSeconds: 3600,
    });
    expect(output[0].json.error).not.toHaveProperty('partial');
    expect(output[0].json.error.details).not.toContain('stopped early');
  });
});

describe('Filter By Transcript', () => {
  it('sends neither limit nor skip and applies Limit and Skip in the node', async () => {
    const bites = [{ id: 'b-1' }, { id: 'b-2' }, { id: 'b-3' }, { id: 'b-4' }];
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 2, skip: 1 },
      [bitesPage(bites)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ transcriptId: 't-1' });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-2' } } },
      { json: { success: true, data: { id: 'b-3' } } },
    ]);
    expect(output.every((o: any) => !('page' in o.json))).toBe(true);
  });

  it('slices Limit and Skip when they arrive as numeric strings', async () => {
    const bites = items('tb', 0, 60);
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: '3', skip: '2' },
      [bitesPage(bites)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ transcriptId: 't-1' });
    expect(output).toHaveLength(3);
    expect(output.map((o: any) => o.json.data.id)).toEqual(['tb-2', 'tb-3', 'tb-4']);
  });

  it('accepts the smallest valid Limit 1 and Skip 0', async () => {
    const bites = items('tb', 0, 3);
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 1, skip: 0 },
      [bitesPage(bites)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ transcriptId: 't-1' });
    expect(output).toEqual([{ json: { success: true, data: { id: 'tb-0' } } }]);
  });

  it('rejects invalid Limit and Skip values before the request', async () => {
    const cases: Array<[string, 'limit' | 'skip', unknown]> = [
      ['Limit', 'limit', null],
      ['Limit', 'limit', ''],
      ['Limit', 'limit', 'abc'],
      ['Limit', 'limit', 1.5],
      ['Limit', 'limit', 0],
      ['Limit', 'limit', -1],
      ['Limit', 'limit', Number.MAX_SAFE_INTEGER + 1],
      ['Skip', 'skip', null],
      ['Skip', 'skip', ''],
      ['Skip', 'skip', 'x'],
      ['Skip', 'skip', 1.5],
      ['Skip', 'skip', -1],
      ['Skip', 'skip', Infinity],
    ];

    for (const [field, key, value] of cases) {
      const { ef, requests } = harness(
        {
          filterBy: 'transcript',
          transcriptId: 't-1',
          returnAll: false,
          limit: 5,
          skip: 0,
          [key]: value,
        },
        [],
      );

      const error = await run('bite', 'getBites', ef).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NodeOperationError);
      expect((error as Error).message).toContain(`${field} must be a whole number`);
      expect(requests).toHaveLength(0);
    }
  });

  it('with Return All returns every bite in one request', async () => {
    const bites = [{ id: 'b-1' }, { id: 'b-2' }, { id: 'b-3' }];
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: true, limit: 1, skip: 2 },
      [bitesPage(bites)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ transcriptId: 't-1' });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-1' } } },
      { json: { success: true, data: { id: 'b-2' } } },
      { json: { success: true, data: { id: 'b-3' } } },
    ]);
  });

  it('with Return All ignores a non-numeric saved Limit and Skip', async () => {
    const bites = [{ id: 'b-1' }, { id: 'b-2' }];
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: true, limit: 'abc', skip: 'x' },
      [bitesPage(bites)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ transcriptId: 't-1' });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-1' } } },
      { json: { success: true, data: { id: 'b-2' } } },
    ]);
  });

  it('treats a null list as empty', async () => {
    const { ef, requests } = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 5, skip: 0 },
      [bitesPage(null)],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(output).toEqual([]);
  });
});

describe('GraphQL list data', () => {
  it('treats a missing or null list as an empty page', async () => {
    const transcript = harness({ returnAll: true }, [ok({ transcripts: null })]);
    const bite = harness({ filterBy: 'mine', returnAll: true }, [bitesPage(null)]);
    const team = harness({ filterBy: 'myTeam', returnAll: true }, [
      bitesPage(null),
      bitesPage(null),
      bitesPage(null),
    ]);

    const transcriptOutput = await run('transcript', 'getTranscriptsList', transcript.ef);
    const biteOutput = await run('bite', 'getBites', bite.ef);
    const teamOutput = await run('bite', 'getBites', team.ef);

    expect(transcript.requests).toHaveLength(1);
    expect(transcriptOutput).toEqual([]);
    expect(bite.requests).toHaveLength(1);
    expect(biteOutput).toEqual([]);
    expect(team.requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100]);
    expect(teamOutput).toEqual([]);
  });

  it('fails when a 200 response has no GraphQL data', async () => {
    const transcript = harness({ returnAll: true }, [ok(undefined)]);
    const mine = harness({ filterBy: 'mine', returnAll: true }, [ok(undefined)]);
    const team = harness({ filterBy: 'myTeam', returnAll: true }, [ok(undefined)]);
    const byTranscript = harness({ filterBy: 'transcript', transcriptId: 't-1', returnAll: true }, [
      ok(undefined),
    ]);
    const byTranscriptLimited = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 5, skip: 0 },
      [ok(undefined)],
    );

    await expect(run('transcript', 'getTranscriptsList', transcript.ef)).rejects.toThrow(
      "Cannot read properties of undefined (reading 'transcripts')",
    );
    await expect(run('bite', 'getBites', mine.ef)).rejects.toThrow(
      "Cannot read properties of undefined (reading 'bites')",
    );
    await expect(run('bite', 'getBites', team.ef)).rejects.toThrow(
      "Cannot read properties of undefined (reading 'bites')",
    );
    await expect(run('bite', 'getBites', byTranscript.ef)).rejects.toThrow(
      "Cannot read properties of undefined (reading 'bites')",
    );
    await expect(run('bite', 'getBites', byTranscriptLimited.ef)).rejects.toThrow(
      "Cannot read properties of undefined (reading 'bites')",
    );
    expect(transcript.requests).toHaveLength(1);
    expect(mine.requests).toHaveLength(1);
    expect(team.requests).toHaveLength(1);
    expect(byTranscript.requests).toHaveLength(1);
    expect(byTranscriptLimited.requests).toHaveLength(1);
  });
});
