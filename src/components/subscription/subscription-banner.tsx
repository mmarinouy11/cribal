import Link from 'next/link'
import type { SubscriptionBanner as BannerState } from '@/lib/subscriptions/display'
import { cn } from '@/lib/cn'

/** Trial ending / plan read-only banner at the top of the dashboard. */
export function SubscriptionBanner({
  banner,
  subscribeHref = null,
}: {
  banner: BannerState
  /** PAG1: with card billing on, the organization's managers get "Suscribirme". */
  subscribeHref?: string | null
}) {
  const expired = banner.kind === 'expired'
  return (
    <div
      role="status"
      className={cn(
        'mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3 text-sm',
        expired ? 'border-amber-300 bg-amber-50 text-[#92400e]' : 'border-[#bae6fd] bg-[#f0f9ff] text-[#0c1e3c]'
      )}
    >
      <i className={cn('ti text-base', expired ? 'ti-lock' : 'ti-clock')} aria-hidden />
      <span className="font-medium">{banner.message}</span>
      <span className="flex gap-3">
        {subscribeHref && (
          <Link href={subscribeHref} className="font-semibold text-[#0e7490] hover:underline">
            Suscribirme
          </Link>
        )}
        <Link href="/precios" className="font-semibold text-[#0e7490] hover:underline">
          Ver planes
        </Link>
        {expired && (
          <Link href="/precios#contacto" className="font-semibold text-[#0e7490] hover:underline">
            Hablemos
          </Link>
        )}
      </span>
    </div>
  )
}
