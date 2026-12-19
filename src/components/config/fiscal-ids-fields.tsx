'use client'

import { useState } from 'react'
import {
  MOVE_TO_RUT_ACTION,
  MOVE_TO_RUT_SUGGESTION,
  normalizeRutInput,
  suggestMoveToRut,
  validateFiscalIds,
} from '@/lib/rut-uy'

// PERFIL2: razón social + RUT inputs with the shared validation (lib/rut-uy):
// inline errors once a field was left or the form was submitted, and the
// "moverlo al RUT" suggestion when the razón social holds a RUT.

export type FiscalField = 'legalName' | 'rut'

export function FiscalIdsFields({
  legalName,
  rut,
  required,
  showErrors,
  inputClass,
  labelClass = 'mb-1 block text-sm font-medium text-[#0c1e3c]',
  onChange,
}: {
  legalName: string
  rut: string
  /** New companies: both are required. */
  required: boolean
  /** Show every error (after a submit attempt). */
  showErrors: boolean
  inputClass: string
  labelClass?: string
  onChange: (field: FiscalField, value: string) => void
}) {
  const [touched, setTouched] = useState<Record<FiscalField, boolean>>({ legalName: false, rut: false })
  const result = validateFiscalIds({ legalName, rut }, required)
  const show = (field: FiscalField) => showErrors || touched[field]
  const legalNameError = show('legalName') ? result.legalNameError : null
  const rutError = show('rut') ? result.rutError : null
  const suggestMove = suggestMoveToRut(legalName, rut)
  const mark = required ? ' *' : ''

  return (
    <div className="space-y-4">
      <div>
        <label className={labelClass} htmlFor="fiscal-legal-name">
          Razón social{mark}
        </label>
        <input
          id="fiscal-legal-name"
          type="text"
          value={legalName}
          onChange={(e) => onChange('legalName', e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, legalName: true }))}
          placeholder="Ej: Acme Tecnología S.A."
          aria-invalid={legalNameError !== null}
          className={inputClass}
        />
        {suggestMove ? (
          <div className="mt-2 flex flex-wrap items-center gap-3 rounded-lg border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-sm text-[#92400e]">
            <span>{MOVE_TO_RUT_SUGGESTION}</span>
            <button
              type="button"
              onClick={() => {
                onChange('rut', normalizeRutInput(legalName))
                onChange('legalName', '')
              }}
              className="rounded-md border border-[#f59e0b] bg-white px-2.5 py-1 text-xs font-medium text-[#92400e] hover:bg-[#fef3c7]"
            >
              {MOVE_TO_RUT_ACTION}
            </button>
          </div>
        ) : (
          legalNameError && <p className="mt-1 text-xs text-red-600">{legalNameError}</p>
        )}
      </div>
      <div>
        <label className={labelClass} htmlFor="fiscal-rut">
          RUT{mark}
        </label>
        <input
          id="fiscal-rut"
          type="text"
          inputMode="numeric"
          value={rut}
          onChange={(e) => onChange('rut', e.target.value)}
          onBlur={() => setTouched((t) => ({ ...t, rut: true }))}
          placeholder="12 dígitos"
          aria-invalid={rutError !== null}
          className={inputClass}
        />
        {rutError && <p className="mt-1 text-xs text-red-600">{rutError}</p>}
      </div>
    </div>
  )
}
