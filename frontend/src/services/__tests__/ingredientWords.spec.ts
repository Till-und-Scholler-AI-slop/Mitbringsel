import { describe, expect, it } from 'vitest'

import {
  NAMED_BY_COMPOUND,
  NAMED_BY_NOUN,
  NAMED_IN_FULL,
  namedIn,
  NOT_NAMED,
  textWords,
} from '../ingredientWords'

describe('namedIn', () => {
  it.each([
    // The whole name, also with other endings.
    ['Butter', 'Die Butter schmelzen.', NAMED_IN_FULL],
    ['rote Linsen', 'Die roten Linsen waschen.', NAMED_IN_FULL],
    ['Ei', 'Die Eier trennen.', NAMED_IN_FULL],
    ['Eier', 'Das Ei trennen.', NAMED_IN_FULL],
    ['Äpfel', 'Den Apfel schälen.', NAMED_IN_FULL],
    ['Apfel', 'Mit den Äpfeln mischen.', NAMED_IN_FULL],
    ['Zwiebel', 'ZWIEBELN würfeln', NAMED_IN_FULL],
    ['Salz', 'Kräftig salzen.', NAMED_IN_FULL],
    ['Cashew-Kerne', 'Die Cashewkerne rösten.', NAMED_IN_FULL],
    ['Crème fraîche', 'Mit Crème fraîche verrühren.', NAMED_IN_FULL],
    ['Soße', 'Die Sosse aufkochen.', NAMED_IN_FULL],
    ['Ei (Größe M)', 'Das Ei trennen.', NAMED_IN_FULL],
    ['Hack (halb Rind (oder mehr))', 'Das Hack anbraten.', NAMED_IN_FULL],
    // Its noun.
    ['rote Linsen', 'Die Linsen waschen.', NAMED_BY_NOUN],
    ['geriebener Käse', 'Den Käse darüberstreuen.', NAMED_BY_NOUN],
    ['Salz und Pfeffer', 'Mit Pfeffer würzen.', NAMED_BY_NOUN],
    ['Butter für die Form', 'Mit Butter einfetten.', NAMED_BY_NOUN],
    ['Paprikapulver edelsüß', 'Das Paprikapulver zugeben.', NAMED_BY_NOUN],
    ['Eier Größe M', 'Die Eier trennen.', NAMED_BY_NOUN],
    ['Basilikum Blätter', 'Mit Basilikum bestreuen.', NAMED_BY_NOUN],
    // A verb counts one less than the noun, an adjective does not.
    ['Hack', 'Die Zwiebel schälen und hacken.', NAMED_BY_NOUN],
    ['Meersalz oder Salz', 'Das Wasser salzen.', NAMED_BY_COMPOUND],
    ['Rote Linsen', 'Mit den roten Linsen mischen.', NAMED_IN_FULL],
    // The end of a compound, on either side.
    ['Gemüsebrühe', 'Die Brühe zugeben.', NAMED_BY_COMPOUND],
    ['Olivenöl', 'Im Öl glasig dünsten.', NAMED_BY_COMPOUND],
    ['Lasagneplatten', 'Die Platten schichten.', NAMED_BY_COMPOUND],
    ['Öl', 'Das Rapsöl erhitzen.', NAMED_BY_COMPOUND],
    ['Nudeln', 'Die Bandnudeln kochen.', NAMED_BY_COMPOUND],
    // Not the start of one, and no word that only looks alike.
    ['Tomatenmark', 'Die Tomaten zugeben.', NOT_NAMED],
    ['Tomaten', 'Das Tomatenmark anrösten.', NOT_NAMED],
    ['Ei', 'Den Brei rühren.', NOT_NAMED],
    ['Eis', 'Den Reis und den Kreis.', NOT_NAMED],
    ['Öl', 'Den Alkohol verkochen lassen.', NOT_NAMED],
    ['Stärke', 'Bei starker Hitze braten.', NOT_NAMED],
    ['Koriander', 'Der Ofen ist heiß. Die andere Hälfte warm stellen.', NOT_NAMED],
    ['Butter', '', NOT_NAMED],
    ['3 %', 'Drei % davon.', NOT_NAMED],
    // Typed in small letters.
    ['Zwiebel', 'zwiebeln in öl anbraten', NAMED_IN_FULL],
    ['Olivenöl', 'zwiebeln in öl anbraten', NAMED_BY_COMPOUND],
  ])('German: "%s" in "%s"', (name, text, want) => {
    expect(namedIn(textWords(text), name)).toBe(want)
  })

  it.each([
    ['onion', 'Chop the onions and fry them.', NAMED_IN_FULL],
    ['cherries', 'Pit the cherry and add it to the bowl.', NAMED_IN_FULL],
    ['bay leaf', 'Add the bay leaves to the pot.', NAMED_IN_FULL],
    ['olive oil', 'Heat the oil in a pan.', NAMED_BY_NOUN],
    ['Dijon mustard', 'Whisk the mustard with the honey.', NAMED_BY_NOUN],
    ['garlic cloves', 'Add the garlic to the pan.', NAMED_BY_NOUN],
    ['cloves of garlic', 'Add the garlic to the pan.', NAMED_BY_NOUN],
    ['chicken breasts', 'Season the chicken with salt.', NAMED_BY_NOUN],
    ['butter for the pan', 'Grease the tin with butter.', NAMED_BY_NOUN],
    ['olive oil plus extra', 'Heat the oil in a pan.', NAMED_BY_NOUN],
    ['Parmesan cheese', 'Garnish with parmesan.', NAMED_BY_NOUN],
    ['Parmesan cheese', 'Garnish with the cheese.', NAMED_BY_NOUN],
    ['beef mince (or half pork', 'Brown the beef.', NAMED_BY_NOUN],
    ['tomato paste', 'Chop the tomatoes.', NOT_NAMED],
    ['buttermilk', 'Pour the milk into the bowl.', NAMED_BY_COMPOUND],
    ['pepper', 'Two pancakes per person and a lot of fun.', NOT_NAMED],
    ['corn', 'Fold the corner of the dough.', NOT_NAMED],
  ])('English: "%s" in "%s"', (name, text, want) => {
    expect(namedIn(textWords(text), name)).toBe(want)
  })
})
