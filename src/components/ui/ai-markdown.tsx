import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/cn'
import { rehypeNumericColumns } from '@/lib/text/rehype-numeric-columns'

// The single renderer for AI-generated text (market analysis, pliego chat,
// niche analysis, …). GFM markdown with the app's styles; raw HTML is never
// rendered (no rehype-raw: react-markdown escapes it). Headings are mapped to
// small sizes: the card around the text already carries the title.

function numeric(props: object): boolean {
  return (props as Record<string, unknown>)['data-numeric'] === 'true'
}

const COMPONENTS: Components = {
  h1: ({ children }) => <h3 className="mt-4 text-sm font-semibold text-[#0c1e3c] first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-4 text-sm font-semibold text-[#0c1e3c] first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 text-sm font-semibold text-[#334155] first:mt-0">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-3 text-sm font-semibold text-[#334155] first:mt-0">{children}</h4>,
  h5: ({ children }) => <h4 className="mt-3 text-sm font-semibold text-[#334155] first:mt-0">{children}</h4>,
  h6: ({ children }) => <h4 className="mt-3 text-sm font-semibold text-[#334155] first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-[#0c1e3c]">{children}</strong>,
  ul: ({ children }) => <ul className="mt-2 list-disc space-y-1 pl-5 first:mt-0">{children}</ul>,
  ol: ({ children }) => <ol className="mt-2 list-decimal space-y-1 pl-5 first:mt-0">{children}</ol>,
  hr: () => <hr className="my-4 border-0 border-t border-[#e0f2fe]" />,
  blockquote: ({ children }) => (
    <blockquote className="mt-2 border-l-2 border-[#06b6d4] pl-3 text-[#475569]">{children}</blockquote>
  ),
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-[#0e7490] underline">
      {children}
    </a>
  ),
  code: ({ children }) => <code className="rounded bg-[#f1f5f9] px-1 text-[0.9em]">{children}</code>,
  table: ({ children }) => (
    <div className="mt-3 overflow-x-auto rounded-lg border border-[#e0f2fe] first:mt-0">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="border-b border-[#e0f2fe] bg-[#f8fafc]">{children}</thead>,
  tbody: ({ children }) => <tbody className="divide-y divide-[#e0f2fe]">{children}</tbody>,
  th: ({ children, node: _node, ...props }) => (
    <th
      className={cn(
        'whitespace-nowrap px-3 py-2 text-[11px] font-medium uppercase tracking-[0.6px] text-[#94a3b8]',
        numeric(props) ? 'text-right' : 'text-left'
      )}
    >
      {children}
    </th>
  ),
  td: ({ children, node: _node, ...props }) => (
    <td
      className={cn(
        'px-3 py-2 align-top text-[#0c1e3c]',
        numeric(props) ? 'whitespace-nowrap text-right tabular-nums' : 'text-left'
      )}
    >
      {children}
    </td>
  ),
}

export function AiMarkdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn('text-sm leading-relaxed text-[#0c1e3c]', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeNumericColumns]} components={COMPONENTS}>
        {children}
      </ReactMarkdown>
    </div>
  )
}
