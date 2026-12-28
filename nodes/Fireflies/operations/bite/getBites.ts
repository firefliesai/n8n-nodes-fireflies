import { IExecuteFunctions, INodeExecutionData, NodeOperationError } from 'n8n-workflow';
import { callGraphQLApi } from '../../transport';
import { getBitesQuery, handleOperationError } from '../../helpers';
import { fetchOffsetPages } from '../offsetPagination';

export async function getBites(
  ef: IExecuteFunctions,
  index: number,
): Promise<INodeExecutionData[]> {
  try {
    const returnAll = ef.getNodeParameter('returnAll', index, false) as boolean;
    const filterBy = ef.getNodeParameter('filterBy', index) as string;
    const limit = ef.getNodeParameter('limit', index, 10) as number;
    const skip = ef.getNodeParameter('skip', index, 0) as number;

    let bites: Array<Record<string, any>>;
    let truncated = false;
    if (filterBy === 'transcript') {
      const transcriptId = ef.getNodeParameter('transcriptId', index) as string;
      const start = Number(skip);
      const count = Number(limit);
      if (!returnAll) {
        if (!Number.isFinite(count)) {
          throw new NodeOperationError(
            ef.getNode(),
            `Limit must be a number, received "${String(limit)}"`,
            { itemIndex: index },
          );
        }
        if (!Number.isFinite(start)) {
          throw new NodeOperationError(
            ef.getNode(),
            `Skip must be a number, received "${String(skip)}"`,
            { itemIndex: index },
          );
        }
      }
      const response = await callGraphQLApi.call(ef, getBitesQuery, { transcriptId });
      bites = (response.bites ?? []) as Array<Record<string, any>>;
      if (!returnAll) {
        bites = bites.slice(start, start + count);
      }
    } else {
      const variables: Record<string, any> = {};
      if (filterBy === 'mine') {
        variables.mine = true;
      } else if (filterBy === 'myTeam') {
        variables.myTeam = true;
      }
      const page = await fetchOffsetPages<Record<string, any>>(ef, {
        query: getBitesQuery,
        variables,
        readItems: (data) => data.bites,
        returnAll,
        limit,
        skip,
        endRule: filterBy === 'myTeam' ? 'threeEmptyPages' : 'shortPage',
      });
      bites = page.items;
      truncated = Boolean(page.truncated);
    }

    return bites.map((bite) => ({
      json: {
        success: true,
        data: bite,
        ...(truncated && { page: { truncated: true } }),
      },
    }));
  } catch (error) {
    const errorResponse = handleOperationError(
      ef.getNode(),
      error,
      ef.continueOnFail(),
      'getBites',
    );
    return [{ json: errorResponse }];
  }
}
