// Single source of the email sender identity. Every outbound email uses
// getEmailFrom() as its `from` and getEmailReplyTo() for an optional Reply-To.
//
// EMAIL_FROM should be set in production to "Cribal <notificaciones@cribal.uy>"
// (the cribal.uy domain is verified in Resend). If it is missing we fall back
// to that same value so emails still send from the right address, and warn
// once at startup when running in production.

const DEFAULT_FROM = 'Cribal <notificaciones@cribal.uy>'

let warnedMissingFrom = false

/** The verified sender used as `from` for every outbound email. */
export function getEmailFrom(): string {
  const raw = process.env.EMAIL_FROM?.trim()
  if (raw) return raw
  if (process.env.NODE_ENV === 'production' && !warnedMissingFrom) {
    warnedMissingFrom = true
    console.warn(
      `[CRIBAL] EMAIL_FROM no está definido en producción — usando el valor por defecto "${DEFAULT_FROM}".`
    )
  }
  return DEFAULT_FROM
}

/** Optional Reply-To address; undefined when EMAIL_REPLY_TO is unset. */
export function getEmailReplyTo(): string | undefined {
  const raw = process.env.EMAIL_REPLY_TO?.trim()
  return raw ? raw : undefined
}
