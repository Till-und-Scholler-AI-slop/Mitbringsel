import { afterEach, describe, expect, it, vi } from 'vitest'

import { mountDialog as mountWithDialog } from '@/test/helpers'

import LogoutConfirmDialog from '../LogoutConfirmDialog.vue'

afterEach(() => {
  vi.restoreAllMocks()
})

function mountDialog(
  props: {
    pendingCount?: number
    unsavedDrafts?: number
    unsentImages?: number
    unsentRecipes?: string[]
    loading?: boolean
    error?: string | null
  } = {},
) {
  return mountWithDialog(LogoutConfirmDialog, {
    props: { pendingCount: 2, unsavedDrafts: 0, unsentImages: 0, unsentRecipes: [], ...props },
  })
}

const ONE_CHANGE = '1 change has not reached the server yet. If you sign out now, it will be lost.'
const TWO_CHANGES =
  '2 changes have not reached the server yet. If you sign out now, they will be lost.'
const ONE_DRAFT =
  '1 recipe draft is not saved yet and will be lost when you sign out. To keep it, save it under “Recipes” first.'
const THREE_DRAFTS =
  '3 recipe drafts are not saved yet and will be lost when you sign out. To keep them, save them under “Recipes” first.'
const ONE_IMAGE =
  '1 recipe picture is not sent yet and will be lost when you sign out. To keep it, open the recipe first and tap “Try again”.'
const TWO_IMAGES =
  '2 recipe pictures are not sent yet and will be lost when you sign out. To keep them, open the recipes first and tap “Try again”.'

describe('LogoutConfirmDialog', () => {
  it.each([
    { pendingCount: 1, unsavedDrafts: 0, texts: [ONE_CHANGE] },
    { pendingCount: 2, unsavedDrafts: 0, texts: [TWO_CHANGES] },
    { pendingCount: 0, unsavedDrafts: 1, texts: [ONE_DRAFT] },
    { pendingCount: 0, unsavedDrafts: 3, texts: [THREE_DRAFTS] },
    { pendingCount: 2, unsavedDrafts: 1, texts: [TWO_CHANGES, ONE_DRAFT] },
    { pendingCount: 1, unsavedDrafts: 3, texts: [ONE_CHANGE, THREE_DRAFTS] },
  ])(
    'names what is lost with $pendingCount changes and $unsavedDrafts drafts',
    ({ pendingCount, unsavedDrafts, texts }) => {
      const wrapper = mountDialog({ pendingCount, unsavedDrafts })

      expect(wrapper.findAll('.message-text').map((text) => text.text())).toEqual(texts)
    },
  )

  it.each([
    { pendingCount: 0, unsavedDrafts: 0, unsentImages: 1, texts: [ONE_IMAGE] },
    {
      pendingCount: 1,
      unsavedDrafts: 1,
      unsentImages: 2,
      texts: [ONE_CHANGE, ONE_DRAFT, TWO_IMAGES],
    },
  ])('names $unsentImages images last', ({ texts, ...props }) => {
    const wrapper = mountDialog(props)

    expect(wrapper.findAll('.message-text').map((text) => text.text())).toEqual(texts)
  })

  it('names the recipes in the paragraph of the changes, before the drafts', () => {
    const wrapper = mountDialog({
      pendingCount: 1,
      unsavedDrafts: 1,
      unsentRecipes: ['Lasagne'],
    })

    expect(wrapper.findAll('.message-text').map((text) => text.text())).toEqual([
      `${ONE_CHANGE} This includes the ingredients of “Lasagne”.`,
      ONE_DRAFT,
    ])
  })

  it('blocks confirming offline with the logout offline hint', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const wrapper = mountDialog()

    expect(wrapper.get('[role="status"]').text()).toBe(
      'Signing out requires an internet connection so your session actually ends.',
    )
    expect(wrapper.get('.confirm').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.cancel').attributes('disabled')).toBeUndefined()
  })

  it('shows an inline error alert when passed', () => {
    const wrapper = mountDialog({ error: 'The server cannot be reached.' })

    expect(wrapper.get('[role="alert"]').text()).toContain('The server cannot be reached.')
  })
})
