// Gate PLACAR do Padrão de Tela PS (CEO 29/11, PRIORIDADE 03/06) — complementa o check-padrao-tela (incremental,
// bloqueia linha nova). Aqui é a FOTO COMPLETA do débito do RD-106 nas telas da P&M e da Produção: varre o ARQUIVO
// INTEIRO de cada page.tsx sob src/app/dashboard/pm/** e src/app/dashboard/producao/** e lista as violações por rota
// (o placar do PP2). MODO AVISO: nunca reprova (exit 0) — o Eng. Chefe liga o bloqueio com PADRAO_TELA_BLOQUEIA=1
// quando a P&M toda passar. Sem rede, sem banco: só leitura de arquivo.
//
// Por que existe: o gate incremental olha só as linhas ADICIONADAS, então telas antigas em Times, com hex/largura/fonte
// cravada ou fora do casco PaginaPremium passavam sem aparecer. Este placar expõe tudo para o retrofit do PP2.
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const RAIZES = ['src/app/dashboard/pm', 'src/app/dashboard/producao']

// page.tsx de cada raiz (recursivo), sem depender de fs.globSync (Node novo).
function acharPages(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name)
    if (ent.isDirectory()) acharPages(p, out)
    else if (ent.name === 'page.tsx') out.push(p)
  }
  return out
}
const arquivos = RAIZES.flatMap((r) => acharPages(r)).sort()

/** Remove comentários de linha e de bloco (para não contar hex/emoji/alert dentro de comentário). */
function semComentarios(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

/** Famílias genéricas CSS aceitas como fallback final + palavras-chave que dispensam fonte. */
const GENERICAS = /\b(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|math|emoji|fangsong|inherit|initial|unset|revert)\b/i
const reEmoji = /\p{Extended_Pictographic}/u

type Regra = { id: string; conta: (src: string) => number }

const REGRAS: Regra[] = [
  // (c) largura mágica em Tailwind arbitrário.
  { id: 'max-w/w-[…]', conta: (s) => contarRegex(s, /\b(?:max-w|min-w|w)-\[[^\]]*(?:px|rem)[^\]]*\]/g) },
  // (c) max-width numérico/px em style inline.
  { id: 'maxWidth numérico', conta: (s) => contarRegex(s, /maxWidth\s*:\s*(?:['"`]?\s*\d|\{?\s*\d)/g) },
  // (a) fontFamily sem família genérica (nem inherit/var).
  { id: 'fontFamily sem genérica', conta: contarFontFamily },
  // (f) cor hex cravada (fora de var(...)).
  { id: 'cor #hex', conta: (s) => contarRegex(semVar(s), /#[0-9a-fA-F]{3,8}\b/g) },
  // (f) rgb()/rgba() cravado (fora de var(...)).
  { id: 'rgb()/rgba()', conta: (s) => contarRegex(semVar(s), /\brgba?\(\s*\d/g) },
  // (d) font-size solto.
  { id: 'font-size solto', conta: (s) => contarRegex(s, /text-\[[^\]]*px[^\]]*\]|fontSize\s*:\s*(?:['"`]?\s*\d|\{?\s*\d)/g) },
  // (e) emoji como ícone em texto JSX.
  { id: 'emoji', conta: (s) => (s.match(new RegExp(reEmoji, 'gu')) ?? []).length },
  // diálogo cru do navegador.
  { id: 'alert/confirm/prompt', conta: (s) => contarRegex(s, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/g) },
]

function contarRegex(s: string, re: RegExp): number {
  return (s.match(re) ?? []).length
}
/** Zera o conteúdo dentro de var(...) — o token --ps-* com fallback hex é PERMITIDO. */
function semVar(s: string): string {
  return s.replace(/var\([^)]*\)/g, 'var()')
}
/** Conta fontFamily: '...' cujo valor não contém família genérica (nem inherit/var). */
function contarFontFamily(s: string): number {
  let n = 0
  for (const m of s.matchAll(/fontFamily\s*:\s*(['"`])([^'"`]*)\1/g)) {
    const val = m[2]
    if (!GENERICAS.test(val) && !/var\(/.test(val)) n++
  }
  return n
}

const rota = (f: string) => '/' + f.replace(/^src\/app\//, '').replace(/\/page\.tsx$/, '')

let totalViol = 0
let telasComViol = 0
const linhas: string[] = []
for (const f of arquivos) {
  const src = semComentarios(readFileSync(f, 'utf8'))
  const detalhes: string[] = []
  let n = 0
  for (const r of REGRAS) {
    const c = r.conta(src)
    if (c > 0) { detalhes.push(`${r.id}×${c}`); n += c }
  }
  // Casco PaginaPremium obrigatório.
  const semCasco = !/PaginaPremium/.test(src)
  if (semCasco) { detalhes.push('sem PaginaPremium'); n += 1 }
  if (n > 0) {
    telasComViol++
    totalViol += n
    linhas.push(`  • ${rota(f)} — ${detalhes.join(' · ')}`)
  }
}

console.log(`PLACAR Padrão de Tela PS (RD-106) — P&M + Produção · ${arquivos.length} telas`)
console.log(`${telasComViol} tela(s) com débito · ${totalViol} violação(ões) no total`)
if (linhas.length) console.log(linhas.join('\n'))
else console.log('  (nenhum débito — pode virar bloqueio)')

const bloqueia = process.env.PADRAO_TELA_BLOQUEIA === '1'
if (bloqueia && totalViol > 0) {
  console.error(`\nPADRAO_TELA_BLOQUEIA=1: ${totalViol} violação(ões) do RD-106 nas telas P&M/Produção.`)
  process.exit(1)
}
console.log('\n· AVISO (não bloqueia). Liga o bloqueio com PADRAO_TELA_BLOQUEIA=1 quando a P&M toda passar.')
