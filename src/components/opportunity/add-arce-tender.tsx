'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { useCanManage } from '@/components/company/read-only-context'
import { addArceTenderManually } from '@/lib/actions/manual-opportunity'
import type { ClosedAnswer } from '@/lib/opportunities/manual-add'

type ModalState =
  | { kind: 'idle' }
  | { kind: 'existing'; opportunityId: string; message: string }
  /** OPP-MANUAL2: closed; "Agregar igual" first (asking = false), then "¿Te presentaste?". */
  | { kind: 'closed'; message: string; addAnyway: string; asking: boolean }
  | { kind: 'error'; message: string }

/**
 * OPP-MANUAL: "Agregar llamado de ARCE" — a button that opens a modal with one
 * field (number or link). Loading → "Leyendo el llamado en ARCE…"; created →
 * goes to the new opportunity; already followed → link to it; any refusal →
 * the reason. OPP-MANUAL2: a closed call says so, offers "Agregar igual" and
 * asks "¿Te presentaste a este llamado?" before adding it. Hidden for users
 * who cannot manage the company.
 */
export function AddArceTender() {
  const canManage = useCanManage()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [state, setState] = useState<ModalState>({ kind: 'idle' })
  const [isPending, startTransition] = useTransition()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !isPending) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, isPending])

  if (!canManage) return null

  function openModal() {
    setValue('')
    setState({ kind: 'idle' })
    setOpen(true)
  }

  function submit(closedAnswer: ClosedAnswer | null = null) {
    if (!value.trim() || isPending) return
    if (!closedAnswer) setState({ kind: 'idle' })
    startTransition(async () => {
      const result = await addArceTenderManually(value, closedAnswer)
      if (!result.ok) {
        setState({ kind: 'error', message: result.message })
        return
      }
      const outcome = result.data
      if (outcome.kind === 'created') {
        router.push(`/oportunidades/${outcome.opportunityId}?agregada=1`)
        return
      }
      if (outcome.kind === 'existing') {
        setState({ kind: 'existing', opportunityId: outcome.opportunityId, message: outcome.message })
        return
      }
      if (outcome.kind === 'closed') {
        setState({ kind: 'closed', message: outcome.message, addAnyway: outcome.addAnyway, asking: false })
        return
      }
      setState({ kind: 'error', message: outcome.message })
    })
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={openModal}>
        Agregar llamado de ARCE
      </Button>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="presentation"
          onClick={() => !isPending && setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Agregar llamado de ARCE"
            className="w-full max-w-md rounded-xl border border-[#e0f2fe] bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-base font-semibold text-[#0c1e3c]">Agregar llamado de ARCE</h2>
            <p className="mt-1 text-sm text-[#6b7280]">
              Pegá el número del llamado o su link de comprasestatales.gub.uy. Lo analizamos para tu empresa y lo
              sumamos a tus oportunidades.
            </p>
            <form
              className="mt-4"
              onSubmit={(e) => {
                e.preventDefault()
                // Enter on a closed call does not add it: the question needs an answer.
                if (state.kind !== 'closed') submit()
              }}
            >
              <label htmlFor="arce-tender-input" className="sr-only">
                Número o link del llamado
              </label>
              <input
                id="arce-tender-input"
                ref={inputRef}
                type="text"
                inputMode="url"
                autoComplete="off"
                value={value}
                onChange={(e) => {
                  setValue(e.target.value)
                  if (state.kind === 'closed') setState({ kind: 'idle' })
                }}
                disabled={isPending}
                placeholder="1395077 o https://www.comprasestatales.gub.uy/consultas/detalle/id/1395077"
                className="w-full rounded-lg border border-[#cbd5e1] px-3 py-2 text-sm text-[#0c1e3c] placeholder:text-[#94a3b8] focus:border-[#06b6d4] focus:outline-none focus:ring-2 focus:ring-[#06b6d4]/20 disabled:bg-[#f8fafc]"
              />

              <div className="mt-3 min-h-[20px] text-sm" aria-live="polite">
                {isPending && (
                  <p className="flex items-center gap-2 text-[#0e7490]">
                    <span
                      aria-hidden
                      className="inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent"
                    />
                    Leyendo el llamado en ARCE…
                  </p>
                )}
                {!isPending && state.kind === 'existing' && (
                  <p className="text-[#0c1e3c]">
                    {state.message}{' '}
                    <Link href={`/oportunidades/${state.opportunityId}`} className="font-medium text-[#0e7490] underline">
                      Ver la oportunidad
                    </Link>
                  </p>
                )}
                {state.kind === 'closed' && (
                  <div className="space-y-2">
                    <p className="text-[#b45309]">
                      {state.message} <span className="text-[#0c1e3c]">{state.addAnyway}</span>
                    </p>
                    {state.asking && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[#0c1e3c]">¿Te presentaste a este llamado?</span>
                        <Button type="button" size="sm" onClick={() => submit('BID')} disabled={isPending}>
                          Sí
                        </Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => submit('NO_BID')} disabled={isPending}>
                          No
                        </Button>
                      </div>
                    )}
                  </div>
                )}
                {!isPending && state.kind === 'error' && <p className="text-[#b91c1c]">{state.message}</p>}
              </div>

              <div className="mt-4 flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={isPending}>
                  Cancelar
                </Button>
                {state.kind === 'closed' ? (
                  !state.asking && (
                    <Button type="button" onClick={() => setState({ ...state, asking: true })} disabled={isPending}>
                      Agregar igual
                    </Button>
                  )
                ) : (
                  <Button type="submit" disabled={isPending || !value.trim()}>
                    Agregar
                  </Button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}

/** Discreet marker of an opportunity the user added by hand. */
export function ManualOriginBadge({ className }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border border-[#e2e8f0] bg-[#f8fafc] px-1.5 py-px text-[10px] font-medium text-[#64748b] ${className ?? ''}`}
      title="Lo agregaste a mano desde ARCE"
    >
      Agregada por vos
    </span>
  )
}
