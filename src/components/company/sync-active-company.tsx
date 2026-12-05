'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { selectCompany } from '@/lib/actions/company-selection'

/**
 * Opening a record of another accessible company makes it the active company
 * silently (M6), instead of redirecting to the list. The action re-verifies
 * access; on success the page refreshes so the sidebar shows the new company.
 */
export function SyncActiveCompany({ companyId }: { companyId: string }) {
  const router = useRouter()
  const done = useRef(false)
  useEffect(() => {
    if (done.current) return
    done.current = true
    selectCompany(companyId)
      .then((result) => {
        if (result.ok) router.refresh()
      })
      .catch(() => undefined)
  }, [companyId, router])
  return null
}
