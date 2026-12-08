// Gate (HB0 · blueprint hub_projetos tela 30, requisito fb900a33 — CEO 09/10): as telas do Hub que a fotografia
// marcou "sem título identificável" (Pedidos, Contador, OS de obra, IBPT) têm, cada uma, um título <h1> claro —
// e não podem perdê-lo. Essas quatro moram FORA de src/app/dashboard/projetos, então o check-hub-telas-com-titulo
// (que só varre aquela pasta) não as cobre. Sem rede: só leitura estática do page.tsx.
import { readFileSync, existsSync } from 'node:fs'

// Mesma regra do check-hub-telas-com-titulo (inline p/ não importar o módulo com efeito colateral): a tela tem
// título se renderiza <h1> próprio OU reusa um componente comum que já renderiza o <h1> da tela.
const COMPONENTE_COM_TITULO = /<(InstalarApp|AgendaComercialView|MaoObraTela|PaginaPremium)\b/
function temTitulo(src: string): boolean {
  if (/<h1\b/.test(src) || COMPONENTE_COM_TITULO.test(src)) return true
  // redirect puro: não desenha tela (nenhum JSX)
  return /\bredirect\(/.test(src) && !/<[A-Za-z]/.test(src.replace(/\/\/.*$/gm, ''))
}

// prova do próprio gate
const autoteste =
  temTitulo('return <main><h1>Pedidos de Venda</h1></main>') &&
  temTitulo('return <PaginaPremium titulo="x" />') &&
  !temTitulo('return <main><h2>Sem título</h2></main>')
if (!autoteste) { console.error('✗ autoteste da regra de título falhou'); process.exit(1) }

// Telas do menu do Hub (module_catalog) que a fotografia de 09/10 achou sem título. A rota é a do catálogo; o
// arquivo é a page.tsx que a serve. OS do Hub = OS de obra (/dashboard/projetos/obras/os), não a OS de oficina.
const TELAS: { rotulo: string; arquivo: string }[] = [
  { rotulo: 'Pedidos (/dashboard/pedidos)', arquivo: 'src/app/dashboard/pedidos/page.tsx' },
  { rotulo: 'Contador (/dashboard/contador)', arquivo: 'src/app/dashboard/contador/page.tsx' },
  { rotulo: 'OS de obra (/dashboard/projetos/obras/os)', arquivo: 'src/app/dashboard/projetos/obras/os/page.tsx' },
  { rotulo: 'IBPT (/dashboard/dev/ibpt)', arquivo: 'src/app/dashboard/dev/ibpt/page.tsx' },
]

const faltando: string[] = []
for (const t of TELAS) {
  if (!existsSync(t.arquivo)) { faltando.push(`${t.rotulo}: arquivo não encontrado (${t.arquivo})`); continue }
  if (!temTitulo(readFileSync(t.arquivo, 'utf8'))) faltando.push(`${t.rotulo}: sem título <h1> (${t.arquivo})`)
}

if (faltando.length) {
  console.error(`✗ ${faltando.length} tela(s) do menu do Hub sem título claro:`)
  for (const f of faltando) console.error('  ', f)
  process.exit(1)
}
console.log(`✓ ${TELAS.length} tela(s) do menu do Hub com título claro (Pedidos, Contador, OS de obra, IBPT)`)
