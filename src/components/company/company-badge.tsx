import { cn } from '@/lib/cn'

/** Small pill naming a company (consolidated "Todas mis empresas" views). */
export function CompanyBadge({ name, className }: { name: string; className?: string }) {
  return (
    <span
      title={name}
      className={cn(
        'inline-flex max-w-[160px] items-center truncate rounded-full border border-[#e0f2fe] bg-[#f0f9ff] px-2 py-0.5 text-[11px] font-medium text-[#0e7490]',
        className
      )}
    >
      {name}
    </span>
  )
}

/** One badge per company, in order. */
export function CompanyBadges({ names, className }: { names: string[]; className?: string }) {
  return (
    <span className={cn('inline-flex flex-wrap gap-1', className)}>
      {names.map((n) => (
        <CompanyBadge key={n} name={n} />
      ))}
    </span>
  )
}
