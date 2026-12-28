import { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { callGraphQLApi } from '../../transport';
import { getTranscriptsListQuery, handleOperationError } from '../../helpers';
import { fetchOffsetPages } from '../offsetPagination';

export async function getTranscriptsList(
  ef: IExecuteFunctions,
  index: number,
): Promise<INodeExecutionData[]> {
  try {
    const returnAll = ef.getNodeParameter('returnAll', index, false) as boolean;

    const filters = ef.getNodeParameter('filters', index, {}) as {
      title?: string;
      date?: number;
      fromDate?: string;
      toDate?: string;
      hostEmail?: string;
      organizerEmail?: string;
      participantEmail?: string;
      userId?: string;
      mine?: boolean;
      keyword?: string;
      scope?: string;
      organizers?: string;
      participants?: string;
      channelId?: string;
    };

    const variables: Record<string, any> = {};

    if (!returnAll) {
      variables.limit = ef.getNodeParameter('limit', index, 50);
      variables.skip = ef.getNodeParameter('skip', index, 0);
    }

    if (filters.title) variables.title = filters.title;
    if (filters.date !== undefined) variables.date = filters.date;
    if (filters.fromDate) variables.fromDate = filters.fromDate;
    if (filters.toDate) variables.toDate = filters.toDate;
    if (filters.hostEmail) variables.hostEmail = filters.hostEmail;
    if (filters.organizerEmail) variables.organizerEmail = filters.organizerEmail;
    if (filters.participantEmail) variables.participantEmail = filters.participantEmail;
    if (filters.userId) variables.userId = filters.userId;
    if (filters.mine !== undefined) variables.mine = filters.mine;
    if (filters.keyword) variables.keyword = filters.keyword;
    if (filters.scope) variables.scope = filters.scope;
    if (filters.organizers) {
      const organizers = filters.organizers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (organizers.length > 0) variables.organizers = organizers;
    }
    if (filters.participants) {
      const participants = filters.participants
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (participants.length > 0) variables.participants = participants;
    }
    if (filters.channelId) variables.channelId = filters.channelId;

    let transcripts: any[];
    let truncated = false;
    if (returnAll) {
      const page = await fetchOffsetPages(ef, {
        query: getTranscriptsListQuery,
        variables,
        readItems: (data) => data.transcripts,
        endRule: 'shortPage',
      });
      transcripts = page.items;
      truncated = Boolean(page.truncated);
    } else {
      const response = await callGraphQLApi.call(ef, getTranscriptsListQuery, variables);
      transcripts = response.transcripts ?? [];
    }

    return transcripts.map((transcript: any) => ({
      json: {
        success: true,
        data: transcript,
        ...(truncated && { page: { truncated: true } }),
      },
    }));
  } catch (error) {
    const errorResponse = handleOperationError(
      ef.getNode(),
      error,
      ef.continueOnFail(),
      'getTranscriptsList',
    );

    return [{ json: errorResponse }];
  }
}
