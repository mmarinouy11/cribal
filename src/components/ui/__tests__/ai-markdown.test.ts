// Run with: npm test (ts-node + Node's built-in test runner).

import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiMarkdown } from '../ai-markdown'
import { isNumericCell } from '@/lib/text/rehype-numeric-columns'

const render = (md: string) => renderToStaticMarkup(createElement(AiMarkdown, null, md))

test('GFM table: app-styled header, numeric column right-aligned, horizontal scroll wrapper', () => {
  const html = render(
    ['| Ítem | Mediana | Precios |', '|---|---:|---|', '| 18.000 BTU | $ 19.605,90 | 6 |', '| 12.000 BTU | $ 13.114,75 | 3 |'].join('\n')
  )
  assert.match(html, /<div class="[^"]*overflow-x-auto[^"]*"><table/)
  assert.match(html, /<th class="[^"]*uppercase[^"]*text-left">Ítem<\/th>/)
  assert.match(html, /<th class="[^"]*text-right">Mediana<\/th>/)
  assert.match(html, /<td class="[^"]*text-right[^"]*">\$ 19\.605,90<\/td>/)
  assert.match(html, /<td class="[^"]*text-left">18\.000 BTU<\/td>/)
  assert.match(html, /<td class="[^"]*text-right[^"]*">6<\/td>/)
  assert.ok(!html.includes('|'))
})

test('bold, small section headings and "---" as a subtle rule', () => {
  const html = render('## Lectura de precios\n\nLa referencia es **sólida**.\n\n---\n\nFin.')
  assert.match(html, /<h3 class="[^"]*text-sm[^"]*">Lectura de precios<\/h3>/)
  assert.ok(!html.includes('<h2'))
  assert.match(html, /<strong class="[^"]*">sólida<\/strong>/)
  assert.match(html, /<hr class="[^"]*border-\[#e0f2fe\][^"]*"\/>/)
  assert.ok(!html.includes('##') && !html.includes('**') && !html.includes('---'))
})

test('raw HTML is never rendered', () => {
  const html = render('Hola <script>alert(1)</script> <b onclick="x()">negrita</b>\n\n<img src=x onerror=alert(1)>')
  assert.ok(!html.includes('<script'))
  assert.ok(!html.includes('<b '))
  assert.ok(!html.includes('<img'))
  // Shown, at most, as escaped text.
  assert.ok(html.includes('&lt;script&gt;'))
})

test('numeric cell detection', () => {
  for (const v of ['$ 19.605,90', 'UYU 1.200,00', '12 %', '3', '-5,5', 'USD 99']) assert.equal(isNumericCell(v), true, v)
  for (const v of ['', 'MTOP', '18.000 BTU', 'n/d']) assert.equal(isNumericCell(v), false, v)
})
