import { IExecuteFunctions, JsonValue } from 'n8n-workflow';
import { callGraphQLApi, FirefliesRateLimitError } from '../transport';
import { PAGE_SIZE } from './cursorPagination';

/** Largest `skip` the offset-paginated queries accept; 101 pages of 50 at the most. */
export const MAX_SKIP = 5000;
const MAX_PAGES = MAX_SKIP / PAGE_SIZE + 1;

export interface OffsetPage<T> {
  items: T[];
  /** The list stopped at the maximum offset while more results could follow. */
  truncated?: boolean;
}

export type OffsetEndRule = 'shortPage' | 'threeEmptyPages';

export interface OffsetPageRequest<T> {
  query: string;
  variables: Record<string, unknown>;
  readItems: (data: any) => T[] | null | undefined;
  /** A list ends at a short page, or after three empty pages in a row. */
  endRule: OffsetEndRule;
}

/**
 * Fetch every page of an offset-paginated query (`limit` 50, `skip` 0 to 5000)
 * for Return All. Repeated ids are kept once; items without an id are kept.
 *
 * A rate limit on a later page does not discard the pages already fetched:
 * they ride on the error as partial progress (`completed`), with the skip of
 * the refused page (`rejected`) to resume from.
 */
export async function fetchOffsetPages<T>(
  ef: IExecuteFunctions,
  { query, variables, readItems, endRule }: OffsetPageRequest<T>,
): Promise<OffsetPage<T>> {
  const items: T[] = [];
  const seen = new Set<unknown>();
  let emptyPages = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const skip = page * PAGE_SIZE;
    let data: unknown;
    try {
      data = await callGraphQLApi.call(ef, query, { ...variables, limit: PAGE_SIZE, skip });
    } catch (error) {
      throw withPageProgress(error, items, { page, skip });
    }
    const raw = readItems(data) ?? [];
    emptyPages = raw.length > 0 ? 0 : emptyPages + 1;
    for (const item of raw) {
      const id = (item as { id?: unknown } | null)?.id;
      if (id != null) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      items.push(item);
    }
    const exhausted = endRule === 'shortPage' ? raw.length < PAGE_SIZE : emptyPages >= 3;
    if (exhausted) return { items };
  }
  return { items, truncated: true };
}

/** Attach the pages already fetched to a rate-limit error, or return the error unchanged. */
function withPageProgress(
  error: unknown,
  items: unknown[],
  { page, skip }: { page: number; skip: number },
): unknown {
  if (error instanceof FirefliesRateLimitError && page > 0) {
    const pages = `${page} ${page === 1 ? 'page' : 'pages'}`;
    return error.withPartialProgress({
      completed: items as unknown as JsonValue[],
      rejected: [skip],
      pending: [],
      summary:
        `Before the limit was reached, ${items.length} records were fetched over ${pages}; ` +
        `the run stopped early. Turn Return All off and set Skip to ${skip} to continue.`,
    });
  }
  return error;
}
