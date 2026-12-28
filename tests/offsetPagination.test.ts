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
    return responses.shift();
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

describe('offset-paginated lists', () => {
  it('keeps the single-page Transcript request and output when returnAll is absent', async () => {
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

  it('keeps the single-page Transcript filters and output when Limit is 50 or less', async () => {
    const { ef, requests } = harness(
      {
        returnAll: false,
        limit: 20,
        skip: 5,
        filters: { title: 'Standup' },
      },
      [transcriptsPage([{ id: 't-1' }, { id: 't-2' }])],
    );

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 20, skip: 5, title: 'Standup' });
    expect(output).toEqual([
      { json: { success: true, data: { id: 't-1' } } },
      { json: { success: true, data: { id: 't-2' } } },
    ]);
  });

  it('keeps single-page Limit and Skip values as given when they are strings', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: '20', skip: '5' }, [
      transcriptsPage([{ id: 't-1' }]),
    ]);

    await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: '20', skip: '5' });
  });

  it('keeps the single-page Mine bites request and output when returnAll is absent', async () => {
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

  it('keeps the single-page My Team bites request and output when Limit is 50 or less', async () => {
    const data = [{ id: 'b-1' }, { id: 'b-2' }];
    const { ef, requests } = harness({ returnAll: false, filterBy: 'myTeam', limit: 50, skip: 0 }, [
      bitesPage(data),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 50, skip: 0, myTeam: true });
    expect(output).toEqual([
      { json: { success: true, data: { id: 'b-1' } } },
      { json: { success: true, data: { id: 'b-2' } } },
    ]);
  });

  it('Return All walks Transcript pages and keeps a repeated id once', async () => {
    const firstPage = items('t', 1, 50);
    const secondPage = [{ id: 't-50' }, ...items('t', 51, 49)];
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(firstPage),
      transcriptsPage(secondPage),
      transcriptsPage([]),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
      [100, 50],
    ]);
    expect(output).toHaveLength(99);
    expect(output[0].json).toEqual({ success: true, data: { id: 't-1' } });
    expect(output[98].json).toEqual({ success: true, data: { id: 't-99' } });
    expect(new Set(output.map((o: any) => o.json.data.id)).size).toBe(99);
  });

  it('Return All stops Transcript pages at a short page', async () => {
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

  it('Return All on My Team bites continues past an empty page and returns the rest', async () => {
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
  });

  it('My Team Limit 120 returns 120 across an empty page', async () => {
    const { ef, requests } = harness(
      { filterBy: 'myTeam', returnAll: false, limit: 120, skip: 0 },
      [
        bitesPage(items('b', 0, 50)),
        bitesPage([]),
        bitesPage(items('b', 100, 50)),
        bitesPage(items('b', 150, 50)),
      ],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50, 100, 150]);
    expect(output).toHaveLength(120);
    expect(output[119].json).toEqual({ success: true, data: { id: 'b-169' } });
  });

  it('an empty My Team list stops after three requests', async () => {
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

  it('Return All on Mine bites stops at its first short page', async () => {
    const { ef, requests } = harness({ filterBy: 'mine', returnAll: true }, [
      bitesPage(items('b', 0, 50)),
      bitesPage(items('b', 51, 10)),
      bitesPage(items('b', 61, 50)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([0, 50]);
    expect(output).toHaveLength(60);
    expect(output[59].json).toEqual({ success: true, data: { id: 'b-60' } });
  });

  it('Limit 120 sends 50, 50 and 20 and returns at most 120 results', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: 120, skip: 0 }, [
      transcriptsPage(items('t', 1, 50)),
      transcriptsPage(items('t', 51, 50)),
      transcriptsPage(items('t', 101, 20)),
      transcriptsPage(items('t', 121, 50)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
      [100, 20],
    ]);
    expect(output).toHaveLength(120);
    expect(output[119].json).toEqual({ success: true, data: { id: 't-120' } });
  });

  it('a Limit above 50 starts at the user Skip', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: 120, skip: 20 }, [
      transcriptsPage(items('t', 20, 50)),
      transcriptsPage(items('t', 70, 50)),
      transcriptsPage(items('t', 120, 20)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [20, 50],
      [70, 50],
      [120, 20],
    ]);
    expect(output).toHaveLength(120);
    expect(output[0].json).toEqual({ success: true, data: { id: 't-20' } });
  });

  it('computes numeric skips when Limit is above 50 and Skip is a string', async () => {
    const { ef, requests } = harness(
      { filterBy: 'mine', returnAll: false, limit: '120', skip: '20' },
      [
        bitesPage(items('b', 20, 50)),
        bitesPage(items('b', 70, 50)),
        bitesPage(items('b', 120, 20)),
      ],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [20, 50],
      [70, 50],
      [120, 20],
    ]);
    expect(output).toHaveLength(120);
    expect(output[0].json).toEqual({ success: true, data: { id: 'b-20' } });
  });

  it('clamps a generated skip to 5000 when the user Skip is not aligned', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: 100, skip: 4990 }, [
      transcriptsPage(items('t', 4990, 50)),
      transcriptsPage(items('t', 5000, 50)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [4990, 50],
      [5000, 50],
    ]);
    expect(output).toHaveLength(60);
    expect(new Set(output.map((o: any) => o.json.data.id)).size).toBe(60);
    expect(output[0].json).toEqual({
      success: true,
      data: { id: 't-4990' },
      page: { truncated: true },
    });
    expect(output[59].json).toEqual({
      success: true,
      data: { id: 't-5049' },
      page: { truncated: true },
    });
  });

  it('clamps a My Team skip to 5000 after a short page and dedupes the overlap', async () => {
    const firstPage = items('b', 4990, 50).filter((item) => item.id !== 'b-4995');
    const { ef, requests } = harness(
      { filterBy: 'myTeam', returnAll: false, limit: 100, skip: 4990 },
      [bitesPage(firstPage), bitesPage(items('b', 5000, 50))],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [4990, 50],
      [5000, 50],
    ]);
    expect(output).toHaveLength(59);
    expect(new Set(output.map((o: any) => o.json.data.id)).size).toBe(59);
    expect(output.slice(-10).map((o: any) => o.json.data.id)).toEqual(
      items('b', 5040, 10).map((item) => item.id),
    );
    expect(output[58].json).toEqual({
      success: true,
      data: { id: 'b-5049' },
      page: { truncated: true },
    });
  });

  it('sends a skip above 5000 that the user typed', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: 120, skip: 5100 }, [
      transcriptsPage(items('t', 5100, 50)),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([[5100, 50]]);
    expect(output).toHaveLength(50);
    expect(output[0].json.page).toEqual({ truncated: true });
  });

  it('Return All stops after 101 requests at the maximum and marks every item truncated', async () => {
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

  it('does not mark Transcript results truncated when the last page at the maximum is short', async () => {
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

  it('marks My Team results truncated at the maximum when the last page returns some items', async () => {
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

  it('keeps the pages already fetched when a later page is rate limited', async () => {
    const firstPage = items('t', 1, 50);
    const secondPage = items('t', 51, 50);
    const rateLimited = {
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
    };
    const { ef, requests } = harness({ returnAll: true }, [
      transcriptsPage(firstPage),
      transcriptsPage(secondPage),
      rateLimited,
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
      'Before the limit was reached, 100 records were fetched over 2 pages; continue from skip 100 (set it as the Skip value).',
    );
  });

  it('Filter By Transcript sends neither limit nor skip and applies Limit and Skip in the node', async () => {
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
  });

  it('Filter By Transcript slices Limit and Skip when they arrive as strings', async () => {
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

  it('Filter By Transcript with Return All returns every bite in one request', async () => {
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

  it('Filter By Transcript fails on a non-numeric Limit or Skip when Return All is off', async () => {
    const badLimit = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 'abc', skip: 0 },
      [],
    );
    const badSkip = harness(
      { filterBy: 'transcript', transcriptId: 't-1', returnAll: false, limit: 5, skip: 'x' },
      [],
    );

    for (const [h, message] of [
      [badLimit, 'Limit must be a number, received "abc"'],
      [badSkip, 'Skip must be a number, received "x"'],
    ] as const) {
      const error = await run('bite', 'getBites', h.ef).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(NodeOperationError);
      expect((error as Error).message).toBe(message);
      expect(h.requests).toHaveLength(0);
    }
  });

  it('Filter By Transcript with Return All ignores a non-numeric Limit and Skip', async () => {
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

  it('treats a missing or null list as an empty page', async () => {
    const transcript = harness({ returnAll: true }, [ok({ transcripts: null })]);
    const bite = harness({ filterBy: 'mine', returnAll: true }, [bitesPage(null)]);

    const transcriptOutput = await run('transcript', 'getTranscriptsList', transcript.ef);
    const biteOutput = await run('bite', 'getBites', bite.ef);

    expect(transcript.requests).toHaveLength(1);
    expect(transcriptOutput).toEqual([]);
    expect(bite.requests).toHaveLength(1);
    expect(biteOutput).toEqual([]);
  });

  it('fails when a 200 response has no GraphQL data', async () => {
    const transcript = harness({ returnAll: true }, [ok(undefined)]);
    const mine = harness({ filterBy: 'mine', returnAll: true }, [ok(undefined)]);
    const team = harness({ filterBy: 'myTeam', returnAll: true }, [ok(undefined)]);
    const byTranscript = harness({ filterBy: 'transcript', transcriptId: 't-1', returnAll: true }, [
      ok(undefined),
    ]);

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
    expect(transcript.requests).toHaveLength(1);
    expect(mine.requests).toHaveLength(1);
    expect(team.requests).toHaveLength(1);
    expect(byTranscript.requests).toHaveLength(1);
  });

  it('Limit 51 on My Team keeps requesting 50 after a short page', async () => {
    const { ef, requests } = harness({ returnAll: false, filterBy: 'myTeam', limit: 51, skip: 0 }, [
      bitesPage(items('b', 0, 50)),
      bitesPage(items('b', 51, 49)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
    ]);
    expect(requests.every((r) => r.variables!.limit === 50)).toBe(true);
    expect(output).toHaveLength(51);
    expect(output[0].json).toEqual({ success: true, data: { id: 'b-0' } });
    expect(output[50].json).toEqual({ success: true, data: { id: 'b-51' } });
  });

  it('Mine Limit 60 requests 50 then 10 and stops after a short page', async () => {
    const { ef, requests } = harness({ filterBy: 'mine', returnAll: false, limit: 60, skip: 0 }, [
      bitesPage(items('b', 0, 50)),
      bitesPage(items('b', 50, 9)),
      bitesPage(items('b', 59, 50)),
    ]);

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 10],
    ]);
    expect(output).toHaveLength(59);
    expect(output[49].json).toEqual({ success: true, data: { id: 'b-49' } });
    expect(output[50].json).toEqual({ success: true, data: { id: 'b-50' } });
    expect(output[58].json).toEqual({ success: true, data: { id: 'b-58' } });
  });

  it('Limit 120 keeps requesting 50 after a short page', async () => {
    const { ef, requests } = harness(
      { filterBy: 'myTeam', returnAll: false, limit: 120, skip: 0 },
      [bitesPage(items('b', 0, 50)), bitesPage(items('b', 50, 20)), bitesPage(items('b', 70, 50))],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [0, 50],
      [50, 50],
      [100, 50],
    ]);
    expect(requests.every((r) => r.variables!.limit === 50)).toBe(true);
    expect(output).toHaveLength(120);
    expect(output[49].json).toEqual({ success: true, data: { id: 'b-49' } });
    expect(output[50].json).toEqual({ success: true, data: { id: 'b-50' } });
    expect(output[119].json).toEqual({ success: true, data: { id: 'b-119' } });
  });

  it('sends a non-numeric Limit unchanged in one request when Return All is off', async () => {
    const transcript = harness({ returnAll: false, limit: 'abc', skip: 0 }, [
      transcriptsPage([{ id: 't-1' }, { id: 't-2' }]),
    ]);
    const team = harness({ filterBy: 'myTeam', returnAll: false, limit: 'abc', skip: 0 }, [
      bitesPage([{ id: 'b-1' }]),
    ]);

    const transcriptOutput = await run('transcript', 'getTranscriptsList', transcript.ef);
    const teamOutput = await run('bite', 'getBites', team.ef);

    expect(transcript.requests).toHaveLength(1);
    expect(transcript.requests[0].variables).toEqual({ limit: 'abc', skip: 0 });
    expect(transcriptOutput).toEqual([
      { json: { success: true, data: { id: 't-1' } } },
      { json: { success: true, data: { id: 't-2' } } },
    ]);
    expect(team.requests).toHaveLength(1);
    expect(team.requests[0].variables).toEqual({ limit: 'abc', skip: 0, myTeam: true });
    expect(teamOutput).toEqual([{ json: { success: true, data: { id: 'b-1' } } }]);
  });

  it('sends a non-numeric Skip unchanged in one request when Return All is off', async () => {
    const transcript = harness({ returnAll: false, limit: 120, skip: 'x' }, [
      transcriptsPage(items('t', 1, 10)),
    ]);
    const team = harness({ filterBy: 'myTeam', returnAll: false, limit: 120, skip: 'x' }, [
      bitesPage(items('b', 1, 10)),
    ]);

    const transcriptOutput = await run('transcript', 'getTranscriptsList', transcript.ef);
    const teamOutput = await run('bite', 'getBites', team.ef);

    expect(transcript.requests).toHaveLength(1);
    expect(transcript.requests[0].variables).toEqual({ limit: 120, skip: 'x' });
    expect(transcriptOutput).toHaveLength(10);
    expect(transcriptOutput[0].json).toEqual({ success: true, data: { id: 't-1' } });
    expect(team.requests).toHaveLength(1);
    expect(team.requests[0].variables).toEqual({ limit: 120, skip: 'x', myTeam: true });
    expect(teamOutput).toHaveLength(10);
    expect(teamOutput[0].json).toEqual({ success: true, data: { id: 'b-1' } });
  });

  it('keeps single-page raw Limit and Skip values, including a non-numeric Skip', async () => {
    const { ef, requests } = harness({ returnAll: false, limit: 20, skip: 'x' }, [
      transcriptsPage([{ id: 't-1' }]),
    ]);

    const output = await run('transcript', 'getTranscriptsList', ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toEqual({ limit: 20, skip: 'x' });
    expect(output).toEqual([{ json: { success: true, data: { id: 't-1' } } }]);
  });

  it('Return All ignores a non-numeric saved Limit and Skip', async () => {
    const { ef, requests } = harness({ returnAll: true, limit: 'abc', skip: 'x' }, [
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
  });

  it('clamps a My Team skip to 5000 after an empty page', async () => {
    const { ef, requests } = harness(
      { filterBy: 'myTeam', returnAll: false, limit: 100, skip: 4990 },
      [bitesPage([]), bitesPage(items('b', 5040, 10))],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => [r.variables!.skip, r.variables!.limit])).toEqual([
      [4990, 50],
      [5000, 50],
    ]);
    expect(output).toHaveLength(10);
    expect(output[0].json).toEqual({
      success: true,
      data: { id: 'b-5040' },
      page: { truncated: true },
    });
    expect(output[9].json).toEqual({
      success: true,
      data: { id: 'b-5049' },
      page: { truncated: true },
    });
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
  });

  it('marks My Team results truncated when the clamped skip 5000 page is empty', async () => {
    const firstPage = items('b', 4990, 50).filter((item) => item.id !== 'b-4995');
    const { ef, requests } = harness(
      { filterBy: 'myTeam', returnAll: false, limit: 100, skip: 4990 },
      [bitesPage(firstPage), bitesPage([])],
    );

    const output = await run('bite', 'getBites', ef);

    expect(requests.map((r) => r.variables!.skip)).toEqual([4990, 5000]);
    expect(output).toHaveLength(49);
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
  });

  it('marks My Team results truncated at the maximum when the last page is empty', async () => {
    const pages = Array.from({ length: 100 }, (_, page) => bitesPage(items('b', page * 50, 50)));
    pages.push(bitesPage([]));
    const { ef, requests } = harness({ filterBy: 'myTeam', returnAll: true }, pages);

    const output = await run('bite', 'getBites', ef);

    expect(requests).toHaveLength(101);
    expect(requests[100].variables).toEqual({ limit: 50, skip: 5000, myTeam: true });
    expect(output).toHaveLength(5000);
    expect(output[0].json).toEqual({
      success: true,
      data: { id: 'b-0' },
      page: { truncated: true },
    });
    expect(output[4999].json).toEqual({
      success: true,
      data: { id: 'b-4999' },
      page: { truncated: true },
    });
    expect(output.every((o: any) => o.json.page?.truncated === true)).toBe(true);
  });

  it('does not mark My Team results when the list ends after three empty pages', async () => {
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
