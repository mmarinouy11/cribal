import { saveAs } from 'file-saver'

// Browser download, kept apart so the document builder (proposal-docx.ts)
// can be imported and tested in Node without loading file-saver.
export function saveFile(blob: Blob, filename: string): void {
  saveAs(blob, filename)
}
