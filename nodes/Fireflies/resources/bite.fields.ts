import { INodeProperties } from 'n8n-workflow';

export const biteFields: INodeProperties[] = [
  {
    displayName: 'Bite ID',
    name: 'biteId',
    type: 'string',
    required: true,
    default: '',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBite'],
      },
    },
    description: 'ID of the bite to retrieve',
  },
  {
    displayName: 'Transcript ID',
    name: 'transcriptId',
    type: 'string',
    required: true,
    default: '',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['createBite'],
      },
    },
    description: 'ID of the transcript to create a bite from',
  },
  {
    displayName: 'Start Time',
    name: 'startTime',
    type: 'number',
    typeOptions: {
      minValue: 0,
    },
    required: true,
    default: 0,
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['createBite'],
      },
    },
    description: 'Start time in seconds',
  },
  {
    displayName: 'End Time',
    name: 'endTime',
    type: 'number',
    typeOptions: {
      minValue: 0,
    },
    required: true,
    default: 0,
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['createBite'],
      },
    },
    description: 'End time in seconds',
  },
  {
    displayName: 'Filter By',
    name: 'filterBy',
    type: 'options',
    required: true,
    default: 'mine',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBites'],
      },
    },
    options: [
      {
        name: 'Mine',
        value: 'mine',
        description: 'Return only bites created by you',
      },
      {
        name: 'My Team',
        value: 'myTeam',
        description:
          'Return bites from your team. My Team lists can end early if many bites in a row are not available to you.',
      },
      {
        name: 'Transcript',
        value: 'transcript',
        description: 'Return bites from a specific transcript',
      },
    ],
    description: 'How to filter the bites list',
  },
  {
    displayName: 'Transcript ID',
    name: 'transcriptId',
    type: 'string',
    required: true,
    default: '',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBites'],
        filterBy: ['transcript'],
      },
    },
    description: 'ID of the transcript to filter bites by',
  },
  {
    displayName: 'Return All',
    name: 'returnAll',
    type: 'boolean',
    default: false,
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBites'],
      },
    },
    description: 'Whether to return all results or only up to a given limit',
    hint: "Returns up to 5,050 results, the API's maximum.",
  },
  {
    displayName: 'Limit',
    name: 'limit',
    type: 'number',
    typeOptions: {
      minValue: 1,
    },
    // eslint-disable-next-line n8n-nodes-base/node-param-default-wrong-for-limit
    default: 10,
    description: 'Max number of results to return',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBites'],
        returnAll: [false],
      },
    },
  },
  {
    displayName: 'Skip',
    name: 'skip',
    type: 'number',
    typeOptions: {
      minValue: 0,
    },
    default: 0,
    description: 'Number of results to skip for pagination',
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['getBites'],
        returnAll: [false],
      },
    },
  },
  {
    displayName: 'Additional Fields',
    name: 'additionalFields',
    type: 'collection',
    placeholder: 'Add Field',
    default: {},
    displayOptions: {
      show: {
        resource: ['bite'],
        operation: ['createBite'],
      },
    },
    options: [
      {
        displayName: 'Media Type',
        name: 'mediaType',
        type: 'options',
        options: [
          { name: 'Audio', value: 'audio' },
          { name: 'Video', value: 'video' },
        ],
        default: 'video',
        description: 'Whether the bite is an audio or a video clip',
      },
      {
        displayName: 'Name',
        name: 'name',
        type: 'string',
        default: '',
        description: 'Name for the bite',
      },
      {
        displayName: 'Privacies',
        name: 'privacies',
        type: 'string',
        default: '',
        description: 'Comma-separated privacy values: public, team, participants',
      },
      {
        displayName: 'Summary',
        name: 'summary',
        type: 'string',
        default: '',
        description: 'Summary text for the bite',
      },
    ],
  },
];
