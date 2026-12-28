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

    let bites: Array<Record<string, any>>;
    let truncated = false;
    if (filterBy === 'transcript') {
      const transcriptId = ef.getNodeParameter('transcriptId', index) as string;
      let start = 0;
      let count = 0;
      if (!returnAll) {
        count = wholeNumber(ef, index, {
          field: 'Limit',
          raw: ef.getNodeParameter('limit', index, 10),
          minimum: 1,
        });
        start = wholeNumber(ef, index, {
          field: 'Skip',
          raw: ef.getNodeParameter('skip', index, 0),
          minimum: 0,
        });
      }
      const response = await callGraphQLApi.call(ef, getBitesQuery, { transcriptId });
      bites = (response.bites ?? []) as Array<Record<string, any>>;
      if (!returnAll) {
        bites = bites.slice(start, start + count);
      }
    } else {
      const variables: Record<string, any> = {};
      if (!returnAll) {
        variables.limit = ef.getNodeParameter('limit', index, 10);
        variables.skip = ef.getNodeParameter('skip', index, 0);
      }
      if (filterBy === 'mine') {
        variables.mine = true;
      } else if (filterBy === 'myTeam') {
        variables.myTeam = true;
      }
      if (returnAll) {
        const page = await fetchOffsetPages<Record<string, any>>(ef, {
          query: getBitesQuery,
          variables,
          readItems: (data) => data.bites,
          endRule: filterBy === 'myTeam' ? 'threeEmptyPages' : 'shortPage',
        });
        bites = page.items;
        truncated = Boolean(page.truncated);
      } else {
        const response = await callGraphQLApi.call(ef, getBitesQuery, variables);
        bites = (response.bites ?? []) as Array<Record<string, any>>;
      }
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

function wholeNumber(
  ef: IExecuteFunctions,
  index: number,
  { field, raw, minimum }: { field: 'Limit' | 'Skip'; raw: unknown; minimum: number },
): number {
  const text = typeof raw === 'string' ? raw.trim() : raw;
  const value = text === null || text === undefined || text === '' ? Number.NaN : Number(text);
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new NodeOperationError(
      ef.getNode(),
      `${field} must be a whole number of ${minimum} or more, received "${String(raw)}"`,
      { itemIndex: index },
    );
  }
  return value;
}
