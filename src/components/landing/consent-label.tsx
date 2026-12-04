import Link from 'next/link'
import { CONSENT_TEXT } from '@/content/landing/copy'

/** Consent text of the lead forms, with links to the legal pages (new tab). */
export function ConsentLabel() {
  const linkClass = 'text-[#0e7490] underline underline-offset-2 hover:text-[#0c1e3c]'
  return (
    <span>
      {CONSENT_TEXT.lead}{' '}
      <Link href={CONSENT_TEXT.privacy.href} target="_blank" className={linkClass}>
        {CONSENT_TEXT.privacy.label}
      </Link>{' '}
      {CONSENT_TEXT.and}{' '}
      <Link href={CONSENT_TEXT.terms.href} target="_blank" className={linkClass}>
        {CONSENT_TEXT.terms.label}
      </Link>
      {CONSENT_TEXT.tail}
    </span>
  )
}
