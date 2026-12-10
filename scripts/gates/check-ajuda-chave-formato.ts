// Gate (Eng. Chefe 10/12, incidentes #8347 e #8357): chave de ajuda (RD-95) fora do formato só aparecia no DEPLOY.
// erp_ajuda_campo tem CHECK (chave ~ '^[a-z0-9_]+(\.[a-z0-9_]+)+$'): "ehs_mat_nota" (sem ponto) quebra o
// `supabase db push` e segura TODAS as migrations da fila (deploy-migrations vermelho 04:46Z e 06:28Z de 10/12).
// Este gate lê os INSERT INTO erp_ajuda_campo (chave, …) das migrations — VALUES diretos ou SELECT v.chave FROM
// (VALUES …) AS v(chave, …) — e as chaves literais de <AjudaCampo chave="…"> em src/. Chave montada por expressão
// ('prefixo.' || v.k) não é julgada (o banco julga). Roda também no build-pr (regras rápidas da PR). Sem rede.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const RE_CHAVE = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/

export function chavesRuins(sql: string): string[] {
  const s = sql.replace(/--[^\n]*/g, '')
  const out: string[] = []
  for (const m of s.matchAll(/INSERT\s+INTO\s+(?:public\.)?erp_ajuda_campo\s*\(\s*([a-z_]+)([\s\S]*?);[ \t]*(?:\n|$)/gi)) {
    if (m[1].toLowerCase() !== 'chave') continue
    const corpo = m[2]
    const sel = corpo.match(/^[^)]*\)\s*SELECT\s+([^,]+),/i)
    if (sel) {
      if (!/^(\w+\.)?chave$/i.test(sel[1].trim())) continue
      const alias = corpo.match(/\)\s*AS\s+\w+\s*\(\s*([a-z_]+)/i)
      if (!alias || alias[1].toLowerCase() !== 'chave') continue
    }
    for (const k of corpo.matchAll(/(?:VALUES|\),)\s*\(\s*'([^']*)'/gi)) if (!RE_CHAVE.test(k[1])) out.push(k[1])
  }
  return out
}

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

// auto-teste: as duas formas reais dos incidentes e os falsos positivos conhecidos
ok(chavesRuins("INSERT INTO public.erp_ajuda_campo (chave, grupo) SELECT v.chave, v.grupo FROM (VALUES\n ('ehs_mat_nota', 'g'),\n ('ehs.mat.ok', 'g')\n) AS v(chave, grupo)\nON CONFLICT (chave) DO NOTHING;\n").join() === 'ehs_mat_nota', 'pega chave sem ponto no SELECT … FROM (VALUES) (#8357)')
ok(chavesRuins("INSERT INTO erp_ajuda_campo (chave, rotulo) VALUES ('a.b', 'x; y'), ('ruim', 'z');\n").join() === 'ruim', 'pega chave ruim em VALUES direto (texto com ";" não corta)')
ok(chavesRuins("INSERT INTO public.erp_ajuda_campo (chave, rota) SELECT 'revenda.veiculo.' || v.k, '/r' FROM (VALUES ('tipo','x')) AS v(k, g);\n").length === 0, 'chave montada por expressão não é julgada')
ok(chavesRuins("INSERT INTO erp_ajuda_campo (rota, chave) VALUES ('/x', 'a.b');\n").length === 0, 'coluna chave fora da 1ª posição não é julgada')

const DIR = 'supabase/migrations'
const ruins: string[] = []
for (const f of readdirSync(DIR).filter((x) => x.endsWith('.sql')).sort()) {
  for (const k of chavesRuins(readFileSync(join(DIR, f), 'utf8'))) ruins.push(`${f}: "${k}"`)
}
ok(ruins.length === 0, `migrations: toda chave de erp_ajuda_campo no formato grupo.campo${ruins.length ? ` — fora do formato: ${ruins.join(' · ')}` : ''}`)

const telas: string[] = []
const andar = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) andar(p); else if (p.endsWith('.tsx')) telas.push(p) } }
andar('src')
const ruinsTela: string[] = []
for (const f of telas) for (const m of readFileSync(f, 'utf8').matchAll(/<AjudaCampo\b[^>]*\bchave="([^"]+)"/g)) if (!RE_CHAVE.test(m[1])) ruinsTela.push(`${f}: "${m[1]}"`)
ok(ruinsTela.length === 0, `telas: <AjudaCampo chave="…"> no formato grupo.campo${ruinsTela.length ? ` — fora: ${ruinsTela.join(' · ')}` : ''}`)

if (falhas) { console.error(`\n${falhas} falha(s): use chave com ponto (ex.: ehs.mat.nota) — erp_ajuda_campo_chave_check recusa e o deploy-migrations quebra.`); process.exit(1) }
console.log('\nchaves de ajuda no formato do banco: ok')
