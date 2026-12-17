'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import type { KeywordSuggestionsResult } from '@/lib/actions/keyword-suggestions'

// CRIBA2.1 Part 4: the suggested changes with checkboxes (all ticked to start).
// "Aplicar" hands the accepted ones back to the form; nothing is saved until
// the user presses "Guardar".

export interface AcceptedSuggestions {
  add: string[]
  remove: string[]
  addExclusions: string[]
}

function CheckList({
  title,
  helper,
  items,
  checked,
  onToggle,
}: {
  title: string
  helper?: string
  items: { key: string; label: string }[]
  checked: Set<string>
  onToggle: (key: string) => void
}) {
  if (items.length === 0) return null
  return (
    <div>
      <p className="font-medium text-[#0c1e3c]">
        {title} ({items.length})
      </p>
      {helper && <p className="text-xs text-[#6b7280]">{helper}</p>}
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
        {items.map((item) => (
          <li key={item.key}>
            <label className="flex cursor-pointer items-center gap-1.5 text-sm text-[#334155]">
              <input
                type="checkbox"
                checked={checked.has(item.key)}
                onChange={() => onToggle(item.key)}
                className="h-4 w-4 rounded border-[#cbd5e1] text-[#06b6d4] focus:ring-[#06b6d4]"
              />
              {item.label}
            </label>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function KeywordSuggestionsPanel({
  suggestions,
  onApply,
  onDiscard,
}: {
  suggestions: KeywordSuggestionsResult
  onApply: (accepted: AcceptedSuggestions) => void
  onDiscard: () => void
}) {
  const [add, setAdd] = useState(() => new Set(suggestions.add))
  const [remove, setRemove] = useState(() => new Set(suggestions.remove.map((r) => r.term)))
  const [exclusions, setExclusions] = useState(() => new Set(suggestions.addExclusions))

  const toggle = (setter: (update: (prev: Set<string>) => Set<string>) => void) => (key: string) =>
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const nothing = suggestions.add.length === 0 && suggestions.remove.length === 0 && suggestions.addExclusions.length === 0

  return (
    <div className="rounded-xl border border-blue-200 bg-blue-50 p-5">
      <h3 className="font-semibold text-[#0c1e3c]">Palabras clave sugeridas</h3>
      <p className="mt-1 text-sm text-[#334155]">
        Marcá las que quieras aplicar. Los cambios se guardan cuando apretás «Guardar».
      </p>
      {nothing ? (
        <p className="mt-4 text-sm text-[#334155]">Tus palabras clave ya están bien: no hay nada para sugerir.</p>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          <CheckList
            title="Para agregar"
            items={suggestions.add.map((term) => ({ key: term, label: term }))}
            checked={add}
            onToggle={toggle(setAdd)}
          />
          <CheckList
            title="Para quitar"
            helper="Palabras sueltas con más de un significado: traen llamados que no son de tu rubro."
            items={suggestions.remove.map((r) => ({
              key: r.term,
              label: r.replacement ? `${r.term} (mejor: «${r.replacement}»)` : r.term,
            }))}
            checked={remove}
            onToggle={toggle(setRemove)}
          />
          <CheckList
            title="Exclusiones para agregar"
            helper="Llamados con estos términos se descartan (salvo que tu palabra clave esté en el objeto)."
            items={suggestions.addExclusions.map((term) => ({ key: term, label: term }))}
            checked={exclusions}
            onToggle={toggle(setExclusions)}
          />
        </div>
      )}
      <div className="mt-4 flex gap-2">
        {!nothing && (
          <Button
            type="button"
            onClick={() =>
              onApply({
                add: suggestions.add.filter((t) => add.has(t)),
                remove: suggestions.remove.map((r) => r.term).filter((t) => remove.has(t)),
                addExclusions: suggestions.addExclusions.filter((t) => exclusions.has(t)),
              })
            }
          >
            Aplicar las marcadas
          </Button>
        )}
        <Button type="button" variant="secondary" onClick={onDiscard}>
          {nothing ? 'Cerrar' : 'Descartar'}
        </Button>
      </div>
    </div>
  )
}
