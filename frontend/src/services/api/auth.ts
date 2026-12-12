import type { DeleteMeRequest, DevLoginRequest, MeResponse, UpdateMeRequest } from '@/types/api'

import { apiDeleteJson, apiGet, apiPatchJson, apiPost } from './client'

/** What the auth store needs from the backend; tests replace it with a fake. */
export interface AuthService {
  /** Rejects with an ApiError with status 401 if nobody is logged in. */
  getMe(): Promise<MeResponse>
  /** Updates the signed-in user's preferences (locale and/or theme). */
  updateMe(body: UpdateMeRequest): Promise<MeResponse>
  /** Only exists on a backend running with APP_ENV=development. */
  devLogin(request: DevLoginRequest): Promise<void>
  logout(): Promise<void>
  /** Deletes the signed-in account; 409 ACCOUNT_DELETION_OUTDATED if the groups changed. */
  deleteMe(body: DeleteMeRequest): Promise<void>
}

export const authService: AuthService = {
  getMe: () => apiGet<MeResponse>('/me'),
  updateMe: (body) => apiPatchJson<MeResponse>('/me', body),
  devLogin: (request) => apiPost('/auth/dev/login', request),
  logout: () => apiPost('/auth/logout'),
  deleteMe: (body) => apiDeleteJson('/me', body),
}
