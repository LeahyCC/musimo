// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SECOND_MS } from '../../lib/time'
import { useFreshAlbums, useLibraryCounts, useLibraryState, usePlaylists } from './use-home-data'

// Long enough for hundreds of round trips if Home ever starts chasing its own refetches again.
const SETTLE_MS = 400
// The first load plus one more: the refetch the dashboard's hooks make when they mount, or the
// one retry a query is allowed.
const MOST_REQUESTS_PER_PATH = 2

/** The dashboard's own hooks: the same queries Home's state reads, mounted one level down. */
function Dashboard() {
  useFreshAlbums()
  useLibraryCounts()
  usePlaylists()
  return <p>dashboard</p>
}

/** Home's shape: the dashboard is only mounted once the library state is known. */
function Home() {
  const library = useLibraryState()
  if (library === 'loading') return <p>loading</p>
  if (library === 'empty') return <p>welcome</p>
  return <Dashboard />
}

const refused = () =>
  new Response(JSON.stringify({ detail: 'Choose who is listening' }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  })

function serve(answer: (path: string) => Response) {
  const asked = new Map<string, number>()
  vi.stubGlobal('fetch', (url: string) => {
    const path = new URL(url, 'http://musimo.test').pathname
    asked.set(path, (asked.get(path) ?? 0) + 1)
    return Promise.resolve(answer(path))
  })

  return asked
}

async function settle() {
  // The app's own defaults (lib/query-client.ts), with no wait before the one retry.
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: 30 * SECOND_MS, retry: 1, retryDelay: 0 } },
  })
  render(
    <QueryClientProvider client={client}>
      <Home />
    </QueryClientProvider>,
  )
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Home when its requests fail', () => {
  it('asks a few times and stops when no listener is chosen', async () => {
    const asked = serve((path) =>
      path === '/api/player/capabilities'
        ? new Response(
            JSON.stringify({ configured: true, available: true, version: '1', detail: '' }),
            { headers: { 'content-type': 'application/json' } },
          )
        : refused(),
    )
    await settle()
    expect(screen.getByText('dashboard')).toBeTruthy()
    for (const count of asked.values()) expect(count).toBeLessThanOrEqual(MOST_REQUESTS_PER_PATH)
  })

  it('asks a few times and stops when the server answers nothing useful', async () => {
    const asked = serve(() => new Response('{}', { status: 500 }))
    await settle()
    expect(screen.getByText('dashboard')).toBeTruthy()
    for (const count of asked.values()) expect(count).toBeLessThanOrEqual(MOST_REQUESTS_PER_PATH)
  })
})
