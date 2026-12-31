// What the recipe editor does to the content of a draft (#285, plan of the
// editor): steps and their ingredients, the shopping slip ("Zettel"), the
// check before saving and the clean-up that turns what the editor holds
// into what the server takes.
//
// The draft's content is the only state of the recipe; the editor changes
// it only through these functions. Every function returns new content and
// leaves its input unchanged, so a Vue ref or the store can hold the result
// as it is.
//
// While writing, the content may hold what the server refuses: blank steps
// a blank title and half a link (the store does not check drafts). forSaving
// cleans that up; missingForSave says what is still missing. In the editor every
// ingredient belongs to a step (`step` is the 1-based index), and the
// ingredients are sorted by step, so the order of the list is the order of
// the steps.

import type { Recipe, RecipeContent, RecipeIngredientInput } from '@/types/api'

import { type IngredientLineFields, noteRange } from './ingredientLine'
import { namedIn, NOT_NAMED, textWords } from './ingredientWords'
import { QUANTITY_DECIMALS } from './itemForm'
import { decimalSeparatorFor } from './quickAdd'
import { contentOf, normalizeRecipeContent, trimSpace, type RecipeDraft } from './recipeContent'
import { completeSource, sourceProblem } from './recipeSource'
import { exactQuantity, roundAboveZero } from './recipeScale'

/** Longest recipe title the server takes (characters after trimming). */
export const TITLE_MAX = 100
/** Longest step text the server takes (characters after trimming). */
export const STEP_TEXT_MAX = 2000
/** Most steps the server takes. */
export const STEPS_MAX = 50
/** Most ingredients the server takes. */
export const INGREDIENTS_MAX = 100
/** Fewest and most servings the server takes. */
export const SERVINGS_MIN = 1
export const SERVINGS_MAX = 100

function isBlank(s: string): boolean {
  return trimSpace(s) === ''
}

// Stable sort by step; ingredients without a step come first.
function byStep(ingredients: RecipeIngredientInput[]): RecipeIngredientInput[] {
  return ingredients
    .map((ingredient, i) => ({ ingredient, i }))
    .sort((a, b) => (a.ingredient.step ?? 0) - (b.ingredient.step ?? 0) || a.i - b.i)
    .map(({ ingredient }) => ingredient)
}

/**
 * The content as the editor works on it: at least one step, every
 * ingredient at a step (those without one go to the first step), sorted by
 * step. For a recipe saved by the editor, forSaving gives it back as it was.
 */
export function forEditing(content: RecipeContent): RecipeContent {
  const steps = content.steps && content.steps.length > 0 ? [...content.steps] : ['']
  const ingredients = content.ingredients.map((i) => ({ ...i, step: i.step ?? 1 }))
  return { ...content, steps, ingredients: byStep(ingredients) }
}

/** Adds an empty step at the end; at the limit the content stays as it is. */
export function addStep(content: RecipeContent): RecipeContent {
  const steps = content.steps ?? []
  if (steps.length >= STEPS_MAX) return content
  return { ...content, steps: [...steps, ''] }
}

/** Sets the text of the step at `index` (0-based). */
export function setStepText(content: RecipeContent, index: number, text: string): RecipeContent {
  const steps = [...(content.steps ?? [])]
  if (steps[index] === text) return content
  steps[index] = text
  return { ...content, steps }
}

/**
 * Swaps the step at `index` (0-based) with the one before (-1) or after
 * (+1); its ingredients go with it. Past either end the content stays as it
 * is.
 */
export function moveStep(content: RecipeContent, index: number, offset: -1 | 1): RecipeContent {
  const steps = [...(content.steps ?? [])]
  const other = index + offset
  if (other < 0 || other >= steps.length) return content
  ;[steps[index], steps[other]] = [steps[other]!, steps[index]!]
  // Step numbers are 1-based.
  const from = index + 1
  const to = other + 1
  const ingredients = content.ingredients.map((i) =>
    i.step === from ? { ...i, step: to } : i.step === to ? { ...i, step: from } : i,
  )
  return { ...content, steps, ingredients: byStep(ingredients) }
}

/**
 * Removes the step at `index` (0-based) with its ingredients; later steps
 * move up. The editor always shows a step, so removing the last one leaves
 * an empty one.
 */
export function removeStep(content: RecipeContent, index: number): RecipeContent {
  const removed = index + 1
  const steps = (content.steps ?? []).filter((_, i) => i !== index)
  const ingredients = content.ingredients
    .filter((i) => i.step !== removed)
    .map((i) => (i.step != null && i.step > removed ? { ...i, step: i.step - 1 } : i))
  return { ...content, steps: steps.length > 0 ? steps : [''], ingredients }
}

/** A step taken out by removeStep, with what restoreStep needs to put it back. */
export interface RemovedStep {
  /** Where it was (0-based). */
  index: number
  text: string
  ingredients: RecipeIngredientInput[]
}

/** The step at `index` (0-based) with its ingredients, as removeStep will take it out. */
export function stepToRemove(content: RecipeContent, index: number): RemovedStep {
  return {
    index,
    text: content.steps?.[index] ?? '',
    ingredients: stepIngredients(content, index).map((e) => e.ingredient),
  }
}

/**
 * Puts a removed step back at its place (or at the end, if fewer steps are
 * left), with its text and its ingredients; later steps move down. What was
 * written since stays. If it does not fit any more (STEPS_MAX, ingredientRoom),
 * the content stays as it is.
 */
export function restoreStep(content: RecipeContent, removed: RemovedStep): RecipeContent {
  const steps = [...(content.steps ?? [])]
  if (steps.length >= STEPS_MAX || removed.ingredients.length > ingredientRoom(content)) {
    return content
  }
  const index = Math.min(removed.index, steps.length)
  steps.splice(index, 0, removed.text)
  const step = index + 1
  const moved = content.ingredients.map((i) =>
    i.step != null && i.step >= step ? { ...i, step: i.step + 1 } : i,
  )
  const back = removed.ingredients.map((i) => ({ ...i, step }))
  return { ...content, steps, ingredients: byStep([...moved, ...back]) }
}

/**
 * Removes the steps that are blank and have no ingredients, e.g. before
 * the editor shows the end of the recipe; later steps move up. One empty
 * step stays if every step is empty. Without such a step the content comes
 * back as it is.
 */
export function dropEmptySteps(content: RecipeContent): RecipeContent {
  const steps = content.steps ?? []
  const used = new Set(content.ingredients.map((i) => i.step))
  let result = content
  // From the end, so the indexes still to remove stay valid.
  for (let i = steps.length - 1; i >= 0; i--) {
    if ((result.steps ?? []).length > 1 && isBlank(steps[i]!) && !used.has(i + 1)) {
      result = removeStep(result, i)
    }
  }
  return result
}

const LINE_BREAK = /\r\n?|\u2028|\u2029/g
// The number of a step at the start of a line: "1.", "1)", "1.)", "1:", "1 -",
// "Schritt 1:", "Schritt 1 Ofen vorheizen", or a line of only "1" or "Schritt 1".
// Not "180 Grad", "1.5 l", "1 - 2 Eier", nor "Schritt 1-2 Stunden vorher".
const STEP_NUMBER = new RegExp(
  '^\\s*(?:' +
    '(?:[Ss]chritt|SCHRITT|[Ss]tep|STEP)\\s+(\\d{1,2})' +
    '(?:\\s*(?:\\.?\\)|[.:]|[–-](?!\\d))|\\s*$|(?=\\s+\\p{Lu}))|' +
    '(\\d{1,2})' +
    '(?:(?:\\.?\\)|\\.)(?=\\s|\\p{L}|$)|:(?=\\s|$)|\\s*[–-](?=\\s+[^\\s\\d])|\\s*$)' +
    ')',
  'u',
)
// What the number before it belongs to: "1. Tag", "2. Mai".
const COUNTED =
  /^\s*(?:tag|woche|stunde|januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)(?!\p{L})/iu
// The end of a sentence, also inside quotes or brackets.
const SENTENCE_END = /[.!?][)\]"'“”’»«]*$/
// The end of a line that belongs to what is below it: "Zubereitung:".
const HEADING_END = /:$/

/** The text with "\n" as its only line break, as a text field holds it. */
export function withPlainBreaks(text: string): string {
  return text.replace(LINE_BREAK, '\n')
}

/**
 * The steps a pasted text consists of, by the first rule that fits: numbers at
 * the start of lines that count from 1 without a gap, where blank lines split
 * as well; blank lines alone; every line ends a sentence, as a list copied
 * from a web page does. One part, the whole text, if none fits.
 *
 * Behind such numbers can be headings ("1. Teig", a blank line, "Mehl
 * mischen."): then each keeps the paragraph below it.
 *
 * A line that ends with ":" right above the first number ("Zubereitung:")
 * begins that step instead of a step that says nothing. As a paragraph of its
 * own it also does so above a later number and, in a text without such numbers,
 * above the next paragraph.
 *
 * The numbers go, but only if they count like that and none belongs to the
 * word after it ("1. Tag"). Nothing else is left out but white space around
 * the parts.
 */
export function splitText(text: string): string[] {
  const whole = [trimSpace(text)]
  const lines = withPlainBreaks(text).split('\n')
  // The numbered lines, in order: the length of their number and what it says.
  const numbered = lines.flatMap((line, at) => {
    const match = STEP_NUMBER.exec(line)
    return match ? [{ at, length: match[0].length, n: Number(match[1] ?? match[2]) }] : []
  })
  const hasNumber = new Set(numbered.map(({ at }) => at))
  const isCount = numbered.length > 1 && numbered.every(({ n }, i) => n === i + 1)
  const isCounted = numbered.some(({ at, length }) => COUNTED.test(lines[at]!.slice(length)))
  const drops = isCount && !isCounted

  // The parts that begin at these lines; a line in `headings` is one part with
  // the next, with the blank lines between them.
  const partsFrom = (starts: number[], headings: Set<number>): string[] => {
    const parts: string[] = []
    starts.forEach((start, i) => {
      const [first = '', ...more] = lines.slice(start, starts[i + 1])
      const number = drops ? numbered.find(({ at }) => at === start) : undefined
      const part = trimSpace([first.slice(number?.length ?? 0), ...more].join('\n'))
      if (part === '') return
      const above = starts[i - 1]
      if (above !== undefined && headings.has(above)) {
        parts.push(parts.pop() + '\n'.repeat(start - above) + part)
      } else {
        parts.push(part)
      }
    })
    return parts
  }

  const written = lines.flatMap((line, at) => (isBlank(line) ? [] : [at]))
  const paragraphs = written.filter((at) => at === 0 || isBlank(lines[at - 1]!))

  // The paragraphs below the headings behind the numbers. Only if every number
  // has one: in "3. Backen", a blank line, "Guten Appetit" the last step is no
  // heading, and the numbers before it show that.
  const belowHeadings = (): number[] => {
    const below = numbered.map(({ at, length }) => {
      const heading = lines[at]!.slice(length)
      const next = written[written.indexOf(at) + 1]
      const isHeading = !SENTENCE_END.test(trimSpace(heading))
      const isText = next !== undefined && paragraphs.includes(next) && !hasNumber.has(next)
      return isHeading && isText ? [next] : []
    })
    return below.every((found) => found.length > 0) ? below.flat() : []
  }

  let starts = paragraphs
  if (isCount) {
    const below = belowHeadings()
    starts = written.filter(
      (at) => hasNumber.has(at) || (paragraphs.includes(at) && !below.includes(at)),
    )
  } else if (
    paragraphs.length < 2 &&
    written.every((at) => SENTENCE_END.test(trimSpace(lines[at]!)))
  ) {
    starts = written
  }

  // The lines with ":" that go with the start below them. Only above the first
  // number may one end a paragraph; elsewhere it may belong to what is above it.
  const headings = written.filter((at, i) => {
    const next = written[i + 1]
    if (next === undefined || hasNumber.has(at)) return false
    if (!HEADING_END.test(trimSpace(lines[at]!))) return false
    if (isCount && next === numbered[0]!.at) return true
    return starts.includes(at) && (isCount ? hasNumber.has(next) : starts.includes(next))
  })
  const all = written.filter((at) => starts.includes(at) || headings.includes(at))
  const parts = partsFrom(all, new Set(headings))
  return parts.length > 1 ? parts : whole
}

/**
 * For each ingredient the index of the text that names it best (namedIn), the
 * first one if several do so equally well; null if none names it.
 */
export function assignByText(names: string[], texts: string[]): (number | null)[] {
  const prepared = texts.map(textWords)
  return names.map((name) => {
    const found = prepared.map((text) => namedIn(text, name))
    const best = Math.max(NOT_NAMED, ...found)
    return best === NOT_NAMED ? null : found.indexOf(best)
  })
}

/**
 * Puts the texts `parts` as steps of their own in place of the step at `index`
 * (0-based); later steps move down. Its ingredients go to the step that names
 * them (assignByText), the others stay at the first one: `unnamed` says how
 * many. If the steps do not all fit (STEPS_MAX), the content stays as it is.
 */
export function splitStep(
  content: RecipeContent,
  index: number,
  parts: string[],
): { content: RecipeContent; unnamed: number } {
  const steps = [...(content.steps ?? [])]
  const added = parts.length - 1
  if (added < 1 || added > stepRoom(content)) return { content, unnamed: 0 }
  steps.splice(index, 1, ...parts)
  const step = index + 1
  const own = stepIngredients(content, index).map((e) => e.ingredient)
  const targets = assignByText(
    own.map((i) => i.name),
    parts,
  )
  const ingredients = content.ingredients.map((i) => {
    if (i.step == null || i.step < step) return i
    return { ...i, step: i.step + (i.step > step ? added : (targets[own.indexOf(i)] ?? 0)) }
  })
  return {
    content: { ...content, steps, ingredients: byStep(ingredients) },
    unnamed: targets.filter((target) => target === null).length,
  }
}

/** How many more steps the recipe takes. */
export function stepRoom(content: RecipeContent): number {
  return Math.max(0, STEPS_MAX - (content.steps ?? []).length)
}

/** The ingredients of the step at `index` (0-based), each with its index in `content.ingredients`. */
export function stepIngredients(
  content: RecipeContent,
  index: number,
): { ingredient: RecipeIngredientInput; index: number }[] {
  return content.ingredients
    .map((ingredient, i) => ({ ingredient, index: i }))
    .filter(({ ingredient }) => ingredient.step === index + 1)
}

/** How many more ingredients the recipe takes. */
export function ingredientRoom(content: RecipeContent): number {
  return Math.max(0, INGREDIENTS_MAX - content.ingredients.length)
}

/**
 * Adds ingredients read from lines to the step at `index` (0-based), after
 * its last one. If they do not all fit (ingredientRoom), none is added and
 * the content stays as it is; the editor says so before.
 */
export function addIngredients(
  content: RecipeContent,
  index: number,
  lines: IngredientLineFields[],
): RecipeContent {
  if (lines.length === 0 || lines.length > ingredientRoom(content)) return content
  const step = index + 1
  const added = lines.map((l) => ({ ...l, section: null, step }))
  return { ...content, ingredients: insertAtStep(content.ingredients, step, added) }
}

// The ingredients with `added` after the last one of `step` (1-based) or an
// earlier step, so the list stays sorted by step.
function insertAtStep(
  ingredients: RecipeIngredientInput[],
  step: number,
  added: RecipeIngredientInput[],
): RecipeIngredientInput[] {
  const at = ingredients.filter((i) => (i.step ?? 0) <= step).length
  return [...ingredients.slice(0, at), ...added, ...ingredients.slice(at)]
}

/**
 * Puts the fields read from a corrected line in place of the ingredient at
 * `index` in `content.ingredients`. It keeps its place, its step and its
 * section, so a corrected ingredient does not move to the end of its step.
 * Outside the ingredients the content stays as it is.
 */
export function replaceIngredient(
  content: RecipeContent,
  index: number,
  fields: IngredientLineFields,
): RecipeContent {
  const old = content.ingredients[index]
  if (index < 0 || !old) return content
  const ingredients = [...content.ingredients]
  ingredients[index] = { ...fields, section: old.section ?? null, step: old.step ?? null }
  return { ...content, ingredients }
}

/**
 * Moves the ingredient at `index` in `content.ingredients` to the end of the
 * step at `to` (0-based). Its own step, or one that is not there, leaves the
 * content as it is.
 */
export function moveIngredient(content: RecipeContent, index: number, to: number): RecipeContent {
  const moved = content.ingredients[index]
  const step = to + 1
  const isThere = to >= 0 && to < (content.steps ?? []).length
  if (index < 0 || !moved || !isThere || moved.step === step) return content
  const rest = content.ingredients.filter((_, i) => i !== index)
  return { ...content, ingredients: insertAtStep(rest, step, [{ ...moved, step }]) }
}

/** Removes the ingredient at `index` in `content.ingredients`. */
export function removeIngredient(content: RecipeContent, index: number): RecipeContent {
  return { ...content, ingredients: content.ingredients.filter((_, i) => i !== index) }
}

/** One line of the slip: an ingredient, added up over the steps that need it. */
export interface SlipRow {
  name: string
  /** The amount, or the start of a range. */
  quantity: number | null
  /** The end of a range such as "2–3", or null for a single amount. */
  rangeEnd: number | null
  unit: RecipeIngredientInput['unit'] | null
  /** Without the range, which the amount says. */
  note: string | null
  optional: boolean
  /** Later steps that need it too ("auch Schritt 3"), 1-based. */
  alsoSteps: number[]
}

/** The rows of the slip under one step, or under none (`step` null). */
export interface SlipGroup {
  step: number | null
  rows: SlipRow[]
}

/**
 * The slip: every ingredient once, grouped by the first step that needs it.
 * The same ingredient (name without case and outer space) with the same
 * unit and the same note (also without case and outer space) is added up
 * and names the later steps; without a quantity on both it is listed once.
 * Thirds add up as they were typed, as on the shopping list (needsOf).
 * Of ranges both ends add up: "2–3" twice is "4–6", "2–3" and "1" are "3–4".
 * A range is part of the amount and not of the note, as in the recipe view
 * (scaledAmount), and read in the language of the recipe (`recipeLocale`).
 * A different note keeps it a row of its own ("2 Zwiebeln, rot" next to
 * "1 Zwiebel"), so no note gets lost. A row is optional only if every
 * ingredient in it is. A step whose ingredients all add up into earlier
 * rows gets no group.
 */
export function slipOf(content: RecipeContent, recipeLocale: Recipe['locale']): SlipGroup[] {
  const separator = decimalSeparatorFor(recipeLocale)
  const groups: SlipGroup[] = []
  // `least` and `most` are the amount before rounding, so three times ⅔ is 2.
  const seen = new Map<string, { row: SlipRow; step: number | null; least: number; most: number }>()

  for (const ingredient of content.ingredients) {
    const step = ingredient.step ?? null
    const quantity = ingredient.quantity ?? null
    const unit = ingredient.unit ?? null
    const range = quantity === null ? null : noteRange(ingredient.note, quantity, separator)
    const note = trimSpace((range ? range.rest : ingredient.note) ?? '')
    const ends = [quantity ?? 0, range?.end ?? quantity ?? 0].map(exactQuantity)
    // Also of a range written the wrong way round, "3–2".
    const least = Math.min(...ends)
    const most = Math.max(...ends)
    const optional = ingredient.optional ?? false
    // JSON, so no name or note can make two keys equal by containing the separator.
    const key = JSON.stringify([
      trimSpace(ingredient.name).toLocaleLowerCase(),
      unit,
      quantity === null,
      note.toLocaleLowerCase(),
    ])
    const first = seen.get(key)
    if (first) {
      if (quantity !== null) {
        first.least += least
        first.most += most
        first.row.quantity = roundAboveZero(first.least, QUANTITY_DECIMALS)
        if (range || first.row.rangeEnd !== null) {
          first.row.rangeEnd = roundAboveZero(first.most, QUANTITY_DECIMALS)
        }
      }
      first.row.optional = first.row.optional && optional
      if (step !== null && step !== first.step && !first.row.alsoSteps.includes(step)) {
        first.row.alsoSteps.push(step)
      }
      continue
    }
    const row: SlipRow = {
      name: trimSpace(ingredient.name),
      quantity,
      rangeEnd: range?.end ?? null,
      unit,
      note: note === '' ? null : note,
      optional,
      alsoSteps: [],
    }
    seen.set(key, { row, step, least, most })
    let group = groups.find((g) => g.step === step)
    if (!group) {
      group = { step, rows: [] }
      groups.push(group)
    }
    group.rows.push(row)
  }
  return groups.sort((a, b) => (a.step ?? 0) - (b.step ?? 0))
}

/** How many rows the slip has ("Zettel · 7"). */
export function slipCount(slip: SlipGroup[]): number {
  return slip.reduce((n, g) => n + g.rows.length, 0)
}

/** Something the recipe needs before it can be saved. */
export type SaveProblem =
  | { kind: 'title' }
  | { kind: 'ingredients' }
  /** The step at `index` (0-based, as the editor shows it) has ingredients but no text. */
  | { kind: 'stepText'; index: number }
  /** The source is no link (sourceProblem). */
  | { kind: 'source' }

// Indexes (0-based) of the steps that stay when saving: those with text or
// ingredients.
function keptSteps(content: RecipeContent): number[] {
  const steps = content.steps ?? []
  const used = new Set(content.ingredients.map((i) => i.step))
  return steps.map((_, i) => i).filter((i) => !isBlank(steps[i]!) || used.has(i + 1))
}

/**
 * What is missing before saving, in the order of the screen: a title, at
 * least one ingredient, a text for every step with ingredients (unless
 * that is the only step left: then the recipe is saved without steps), and
 * a source that is a link. Empty if the recipe can be saved. Other limits
 * are not checked here: the fields and buttons of the editor keep to them.
 */
export function missingForSave(content: RecipeContent): SaveProblem[] {
  const problems: SaveProblem[] = []
  if (isBlank(content.title)) problems.push({ kind: 'title' })
  if (content.ingredients.length === 0) problems.push({ kind: 'ingredients' })
  const kept = keptSteps(content)
  if (kept.length > 1) {
    const steps = content.steps ?? []
    for (const i of kept) {
      if (isBlank(steps[i]!)) problems.push({ kind: 'stepText', index: i })
    }
  }
  if (sourceProblem(content.sourceUrl)) problems.push({ kind: 'source' })
  return problems
}

/**
 * The content to save: blank steps without ingredients are dropped and the
 * rest numbered anew; if a single step without text is left, the recipe
 * has no steps and its ingredients none either. Ingredients without a step
 * keep none. The source gets its "https://". Trimming the rest is left to
 * normalizeRecipeContent and the server.
 */
export function forSaving(content: RecipeContent): RecipeContent {
  const steps = content.steps ?? []
  const kept = keptSteps(content)
  // Old step number (1-based) to new one.
  const renumber = new Map(kept.map((old, i) => [old + 1, i + 1]))
  const onlyBlankStep = kept.length === 1 && isBlank(steps[kept[0]!]!)
  const ingredients = content.ingredients.map((i) => {
    if (i.step == null) return i
    return { ...i, step: onlyBlankStep ? null : (renumber.get(i.step) ?? i.step) }
  })
  return {
    ...content,
    steps: onlyBlankStep ? [] : kept.map((i) => steps[i]!),
    sourceUrl: content.sourceUrl && completeSource(content.sourceUrl),
    ingredients,
  }
}

// Whether two contents say the same after the server's clean-up.
function sameAfterCleanUp(a: RecipeContent, b: RecipeContent): boolean {
  return JSON.stringify(normalizeRecipeContent(a)) === JSON.stringify(normalizeRecipeContent(b))
}

/**
 * Whether the editor's `content` still says what the saved `recipe` says,
 * so leaving needs no question. Compared both as it would be saved
 * (forSaving) and as the editor opened it (forEditing): a recipe the editor
 * did not write may differ in either alone, e.g. one with steps whose
 * ingredients have no step, which forEditing puts at the first step.
 */
export function unchangedFrom(recipe: Recipe, content: RecipeContent): boolean {
  const saved = contentOf(recipe)
  return sameAfterCleanUp(saved, forSaving(content)) || sameAfterCleanUp(forEditing(saved), content)
}

/** The version of EditorState; a later one may add fields. */
const EDITOR_STATE_VERSION = 1

/**
 * Where the editor was, kept in the draft (`draft.editor`), so it opens
 * there again: the screen, the open step (0-based) and the line typed into
 * the ingredient field.
 */
export interface EditorState {
  v: typeof EDITOR_STATE_VERSION
  screen: 'steps' | 'end'
  active: number
  line: string
}

/**
 * The editor state stored in a draft if it fits `stepCount` steps, else the
 * start: the first step, or the end as the overview of a saved recipe.
 */
export function editorStateOf(
  stored: unknown,
  stepCount: number,
  screen: EditorState['screen'] = 'steps',
): EditorState {
  const start: EditorState = { v: EDITOR_STATE_VERSION, screen, active: 0, line: '' }
  if (typeof stored !== 'object' || stored === null) return start
  const s = stored as Partial<Record<keyof EditorState, unknown>>
  const fits =
    s.v === EDITOR_STATE_VERSION &&
    (s.screen === 'steps' || s.screen === 'end') &&
    Number.isInteger(s.active) &&
    (s.active as number) >= 0 &&
    (s.active as number) < stepCount &&
    typeof s.line === 'string'
  return fits
    ? ({ ...start, screen: s.screen, active: s.active, line: s.line } as EditorState)
    : start
}

/**
 * Whether a draft stored on this device changes the saved `recipe`: its
 * content says something else (unchangedFrom), it changes the image, or a
 * line is typed into its ingredient field. A draft of a recipe that is not
 * here (never saved, or gone) always counts. A change opened and left as it
 * was is none, e.g. one stored when the editor showed a step and then closed
 * without its leave guard (the app was closed).
 */
export function draftChanges(draft: RecipeDraft, recipe: Recipe | null): boolean {
  return !recipe || draft.imageChange !== undefined || draftChangesText(draft, recipe)
}

/**
 * Whether a draft changes anything but the image: its content or the typed
 * line, by the same rule. If it does not, it can take over the text of a
 * newer version and keep its image (ADR 0018, point 6).
 */
export function draftChangesText(draft: RecipeDraft, recipe: Recipe): boolean {
  const content = forEditing(draft.content)
  const { line } = editorStateOf(draft.editor, content.steps?.length ?? 0)
  return trimSpace(line) !== '' || !unchangedFrom(recipe, content)
}
