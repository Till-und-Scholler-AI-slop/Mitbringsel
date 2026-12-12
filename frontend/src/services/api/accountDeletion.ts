import type { AccountDeletionPreview } from '@/types/api'

import { apiGet } from './client'

/** What the account deletion dialog needs from the backend; tests replace it with a fake. */
export interface AccountDeletionService {
  /** What deleting the signed-in account would do to each of its groups. */
  getPreview(): Promise<AccountDeletionPreview>
}

export const accountDeletionService: AccountDeletionService = {
  getPreview: () => apiGet<AccountDeletionPreview>('/me/deletion-preview'),
}
