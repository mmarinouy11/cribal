'use client'

import { useEffect, useRef, useState } from 'react'
import { useCanManage } from '@/components/company/read-only-context'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Toast, type ToastType } from '@/components/ui/toast'
import { cn } from '@/lib/cn'
import {
  generateProposal,
  saveProposal,
  editProposalWithChat,
} from '@/lib/actions/proposals'
import type { ProposalBranding } from '@/lib/export/proposal-docx'
import { quoteDocument, unpricedItemCount, type QuoteExportLine } from '@/lib/quote/export'
import { completionMarkers } from '@/lib/proposal/markers'
import { pendingDataRequests } from '@/lib/compliance/checklist'
import type { TenderItem } from '@/lib/scraper/arce-parser'
import { AiMarkdown } from '@/components/ui/ai-markdown'

type Role = 'USER' | 'ASSISTANT'

interface ChatMessage {
  id: string
  role: Role
  content: string
}

interface InitialMessage {
  id: string
  role: Role
  content: string
}

interface ProposalGeneratorProps {
  opportunityId: string
  opportunity: {
    title: string
    organismo: string
  }
  branding: ProposalBranding
  savedProposal: string | null
  initialMessages: InitialMessage[]
  /** "Mi cotización" (MKT2): priced items go into the Word document as a table. */
  quoteLines?: QuoteExportLine[]
  items?: TenderItem[]
  /** The quote was saved after the text was generated (lib/proposal/stale.ts). */
  quoteChangedAfterText?: boolean
  /** The pliego asks for prices with VAT included: the Word table shows them so. */
  vatIncluded?: boolean
  /** What should be fixed before sending (quote errors, excluyentes pending): asks before exporting. */
  exportWarnings?: string[]
  /** Company data the pliego asks for (DATA requirements the proposal does not cover yet). */
  pliegoDataRequests?: { key: string; title: string }[]
}

const EDIT_SUGGESTIONS = [
  'Hacé la propuesta más formal',
  'Reformulá el párrafo de precio',
  'Resumí la propuesta a la mitad',
  'Reforzá la experiencia relevante',
]

export function ProposalGenerator({
  opportunityId,
  opportunity,
  branding,
  savedProposal,
  initialMessages,
  quoteLines = [],
  items = [],
  quoteChangedAfterText = false,
  vatIncluded = false,
  exportWarnings = [],
  pliegoDataRequests = [],
}: ProposalGeneratorProps) {
  const [proposal, setProposal] = useState<string>(savedProposal ?? '')
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages)
  const [input, setInput] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: ToastType } | null>(null)
  // Read-only (viewer or admin "ver como"): view and download only.
  const canManage = useCanManage()

  const editorRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const hasProposal = proposal.trim().length > 0
  // Recomputed from the server props, refreshed after every quote save.
  const quote = quoteDocument(quoteLines, items, { vatIncluded })
  const [confirmExport, setConfirmExport] = useState(false)
  const unpriced = quote ? unpricedItemCount(quoteLines, items) : 0
  const canExport = hasProposal || quote !== null
  // Data the AI could not take from any source (lib/proposal/markers.ts).
  const pendingData = completionMarkers(proposal)
  // …and what the pliego asks for that no marker names yet (one list, under the text).
  const pliegoPending = pendingDataRequests(pliegoDataRequests, pendingData)
  const toComplete = pendingData.length + pliegoPending.length

  // Auto-resize the proposal editor to fit its content.
  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, 320)}px`
  }, [proposal])

  // Keep the chat scrolled to the newest message.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages, isSending])

  async function runGeneration() {
    if (isGenerating) return
    if (hasProposal && !window.confirm('¿Regenerar? Se reemplazará la propuesta actual.')) {
      return
    }
    setIsGenerating(true)
    try {
      const result = await generateProposal(opportunityId)
      if (!result.ok) {
        setToast({ message: result.message, type: 'error' })
        return
      }
      setProposal(result.data)
      setToast({ message: 'Propuesta generada', type: 'success' })
    } catch {
      setToast({ message: 'No se pudo generar la propuesta', type: 'error' })
    } finally {
      setIsGenerating(false)
    }
  }

  async function handleSave() {
    setIsSaving(true)
    try {
      const result = await saveProposal(opportunityId, proposal)
      setToast(
        result.ok
          ? { message: 'Borrador guardado', type: 'success' }
          : { message: result.message, type: 'error' }
      )
    } catch {
      setToast({ message: 'No se pudo guardar el borrador', type: 'error' })
    } finally {
      setIsSaving(false)
    }
  }

  async function handleExport(force = false) {
    if (!canExport) return
    if (!force && exportWarnings.length > 0) {
      setConfirmExport(true)
      return
    }
    setConfirmExport(false)
    try {
      const { exportProposalToDocx } = await import('@/lib/export/proposal-docx')
      await exportProposalToDocx(proposal, opportunity, branding, quote)
    } catch {
      setToast({ message: 'No se pudo exportar a Word', type: 'error' })
    }
  }

  async function sendInstruction() {
    const text = input.trim()
    if (!text || isSending) return

    setIsSending(true)
    setInput('')
    const optimistic: ChatMessage = { id: `temp-${Date.now()}`, role: 'USER', content: text }
    setMessages((prev) => [...prev, optimistic])

    try {
      const history = messages.map((m) => ({ role: m.role, content: m.content }))
      const result = await editProposalWithChat(opportunityId, proposal, text, history)
      if (!result.ok) {
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id))
        setInput(text)
        setToast({ message: result.message, type: 'error' })
        return
      }
      const { updatedProposal, assistantMessage } = result.data
      setProposal(updatedProposal)
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'ASSISTANT', content: assistantMessage },
      ])
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id))
      setInput(text)
      setToast({ message: 'No se pudo aplicar el cambio', type: 'error' })
    } finally {
      setIsSending(false)
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void sendInstruction()
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_380px]">
      {/* Left: proposal editor */}
      <div className="rounded-xl border border-[#e0f2fe] bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-[#e0f2fe] px-5 py-4">
          <h2 className="flex items-center gap-2 font-semibold text-[#0c1e3c]">
            <i className="ti ti-file-text text-[#06b6d4]" aria-hidden />
            Propuesta
          </h2>
        </div>

        <div className="space-y-4 p-5">
          {canManage && !hasProposal && (
            <p className="text-sm text-[#6b7280]">
              Generá un borrador de propuesta con IA a partir del perfil de tu empresa y los
              detalles de esta licitación. Después podés editarlo directamente o pedirle cambios
              al asistente.
            </p>
          )}

          {quoteChangedAfterText && hasProposal && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-[#92400e]"
            >
              <span>
                La cotización cambió después de generar el texto: regeneralo para que la sección económica quede
                coherente.
              </span>
              {canManage && (
                <Button variant="secondary" onClick={() => void runGeneration()} disabled={isGenerating}>
                  {isGenerating ? 'Generando…' : 'Regenerar'}
                </Button>
              )}
            </div>
          )}

          <textarea
            ref={editorRef}
            value={proposal}
            onChange={(e) => setProposal(e.target.value)}
            readOnly={!canManage}
            placeholder="El texto de la propuesta aparecerá acá. Generalo con IA o escribilo vos."
            className="min-h-[320px] w-full resize-none rounded-lg border border-[#e0f2fe] px-4 py-3 text-sm leading-relaxed text-[#0c1e3c] outline-none focus:border-[#06b6d4] focus:ring-1 focus:ring-[#06b6d4]"
          />

          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Button onClick={() => void runGeneration()} disabled={isGenerating}>
                {isGenerating ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    Generando…
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2">
                    <i className="ti ti-sparkles" aria-hidden />
                    {hasProposal ? 'Regenerar con IA' : 'Generar con IA'}
                  </span>
                )}
              </Button>
            )}
            <Button variant="secondary" onClick={() => void handleExport()} disabled={!canExport}>
              <span className="inline-flex items-center gap-2">
                <i className="ti ti-download" aria-hidden />
                Descargar Word
              </span>
            </Button>
            {canManage && (
              <Button variant="secondary" onClick={() => void handleSave()} disabled={isSaving}>
                {isSaving ? 'Guardando…' : 'Guardar'}
              </Button>
            )}
          </div>
          {toComplete > 0 && (
            <div
              id="datos-para-completar"
              role="status"
              className="scroll-mt-24 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-[#92400e]"
            >
              <p className="font-medium">
                Hay {toComplete} {toComplete === 1 ? 'dato' : 'datos'} para completar antes de enviar
              </p>
              {pendingData.length > 0 && (
                <>
                  <ul className="mt-1 list-disc pl-5 text-xs">
                    {pendingData.map((label) => (
                      <li key={label}>{label}</li>
                    ))}
                  </ul>
                  <p className="mt-1 text-xs">
                    Reemplazá cada [COMPLETAR: …] en el texto; en el Word quedan resaltados en amarillo.
                  </p>
                </>
              )}
              {pliegoPending.length > 0 && (
                <>
                  <p className="mt-2 text-xs font-medium">El pliego pide:</p>
                  <ul className="mt-0.5 list-disc pl-5 text-xs">
                    {pliegoPending.map((r) => (
                      <li key={r.key}>
                        {r.title}{' '}
                        <a href="/perfil" className="underline">
                          cargarlo en Mi empresa
                        </a>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {quote ? (
            <p className="text-xs text-[#6b7280]">
              El documento incluye la tabla de cotización ({quote.rows.length}{' '}
              {quote.rows.length === 1 ? 'ítem' : 'ítems'}).
              {unpriced > 0 && (
                <span className="ml-1 font-medium text-[#b45309]">
                  Hay {unpriced} {unpriced === 1 ? 'ítem' : 'ítems'} sin precio; no van a aparecer en el documento.
                </span>
              )}
            </p>
          ) : (
            items.length > 0 && (
              <p className="text-xs text-[#6b7280]">
                Todavía no cotizaste ningún ítem: el documento no incluye tabla de precios.
              </p>
            )
          )}
        </div>
      </div>

      {/* Right: proposal-editing assistant */}
      <div className="flex h-[70vh] min-h-[520px] flex-col overflow-hidden rounded-xl border border-[#e0f2fe] bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-[#e0f2fe] bg-[#f8fafc] px-4 py-3 text-sm">
          <i className="ti ti-message-chatbot text-[#06b6d4]" aria-hidden />
          <span className="font-medium text-[#0c1e3c]">Asistente de propuesta</span>
        </div>

        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {messages.length === 0 && (
            <MessageBubble role="ASSISTANT">
              <p>
                Pedime cambios sobre la propuesta y la voy actualizando. Por ejemplo:
              </p>
              <ul className="mt-2 list-disc pl-5">
                {EDIT_SUGGESTIONS.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </MessageBubble>
          )}

          {messages.map((m) => (
            <MessageBubble key={m.id} role={m.role}>
              {m.role === 'ASSISTANT' ? (
                <AiMarkdown>{m.content}</AiMarkdown>
              ) : (
                <span className="whitespace-pre-wrap">{m.content}</span>
              )}
            </MessageBubble>
          ))}

          {isSending && (
            <div className="flex items-center gap-2 text-sm text-[#6b7280]">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#06b6d4] border-t-transparent" />
              Actualizando propuesta…
            </div>
          )}
        </div>

        {canManage && messages.length === 0 && (
          <div className="border-t border-[#e0f2fe] px-4 pt-3">
            <div className="mb-2 text-xs font-medium text-[#6b7280]">Sugerencias</div>
            <div className="flex flex-wrap gap-2">
              {EDIT_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setInput(s)
                    inputRef.current?.focus()
                  }}
                  className="rounded-full border border-[#e0f2fe] bg-[#f0f9ff] px-3 py-1 text-xs text-[#0e7490] transition-colors hover:bg-[#e0f2fe]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="border-t border-[#e0f2fe] p-3">
          {!canManage ? (
            <div className="py-2 text-center text-sm text-[#6b7280]">
              Solo lectura: no se pueden pedir cambios.
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                rows={1}
                disabled={isSending}
                placeholder="Pedí un cambio a la propuesta…"
                className="max-h-28 flex-1 resize-none rounded-lg border border-[#e0f2fe] px-3 py-2 text-sm text-[#0c1e3c] focus:border-[#06b6d4] focus:outline-none disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => void sendInstruction()}
                disabled={isSending || input.trim().length === 0}
                className="flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[#0c1e3c] px-4 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {isSending ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                ) : (
                  <>
                    Enviar
                    <span aria-hidden>→</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmExport}
        title="Antes de exportar"
        confirmLabel="Exportar igual"
        onConfirm={() => void handleExport(true)}
        onCancel={() => setConfirmExport(false)}
      >
        <p className="text-sm text-[#475569]">Hay puntos del pliego sin resolver:</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#991b1b]">
          {exportWarnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      </ConfirmDialog>

      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </div>
  )
}

function MessageBubble({ role, children }: { role: Role; children: React.ReactNode }) {
  const isUser = role === 'USER'
  return (
    <div className={cn('flex gap-2', isUser ? 'flex-row-reverse' : 'flex-row')}>
      <div
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
          isUser ? 'bg-[#0c1e3c] text-white' : 'bg-[#e0f2fe] text-[#0e7490]'
        )}
        aria-hidden
      >
        {isUser ? 'U' : 'A'}
      </div>
      <div className={cn('max-w-[80%]', isUser ? 'text-right' : 'text-left')}>
        <div
          className={cn(
            'inline-block rounded-2xl px-4 py-2 text-sm',
            isUser
              ? 'bg-[#0c1e3c] text-[#f0f9ff]'
              : 'border border-[#e0f2fe] bg-[#f0f9ff] text-[#0c1e3c]'
          )}
        >
          {children}
        </div>
      </div>
    </div>
  )
}
