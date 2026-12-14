import { describe, expect, it } from 'vitest'

import pkg from '../../../package.json'
import { APP_VERSION, formatAppVersion } from '../appVersion'

describe('formatAppVersion', () => {
  it.each([
    { raw: '0.2.0', want: 'v0.2.0' },
    { raw: 'v0.2.0', want: 'v0.2.0' },
    { raw: ' 1.4.0 ', want: 'v1.4.0' },
    { raw: 'dev', want: 'dev' },
    { raw: '', want: 'dev' },
    { raw: '   ', want: 'dev' },
  ])('formats "$raw" as "$want"', ({ raw, want }) => {
    expect(formatAppVersion(raw)).toBe(want)
  })
})

describe('APP_VERSION', () => {
  it('exposes the formatted version from package.json', () => {
    // Compare against package.json, so a release bump needs no test change.
    expect(APP_VERSION).toBe(`v${pkg.version}`)
  })
})
