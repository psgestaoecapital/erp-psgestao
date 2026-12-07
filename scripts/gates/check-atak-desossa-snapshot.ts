/**
 * Gate (Frioeste PR1, CEO 02/12) — a fonte ATAK `desossa_rendimento` guarda FOTOS acumuladas do mesmo documento
 * (a mesma CHAVE_FATO repete com QTDE crescente), então SOMAR o domínio infla ~9×. Este gate FALHA se aparecer
 * soma de QTDE sobre `desossa_rendimento` em qualquer migration ou código. O volume de corte vem de
 * `producao_frigorifico`; se algum dia precisar do domínio, use só a ÚLTIMA foto por (CHAVE_FATO, COD_PRODUTO, COD_TIPO_MV).
 * Também confere que o card "Desossa · RPS" (fn_bi_temas_industrial) passou a contar DOCUMENTOS (chave_fato).
 *   npm run gates -- atak-desossa-snapshot
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error(`✘ ${m}`) } else console.log(`✓ ${m}`) }

// soma de QTDE do domínio desossa_rendimento: um sum(...QTDE...) a até 600 chars de 'desossa_rendimento'
function somaDesossaInflada(txt: string): boolean {
  const low = txt.toLowerCase()
  const re = /sum\s*\(\s*[^)]*qtde[a-z_]*/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(txt)) !== null) {
    const ini = Math.max(0, m.index - 600), fim = Math.min(low.length, m.index + 600)
    if (low.slice(ini, fim).includes('desossa_rendimento')) return true
  }
  return false
}

// casos de teste (o gate protege o futuro)
ok(somaDesossaInflada(`select sum((raw->>'QTDE_PRI')::numeric) from ind_atak_fato where dominio='desossa_rendimento'`), 'detecta soma de QTDE em desossa_rendimento')
ok(!somaDesossaInflada(`select count(distinct chave_fato) from ind_atak_fato where dominio='desossa_rendimento'`), 'count(distinct chave_fato) não é soma de QTDE (ok)')
ok(!somaDesossaInflada(`select sum((raw->>'QTDE_KG')::numeric) from ind_atak_fato where dominio='producao_frigorifico'`), 'soma de producao_frigorifico é permitida')

// varre migrations + src
function arquivos(dir: string, exts: string[], acc: string[] = []): string[] {
  if (!existsSync(dir)) return acc
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === '.next' || e === '.git') continue
    const p = join(dir, e)
    const st = statSync(p)
    if (st.isDirectory()) arquivos(p, exts, acc)
    else if (exts.some((x) => e.endsWith(x))) acc.push(p)
  }
  return acc
}
const raiz = join(__dirname, '../..')
const alvos = [...arquivos(join(raiz, 'supabase/migrations'), ['.sql']), ...arquivos(join(raiz, 'src'), ['.ts', '.tsx'])]
const infratores = alvos.filter((f) => { const t = readFileSync(f, 'utf8'); return t.includes('desossa_rendimento') && somaDesossaInflada(t) })
for (const f of infratores) console.error(`✘ soma de QTDE em desossa_rendimento: ${f.replace(raiz + '/', '')}`)
ok(infratores.length === 0, `nenhuma soma de QTDE em desossa_rendimento (${alvos.length} arquivos varridos)`)

// card de desossa conta documentos (chave_fato), não fotos
const dir = join(raiz, 'supabase/migrations')
const arq = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().reverse()
  .find((f) => readFileSync(join(dir, f), 'utf8').includes("count(distinct chave_fato) into v_desossa_docs"))
ok(!!arq, `migration do card de desossa (documentos) encontrada (${arq ?? '—'})`)
if (arq) {
  const s = readFileSync(join(dir, arq), 'utf8')
  ok(/when t\.codigo = 'desossa' and v_desossa_docs > 0 then[\s\S]*?documentos de desossa/.test(s), 'card Desossa: métrica em documentos (não "linhas de rendimento")')
  ok(/REVOKE ALL ON FUNCTION public\.fn_bi_temas_industrial\(uuid\) FROM PUBLIC, anon/.test(s), 'fn_bi_temas_industrial: REVOKE anon')
}

if (falhas > 0) { console.error(`\n[check-atak-desossa-snapshot] ${falhas} verificação(ões) falharam`); process.exit(1) }
console.log('\n[check-atak-desossa-snapshot] OK')
