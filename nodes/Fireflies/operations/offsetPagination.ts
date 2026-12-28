import { IExecuteFunctions, JsonValue, NodeOperationError } from 'n8n-workflow';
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
  /** Fetch every page (`returnAll`), or pages until `limit` results are collected. */
  returnAll: boolean;
  limit?: number | string;
  skip: number | string;
  /** A list ends at a short page, or after three empty pages in a row. */
  endRule: OffsetEndRule;
}

/**
 * Fetch an offset-paginated query (`limit` and `skip`): every page when
 * `returnAll`, otherwise as many pages as it takes to collect `limit` results.
 * A Limit of PAGE_SIZE or less is the single request the node sent before.
 *
 * A rate limit on a later page does not discard the pages already fetched:
 * they ride on the error as partial progress (`completed`), with the skip of
 * the refused page (`rejected`) to resume from.
 */
export async function fetchOffsetPages<T>(
  ef: IExecuteFunctions,
  { query, variables, readItems, returnAll, limit, skip, endRule }: OffsetPageRequest<T>,
): Promise<OffsetPage<T>> {
  const requested = Number(limit ?? PAGE_SIZE);
  const singlePage = !returnAll && Number.isFinite(requested) && requested <= PAGE_SIZE;
  const skipNumber = Number(skip);
  if (!returnAll && !singlePage) {
    if (!Number.isFinite(requested)) {
      throw new NodeOperationError(
        ef.getNode(),
        `Limit must be a number, received "${String(limit)}"`,
      );
    }
    if (!Number.isFinite(skipNumber)) {
      throw new NodeOperationError(
        ef.getNode(),
        `Skip must be a number, received "${String(skip)}"`,
      );
    }
  }
  const items: T[] = [];
  const seen = new Set<unknown>();
  let currentSkip = returnAll ? 0 : skipNumber;
  let lastPageFull = false;
  let emptyPages = 0;
  let clampedToCap = false;
  const collected = () => (returnAll ? items : items.slice(0, requested));
  const truncated = () =>
    endRule === 'shortPage' ? lastPageFull : items.length > 0 && emptyPages < 3;

  for (let page = 0; page < MAX_PAGES; page++) {
    const pageSize = singlePage
      ? requested
      : endRule === 'shortPage' && !returnAll
        ? Math.min(PAGE_SIZE, Math.max(1, requested - items.length))
        : PAGE_SIZE;
    let data: unknown;
    try {
      data = await callGraphQLApi.call(ef, query, {
        ...variables,
        limit: singlePage ? (limit ?? PAGE_SIZE) : pageSize,
        skip: singlePage ? skip : currentSkip,
      });
    } catch (error) {
      throw withPageProgress(error, items, { page, skip: currentSkip });
    }
    const raw = readItems(data) ?? [];
    if (singlePage) return { items: raw };
    lastPageFull = raw.length === pageSize;
    emptyPages = raw.length > 0 ? 0 : emptyPages + 1;
    for (const item of raw) {
      const id = (item as { id?: unknown } | null)?.id;
      if (id != null) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      items.push(item);
    }
    if (clampedToCap) {
      return { items: collected(), truncated: truncated() };
    }
    const exhausted = endRule === 'shortPage' ? raw.length < pageSize : emptyPages >= 3;
    if ((!returnAll && items.length >= requested) || exhausted) {
      return { items: collected() };
    }
    const nextSkip = currentSkip + pageSize;
    if (nextSkip > MAX_SKIP) {
      const canClamp =
        !returnAll &&
        currentSkip < MAX_SKIP &&
        items.length < requested &&
        (endRule === 'shortPage' ? lastPageFull : emptyPages < 3);
      if (canClamp) {
        currentSkip = MAX_SKIP;
        clampedToCap = true;
        continue;
      }
      return { items: collected(), truncated: truncated() };
    }
    currentSkip = nextSkip;
  }
  return { items: collected(), truncated: truncated() };
}

/** Attach the pages already fetched to a rate-limit error, or return the error unchanged. */
function withPageProgress(
  error: unknown,
  items: unknown[],
  { page, skip }: { page: number; skip: number },
): unknown {
  if (error instanceof FirefliesRateLimitError && items.length > 0) {
    return error.withPartialProgress({
      completed: items as unknown as JsonValue[],
      rejected: [skip],
      pending: [],
      summary:
        `Before the limit was reached, ${items.length} records were fetched over ${page} pages; ` +
        `continue from skip ${skip} (set it as the Skip value).`,
    });
  }
  return error;
}
