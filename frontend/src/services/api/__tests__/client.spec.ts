import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { stubFetch, withSignal } from '@/test/helpers'

import {
  ApiError,
  apiDelete,
  apiDeleteJson,
  apiDeleteWithResponse,
  apiErrorCode,
  apiGet,
  apiPatchJson,
  apiPost,
  apiPostJson,
  apiPut,
  apiPutJson,
  ERROR_CODE_UNKNOWN,
  REQUEST_TIMEOUT_MS,
  setUnauthenticatedHandler,
} from '../client'

afterEach(() => {
  vi.unstubAllGlobals()
  setUnauthenticatedHandler(null)
})

describe('apiGet', () => {
  it('returns the parsed body and prefixes the api path', async () => {
    stubFetch(() => Promise.resolve(Response.json({ status: 'ok' })))

    await expect(apiGet('/health')).resolves.toEqual({ status: 'ok' })
    expect(fetch).toHaveBeenCalledWith('/api/v1/health', withSignal())
  })

  it('maps the backend error code and status', async () => {
    stubFetch(() =>
      Promise.resolve(Response.json({ error: { code: 'DB_UNAVAILABLE' } }, { status: 503 })),
    )

    await expect(apiGet('/health')).rejects.toMatchObject({
      name: 'ApiError',
      code: 'DB_UNAVAILABLE',
      status: 503,
    })
  })

  it('uses UNKNOWN when an error response is not in the api format', async () => {
    stubFetch(() => Promise.resolve(new Response('<html>Bad Gateway</html>', { status: 502 })))

    await expect(apiGet('/health')).rejects.toMatchObject({ code: 'UNKNOWN', status: 502 })
  })

  it('uses UNKNOWN when the error json has the wrong shape', async () => {
    stubFetch(() => Promise.resolve(Response.json({ error: 'nope' }, { status: 500 })))

    await expect(apiGet('/health')).rejects.toMatchObject({ code: 'UNKNOWN' })
  })

  it('reports NETWORK when the server cannot be reached', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    const err: unknown = await apiGet('/health').catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'NETWORK', status: undefined })
  })
})

describe('apiPost', () => {
  it('sends the body as json', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await expect(apiPost('/auth/dev/login', { email: 'anna@example.com' })).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/auth/dev/login',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"email":"anna@example.com"}',
      }),
    )
  })

  it('sends no body and no content type without a body', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await apiPost('/auth/logout')

    expect(fetch).toHaveBeenCalledWith('/api/v1/auth/logout', withSignal({ method: 'POST' }))
  })

  it('rejects instead of throwing when the body cannot be sent as json', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    // A BigInt makes JSON.stringify throw.
    const call = apiPost('/auth/logout', { n: 1n })

    await expect(call).rejects.toBeInstanceOf(TypeError)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('maps the backend error code and status', async () => {
    stubFetch(() =>
      Promise.resolve(Response.json({ error: { code: 'CROSS_ORIGIN_REQUEST' } }, { status: 403 })),
    )

    await expect(apiPost('/auth/logout')).rejects.toMatchObject({
      code: 'CROSS_ORIGIN_REQUEST',
      status: 403,
    })
  })
})

describe('apiPostJson, apiPatchJson, apiPut, apiPutJson, apiDelete', () => {
  it('apiPostJson sends the body and returns the parsed answer', async () => {
    stubFetch(() => Promise.resolve(Response.json({ id: 'g1' }, { status: 201 })))

    await expect(apiPostJson('/groups', { name: 'WG' })).resolves.toEqual({ id: 'g1' })
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/groups',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":"WG"}',
      }),
    )
  })

  it('apiPostJson works without a body', async () => {
    stubFetch(() => Promise.resolve(Response.json({ groupId: 'g1' })))

    await expect(apiPostJson('/invites/t/accept')).resolves.toEqual({ groupId: 'g1' })
    expect(fetch).toHaveBeenCalledWith('/api/v1/invites/t/accept', withSignal({ method: 'POST' }))
  })

  it('apiPatchJson sends the body and returns the parsed answer', async () => {
    stubFetch(() => Promise.resolve(Response.json({ id: 'g1', name: 'Büro' })))

    await expect(apiPatchJson('/groups/g1', { name: 'Büro' })).resolves.toEqual({
      id: 'g1',
      name: 'Büro',
    })
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/groups/g1',
      withSignal({
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":"Büro"}',
      }),
    )
  })

  it('apiPut sends the body and resolves without a value', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await expect(apiPut('/groups/g1/members/u1/role', { role: 'admin' })).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/groups/g1/members/u1/role',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"role":"admin"}',
      }),
    )
  })

  it('apiPutJson sends the body and returns the parsed answer', async () => {
    stubFetch(() =>
      Promise.resolve(Response.json({ id: 'l1', archivedAt: '2026-01-01T10:00:00Z' })),
    )

    await expect(apiPutJson('/lists/l1/archived', { archived: true })).resolves.toEqual({
      id: 'l1',
      archivedAt: '2026-01-01T10:00:00Z',
    })
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1/archived',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"archived":true}',
      }),
    )
  })

  it('apiDeleteJson sends the body with DELETE and resolves without a value', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await expect(apiDeleteJson('/me', { deleteGroupIds: [] })).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/me',
      withSignal({
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: '{"deleteGroupIds":[]}',
      }),
    )
  })

  it('apiDelete sends no body and resolves without a value', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })))

    await expect(apiDelete('/groups/g1')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith('/api/v1/groups/g1', withSignal({ method: 'DELETE' }))
  })

  it('apiDeleteWithResponse sends no body and returns the parsed answer', async () => {
    stubFetch(() => Promise.resolve(Response.json({ id: 'u1', displayNameSet: false })))

    await expect(apiDeleteWithResponse('/me/display-name')).resolves.toEqual({
      id: 'u1',
      displayNameSet: false,
    })
    expect(fetch).toHaveBeenCalledWith('/api/v1/me/display-name', withSignal({ method: 'DELETE' }))
  })

  it('apiDelete maps the backend error code and status', async () => {
    stubFetch(() =>
      Promise.resolve(Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 })),
    )

    await expect(apiDelete('/groups/g1')).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 })
  })
})

describe('Retry-After', () => {
  function rateLimited(retryAfter: string | null) {
    stubFetch(() =>
      Promise.resolve(
        Response.json(
          { error: { code: 'RATE_LIMITED' } },
          { status: 429, headers: retryAfter === null ? {} : { 'Retry-After': retryAfter } },
        ),
      ),
    )
  }

  it('is passed on in seconds', async () => {
    rateLimited('42')

    await expect(apiGet('/invites/x')).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      status: 429,
      retryAfterSeconds: 42,
    })
  })

  it.each([null, 'soon', '0', '-5', '1.5'])('is left out when it is %j', async (value) => {
    rateLimited(value)

    const err: unknown = await apiGet('/invites/x').catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).retryAfterSeconds).toBeUndefined()
  })
})

describe('unauthenticated handler', () => {
  it('runs on 401 before the request rejects', async () => {
    stubFetch(() =>
      Promise.resolve(Response.json({ error: { code: 'UNAUTHENTICATED' } }, { status: 401 })),
    )
    const handler = vi.fn()
    setUnauthenticatedHandler(handler)

    await expect(apiGet('/me')).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 })
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it.each([200, 403, 500])('does not run on status %i', async (status) => {
    stubFetch(() => Promise.resolve(Response.json({ error: { code: 'X' } }, { status })))
    const handler = vi.fn()
    setUnauthenticatedHandler(handler)

    await apiGet('/me').catch(() => undefined)

    expect(handler).not.toHaveBeenCalled()
  })
})

describe('timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  // The error a browser rejects with when the signal of a request aborts.
  function abortError() {
    return new DOMException('The operation was aborted.', 'AbortError')
  }

  // A server that never answers: the request only ends when it is aborted.
  function stubHangingFetch() {
    stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(abortError()))
        }),
    )
  }

  // Records how a promise settles, so a test can check that it is still open.
  function track(promise: Promise<unknown>) {
    const state: { settled: boolean; value?: unknown; error?: unknown } = { settled: false }
    promise.then(
      (value) => Object.assign(state, { settled: true, value }),
      (error: unknown) => Object.assign(state, { settled: true, error }),
    )
    return state
  }

  it('gives up with NETWORK when there is no answer', async () => {
    stubHangingFetch()

    const call = track(apiGet('/me'))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    expect(call.error).toBeInstanceOf(ApiError)
    expect(call.error).toMatchObject({ code: 'NETWORK', status: undefined })
  })

  it('still waits just before the timeout', async () => {
    stubHangingFetch()

    const call = track(apiGet('/me'))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1)

    expect(call.settled).toBe(false)
  })

  it('clears its timer after a normal answer', async () => {
    stubFetch(() => Response.json({ id: 'u1' }))

    await expect(apiGet('/me')).resolves.toEqual({ id: 'u1' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives up with NETWORK when the answer body hangs', async () => {
    // Like a browser, the body stream fails once the request is aborted.
    stubFetch(
      (_input, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () => controller.error(abortError()))
            },
          }),
        ),
    )

    const call = track(apiGet('/me'))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    expect(call.error).toBeInstanceOf(ApiError)
    expect(call.error).toMatchObject({ code: 'NETWORK', status: undefined })
  })

  it('gives up with NETWORK when the body of an error answer hangs', async () => {
    stubFetch(
      (_input, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () => controller.error(abortError()))
            },
          }),
          { status: 404 },
        ),
    )

    const call = track(apiDelete('/items/i1'))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    expect(call.error).toBeInstanceOf(ApiError)
    expect(call.error).toMatchObject({ code: 'NETWORK', status: undefined })
  })

  it('clears its timer after an error answer', async () => {
    stubFetch(() => new Response(null, { status: 500 }))

    await expect(apiGet('/me')).rejects.toMatchObject({ code: 'UNKNOWN', status: 500 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears its timer when fetch rejects', async () => {
    stubFetch(() => Promise.reject(new TypeError('Failed to fetch')))

    await expect(apiGet('/me')).rejects.toMatchObject({ code: 'NETWORK', status: undefined })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the error of a broken body that arrives in time', async () => {
    stubFetch(() => new Response('not json'))

    const err: unknown = await apiGet('/me').catch((e: unknown) => e)

    expect(err).toBeInstanceOf(SyntaxError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('also applies to writes', async () => {
    stubHangingFetch()

    const call = track(apiPutJson('/lists/l1/archived', { archived: true }))
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)

    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1/archived',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"archived":true}',
      }),
    )
    expect(call.error).toMatchObject({ code: 'NETWORK', status: undefined })
  })
})

describe('apiErrorCode', () => {
  it('returns the code of an ApiError', () => {
    expect(apiErrorCode(new ApiError('FORBIDDEN', 403))).toBe('FORBIDDEN')
  })

  it('returns UNKNOWN for a plain Error', () => {
    expect(apiErrorCode(new Error('boom'))).toBe(ERROR_CODE_UNKNOWN)
  })

  it.each(['oops', undefined])('returns UNKNOWN for %j', (value) => {
    expect(apiErrorCode(value)).toBe(ERROR_CODE_UNKNOWN)
  })
})
