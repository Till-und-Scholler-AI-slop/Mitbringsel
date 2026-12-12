import type { AccountDeletionPreview, DeleteMeRequest, DeletionTransfer } from '@/types/api'

/** The successor chosen for each group that needs one: group ID to user ID. */
export type SuccessorSelection = Record<string, string>

/**
 * What changed between two previews while the dialog was open, as the
 * facts the dialog turns into sentences. Only what matters to the user.
 */
export type PreviewChange =
  | {
      kind: 'successorLeft'
      groupId: string
      groupName: string
      formerName: string
      suggestedName: string
    }
  // Used alone so far, now shared: needs a successor.
  | { kind: 'soloJoined'; groupId: string; groupName: string }
  // Shared so far, now used alone: it is deleted.
  | { kind: 'becameSolo'; groupId: string; groupName: string }
  // Was only left (someone else owned it), now the user owns it and picks a successor.
  | { kind: 'becameOwner'; groupId: string; groupName: string }
  | { kind: 'groupAdded'; groupId: string; groupName: string }
  | { kind: 'groupRemoved'; groupName: string }

/** True if what the user typed is the confirmation word (any case, trimmed). */
export function isConfirmed(input: string, word: string): boolean {
  return input.trim().toLocaleLowerCase() === word.toLocaleLowerCase()
}

/** The suggestion of the server for every group that needs a successor. */
export function initialSelection(preview: AccountDeletionPreview): SuccessorSelection {
  return Object.fromEntries(
    preview.transfers.map((transfer) => [transfer.groupId, transfer.suggestedSuccessorId]),
  )
}

/**
 * The choice of the user for a fresh preview: kept while that person is
 * still a member of the group, otherwise the new suggestion.
 */
export function mergeSelection(
  oldSelection: SuccessorSelection,
  newPreview: AccountDeletionPreview,
): SuccessorSelection {
  return Object.fromEntries(
    newPreview.transfers.map((transfer) => {
      const chosen = oldSelection[transfer.groupId]
      const stillMember = chosen !== undefined && hasMember(transfer, chosen)
      return [transfer.groupId, stillMember ? chosen : transfer.suggestedSuccessorId]
    }),
  )
}

function hasMember(transfer: DeletionTransfer, userId: string): boolean {
  return transfer.members.some((member) => member.userId === userId)
}

function memberName(transfer: DeletionTransfer, userId: string): string {
  return transfer.members.find((member) => member.userId === userId)?.displayName ?? ''
}

type GroupKind = 'transfer' | 'delete' | 'leave'

interface GroupState {
  kind: GroupKind
  name: string
  transfer?: DeletionTransfer
}

// Every group of a preview by ID, with what happens to it.
function groupStates(preview: AccountDeletionPreview): Map<string, GroupState> {
  const states = new Map<string, GroupState>()
  for (const transfer of preview.transfers) {
    states.set(transfer.groupId, { kind: 'transfer', name: transfer.groupName, transfer })
  }
  for (const group of preview.deletions) {
    states.set(group.groupId, { kind: 'delete', name: group.groupName })
  }
  for (const leave of preview.leaves) {
    states.set(leave.groupId, { kind: 'leave', name: leave.groupName })
  }
  return states
}

/**
 * Compares the preview the user saw with the fresh one after a 409. The
 * result follows the new preview first, then the groups that are gone.
 * Empty if nothing the user would notice changed.
 */
export function diffPreview(
  oldPreview: AccountDeletionPreview,
  newPreview: AccountDeletionPreview,
  oldSelection: SuccessorSelection,
): PreviewChange[] {
  const before = groupStates(oldPreview)
  const after = groupStates(newPreview)
  const changes: PreviewChange[] = []

  for (const [groupId, now] of after) {
    const was = before.get(groupId)
    if (!was) {
      changes.push({ kind: 'groupAdded', groupId, groupName: now.name })
    } else if (was.kind === 'delete' && now.kind === 'transfer') {
      changes.push({ kind: 'soloJoined', groupId, groupName: now.name })
    } else if (was.kind === 'leave' && now.kind === 'transfer') {
      changes.push({ kind: 'becameOwner', groupId, groupName: now.name })
    } else if ((was.kind === 'transfer' || was.kind === 'leave') && now.kind === 'delete') {
      changes.push({ kind: 'becameSolo', groupId, groupName: now.name })
    } else if (was.kind === 'transfer' && now.kind === 'transfer' && was.transfer && now.transfer) {
      const chosen = oldSelection[groupId] ?? was.transfer.suggestedSuccessorId
      if (!hasMember(now.transfer, chosen)) {
        changes.push({
          kind: 'successorLeft',
          groupId,
          groupName: now.name,
          formerName: memberName(was.transfer, chosen),
          suggestedName: memberName(now.transfer, now.transfer.suggestedSuccessorId),
        })
      }
    }
  }
  for (const [groupId, was] of before) {
    if (!after.has(groupId)) {
      changes.push({ kind: 'groupRemoved', groupName: was.name })
    }
  }
  return changes
}

/** The body of DELETE /me for what the user saw and chose. */
export function toRequest(
  preview: AccountDeletionPreview,
  selection: SuccessorSelection,
): DeleteMeRequest {
  return {
    successors: preview.transfers.map((transfer) => ({
      groupId: transfer.groupId,
      userId: selection[transfer.groupId] ?? transfer.suggestedSuccessorId,
    })),
    deleteGroupIds: preview.deletions.map((group) => group.groupId),
  }
}
