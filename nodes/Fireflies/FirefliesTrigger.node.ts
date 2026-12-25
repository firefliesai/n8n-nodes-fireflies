import {
  NodeOperationError,
  type IDataObject,
  type IHookFunctions,
  type NodeConnectionType,
  type INodeType,
  type INodeTypeDescription,
  type IWebhookFunctions,
  type IWebhookResponseData,
} from 'n8n-workflow';

import { verifyWebhookSignature } from './helpers/webhookSignature';

interface FirefliesEventOption {
  name: string;
  value: string;
  description: string;
}

const ALL_EVENTS = '*';

const EVENT_OPTIONS: FirefliesEventOption[] = [
  {
    name: 'All Events',
    value: ALL_EVENTS,
    description: 'Every event selected on the Fireflies webhook page, including new ones',
  },
  {
    name: 'Bot Joined',
    value: 'meeting.bot_joined',
    description: 'When the Fireflies bot joins a meeting',
  },
  {
    name: 'Meeting Summarized',
    value: 'meeting.summarized',
    description: 'When a meeting summary is ready',
  },
  {
    name: 'Meeting Transcribed',
    value: 'meeting.transcribed',
    description: 'When a meeting transcript is ready',
  },
];
const IGNORED_EVENT_RESPONSE = 'Event ignored';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface LegacyBody {
  meetingId: string;
  eventType: string;
  clientReferenceId?: unknown;
}

function isLegacyBody(value: unknown): value is LegacyBody {
  return (
    isRecord(value) && typeof value.meetingId === 'string' && typeof value.eventType === 'string'
  );
}

function getRawBody(req: ReturnType<IWebhookFunctions['getRequestObject']>): Buffer | undefined {
  const { rawBody } = req as unknown as { rawBody?: unknown };
  if (Buffer.isBuffer(rawBody)) return rawBody.length > 0 ? rawBody : undefined;
  if (typeof rawBody === 'string' && rawBody.length > 0) return Buffer.from(rawBody, 'utf8');
  return undefined;
}

interface FirefliesCredentials {
  webhookSigningSecret?: unknown;
}

function getSecret(credential: FirefliesCredentials | undefined): string {
  const { webhookSigningSecret } = credential ?? {};
  return typeof webhookSigningSecret === 'string' ? webhookSigningSecret : '';
}

export class FirefliesTrigger implements INodeType {
  description: INodeTypeDescription = {
    displayName: 'Fireflies Trigger',
    name: 'firefliesTrigger',
    group: ['trigger'],
    icon: 'file:fireflies.svg',
    version: 1,
    subtitle:
      '={{$parameter["events"].includes("*") ? "all events" : $parameter["events"].join(", ")}}',
    description: 'Starts a workflow when Fireflies sends a Webhook V2 event',
    defaults: {
      name: 'Fireflies Trigger',
    },
    inputs: [],
    outputs: ['main'] as NodeConnectionType[],
    webhooks: [
      {
        name: 'default',
        httpMethod: 'POST',
        responseMode: 'onReceived',
        path: 'webhook',
      },
    ],
    credentials: [
      {
        name: 'firefliesApi',
        required: true,
        displayOptions: {
          show: {
            verifySignature: [true],
          },
        },
      },
    ],
    properties: [
      {
        displayName:
          'Activate this workflow, copy the Production URL and paste it on the <a href="https://app.fireflies.ai/integrations/api/webhook" target="_blank">Fireflies webhook page</a>. Choose the events you want there; All Events passes every one of them.',
        name: 'notice',
        type: 'notice',
        default: '',
      },
      {
        displayName: 'Events',
        name: 'events',
        type: 'multiOptions',
        required: true,
        default: [ALL_EVENTS],
        description:
          'The Fireflies events that start the workflow; All Events passes every event selected on the Fireflies webhook page',
        options: EVENT_OPTIONS,
      },
      {
        displayName: 'Verify Signature',
        name: 'verifySignature',
        type: 'boolean',
        default: true,
        description:
          "Whether to verify the X-Hub-Signature header with the credential's Webhook Signing Secret",
      },
    ],
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        return false;
      },
      async create(this: IHookFunctions): Promise<boolean> {
        const verifySignature = this.getNodeParameter('verifySignature', true) as boolean;
        if (verifySignature) {
          const credential = await this.getCredentials<FirefliesCredentials>('firefliesApi');
          if (!getSecret(credential)) {
            throw new NodeOperationError(
              this.getNode(),
              'Webhook Signing Secret is missing from the Fireflies API credential',
              {
                description:
                  'Add the Webhook Signing Secret to the credential, or turn Verify Signature off.',
              },
            );
          }
        }
        return true;
      },
      async delete(this: IHookFunctions): Promise<boolean> {
        return true;
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const verifySignature = this.getNodeParameter('verifySignature', true) as boolean;
    if (verifySignature) {
      const credential = await this.getCredentials<FirefliesCredentials>('firefliesApi');
      const req = this.getRequestObject();
      const rawBody = getRawBody(req);
      const signature = req.header('x-hub-signature');
      if (!rawBody || !verifyWebhookSignature(getSecret(credential), rawBody, signature)) {
        const res = this.getResponseObject();
        res.status(401).send('Unauthorized').end();
        return { noWebhookResponse: true };
      }
    }

    const body: unknown = this.getBodyData();
    let payload: unknown = body;

    if (isLegacyBody(body)) {
      const mapped: Record<string, unknown> = {
        event:
          body.eventType === 'Transcription completed' ? 'meeting.transcribed' : body.eventType,
        meeting_id: body.meetingId,
      };
      if (typeof body.clientReferenceId === 'string') {
        mapped.client_reference_id = body.clientReferenceId;
      }
      payload = mapped;
    } else if (isRecord(body) && body.event === 'test') {
      if (this.getMode() === 'manual') {
        return { workflowData: [[{ json: body as IDataObject }]] };
      }
      return { webhookResponse: IGNORED_EVENT_RESPONSE };
    }

    if (
      !isRecord(payload) ||
      typeof payload.event !== 'string' ||
      typeof payload.meeting_id !== 'string'
    ) {
      return { webhookResponse: IGNORED_EVENT_RESPONSE };
    }

    const events = this.getNodeParameter('events', []) as string[];
    if (!events.includes(ALL_EVENTS) && !events.includes(payload.event)) {
      return { webhookResponse: IGNORED_EVENT_RESPONSE };
    }

    return { workflowData: [[{ json: payload as IDataObject }]] };
  }
}
