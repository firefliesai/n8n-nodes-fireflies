import { createHmac } from 'node:crypto';
import type { IDataObject, IHookFunctions, INode, IWebhookFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { FirefliesApi } from '../credentials/FirefliesApi.credentials';
import { FirefliesTrigger } from '../nodes/Fireflies/FirefliesTrigger.node';

const node: INode = {
  id: 'node-1',
  name: 'Fireflies Trigger',
  type: '@firefliesai/n8n-nodes-fireflies.firefliesTrigger',
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};

const SECRET = 'test-signing-secret';
const DEFAULT_EVENTS = ['*'];
const ALL_EVENTS = ['meeting.transcribed', 'meeting.summarized', 'meeting.bot_joined'];

function sign(body: string | Buffer, secret = SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

interface WebhookOptions {
  body: unknown;
  rawBody?: Buffer | string | null;
  signature?: string | null;
  secret?: string | null;
  verifySignature?: boolean;
  events?: string[];
  mode?: string;
}

function webhookHarness(options: WebhookOptions) {
  const parameters: Record<string, unknown> = {
    events: options.events ?? DEFAULT_EVENTS,
    verifySignature: options.verifySignature ?? true,
  };
  const rawBody = options.rawBody === undefined ? JSON.stringify(options.body) : options.rawBody;
  const signature = options.signature === undefined ? sign(rawBody ?? '') : options.signature;
  const secret = options.secret === undefined ? SECRET : options.secret;

  const response = { statusCode: 0, body: undefined as unknown };
  const res = {
    status(code: number) {
      response.statusCode = code;
      return res;
    },
    send(body: unknown) {
      response.body = body;
      return res;
    },
    end() {
      return res;
    },
  };
  const getBodyData = vi.fn((): unknown => options.body);
  const getCredentials = vi.fn(async (type: string) => {
    expect(type).toBe('firefliesApi');
    return secret === null
      ? { apiKey: 'test-api-key' }
      : { apiKey: 'test-api-key', webhookSigningSecret: secret };
  });
  const request = {
    rawBody,
    header: (name: string) => {
      if (name.toLowerCase() !== 'x-hub-signature' || signature === null) return;
      return signature;
    },
  };
  const context = {
    getNode: () => node,
    getNodeParameter: (name: string, fallback?: unknown) =>
      name in parameters ? parameters[name] : fallback,
    getCredentials,
    getRequestObject: () => request,
    getResponseObject: () => res,
    getBodyData,
    getMode: () => options.mode ?? 'webhook',
  } as unknown as IWebhookFunctions;
  return { context, response, getCredentials, getBodyData };
}

const runWebhook = (context: IWebhookFunctions) => new FirefliesTrigger().webhook.call(context);

describe('Fireflies Trigger webhook signature', () => {
  it('starts the workflow with the body when the signature matches', async () => {
    const body = { event: 'meeting.transcribed', timestamp: 1700000000000, meeting_id: 't-1' };
    const { context, getCredentials } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
    expect(getCredentials).toHaveBeenCalledWith('firefliesApi');
  });

  it.each([
    ['a wrong signature', { signature: sign('different-bytes') }],
    ['a wrong length', { signature: sign('{"event":"x"}').slice(0, -2) }],
    ['a missing header', { signature: null }],
    ['an empty secret', { secret: '' }],
    ['a missing secret field', { secret: null }],
    ['a missing raw body', { rawBody: null }],
  ])('rejects %s with 401 and starts nothing', async (_name, override) => {
    const body = { event: 'meeting.transcribed', timestamp: 1700000000000, meeting_id: 't-1' };
    const { context, response, getBodyData } = webhookHarness({ body, ...override });

    const result = await runWebhook(context);

    expect(result).toEqual({ noWebhookResponse: true });
    expect(result.workflowData).toBeUndefined();
    expect(response.statusCode).toBe(401);
    expect(response.body).toBe('Unauthorized');
    expect(getBodyData).not.toHaveBeenCalled();
  });

  it('rejects an unknown event with a bad signature with 401 and starts nothing', async () => {
    const body = { event: 'meeting.example_new', timestamp: 1700000000000, meeting_id: 't-1' };
    const { context, response, getBodyData } = webhookHarness({
      body,
      signature: sign('different-bytes'),
    });

    const result = await runWebhook(context);

    expect(result).toEqual({ noWebhookResponse: true });
    expect(result.workflowData).toBeUndefined();
    expect(response.statusCode).toBe(401);
    expect(response.body).toBe('Unauthorized');
    expect(getBodyData).not.toHaveBeenCalled();
  });

  it('signs the raw request bytes, not JSON.stringify of the parsed body', async () => {
    const rawBody = String.raw`{"event" : "meeting.transcribed", "meeting_id" : "t-1", "title" : "caf\u00e9"}`;
    const body = JSON.parse(rawBody);
    expect(JSON.stringify(body)).not.toBe(rawBody);
    const { context } = webhookHarness({ body, rawBody, signature: sign(rawBody) });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
  });

  it('rejects a signature over the re-serialized body when raw bytes differ', async () => {
    const rawBody = '{"event" : "meeting.transcribed", "meeting_id" : "t-1"}';
    const { context, response } = webhookHarness({
      body: JSON.parse(rawBody),
      rawBody,
      signature: sign(JSON.stringify(JSON.parse(rawBody))),
    });

    const result = await runWebhook(context);

    expect(result).toEqual({ noWebhookResponse: true });
    expect(response.statusCode).toBe(401);
  });

  it('accepts a Buffer raw body', async () => {
    const body = { event: 'meeting.bot_joined', timestamp: 1700000000000, meeting_id: 't-2' };
    const rawBody = Buffer.from(JSON.stringify(body));
    const { context } = webhookHarness({ body, rawBody, signature: sign(rawBody) });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
  });

  it('skips signature verification and the credential when Verify Signature is off', async () => {
    const body = { event: 'meeting.summarized', timestamp: 1700000000000, meeting_id: 't-3' };
    const { context, getCredentials } = webhookHarness({
      body,
      verifySignature: false,
      signature: 'not-a-valid-signature',
      secret: null,
    });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
    expect(getCredentials).not.toHaveBeenCalled();
  });
});

describe('Fireflies Trigger event filtering', () => {
  it('defaults Events to All Events', () => {
    const { description } = new FirefliesTrigger();
    const events = description.properties.find((property) => property.name === 'events');
    const options = (events as { options?: Array<Record<string, unknown>> } | undefined)?.options;

    expect(events).toMatchObject({ type: 'multiOptions', required: true, default: ['*'] });
    expect(options?.[0]).toEqual({
      name: 'All Events',
      value: '*',
      description: 'Every event selected on the Fireflies webhook page, including new ones',
    });
  });

  it.each([...ALL_EVENTS, 'meeting.example_new'])(
    'starts the workflow for %s with the default All Events',
    async (event) => {
      const body = {
        event,
        timestamp: 1700000000000,
        meeting_id: 't-1',
        extra: { nested: [1, 'two'], flag: true },
      };
      const { context } = webhookHarness({ body });

      const result = await runWebhook(context);

      expect(result).toEqual({ workflowData: [[{ json: body }]] });
    },
  );

  it.each([...ALL_EVENTS, 'meeting.example_new'])(
    'passes %s when All Events is selected with named events',
    async (event) => {
      const body = { event, timestamp: 1700000000000, meeting_id: 't-1' };
      const { context } = webhookHarness({ body, events: ['*', 'meeting.summarized'] });

      const result = await runWebhook(context);

      expect(result).toEqual({ workflowData: [[{ json: body }]] });
    },
  );

  it.each(ALL_EVENTS)('starts the workflow for %s when selected', async (event) => {
    const body = { event, timestamp: 1700000000000, meeting_id: 't-1' };
    const { context } = webhookHarness({ body, events: [event] });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
  });

  it.each(ALL_EVENTS)('ignores %s when not selected', async (event) => {
    const body = { event, timestamp: 1700000000000, meeting_id: 't-1' };
    const events = ALL_EVENTS.filter((selected) => selected !== event);
    const { context } = webhookHarness({ body, events });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
    expect(result.workflowData).toBeUndefined();
  });

  it.each(['meeting.transcribed', 'meeting.example_new'])(
    'ignores %s when only meeting.summarized is selected',
    async (event) => {
      const body = { event, timestamp: 1700000000000, meeting_id: 't-1' };
      const { context } = webhookHarness({ body, events: ['meeting.summarized'] });

      const result = await runWebhook(context);

      expect(result).toEqual({ webhookResponse: 'Event ignored' });
      expect(result.workflowData).toBeUndefined();
    },
  );

  it.each(['meeting.transcribed', 'meeting.example_new'])(
    'starts nothing for %s when no event is selected',
    async (event) => {
      const body = { event, timestamp: 1700000000000, meeting_id: 't-1' };
      const { context } = webhookHarness({ body, events: [] });

      const result = await runWebhook(context);

      expect(result).toEqual({ webhookResponse: 'Event ignored' });
      expect(result.workflowData).toBeUndefined();
    },
  );

  it.each([
    ['an array', []],
    ['null', null],
    ['a missing meeting_id', { event: 'meeting.transcribed', timestamp: 1700000000000 }],
    ['a missing event', { meeting_id: 't-1', timestamp: 1700000000000 }],
    ['a non-string event', { event: 42, timestamp: 1700000000000, meeting_id: 't-1' }],
    ['a non-string meeting_id', { event: 'meeting.transcribed', meeting_id: 42 }],
  ])('ignores a body that is %s', async (_name, body) => {
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
    expect(result.workflowData).toBeUndefined();
  });

  it('maps an old V1 body to meeting.transcribed', async () => {
    const body = {
      meetingId: 't-9',
      eventType: 'Transcription completed',
      clientReferenceId: 'ref-1',
    };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [
        [
          {
            json: {
              event: 'meeting.transcribed',
              meeting_id: 't-9',
              client_reference_id: 'ref-1',
            },
          },
        ],
      ],
    });
  });

  it('maps an old V1 body without a client reference id', async () => {
    const body = { meetingId: 't-10', eventType: 'Transcription completed' };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [[{ json: { event: 'meeting.transcribed', meeting_id: 't-10' } }]],
    });
  });

  it('ignores an old V1 body when meeting.transcribed is not selected', async () => {
    const body = { meetingId: 't-11', eventType: 'Transcription completed' };
    const { context } = webhookHarness({ body, events: ['meeting.summarized'] });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
  });

  it('maps an old V1 summarized body to meeting.summarized', async () => {
    const body = {
      meetingId: 'v1s',
      eventType: 'meeting.summarized',
      clientReferenceId: 'ref-3',
    };
    const { context } = webhookHarness({ body, events: ['meeting.summarized'] });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [
        [
          {
            json: {
              event: 'meeting.summarized',
              meeting_id: 'v1s',
              client_reference_id: 'ref-3',
            },
          },
        ],
      ],
    });
  });

  it('maps an old V1 bot-joined body to meeting.bot_joined', async () => {
    const body = { meetingId: 'v1b', eventType: 'meeting.bot_joined' };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [[{ json: { event: 'meeting.bot_joined', meeting_id: 'v1b' } }]],
    });
  });

  it('maps an old V1 body that already carries meeting.transcribed', async () => {
    const body = { meetingId: 'v1t', eventType: 'meeting.transcribed' };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [[{ json: { event: 'meeting.transcribed', meeting_id: 'v1t' } }]],
    });
  });

  it('ignores an old V1 summarized body when only meeting.transcribed is selected', async () => {
    const body = { meetingId: 'v1s', eventType: 'meeting.summarized' };
    const { context } = webhookHarness({ body, events: ['meeting.transcribed'] });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
    expect(result.workflowData).toBeUndefined();
  });

  it('ignores an old V1 body with an unknown eventType when only named events are selected', async () => {
    const body = { meetingId: 'v1x', eventType: 'Some other event' };
    const { context } = webhookHarness({ body, events: ALL_EVENTS });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
    expect(result.workflowData).toBeUndefined();
  });

  it('passes an old V1 body with an unknown eventType when All Events is selected', async () => {
    const body = { meetingId: 'v1x', eventType: 'Some other event' };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({
      workflowData: [[{ json: { event: 'Some other event', meeting_id: 'v1x' } }]],
    });
  });

  it('outputs the test event while listening in manual mode', async () => {
    const body = { event: 'test', timestamp: 1700000000000, meeting_id: 'test_00000000' };
    const { context } = webhookHarness({ body, mode: 'manual' });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
  });

  it('answers 200 and starts nothing for the test event in production', async () => {
    const body = { event: 'test', timestamp: 1700000000000, meeting_id: 'test_00000000' };
    const { context } = webhookHarness({ body, mode: 'webhook' });

    const result = await runWebhook(context);

    expect(result).toEqual({ webhookResponse: 'Event ignored' });
    expect(result.workflowData).toBeUndefined();
  });

  it('passes extra fields and reprocessed_at through', async () => {
    const body: IDataObject = {
      event: 'meeting.summarized',
      timestamp: 1700000000100,
      meeting_id: 't-7',
      reprocessed_at: 1700000000050,
      client_reference_id: 'ref-2',
      extra: { nested: [1, 'two'], flag: true },
    };
    const { context } = webhookHarness({ body });

    const result = await runWebhook(context);

    expect(result).toEqual({ workflowData: [[{ json: body }]] });
  });
});

function hookHarness(options: { verifySignature?: boolean; credential?: Record<string, unknown> }) {
  const parameters: Record<string, unknown> = {
    verifySignature: options.verifySignature ?? true,
  };
  const getCredentials = vi.fn(async (type: string) => {
    expect(type).toBe('firefliesApi');
    return options.credential ?? {};
  });
  const context = {
    getNode: () => node,
    getNodeParameter: (name: string, fallback?: unknown) =>
      name in parameters ? parameters[name] : fallback,
    getCredentials,
  } as unknown as IHookFunctions;
  return { context, getCredentials };
}

const webhookMethods = new FirefliesTrigger().webhookMethods.default;

describe('Fireflies Trigger webhook methods', () => {
  it('checkExists returns false so the webhook is recreated on activation', async () => {
    const { context } = hookHarness({});

    await expect(webhookMethods.checkExists.call(context)).resolves.toBe(false);
  });

  it('delete returns true', async () => {
    const { context } = hookHarness({});

    await expect(webhookMethods.delete.call(context)).resolves.toBe(true);
  });

  it('create returns true when verification is on and a signing secret is set', async () => {
    const { context, getCredentials } = hookHarness({
      credential: { apiKey: 'key', webhookSigningSecret: SECRET },
    });

    await expect(webhookMethods.create.call(context)).resolves.toBe(true);
    expect(getCredentials).toHaveBeenCalledWith('firefliesApi');
  });

  it('create returns true when verification is off without a signing secret', async () => {
    const { context, getCredentials } = hookHarness({
      verifySignature: false,
      credential: { apiKey: 'key' },
    });

    await expect(webhookMethods.create.call(context)).resolves.toBe(true);
    expect(getCredentials).not.toHaveBeenCalled();
  });

  it.each([
    ['no secret field', { apiKey: 'key' }],
    ['an empty secret', { apiKey: 'key', webhookSigningSecret: '' }],
  ])('create throws a clear error with verification on and %s', async (_name, credential) => {
    const { context } = hookHarness({ credential });

    const pending = webhookMethods.create.call(context);

    await expect(pending).rejects.toBeInstanceOf(NodeOperationError);
    await expect(pending).rejects.toMatchObject({
      message: expect.stringContaining('Webhook Signing Secret'),
      description: expect.stringContaining('Verify Signature'),
    });
  });
});

describe('Fireflies API credential webhook fields', () => {
  it('keeps the API key and adds an optional password Webhook Signing Secret', () => {
    const credential = new FirefliesApi();
    const apiKey = credential.properties.find((property) => property.name === 'apiKey');
    const signingSecret = credential.properties.find(
      (property) => property.name === 'webhookSigningSecret',
    );

    expect(apiKey).toMatchObject({
      displayName: 'API Key',
      type: 'string',
      typeOptions: { password: true },
      required: true,
      default: '',
    });
    expect(signingSecret).toMatchObject({
      displayName: 'Webhook Signing Secret',
      type: 'string',
      typeOptions: { password: true },
      default: '',
    });
    expect(signingSecret?.required).toBeUndefined();
  });
});
