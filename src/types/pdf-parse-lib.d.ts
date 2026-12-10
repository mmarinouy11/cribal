// pdf-parse's main entry (`index.js`) runs a debug harness that reads a bundled
// test PDF when `module.parent` is falsy, which throws under a dynamic import.
// We import the harness-free implementation directly; declare its type here since
// @types/pdf-parse only covers the package root.
declare module 'pdf-parse/lib/pdf-parse.js' {
  interface PdfParseResult {
    text: string
    numpages: number
    numrender: number
    info: unknown
    metadata: unknown
    version: string
  }
  function pdfParse(dataBuffer: Buffer, options?: Record<string, unknown>): Promise<PdfParseResult>
  export default pdfParse
}

// The pdf.js build pdf-parse uses (only its verbosity setting is touched).
declare module 'pdf-parse/lib/pdf.js/v1.10.100/build/pdf.js' {
  const pdfjs: {
    verbosity: number
    VERBOSITY_LEVELS?: { errors: number; warnings: number; infos: number }
  }
  export default pdfjs
}

// Its worker (run in-process in Node); only the message-handler setup is used.
declare module 'pdf-parse/lib/pdf.js/v1.10.100/build/pdf.worker.js' {
  interface WorkerHandler {
    on(name: string, callback: (data: unknown) => unknown): void
    send(...args: unknown[]): unknown
  }
  export const WorkerMessageHandler: { setup(handler: WorkerHandler, port: unknown): void } | undefined
  const worker: { WorkerMessageHandler?: { setup(handler: WorkerHandler, port: unknown): void } }
  export default worker
}
