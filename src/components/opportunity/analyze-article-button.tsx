'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { analyzeMarketArticle } from '@/lib/actions/market'
import { READ_ONLY_TOOLTIP, type ReadOnlyReason } from '@/lib/market/launch'

/**
 * "Analizar este artículo": analyses one article code that did not fit in the
 * analysis and adds it without touching the rest. While it runs (or right after
 * the click) it shows "Analizando este artículo…"; the panel polls until done.
 */
export function AnalyzeArticleButton({
  opportunityId,
  articleCode,
  running,
  failed,
  block,
}: {
  opportunityId: string
  articleCode: string
  running: boolean
  failed: string | null
  block: ReadOnlyReason | null
}) {
  const router = useRouter()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (running || starting) {
    return (
      <p className="mt-2 flex items-center gap-2 text-sm text-[#0c1e3c]" role="status">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
        Analizando este artículo…
      </p>
    )
  }

  async function start() {
    setStarting(true)
    setError(null)
    try {
      const result = await analyzeMarketArticle(opportunityId, articleCode)
      if (!result.ok) setError(result.message)
      router.refresh()
    } catch {
      setError('No se pudo analizar este artículo')
    } finally {
      setStarting(false)
    }
  }

  const message = error ?? failed
  return (
    <div className="mt-2">
      {block ? (
        <span className="inline-block cursor-not-allowed" title={READ_ONLY_TOOLTIP[block]}>
          <Button variant="secondary" disabled aria-disabled="true">
            Analizar este artículo
          </Button>
        </span>
      ) : (
        <Button variant="secondary" onClick={() => void start()}>
          Analizar este artículo
        </Button>
      )}
      {message && <p className="mt-1 text-xs text-[#b91c1c]">{message}</p>}
    </div>
  )
}
