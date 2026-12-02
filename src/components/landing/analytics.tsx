'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { track, type TrackProps } from '@/lib/track'

/** Fires a one-off `landing_view` on mount. Rendered once per public page. */
export function LandingAnalytics() {
  useEffect(() => {
    track('landing_view')
  }, [])
  return null
}

/**
 * A Link that fires a tracking event on click. Used for CTAs so the page sections
 * can stay server components while still reporting clicks.
 */
export function TrackedLink({
  href,
  event,
  eventProps,
  className,
  children,
}: {
  href: string
  event?: string
  eventProps?: TrackProps
  className?: string
  children: React.ReactNode
}) {
  return (
    <Link
      href={href}
      className={className}
      onClick={() => {
        if (event) track(event, eventProps)
      }}
    >
      {children}
    </Link>
  )
}
