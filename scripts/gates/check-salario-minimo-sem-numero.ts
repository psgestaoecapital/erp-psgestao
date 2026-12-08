// Gate · RD-107 item 2 (CEO 08/12, caso real FC Pisos) — salário mínimo é PARÂMETRO com base legal, nunca número no código.
// O mínimo de 2025 ficou cravado em 6 pontos (default da coluna, 3 funções de mão de obra, 3 arquivos de tela) e a
// insalubridade (CLT art. 192) saiu subavaliada em 2026. Agora o valor vive SÓ no catálogo erp_salario_minimo_nacional
// (vigência + decreto + link), lido por fn_salario_minimo_vigente. Este gate reprova:
//   1. em src/: qualquer salário mínimo oficial literal (1518, 1.518, 1621, 1.621… — a lista sai do próprio seed, então o
//      decreto do ano que vem entra sozinho) e qualquer número ≥ 500 na mesma linha de "salário mínimo";
//   2. nas funções de mão de obra (a ÚLTIMA definição de cada uma nas migrations): o mesmo, e exige que leiam o mínimo
//      do catálogo (fn_salario_minimo_vigente);
//   3. default numérico em erp_encargos_empresa.salario_minimo_ref depois da migration do RD-107.
// Única exceção: o seed do catálogo (INSERT INTO … erp_salario_minimo_nacional). Gate estático: sem rede, banco ou variável.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { calcularCustoMaoObra, salarioMinimoEfetivo, valorMesComponente } from '../../src/lib/hub/custoMaoObra'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const DIR_MIG = 'supabase/migrations'
const RD107 = '20261210170045_rd107_salario_minimo_vigente_insalubridade.sql'
const migs = readdirSync(DIR_MIG).filter((f) => f.endsWith('.sql')).sort()
const semComentarioSql = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')

// ── valores oficiais: lidos do seed (a única exceção) ──
const SEED_RE = /INSERT\s+INTO\s+(?:public\.)?erp_salario_minimo_nacional\b[\s\S]*?;/gi
const valores = new Set<number>()
for (const f of migs) {
  const sql = semComentarioSql(readFileSync(join(DIR_MIG, f), 'utf8'))
  for (const m of sql.matchAll(SEED_RE)) for (const t of m[0].matchAll(/'\d{4}-\d{2}-\d{2}'\s*,\s*(\d+(?:\.\d+)?)/g)) valores.add(Math.round(Number(t[1])))
}
ok(valores.size >= 2, `catálogo erp_salario_minimo_nacional com seed (${[...valores].join(', ') || 'nenhum'})`)

// variações de escrita de cada valor: 1518 · 1518.00 · 1.518 · 1.518,00 · 1518,00
const milhar = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const literais = [...valores].flatMap((v) => [String(v), milhar(v)]).map((x) => x.replace(/\./g, '\\.'))
const LITERAL = literais.length ? new RegExp(`(?<![\\w.,])(?:${literais.join('|')})(?:[.,]0{1,2})?(?![\\w]|[.,]\\d)`) : /$^/
const LINHA_SM = /sal[aá]rio[\s_-]*m[ií]nimo|salarioMinimo|salario_minimo/i
const NUM_GRANDE = /(?<![\w.])(?:[5-9]\d{2}|[1-9]\d{3,})(?:[.,]\d+)?(?![\w])/

export function linhasProibidas(texto: string): { linha: number; trecho: string }[] {
  const out: { linha: number; trecho: string }[] = []
  texto.split('\n').forEach((l, i) => {
    const s = l.replace(/\/\/.*$/, '').replace(/--.*$/, '')
    if (LITERAL.test(s) || (LINHA_SM.test(s) && NUM_GRANDE.test(s.replace(/\d{4}-\d{2}-\d{2}/g, '').replace(/\b(?:19|20)\d{2}\b/g, '').replace(/\d+[.,]?\d*\s*\/\s*20\d{2}/g, '')))) out.push({ linha: i + 1, trecho: l.trim().slice(0, 140) })
  })
  return out
}

// autoteste do detector (não deixa o gate ficar cego)
ok(linhasProibidas("const sm = num(pad.salario_minimo, 1518)").length === 1, 'detector: num(pad.salario_minimo, 1518) reprova')
ok(linhasProibidas("salario_minimo: 1621, incidencia: {}").length === 1, 'detector: 1621 literal reprova')
ok(linhasProibidas("'Salário mínimo de referência (R$)': 1.621").length === 1, 'detector: 1.621 literal reprova')
ok(linhasProibidas("salarioMinimo: Number(pad.salario_minimo) || 1700").length === 1, 'detector: número inventado na linha do salário mínimo reprova')
ok(linhasProibidas("const sm = salarioMinimoEfetivo(encargos) // RD-107 (Decreto 12.797/2025, 2026)").length === 0, 'detector: leitura do banco com ano/decreto passa')
ok(linhasProibidas("valor: 15180, id: 'a1518b'").length === 0, 'detector: 15180 e hash com 1518 dentro não são o mínimo')

// ── 1 · src/ ──
function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? arquivos(p) : /\.(tsx?|jsx?)$/.test(n) ? [p] : [] })
}
const achadosSrc = arquivos('src').flatMap((f) => linhasProibidas(readFileSync(f, 'utf8')).map((a) => `${f}:${a.linha}  ${a.trecho}`))
ok(achadosSrc.length === 0, `src/ sem salário mínimo literal${achadosSrc.length ? ':\n    ' + achadosSrc.join('\n    ') : ''}`)

// ── 2 · funções de mão de obra (última definição) ──
const FUNCOES = ['fn_mao_obra_encargos_vigentes', 'fn_mao_obra_encargos_salvar', 'fn_mao_obra_custo_calcular', 'fn_salario_minimo_vigente']
for (const fn of FUNCOES) {
  let ultimo: { f: string; corpo: string } | null = null
  for (const f of migs) {
    const sql = readFileSync(join(DIR_MIG, f), 'utf8')
    const re = new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fn}\\s*\\(`, 'gi')
    for (const m of sql.matchAll(re)) {
      const ini = m.index ?? 0
      const a = sql.indexOf('$function$', ini); const b = sql.indexOf('$function$', a + 10)
      if (a > 0 && b > a) ultimo = { f, corpo: sql.slice(ini, b) }
    }
  }
  ok(!!ultimo && ultimo.f >= RD107, `${fn}: última definição é a do RD-107 ou posterior (${ultimo?.f ?? 'não achada'})`)
  if (!ultimo) continue
  const ach = linhasProibidas(semComentarioSql(ultimo.corpo))
  ok(ach.length === 0, `${fn}: sem salário mínimo literal${ach.length ? ': ' + ach.map((a) => a.trecho).join(' | ') : ''}`)
  if (fn !== 'fn_salario_minimo_vigente' && fn !== 'fn_mao_obra_encargos_salvar') ok(/fn_salario_minimo_vigente\(/.test(ultimo.corpo), `${fn}: lê o mínimo do catálogo (fn_salario_minimo_vigente)`)
}

// ── 3 · default da coluna ──
const rd = readFileSync(join(DIR_MIG, RD107), 'utf8')
ok(/ALTER COLUMN salario_minimo_ref DROP DEFAULT/i.test(rd) && /ALTER COLUMN salario_minimo_ref DROP NOT NULL/i.test(rd), 'salario_minimo_ref sem default e aceita NULL (= automático)')
ok(/salario_minimo_motivo_check[\s\S]*salario_minimo_ref IS NULL OR NULLIF\(btrim\(salario_minimo_motivo\), ''\) IS NOT NULL/i.test(rd), 'outra base exige motivo (convenção coletiva)')
ok(/CREATE TABLE IF NOT EXISTS public\.bkp_erp_encargos_empresa_sm_rd107/i.test(rd) && rd.indexOf('bkp_erp_encargos_empresa_sm_rd107') < rd.indexOf('UPDATE public.erp_encargos_empresa SET salario_minimo_ref = NULL'), 'cópia de segurança antes do backfill')
ok(/REVOKE ALL ON public\.erp_salario_minimo_nacional FROM anon/i.test(rd) && /REVOKE ALL ON FUNCTION public\.fn_salario_minimo_vigente\(date\) FROM PUBLIC, anon/i.test(rd), 'catálogo e função sem acesso de anon')
const depois = migs.filter((f) => f > RD107).map((f) => readFileSync(join(DIR_MIG, f), 'utf8')).join('\n')
ok(!/salario_minimo_ref[^;\n]*\bDEFAULT\s+\d/i.test(depois), 'nenhuma migration posterior volta a pôr default numérico no salário mínimo')

// ── 4 · a conta da tela (mesma regra do banco) ──
const [v25, v26] = [...valores].sort((a, b) => a - b)
const enc = (sm: number | null) => ({ prov_13_pct: 8.33, prov_ferias_pct: 11.11, prov_rescisao_pct: 4, encargos_folha_pct: 36.5, padroes: { dsr_fator: 0.16667, rpa_inss_pct: 20, salario_minimo: sm }, salario_minimo_efetivo: sm })
const ctx = (sm: number | null) => ({ fixoMes: 2345, horaBase: 2345 / 220, salarioMinimo: sm })
const ins = (p: number) => ({ tipo: 'adicional' as const, subtipo: 'insalubridade', percentual: p })
if (v26) {
  ok(Math.abs(valorMesComponente(ins(10), ctx(v26)) - v26 * 0.1) < 0.005 && Math.abs(valorMesComponente(ins(20), ctx(v26)) - v26 * 0.2) < 0.005
    && Math.abs(valorMesComponente(ins(40), ctx(v26)) - v26 * 0.4) < 0.005, 'insalubridade 10/20/40% sobre o mínimo vigente')
  ok(Math.abs(valorMesComponente(ins(20), ctx(v26)) - valorMesComponente(ins(20), ctx(v25)) - (v26 - v25) * 0.2) < 0.005, 'trocar o mínimo muda a insalubridade na mesma proporção')
}
ok(valorMesComponente(ins(20), ctx(null)) === 0, 'sem mínimo cadastrado: insalubridade NÃO é calculada (a confirmar)')
const semSm = calcularCustoMaoObra({ vinculo: 'clt', componentes: [{ tipo: 'fixo', subtipo: 'mensal', valor: 2345 }, { ...ins(20), integra_remuneracao: true }] }, enc(null))
ok(semSm.alertas.includes('salario_minimo_a_confirmar'), 'sem mínimo: alerta "salario_minimo_a_confirmar"')
ok(salarioMinimoEfetivo({ padroes: {}, salario_minimo_efetivo: null }) === null && salarioMinimoEfetivo({ padroes: { salario_minimo: 1800 } }) === 1800, 'base efetiva só vem do banco (outra base da empresa ou nacional)')

if (falhas) { console.error(`\ncheck-salario-minimo-sem-numero: ${falhas} falha(s)`); process.exit(1) }
console.log('\nSalário mínimo sem número no código (RD-107): ok')
