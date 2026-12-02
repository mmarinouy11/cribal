'use client'

import { useEffect, useState } from 'react'

export interface UtmFields {
  utmSource?: string
  utmMedium?: string
  utmCampaign?: string
  referrer?: string
}

/** Reads UTM params from the URL and the document referrer, once on mount. */
export function useUtm(): UtmFields {
  const [utm, setUtm] = useState<UtmFields>({})
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      setUtm({
        utmSource: params.get('utm_source') ?? undefined,
        utmMedium: params.get('utm_medium') ?? undefined,
        utmCampaign: params.get('utm_campaign') ?? undefined,
        referrer: document.referrer || undefined,
      })
    } catch {
      // no-op: analytics params are best-effort
    }
  }, [])
  return utm
}
