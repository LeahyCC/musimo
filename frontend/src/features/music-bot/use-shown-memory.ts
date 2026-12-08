// What the server remembers of the results already shown: reading it, adding to it, forgetting it.
import { useMutation, useQuery } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'

import { MEMORY_KEY } from './bot-chat-state'
import { forgetMemory, presentResult, readMemory } from './proposals'
import type { ProposalReply } from './proposals'

export function useShownMemory(client: QueryClient) {
  const memory = useQuery({
    queryKey: MEMORY_KEY,
    queryFn: ({ signal }) => readMemory(signal),
    // Another device may present or forget; a refetch on focus is enough to notice.
    retry: false,
  })
  const forgetting = useMutation({
    mutationFn: forgetMemory,
    onSuccess: (data) => client.setQueryData(MEMORY_KEY, data),
  })

  /** Tells the server this library result is on screen, so asking again finds other songs. Called
   *  only once the card is shown: a request that was cancelled or superseded never gets here. The
   *  server records a revision once, so a repeat is harmless, and a failure only means these songs
   *  are not remembered. */
  function presented(made: ProposalReply) {
    presentResult(
      made.proposal.id,
      made.proposal.revision,
      made.proposal.snapshot.shown?.memory_revision ?? null,
    )
      .then((data) => client.setQueryData(MEMORY_KEY, data))
      .catch(() => void client.invalidateQueries({ queryKey: MEMORY_KEY }))
  }

  return {
    presented,
    memory: memory.data,
    forget: () => forgetting.mutate(),
    forgetting: forgetting.isPending,
    forgetFailed: forgetting.isError,
  }
}
