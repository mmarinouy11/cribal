'use client'

import { useState } from 'react'
import Link from 'next/link'
import type { RunStatus } from '@prisma/client'
import { Table, THead, TBody, Th, Td } from '@/components/ui/table'
import { RunStatusBadge } from '@/components/ui/run-status-badge'
import { cn } from '@/lib/cn'
import { formatRelativeTime, formatDuration } from '@/lib/format'
import { formatMontevideoShortDateTime } from '@/lib/time-montevideo'
import type { FunnelStage } from '@/lib/runs/run-display'
import { CompanyBadge } from '@/components/company/company-badge'

export interface RunRowData {
  id: string
  startedAt: string // ISO
  finishedAt: string | null // ISO
  status: RunStatus
  typeLabel: string
  newInPeriod: number
  saved: number
  /** "· N ya cerradas (no se analizaron)", or null. */
  closedBeforeAiLabel: string | null
  funnel: FunnelStage[]
  /** "Todas mis empresas": the run's company (Empresa column). */
  companyName?: string
}

function RunFunnel({ stages }: { stages: FunnelStage[] }) {
  return (
    <ol className="space-y-1.5">
      {stages.map((stage) => (
        <li key={stage.key} className="flex items-center gap-3 text-sm">
          <span className="w-56 shrink-0 text-[#6b7280]">{stage.label}</span>
          <span
            className={cn(
              'tabular-nums font-medium',
              stage.tone === 'drop' ? 'text-[#b45309]' : 'text-[#0c1e3c]'
            )}
          >
            {stage.count}
          </span>
        </li>
      ))}
    </ol>
  )
}

function RunRow({ run, showCompany }: { run: RunRowData; showCompany: boolean }) {
  const [open, setOpen] = useState(false)
  const started = new Date(run.startedAt)
  const finished = run.finishedAt ? new Date(run.finishedAt) : null

  return (
    <>
      <tr className="hover:bg-[#f0f9ff]">
        <Td className="w-8 align-middle">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-label={open ? 'Ocultar detalle' : 'Ver detalle'}
            className="flex h-6 w-6 items-center justify-center rounded text-[#64748b] hover:bg-[#e0f2fe] hover:text-[#0c1e3c]"
          >
            <i className={cn('ti', open ? 'ti-chevron-down' : 'ti-chevron-right')} aria-hidden />
          </button>
        </Td>
        <Td className="whitespace-nowrap">
          <div className="font-medium text-[#0c1e3c]">{formatMontevideoShortDateTime(started)}</div>
          <div className="text-xs text-[#94a3b8]">{formatRelativeTime(started)}</div>
        </Td>
        {showCompany && (
          <Td>
            <CompanyBadge name={run.companyName ?? '—'} />
          </Td>
        )}
        <Td className="whitespace-nowrap text-[#334155]">{run.typeLabel}</Td>
        <Td className="tabular-nums text-[#334155]">{run.newInPeriod}</Td>
        <Td className="tabular-nums font-medium text-[#0c1e3c]">
          {run.saved}
          {run.closedBeforeAiLabel && (
            <span className="ml-1 whitespace-nowrap text-xs font-normal text-[#94a3b8]">{run.closedBeforeAiLabel}</span>
          )}
        </Td>
        <Td className="whitespace-nowrap text-[#6b7280]">{formatDuration(started, finished)}</Td>
        <Td>
          <RunStatusBadge status={run.status} />
        </Td>
      </tr>
      {open && (
        <tr className="bg-[#f8fafc]">
          <td colSpan={showCompany ? 8 : 7} className="px-4 py-4">
            <div className="rounded-lg border border-[#e0f2fe] bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-[0.4px] text-[#94a3b8]">
                  Embudo de la criba
                </h3>
                <Link
                  href={`/ejecuciones/${run.id}`}
                  className="text-xs font-medium text-[#06b6d4] hover:underline"
                >
                  Ver detalle completo →
                </Link>
              </div>
              <RunFunnel stages={run.funnel} />
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

export function RunsTable({ runs }: { runs: RunRowData[] }) {
  const showCompany = runs.some((r) => r.companyName !== undefined)
  return (
    <Table>
      <THead>
        <tr>
          <Th className="w-8" aria-label="Expandir">
            <span className="sr-only">Expandir</span>
          </Th>
          <Th>Fecha</Th>
          {showCompany && <Th>Empresa</Th>}
          <Th>Tipo</Th>
          <Th>Nuevas en el período</Th>
          <Th>Guardadas</Th>
          <Th>Duración</Th>
          <Th>Estado</Th>
        </tr>
      </THead>
      <TBody>
        {runs.map((run) => (
          <RunRow key={run.id} run={run} showCompany={showCompany} />
        ))}
      </TBody>
    </Table>
  )
}
