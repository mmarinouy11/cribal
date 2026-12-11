// Shared by the queue and the generation (no import cycle between them).

/** Automatic attempts of a FAILED generation; a credit / auth failure jumps straight here (no retries). */
export const MAX_ATTEMPTS = 3
