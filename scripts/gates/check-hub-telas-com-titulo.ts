// Gate (HB0 · correção 10, CEO 21/10): toda tela do Hub tem título. Cada page.tsx de src/app/dashboard/projetos
// renderiza um <h1> próprio, OU usa um componente comum que já o renderiza (InstalarApp), OU é só um redirect de
// servidor (sem tela). Sem rede.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const PASTA = 'src/app/dashboard/projetos'
// Componentes compartilhados que já renderizam o próprio <h1> da tela (RD-26 — a page.tsx só os reusa):
// - InstalarApp (tela de instalação do app)
// - AgendaComercialView (Agenda comercial; renderiza <h1>Agenda</h1>, reusada do P&M)
// - MaoObraTela (Mão de obra / Pessoas e custo; renderiza <h1> próprio — #6168, RD-26)
// - PaginaPremium (casco padrão RD-106; renderiza <h1>{titulo}</h1> e `titulo` é prop obrigatória)
const COMPONENTE_COM_TITULO = /<(InstalarApp|AgendaComercialView|MaoObraTela|PaginaPremium)\b/

function paginas(d: string): string[] {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? paginas(p) : n === 'page.tsx' ? [p] : []
  })
}

// Alias que só reexporta outra tela (`export { default } from '@/app/...'`): o título é o da tela reexportada, que é
// lida e conferida com a MESMA regra (não basta ser alias; a tela de destino precisa ter o <h1>).
const REEXPORT = /^\s*export \{ default \} from '@\/(app\/[^']+)'\s*;?\s*$/m
export function alvoReexport(src: string): string | null {
  const semComentario = src.replace(/\/\/.*$/gm, '').trim()
  const m = REEXPORT.exec(semComentario)
  if (!m || semComentario.replace(REEXPORT, '').trim() !== '') return null
  return `src/${m[1]}.tsx`
}

export function temTitulo(src: string, ler: (f: string) => string | null = lerSeExiste): boolean {
  if (/<h1\b/.test(src) || COMPONENTE_COM_TITULO.test(src)) return true
  const alvo = alvoReexport(src)
  if (alvo) { const dest = ler(alvo); return dest != null && alvoReexport(dest) == null && temTitulo(dest, ler) }
  // redirect puro: não desenha tela (nenhum JSX)
  return /\bredirect\(/.test(src) && !/<[A-Za-z]/.test(src.replace(/\/\/.*$/gm, ''))
}

function lerSeExiste(f: string): string | null {
  try { return readFileSync(f, 'utf8') } catch { return null }
}

// prova do próprio gate
const fake = (m: Record<string, string>) => (f: string) => m[f] ?? null
const ALIAS = "// alias\nexport { default } from '@/app/dashboard/x/page'\n"
const autoteste =
  temTitulo(ALIAS, fake({ 'src/app/dashboard/x/page.tsx': 'return <main><h1>X</h1></main>' })) &&
  !temTitulo(ALIAS, fake({ 'src/app/dashboard/x/page.tsx': 'return <main><div>X</div></main>' })) &&
  !temTitulo(ALIAS, fake({})) &&
  !temTitulo(ALIAS + 'export const y = <div />', fake({ 'src/app/dashboard/x/page.tsx': '<h1>X</h1>' })) &&
  temTitulo('return <main><h1>Obras</h1></main>') &&
  temTitulo("return <InstalarApp titulo='x' />") &&
  temTitulo('return <AgendaComercialView eyebrow="Hub · Agenda comercial" />') &&
  temTitulo('return <PaginaPremium titulo="Quantitativo" subtitulo="x" />') &&
  temTitulo("import { redirect } from 'next/navigation'\nexport default function P() { redirect('/x') }") &&
  !temTitulo('return <main><h2>Sem título</h2></main>') &&
  !temTitulo("redirect('/x'); return <main>tela</main>")
if (!autoteste) { console.error('✗ autoteste da regra de título falhou'); process.exit(1) }

const todas = paginas(PASTA)
if (todas.length === 0) { console.error('✗ nenhuma page.tsx encontrada no Hub (pasta mudou?)'); process.exit(1) }
const sem = todas.filter((f) => !temTitulo(readFileSync(f, 'utf8')))
if (sem.length) {
  console.error(`✗ ${sem.length} tela(s) do Hub sem título <h1>:`)
  for (const s of sem) console.error('  ', s)
  process.exit(1)
}
console.log(`✓ ${todas.length} tela(s) do Hub com título`)
