import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { ImageChangeKind } from '@/services/recipeImageChange'
import type { ConflictSide } from '@/stores/recipeImages'
import { makeNewImage, makeRecipeImage } from '@/test/fixtures'

import RecipeImageQuestion from '../RecipeImageQuestion.vue'

let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 20, 0) })
  Object.assign(URL, { createObjectURL: () => 'blob:mine', revokeObjectURL: vi.fn() })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
  Reflect.deleteProperty(URL, 'createObjectURL')
  Reflect.deleteProperty(URL, 'revokeObjectURL')
})

function side(change: ImageChangeKind, at: string | null, local = false): ConflictSide {
  const image = change === 'removed' ? null : makeRecipeImage({ id: local ? 'mine' : 'theirs' })
  const files = local && change === 'new' ? makeNewImage() : null
  return { change, at, picture: { key: image?.id ?? '', image, files } }
}

const HERE_AT = new Date(2026, 11, 23, 18, 52).toISOString()
const THERE_AT = new Date(2026, 11, 22, 18, 40).toISOString()

function mountQuestion(mine: ImageChangeKind, theirs: ImageChangeKind, locked = false) {
  wrapper = mount(RecipeImageQuestion, {
    props: {
      open: true,
      recipeId: 'r1',
      title: 'Linsencurry',
      conflict: {
        mine: side(mine, HERE_AT, true),
        theirs: side(theirs, theirs === 'new' ? THERE_AT : null),
      },
      locked,
    },
    global: { plugins: [createAppI18n(['de'], null)] },
    attachTo: document.body,
  })
  return wrapper
}

const texts = (w: VueWrapper, selector: string) => w.findAll(selector).map((e) => e.text())

describe('RecipeImageQuestion', () => {
  // The table "Wann gefragt wird": every cell with a question.
  it.each<[ImageChangeKind, ImageChangeKind, string, string[]]>([
    [
      'new',
      'new',
      'Welches Bild',
      ['Bild von diesem Gerät nehmen', 'Bild vom anderen Gerät nehmen'],
    ],
    ['new', 'removed', 'Welches Bild', ['Bild von diesem Gerät nehmen', 'Ohne Bild lassen']],
    ['new', 'crop', 'Welches Bild', ['Bild von diesem Gerät nehmen', 'Altes Bild behalten']],
    ['removed', 'new', 'Welches Bild', ['Ohne Bild lassen', 'Bild vom anderen Gerät nehmen']],
    ['removed', 'crop', 'Welches Bild', ['Ohne Bild lassen', 'Bild behalten']],
    [
      'crop',
      'crop',
      'Welcher Ausschnitt',
      ['Ausschnitt von diesem Gerät nehmen', 'Ausschnitt vom anderen Gerät nehmen'],
    ],
  ])('here %s, on the other device %s', async (mine, theirs, title, choices) => {
    const w = mountQuestion(mine, theirs)

    expect(w.get('h2').text()).toContain(title)
    expect(texts(w, '.choice .title')).toEqual(choices)

    await w.findAll('.choice')[0]!.trigger('click')
    await w.findAll('.choice')[1]!.trigger('click')
    expect([w.emitted('mine'), w.emitted('theirs')]).toEqual([[[]], [[]]])
  })

  it('shows both pictures, with the time only where it is known', () => {
    const w = mountQuestion('new', 'new')

    expect(w.findAll('.frame img').map((img) => img.attributes('src'))).toEqual([
      'blob:mine',
      '/api/v1/recipes/r1/images/theirs/large',
    ])
    expect(texts(w, '.from')).toEqual(['Von diesem Gerät', 'Von einem anderen Gerät'])
    expect(texts(w, '.what')).toEqual(['Neu · heute, 18:52', 'Neu · gestern, 18:40'])

    w.unmount()
    expect(texts(mountQuestion('new', 'crop'), '.what')).toEqual([
      'Neu · heute, 18:52',
      'Neu zugeschnitten',
    ])
  })

  it('offline only the one from this device is locked', async () => {
    const w = mountQuestion('new', 'new', true)
    const [mine, theirs] = w.findAll('.choice')

    expect(mine!.attributes('aria-disabled')).toBe('true')
    expect(mine!.get('.detail').text()).toBe('Geht erst wieder mit Verbindung.')
    await mine!.trigger('click')
    await theirs!.trigger('click')

    expect(w.emitted('mine')).toBeUndefined()
    expect(w.emitted('theirs')).toHaveLength(1)
  })

  it('loads the pictures only while it is open', async () => {
    const w = mountQuestion('new', 'new')
    await w.setProps({ open: false })

    expect(w.findAll('img')).toEqual([])
  })
})
