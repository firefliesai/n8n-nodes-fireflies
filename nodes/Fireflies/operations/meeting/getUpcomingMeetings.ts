import { IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { callGraphQLApi } from '../../transport';
import { getUpcomingMeetingsQuery, handleOperationError } from '../../helpers';

export async function getUpcomingMeetings(
  ef: IExecuteFunctions,
  index: number,
): Promise<INodeExecutionData[]> {
  try {
    const response = await callGraphQLApi.call(ef, getUpcomingMeetingsQuery);

    return (response.upcoming_meetings ?? []).map((meeting: Record<string, any>) => ({
      json: {
        success: true,
        data: meeting,
      },
    }));
  } catch (error) {
    const errorResponse = handleOperationError(
      ef.getNode(),
      error,
      ef.continueOnFail(),
      'getUpcomingMeetings',
    );

    return [{ json: errorResponse }];
  }
}
