// Tiny analytics abstraction. No-ops unless a cookieless Plausible script is
// present (loaded only when NEXT_PUBLIC_PLAUSIBLE_DOMAIN is set, see layout). No
// personal data is ever sent — only the event name and small, non-PII props.

export type TrackProps = Record<string, string | number | boolean | undefined>

interface PlausibleWindow {
  plausible?: (event: string, options?: { props?: TrackProps }) => void
}

export function track(event: string, props?: TrackProps): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as PlausibleWindow
  if (typeof w.plausible === 'function') {
    w.plausible(event, props ? { props } : undefined)
  }
}
