/** Formats a build-time version string for display (e.g. "0.2.0" -> "v0.2.0"). */
export function formatAppVersion(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === 'dev') return 'dev'
  return trimmed.startsWith('v') ? trimmed : `v${trimmed}`
}

/** Frontend version injected at build time from package.json (or APP_VERSION). */
export const APP_VERSION = formatAppVersion(__APP_VERSION__)
