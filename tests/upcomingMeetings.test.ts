import type { INode, IExecuteFunctions, INodePropertyOptions } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { resourceOperationsFunctions } from '../nodes/Fireflies/operations';
import { firefliesNodeProperties } from '../nodes/Fireflies/resources';

const node: INode = {
  id: 'node-1',
  name: 'Fireflies',
  type: '@firefliesai/n8n-nodes-fireflies.fireflies',
  typeVersion: 1,
  position: [0, 0],
  parameters: {},
};

const ok = (data: unknown) => ({ statusCode: 200, headers: {}, body: { data } });

function harness(responses: Array<unknown>) {
  const requests: Array<{ query: string; variables?: Record<string, any> }> = [];
  const httpRequestWithAuthentication = vi.fn(async (_cred: string, options: any) => {
    requests.push(options.body);
    if (!responses.length) throw new Error('no more responses scripted');
    return responses.shift();
  });
  const ef = {
    getNode: () => node,
    getNodeParameter: (_name: string, _index: number, fallback?: unknown) => fallback,
    continueOnFail: () => false,
    helpers: { httpRequestWithAuthentication },
  } as unknown as IExecuteFunctions;
  return { ef, requests };
}

const run = (ef: IExecuteFunctions) =>
  resourceOperationsFunctions.meeting.getUpcomingMeetings(ef, 0);

const meeting = (id: string, calendarType: string, optionalFlag: boolean) => ({
  id,
  ical_uid: `${id}-uid@example.com`,
  calendar_type: calendarType,
  title: 'Weekly sync',
  start_time: '2026-12-29T10:00:00.000Z',
  end_time: '2026-12-29T11:00:00.000Z',
  meeting_link: 'https://meet.example.com/abc-defg-hij',
  organizer_email: 'owner@example.com',
  attendees: [
    {
      email: 'owner@example.com',
      response_status: 'accepted',
      organizer: true,
      optional: optionalFlag,
    },
    {
      email: 'guest@example.com',
      response_status: 'needs_action',
      organizer: false,
      optional: false,
    },
  ],
});

const calendarNotConnected = {
  statusCode: 200,
  headers: {},
  body: {
    errors: [
      {
        message: 'Calendar not connected',
        extensions: { code: 'bad_request', status: 400, correlationId: 'corr-1' },
      },
    ],
  },
};

describe('getUpcomingMeetings', () => {
  it('appears under Meeting, keeping Get Active Meetings as the default', () => {
    const operations = firefliesNodeProperties.find(
      (property) =>
        property.name === 'operation' &&
        property.displayOptions?.show?.resource?.includes('meeting'),
    );
    const options = operations?.options as INodePropertyOptions[] | undefined;

    expect(options?.find((option) => option.value === 'getUpcomingMeetings')).toEqual({
      name: 'Get Upcoming Meetings',
      action: 'Get upcoming meetings',
      description:
        "Get the API key owner's upcoming calendar meetings. Each ID is a calendar event ID, not a Fireflies ID.",
      value: 'getUpcomingMeetings',
    });
    expect(operations?.default).toBe('getActiveMeetings');
  });

  it('queries upcoming_meetings once and returns every meeting unchanged', async () => {
    const meetings = [
      meeting('evt-1@google.com', 'Google', false),
      meeting('evt-2@outlook.com', 'Outlook', true),
    ];
    const { ef, requests } = harness([ok({ upcoming_meetings: meetings })]);

    const output = await run(ef);

    expect(requests).toHaveLength(1);
    expect(requests[0].variables).toBeUndefined();
    for (const field of [
      'id',
      'ical_uid',
      'calendar_type',
      'title',
      'start_time',
      'end_time',
      'meeting_link',
      'organizer_email',
      'attendees',
      'email',
      'response_status',
      'organizer',
      'optional',
    ]) {
      expect(requests[0].query).toMatch(new RegExp(`\\b${field}\\b`));
    }
    expect(requests[0].query).toContain('upcoming_meetings');
    expect(output).toEqual([
      { json: { success: true, data: meetings[0] } },
      { json: { success: true, data: meetings[1] } },
    ]);
  });

  it.each([
    ['empty', []],
    ['null', null],
  ])('returns no items when the API returns an %s list', async (_kind, list) => {
    const { ef } = harness([ok({ upcoming_meetings: list })]);

    const output = await run(ef);

    expect(output).toEqual([]);
  });

  it('surfaces Calendar not connected as the error message', async () => {
    const { ef } = harness([calendarNotConnected]);

    await expect(run(ef)).rejects.toMatchObject({
      message: 'Calendar not connected',
    });
  });

  it('returns Calendar not connected as an error item with Continue On Fail', async () => {
    const { ef } = harness([calendarNotConnected]);
    (ef as any).continueOnFail = () => true;

    const output = await run(ef);

    expect(output).toEqual([
      {
        json: {
          success: false,
          error: {
            message: 'Calendar not connected',
            type: 'GraphQL Error',
            errors: [
              {
                message: 'Calendar not connected',
                code: 'bad_request',
                correlationId: 'corr-1',
              },
            ],
            timestamp: expect.any(String),
          },
        },
      },
    ]);
  });
});
