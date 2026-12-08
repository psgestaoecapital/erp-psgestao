// Gate (hub_projetos · tela 30 · HB0, Eng. Chefe 07/12) — nenhuma rota/link do Hub pode levar a
// /dashboard/orcamentos ("saída" do Hub). O orçamento vive sob /dashboard/projetos/orcamentos (alias do
// MESMO editor, RD-52). Este gate varre src/app/dashboard/projetos e reprova qualquer href/router.push que
// aponte para /dashboard/orcamentos fora do namespace do Hub. Comentários (histórico) não contam; só links.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const RAIZ = 'src/app/dashboard/projetos'

function listarTsx(dir: string): string[] {
  const out: string[] = []
  for (const nome of readdirSync(dir)) {
    const p = join(dir, nome)
    if (statSync(p).isDirectory()) out.push(...listarTsx(p))
    else if (p.endsWith('.tsx') || p.endsWith('.ts')) out.push(p)
  }
  return out
}

// É link/navegação (não comentário nem import)?
const ehLink = (linha: string) => /\bhref\s*[=:]|router\.(push|replace)\s*\(|<Link\b/.test(linha)
// Aponta para /dashboard/orcamentos SEM ser o namespace do Hub (/dashboard/projetos/orcamentos) e sem ser
// o import do módulo (.../orcamentos/page). O negative lookahead exige que o próximo caractere após o path
// seja fim de string, aspas/crase ou "?" (querystring) — nunca "/" (que seria /orcamentos/page ou subrota).
const apontaExterno = (linha: string) =>
  /['"`]\/dashboard\/orcamentos(?=['"`?])/.test(linha)

let falhas = 0
const violacoes: string[] = []
for (const f of listarTsx(RAIZ)) {
  const linhas = readFileSync(f, 'utf8').split('\n')
  linhas.forEach((l, i) => {
    const t = l.trim()
    if (t.startsWith('//') || t.startsWith('*')) return // comentário: histórico, não conta
    if (ehLink(l) && apontaExterno(l)) {
      falhas++
      violacoes.push(`${f}:${i + 1}  ${t.slice(0, 120)}`)
    }
  })
}

if (falhas) {
  console.error(`✗ ${falhas} link(s) do Hub levando a /dashboard/orcamentos (deve ser /dashboard/projetos/orcamentos):`)
  for (const v of violacoes) console.error('   ' + v)
  process.exit(1)
}

// Autoteste da regra (RD-38): a regra pega o link externo e ignora o namespace do Hub, import e comentário.
const casos: [string, boolean][] = [
  [`<Link href="/dashboard/orcamentos">x</Link>`, true],
  ["router.push(`/dashboard/orcamentos?id=${x}`)", true],
  [`{ href: '/dashboard/orcamentos', tip: 'x' }`, true],
  [`<Link href={\`/dashboard/projetos/orcamentos?id=\${x}\`}>x</Link>`, false],
  [`router.push('/dashboard/projetos/orcamentos')`, false],
  [`export { default } from '@/app/dashboard/orcamentos/page'`, false],
  [`// Antes redirecionava para /dashboard/orcamentos e o usuário saía`, false],
]
for (const [linha, esperado] of casos) {
  const t = linha.trim()
  const comentario = t.startsWith('//') || t.startsWith('*')
  const pegou = !comentario && ehLink(linha) && apontaExterno(linha)
  if (pegou !== esperado) {
    console.error(`✗ autoteste da regra falhou para: ${linha} (esperado ${esperado}, obteve ${pegou})`)
    process.exit(1)
  }
}

console.log('✓ Hub sem link externo para /dashboard/orcamentos: orçamento vive em /dashboard/projetos/orcamentos')
