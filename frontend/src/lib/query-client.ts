import { QueryClient } from '@tanstack/react-query'

import { SECOND_MS } from './time'

/** One cache for the page. A name switch clears it so likes and counts cannot leak across. */
export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30 * SECOND_MS, retry: 1 } },
})
