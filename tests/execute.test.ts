import { NodeApiError } from 'n8n-workflow';
import type { IExecuteFunctions, INode, IPairedItemData } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { Fireflies } from '../nodes/Fireflies/Fireflies.node';
import { RATE_LIMIT_DOCS_URL } from '../nodes/Fireflies/transport';

const node: INode = {
  id: 'node-1',
  name: 'Fireflies',
  type: '@firefliesai/n8n-nodes-fireflies.fireflies',
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};

const NOW = Date.parse('2026-10-07T12:00:00.000Z');

function graphqlResponse(data: unknown) {
  return { statusCode: 200, headers: {}, body: { data }, statusMessage: 'OK' };
}

function failingResponse(statusCode: number, body: unknown, headers: Record<string, string> = {}) {
  return { statusCode, headers, body, statusMessage: 'Error' };
}

function rateLimitBody(retryAfterMs: number) {
  return {
    errors: [
      {
        message: 'Too many requests',
        code: 'too_many_requests',
        extensions: {
          code: 'too_many_requests',
          status: 429,
          correlationId: 'corr-123',
          metadata: { retryAfter: retryAfterMs },
        },
      },
    ],
    data: null,
  };
}

function executeHarness(
  responses: Array<() => Promise<any>>,
  {
    parameters,
    continueOnFail = false,
    itemCount = 1,
  }: { parameters: Record<string, unknown>; continueOnFail?: boolean; itemCount?: number },
) {
  const httpRequestWithAuthentication = vi.fn(async () => {
    const next = responses.shift();
    if (!next) throw new Error('no more responses scripted');
    return await next();
  });
  const ef = {
    getNode: () => node,
    getInputData: () => Array.from({ length: itemCount }, () => ({ json: {} })),
    getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
      name in parameters ? parameters[name] : fallback,
    continueOnFail: () => continueOnFail,
    helpers: {
      httpRequestWithAuthentication,
      returnJsonArray: (data: any) => (Array.isArray(data) ? data : [data]),
      constructExecutionMetaData: (
        inputData: any[],
        options: { itemData: IPairedItemData | IPairedItemData[] },
      ) =>
        inputData.map((item) => ({
          ...item,
          pairedItem: Array.isArray(options.itemData) ? options.itemData : [options.itemData],
        })),
    },
  } as unknown as IExecuteFunctions;
  return { ef, httpRequestWithAuthentication };
}

const execute = (ef: IExecuteFunctions) => new Fireflies().execute.call(ef);

async function executeFailure(ef: IExecuteFunctions): Promise<NodeApiError> {
  try {
    await execute(ef);
  } catch (error) {
    return error as NodeApiError;
  }
  throw new Error('execute did not fail');
}

describe('Fireflies.execute item linking', () => {
  const parameters = { resource: 'transcript', operation: 'getTranscriptsList' };
  const transcripts = (...ids: string[]) =>
    graphqlResponse({ transcripts: ids.map((id) => ({ id })) });

  it('links two results from the first input to that input when the second returns none', async () => {
    const { ef } = executeHarness(
      [async () => transcripts('t-1', 't-2'), async () => transcripts()],
      {
        parameters,
        itemCount: 2,
      },
    );

    const [items] = await execute(ef);

    expect(items).toEqual([
      { json: { success: true, data: { id: 't-1' } }, pairedItem: [{ item: 0 }] },
      { json: { success: true, data: { id: 't-2' } }, pairedItem: [{ item: 0 }] },
    ]);
  });

  it('links two results from the second input to that input when the first returns none', async () => {
    const { ef } = executeHarness(
      [async () => transcripts(), async () => transcripts('t-3', 't-4')],
      {
        parameters,
        itemCount: 2,
      },
    );

    const [items] = await execute(ef);

    expect(items).toEqual([
      { json: { success: true, data: { id: 't-3' } }, pairedItem: [{ item: 1 }] },
      { json: { success: true, data: { id: 't-4' } }, pairedItem: [{ item: 1 }] },
    ]);
  });
});

describe('Fireflies.execute errors', () => {
  const parameters = { resource: 'transcript', operation: 'getTranscript', transcriptId: 't-1' };

  it('names the item an HTTP error failed on, keeping its message, description and httpCode', async () => {
    const { ef } = executeHarness(
      [
        async () => graphqlResponse({ transcript: { id: 't-0' } }),
        async () => failingResponse(503, { message: 'upstream unavailable' }),
      ],
      { parameters, itemCount: 2 },
    );

    const error = await executeFailure(ef);

    expect(error).toBeInstanceOf(NodeApiError);
    expect(error.context.itemIndex).toBe(1);
    expect(error.message).toBe(
      'Service unavailable - try again later or consider setting this node to retry automatically (in the node settings)',
    );
    expect(error.description).toBe('upstream unavailable');
    expect(error.httpCode).toBe('503');
  });

  it('names the item a rate limit failed on, keeping its message, description and httpCode', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    try {
      const { ef } = executeHarness(
        [
          async () => graphqlResponse({ transcript: { id: 't-0' } }),
          async () =>
            failingResponse(429, rateLimitBody(NOW + 3_600_000), { 'retry-after': '3600' }),
        ],
        { parameters, itemCount: 2 },
      );

      const error = await executeFailure(ef);

      expect(error).toBeInstanceOf(NodeApiError);
      expect(error.context.itemIndex).toBe(1);
      expect(error.message).toBe('Fireflies API rate limit reached. Retry after 3600 seconds.');
      expect(error.description).toBe(
        "The Fireflies API rejected this request because your plan's request limit was reached (too_many_requests). " +
          'Wait 3600 seconds (until 2026-10-07T13:00:00.000Z) before retrying; retrying earlier extends the block. ' +
          'n8n\'s "Retry On Fail" cannot cover a wait this long (it retries at most 5 times, at most 5 seconds apart, and every early retry extends the block): use "Continue On Fail" and branch on the error item\'s retryAt, or pause with a Wait node, and send the remaining items after that moment. ' +
          `Limits per plan: ${RATE_LIMIT_DOCS_URL} Correlation ID: corr-123`,
      );
      expect(error.httpCode).toBe('429');
    } finally {
      now.mockRestore();
    }
  });

  it('names the item a GraphQL error failed on, keeping its message, description and httpCode', async () => {
    const { ef } = executeHarness(
      [
        async () => graphqlResponse({ transcript: { id: 't-0' } }),
        async () => ({
          statusCode: 200,
          headers: {},
          statusMessage: 'OK',
          body: {
            errors: [
              {
                message: 'Not found',
                extensions: { code: 'object_not_found', status: 404, correlationId: 'corr-gql' },
              },
            ],
          },
        }),
      ],
      { parameters, itemCount: 2 },
    );

    const error = await executeFailure(ef);

    expect(error).toBeInstanceOf(NodeApiError);
    expect(error.context.itemIndex).toBe(1);
    expect(error.message).toBe('Not found');
    expect(error.description).toBe(
      '1. Not found (code: object_not_found, correlationId: corr-gql)',
    );
    expect(error.httpCode).toBeNull();
  });
});

describe('Fireflies.execute rate-limit skip with Continue On Fail', () => {
  const parameters = { resource: 'transcript', operation: 'getTranscript', transcriptId: 't-1' };

  it('links the limited item and each skipped item to its own input', async () => {
    const { ef, httpRequestWithAuthentication } = executeHarness(
      [
        async () => graphqlResponse({ transcript: { id: 't-0' } }),
        async () =>
          failingResponse(429, rateLimitBody(Date.now() + 3_600_000), { 'retry-after': '3600' }),
      ],
      { parameters, continueOnFail: true, itemCount: 4 },
    );

    const [items] = await execute(ef);

    expect(httpRequestWithAuthentication).toHaveBeenCalledTimes(2);
    expect(items).toHaveLength(4);
    expect(items[0].pairedItem).toEqual([{ item: 0 }]);
    expect(items[1].pairedItem).toEqual([{ item: 1 }]);
    expect(items[1].json).toMatchObject({
      success: false,
      error: { code: 'too_many_requests' },
    });
    expect(items[2].pairedItem).toBe(2);
    expect(items[3].pairedItem).toBe(3);
    expect(items[2].json).toMatchObject({ success: false, error: { skipped: true } });
    expect(items[3].json).toMatchObject({ success: false, error: { skipped: true } });
  });
});
