'use client'

import { useState, type FormEvent } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { OpportunityStatus } from '@prisma/client'
import { CATEGORY_OPTIONS } from '@/components/ui/category-badge'
import { STATUS_META } from '@/lib/opportunities/opportunity-status'
import type { OpportunityTab } from '@/components/opportunity/opportunity-tabs'

const SCORE_OPTIONS = [6, 7, 8, 9]

// "Estado" sub-filter shown only in the Activas tab.
const ACTIVE_FILTER_STATUSES: OpportunityStatus[] = [
  OpportunityStatus.NUEVA,
  OpportunityStatus.PROCESANDO,
  OpportunityStatus.PENDIENTE_RESPUESTA,
  OpportunityStatus.OFERTADA,
]

export function OpportunitiesFilters({
  tab,
  companies,
}: {
  tab: OpportunityTab
  /** "Todas mis empresas": the companies in scope, for the Empresa filter. */
  companies?: { id: string; name: string }[]
}) {
  const router = useRouter()
  const searchParams = useSearchParams()

  const minScore = searchParams.get('minScore') ?? ''
  const category = searchParams.get('category') ?? ''
  const estado = searchParams.get('estado') ?? ''
  const empresa = searchParams.get('empresa') ?? ''
  const [search, setSearch] = useState(searchParams.get('q') ?? '')

  function pushParams(mutate: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString())
    mutate(params)
    params.delete('page') // Reset to first page whenever a filter changes.
    router.push(`/oportunidades?${params.toString()}`)
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    pushParams((params) => {
      if (search) params.set('q', search)
      else params.delete('q')
    })
  }

  function clearFilters() {
    setSearch('')
    // Keep the current tab; drop the filters.
    router.push(`/oportunidades?tab=${tab}`)
  }

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-[#e0f2fe] bg-[#f8fafc] px-4 py-3">
      {companies && companies.length > 0 && (
        <label className="flex flex-col text-xs font-medium text-[#6b7280]">
          Empresa
          <select
            value={empresa}
            onChange={(e) =>
              pushParams((params) => {
                if (e.target.value) params.set('empresa', e.target.value)
                else params.delete('empresa')
              })
            }
            className="mt-1 h-9 max-w-[220px] rounded-lg border border-[#e0f2fe] bg-white px-3 text-sm text-[#0c1e3c]"
          >
            <option value="">Todas</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {tab === 'activas' && (
        <label className="flex flex-col text-xs font-medium text-[#6b7280]">
          Estado
          <select
            value={estado}
            onChange={(e) =>
              pushParams((params) => {
                if (e.target.value) params.set('estado', e.target.value)
                else params.delete('estado')
              })
            }
            className="mt-1 h-9 rounded-lg border border-[#e0f2fe] bg-white px-3 text-sm text-[#0c1e3c]"
          >
            <option value="">Todos</option>
            {ACTIVE_FILTER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_META[value].label}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="flex flex-col text-xs font-medium text-[#6b7280]">
        Puntaje mínimo
        <select
          value={minScore}
          onChange={(e) =>
            pushParams((params) => {
              if (e.target.value) params.set('minScore', e.target.value)
              else params.delete('minScore')
            })
          }
          className="mt-1 h-9 rounded-lg border border-[#e0f2fe] bg-white px-3 text-sm text-[#0c1e3c]"
        >
          <option value="">Todos</option>
          {SCORE_OPTIONS.map((score) => (
            <option key={score} value={score}>
              {score}+
            </option>
          ))}
        </select>
      </label>

      <label className="flex flex-col text-xs font-medium text-[#6b7280]">
        Categoría
        <select
          value={category}
          onChange={(e) =>
            pushParams((params) => {
              if (e.target.value) params.set('category', e.target.value)
              else params.delete('category')
            })
          }
          className="mt-1 h-9 rounded-lg border border-[#e0f2fe] bg-white px-3 text-sm text-[#0c1e3c]"
        >
          <option value="">Todas</option>
          {CATEGORY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <form onSubmit={handleSearch} className="flex flex-1 flex-col text-xs font-medium text-[#6b7280]">
        Buscar
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Pedido u organismo…"
          className="mt-1 h-9 min-w-[200px] rounded-lg border border-[#e0f2fe] bg-white px-3 text-sm text-[#0c1e3c]"
        />
      </form>

      <button
        type="button"
        onClick={clearFilters}
        className="h-9 self-end text-[13px] text-[#06b6d4] hover:underline"
      >
        Limpiar filtros
      </button>
    </div>
  )
}
