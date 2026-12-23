import type { ApiErrorBody } from '@/types/api'

/** Prefix of every API path; the WebSocket URL is built from it as well. */
export const API_BASE = '/api/v1'

/** The status the backend answers when the request has no valid session. */
export const HTTP_STATUS_UNAUTHORIZED = 401

type UnauthenticatedHandler = () => void

let unauthenticatedHandler: UnauthenticatedHandler | null = null

/**
 * Registers the function called on every 401 answer, before the request
 * rejects. The app reacts to an expired session there, in one place, instead
 * of in every store (see router/sessionExpiry.ts). null removes it.
 */
export function setUnauthenticatedHandler(handler: UnauthenticatedHandler | null) {
  unauthenticatedHandler = handler
}

/** Codes produced by the frontend itself, next to the codes sent by the backend. */
export const ERROR_CODE_NETWORK = 'NETWORK'
// With a status: the answer had no code of the API, so it came from a proxy
// and not from the backend. The outbox (verdictOf) and the preferences store
// rely on that.
export const ERROR_CODE_UNKNOWN = 'UNKNOWN'

/** A failed API call. `code` is a translation key suffix (see `errors.*` in the locales). */
export class ApiError extends Error {
  readonly code: string
  readonly status: number | undefined
  /** From the Retry-After header of a 429 answer: seconds until the next try makes sense. */
  readonly retryAfterSeconds: number | undefined

  constructor(code: string, status?: number, retryAfterSeconds?: number) {
    super(code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** The error code of a failed call: the code of an ApiError, otherwise UNKNOWN. */
export function apiErrorCode(err: unknown): string {
  return err instanceof ApiError ? err.code : ERROR_CODE_UNKNOWN
}

/** Seconds to wait after a 429 whose answer gave no Retry-After. */
export const DEFAULT_RETRY_AFTER_SECONDS = 30

// Retry-After can also be a date; the backend only sends whole seconds, so
// anything else counts as "not given".
function readRetryAfter(header: string | null): number | undefined {
  const seconds = Number(header)
  return Number.isInteger(seconds) && seconds > 0 ? seconds : undefined
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null || !('error' in value)) {
    return false
  }
  const { error } = value
  return (
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
  )
}

async function readErrorCode(readBody: () => unknown): Promise<string> {
  try {
    const body = await readBody()
    return isApiErrorBody(body) ? body.error.code : ERROR_CODE_UNKNOWN
  } catch {
    // Body is not JSON (e.g. a proxy error page): the status is all we know.
    return ERROR_CODE_UNKNOWN
  }
}

/**
 * How long a request may take, reading the answer included, before it is
 * aborted and fails as NETWORK. Slow mobile networks need some room; nobody
 * waits longer in front of a spinner. The outbox and the profile settings
 * send again later, so a timed-out write is not lost.
 */
export const REQUEST_TIMEOUT_MS = 15_000

// Reads the answer of a successful request.
type ResponseReader<T> = (response: Response) => Promise<T>

const readJson = <T>(response: Response) => response.json() as Promise<T>
const noBody = () => Promise.resolve()

// Sends the request, reads the answer with `read` and turns every failure
// into an ApiError: no response at all (NETWORK), non-2xx responses with the
// backend's error code, and the timeout (NETWORK as well).
//
// The timer covers reading the body too, since an answer can stall halfway.
// AbortController with setTimeout instead of AbortSignal.timeout(): Vitest's
// fake timers control setTimeout, and older Safari versions lack the latter.
// The signal of the caller is passed on by hand for the same reason
// (AbortSignal.any()).
async function request<T>(
  path: string,
  init: RequestInit | undefined,
  read: ResponseReader<T>,
): Promise<T> {
  const signal = init?.signal
  if (signal?.aborted) throw new ApiError(ERROR_CODE_NETWORK)
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS)
  signal?.addEventListener('abort', abort)
  try {
    let response: Response
    try {
      response = await fetch(`${API_BASE}${path}`, { ...init, signal: controller.signal })
    } catch {
      throw new ApiError(ERROR_CODE_NETWORK)
    }

    if (!response.ok) {
      if (response.status === HTTP_STATUS_UNAUTHORIZED) {
        unauthenticatedHandler?.()
      }
      const code = await readErrorCode(() => response.json())
      // A body that hung until the timeout is a network problem, like a
      // hanging success body: the status alone must not decide what happens.
      if (controller.signal.aborted) throw new ApiError(ERROR_CODE_NETWORK)
      throw new ApiError(code, response.status, readRetryAfter(response.headers.get('Retry-After')))
    }

    try {
      return await read(response)
    } catch (err) {
      if (controller.signal.aborted) throw new ApiError(ERROR_CODE_NETWORK)
      // A broken body that arrived in time stays what it was.
      throw err
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export interface RequestOptions {
  /** Aborts the request; it then fails as NETWORK. It may have arrived all the same. */
  signal?: AbortSignal
}

export async function apiGet<T>(path: string, options?: RequestOptions): Promise<T> {
  return request(path, options, readJson<T>)
}

// The request options for `method`, with `body` sent as JSON if there is one.
// The helpers below stay async so that a throwing JSON.stringify rejects
// their promise instead of throwing at the call.
function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }
}

/**
 * POSTs `body` as JSON, or nothing if it is omitted. Resolves without a value,
 * for endpoints that answer 204 No Content; see apiPostJson for the others.
 */
export async function apiPost(path: string, body?: unknown): Promise<void> {
  return request(path, jsonInit('POST', body), noBody)
}

/** Like apiPost, for endpoints that answer with a JSON body (e.g. 201 Created). */
export async function apiPostJson<T>(path: string, body?: unknown): Promise<T> {
  return request(path, jsonInit('POST', body), readJson<T>)
}

/** PATCHes `body` as JSON and returns the JSON the endpoint answers with. */
export async function apiPatchJson<T>(path: string, body: unknown): Promise<T> {
  return request(path, jsonInit('PATCH', body), readJson<T>)
}

/** PUTs `body` as JSON, if there is one. Resolves without a value (204 No Content). */
export async function apiPut(path: string, body?: unknown): Promise<void> {
  return request(path, jsonInit('PUT', body), noBody)
}

/** Like apiPut, for endpoints that answer with a JSON body. */
export async function apiPutJson<T>(
  path: string,
  body: unknown,
  options?: RequestOptions,
): Promise<T> {
  return request(path, { ...jsonInit('PUT', body), ...options }, readJson<T>)
}

/** Sends DELETE. Resolves without a value (204 No Content). */
export async function apiDelete(path: string): Promise<void> {
  return request(path, jsonInit('DELETE'), noBody)
}

/** Sends DELETE without a body, for endpoints that answer with JSON (unlike apiDeleteJson, which sends JSON). */
export async function apiDeleteWithResponse<T>(path: string, options?: RequestOptions): Promise<T> {
  return request(path, { ...jsonInit('DELETE'), ...options }, readJson<T>)
}

/** DELETEs with `body` as JSON. Resolves without a value (204 No Content). */
export async function apiDeleteJson(path: string, body: unknown): Promise<void> {
  return request(path, jsonInit('DELETE', body), noBody)
}

/**
 * How long an upload may take. The server waits 60 seconds for the files
 * and answers 408 then; a longer limit here lets that answer arrive, which
 * says more than a cut connection.
 */
export const UPLOAD_TIMEOUT_MS = 90_000

export interface UploadOptions extends RequestOptions {
  /** Called with 0 to 100 while the body is on its way. */
  onProgress?: (percent: number) => void
}

/**
 * PUTs a form with files and returns the JSON the endpoint answers with.
 * Fails like the other calls. With XMLHttpRequest, because fetch does not
 * tell how much of a body was sent.
 */
export async function apiUpload<T>(
  path: string,
  form: FormData,
  { onProgress, signal }: UploadOptions = {},
): Promise<T> {
  const xhr = new XMLHttpRequest()
  const abort = () => xhr.abort()
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new ApiError(ERROR_CODE_NETWORK))
      if (signal?.aborted) return fail()
      xhr.open('PUT', `${API_BASE}${path}`)
      xhr.timeout = UPLOAD_TIMEOUT_MS
      xhr.onload = () => resolve()
      xhr.onerror = xhr.ontimeout = xhr.onabort = fail
      xhr.upload.onprogress = ({ lengthComputable, loaded, total }) => {
        if (lengthComputable) onProgress?.(Math.floor((loaded / total) * 100))
      }
      signal?.addEventListener('abort', abort)
      xhr.send(form)
    })
  } finally {
    signal?.removeEventListener('abort', abort)
  }
  const readBody = (): unknown => JSON.parse(xhr.responseText)
  if (xhr.status < 200 || xhr.status > 299) {
    if (xhr.status === HTTP_STATUS_UNAUTHORIZED) unauthenticatedHandler?.()
    const retryAfter = readRetryAfter(xhr.getResponseHeader('Retry-After'))
    throw new ApiError(await readErrorCode(readBody), xhr.status, retryAfter)
  }
  return readBody() as T
}
