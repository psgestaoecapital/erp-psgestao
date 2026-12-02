// Gate · Famílias de códigos do ATAK — sem dupla contagem (AJUSTES #7371, CEO/revisor 02/12). Sem rede.
// fn_prod_codigos_externos tem de devolver (produto, código) UMA vez só quando o código da família é igual ao
// chave_externa do próprio produto (ex.: 47 principal + família {47,79}). Antes eram dois RETURN QUERY separados
// (chave_externa e depois família) → o par (produto,47) saía DUPLICADO e o mix dobrava o kg. A correção é um único
// SELECT com UNION (DISTINCT). Este gate falha se a função voltar a emitir as duas fontes sem dedup.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const MIG_DIR = join(process.cwd(), 'supabase', 'migrations')
let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

function corpoFuncao(sql: string, nome: string): string | null {
  const re = new RegExp(String.raw`CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.` + nome + String.raw`\s*\(`, 'i')
  const m = re.exec(sql)
  if (!m) return null
  const abre = sql.indexOf('AS $', m.index)
  if (abre < 0) return null
  const tagStart = abre + 3
  const tagEnd = sql.indexOf('$', tagStart + 1) + 1
  if (tagEnd <= tagStart) return null
  const tag = sql.slice(tagStart, tagEnd)
  const bodyEnd = sql.indexOf(tag, tagEnd)
  return bodyEnd < 0 ? sql.slice(tagEnd) : sql.slice(tagEnd, bodyEnd)
}

export function analisar(sql: string): string[] {
  const f: string[] = []
  const ext = corpoFuncao(sql, 'fn_prod_codigos_externos')
  if (!ext) { f.push('migration não redefine fn_prod_codigos_externos'); return f }
  const nc = ext.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  // dedup obrigatório: UNION (e NÃO "UNION ALL"), para colapsar o par (produto,código) repetido.
  if (!/\bUNION\b/i.test(nc)) f.push('fn_prod_codigos_externos sem UNION (chave_externa + família num único SELECT com dedup)')
  if (/\bUNION\s+ALL\b/i.test(nc)) f.push('fn_prod_codigos_externos usa UNION ALL (NÃO dedup) — dobraria o par (produto,código)')
  // não pode voltar a somar as duas fontes em dois RETURN QUERY separados (append sem dedup)
  if ((nc.match(/RETURN\s+QUERY/gi)?.length ?? 0) > 1) f.push('fn_prod_codigos_externos com 2+ RETURN QUERY (append das fontes sem dedup)')
  // salvar recusa / marca "já conta" contra o chave_externa (código principal) de um produto
  const sal = corpoFuncao(sql, 'fn_prod_codigo_externo_salvar')
  if (!sal) f.push('migration não redefine fn_prod_codigo_externo_salvar')
  else {
    if (!/código principal do produto/i.test(sal)) f.push('fn_prod_codigo_externo_salvar não recusa código que é o principal de OUTRO produto')
    if (!/ja_conta/i.test(sal)) f.push('fn_prod_codigo_externo_salvar não marca "já conta" quando o código é o principal do próprio produto')
  }
  return f
}

function autoteste(): void {
  const bom = `CREATE OR REPLACE FUNCTION public.fn_prod_codigos_externos(a uuid) RETURNS void AS $x$
      BEGIN RETURN QUERY SELECT 1 UNION SELECT 2; END $x$;
    CREATE OR REPLACE FUNCTION public.fn_prod_codigo_externo_salvar(a uuid) RETURNS void AS $y$
      BEGIN IF x THEN RETURN jsonb_build_object('ja_conta',true); END IF;
      RETURN jsonb_build_object('erro','O código X é o código principal do produto Y.'); END $y$;`
  if (analisar(bom).length) { console.error('✗ autoteste: SQL bom reprovou — ' + analisar(bom).join('; ')); process.exit(1) }
  const ruim = bom.replace('UNION SELECT 2', 'UNION ALL SELECT 2')
  if (!analisar(ruim).some((x) => /UNION ALL/.test(x))) { console.error('✗ autoteste: UNION ALL passou (deveria reprovar)'); process.exit(1) }
  const ruim2 = `CREATE OR REPLACE FUNCTION public.fn_prod_codigos_externos(a uuid) RETURNS void AS $x$
      BEGIN RETURN QUERY SELECT 1; RETURN QUERY SELECT 2; END $x$;
    CREATE OR REPLACE FUNCTION public.fn_prod_codigo_externo_salvar(a uuid) RETURNS void AS $y$ BEGIN NULL; END $y$;`
  if (!analisar(ruim2).some((x) => /2\+ RETURN QUERY/.test(x))) { console.error('✗ autoteste: 2 RETURN QUERY passou (deveria reprovar)'); process.exit(1) }
}

function main(): void {
  autoteste()
  const arqs = (() => { try { return readdirSync(MIG_DIR).filter((f) => f.endsWith('_prod_familias_codigos_atak.sql')) } catch { return [] } })()
  if (arqs.length === 0) { console.log('✓ check:prod-familias-dedup — migration de famílias ainda não no repo (nada a conferir).'); process.exit(0) }
  const sql = arqs.map((f) => readFileSync(join(MIG_DIR, f), 'utf8')).join('\n')
  for (const m of analisar(sql)) ok(false, m)
  if (falhas === 0) console.log('✓ check:prod-familias-dedup — fn_prod_codigos_externos dedup por UNION e salvar guarda o código principal (sem dupla contagem).')
  process.exit(falhas === 0 ? 0 : 1)
}

main()
