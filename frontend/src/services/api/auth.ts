import type {
  DeleteMeRequest,
  DevLoginRequest,
  MeResponse,
  SetDisplayNameRequest,
  UpdateMeRequest,
} from '@/types/api'

import {
  apiDeleteJson,
  apiGet,
  apiPatchJson,
  apiPost,
  apiPutJson,
  apiDeleteWithResponse,
} from './client'

/** What the auth store needs from the backend; tests replace it with a fake. */
export interface AuthService {
  /** Rejects with an ApiError with status 401 if nobody is logged in. */
  getMe(): Promise<MeResponse>
  /** Updates the signed-in user's preferences (locale and/or theme). */
  updateMe(body: UpdateMeRequest): Promise<MeResponse>
  /** Sets the user's own display name; 400 DISPLAY_NAME_INVALID if the backend refuses it. */
  setDisplayName(body: SetDisplayNameRequest): Promise<MeResponse>
  /** Drops the own display name and goes back to the name from Google. */
  resetDisplayName(): Promise<MeResponse>
  /** Only exists on a backend running with APP_ENV=development. */
  devLogin(request: DevLoginRequest): Promise<void>
  logout(): Promise<void>
  /** Deletes the signed-in account; 409 ACCOUNT_DELETION_OUTDATED if the groups changed. */
  deleteMe(body: DeleteMeRequest): Promise<void>
}

export const authService: AuthService = {
  getMe: () => apiGet<MeResponse>('/me'),
  updateMe: (body) => apiPatchJson<MeResponse>('/me', body),
  setDisplayName: (body) => apiPutJson<MeResponse>('/me/display-name', body),
  resetDisplayName: () => apiDeleteWithResponse<MeResponse>('/me/display-name'),
  devLogin: (request) => apiPost('/auth/dev/login', request),
  logout: () => apiPost('/auth/logout'),
  deleteMe: (body) => apiDeleteJson('/me', body),
}
