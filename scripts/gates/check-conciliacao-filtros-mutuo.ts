// Gate (revisor #8297 / Eng. Chefe 09/12) — os filtros do mútuo na conciliação não podem sumir sem aviso.
// Duas marcas saem das sugestões da conciliação e da contagem de candidatos
// (fn_conciliacao_sugerir_match_lote e fn_conciliacao_qtd_candidatos_lote):
//   1. a PENDÊNCIA "saldo a devolver" em aberto (mutuo_parcela_id preenchido e nada pago) — V2.2;
//   2. o PAR "despesa paga por outra empresa + empréstimo recebido" (mutuo_compensacao_id) — V2.1.
// As duas foram aplicadas por remendo na definição VIVA. Um CREATE OR REPLACE futuro dessas funções, escrito a
// partir de uma cópia antiga, apagaria o filtro em silêncio (o PIX poderia ser casado com a pendência ou com o par:
// baixa em dobro). Regra: toda migration DEPOIS da que trouxe a marca e que (re)define uma dessas funções precisa
// trazer a marca no CORPO da função; DROP sem recriar com as marcas na mesma migration também reprova.
import { readdirSync, readFileSync } from 'node:fs'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const FUNCOES = ['fn_conciliacao_sugerir_match_lote', 'fn_conciliacao_qtd_candidatos_lote'] as const
// marca → migration que a trouxe (achada pelo SUFIXO: a fila pode renumerar o prefixo de versão)
const MARCAS = [
  { marca: 'mutuo_parcela_id', nome: 'pendência do mútuo', sufixo: '_mutuo_v22_transferencia_comunicado_legal.sql',
    remendo: /AND NOT \(p\.mutuo_parcela_id IS NOT NULL AND COALESCE\(p\.valor_pago,0\) = 0\)/ },
  { marca: 'mutuo_compensacao_id', nome: 'par da despesa paga por outra empresa', sufixo: '_mutuo_v21_despesa_paga_por_conta.sql',
    remendo: /' AND p\.mutuo_compensacao_id IS NULL'/ },
] as const

/** Corpos (texto entre os delimitadores $tag$) de cada CREATE [OR REPLACE] FUNCTION <nome>( na migration. */
export function corposDefinidos(sql: string, nome: string): string[] {
  const corpos: string[] = []
  const re = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+(?:public\\.)?"?${nome}"?\\s*\\(`, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(sql))) {
    const resto = sql.slice(m.index)
    const abre = /\bAS\s+(\$[A-Za-z0-9_]*\$)/i.exec(resto)
    if (!abre) { corpos.push(''); continue }
    const tag = abre[1]
    const ini = abre.index + abre[0].length
    const fim = resto.indexOf(tag, ini)
    corpos.push(fim < 0 ? resto.slice(ini) : resto.slice(ini, fim))
  }
  return corpos
}
/** Falhas de uma migration para as marcas exigidas. */
export function falhasDaMigration(sql: string, marcas: readonly string[]): string[] {
  const f: string[] = []
  for (const nome of FUNCOES) {
    const corpos = corposDefinidos(sql, nome)
    for (const marca of marcas) {
      for (const c of corpos) if (!c.includes(marca)) f.push(`${nome} redefinida sem o filtro ${marca}`)
      const dropa = new RegExp(`DROP\\s+FUNCTION\\s+(?:IF\\s+EXISTS\\s+)?(?:public\\.)?"?${nome}"?\\b`, 'i').test(sql)
      if (dropa && !corpos.some((c) => c.includes(marca))) f.push(`${nome} apagada (DROP) sem recriar com o filtro ${marca}`)
    }
  }
  return f
}

// ── casos puros ─────────────────────────────────────────────────────────────────────────────────────────────────
const base = `CREATE OR REPLACE FUNCTION public.fn_conciliacao_sugerir_match_lote(p uuid[], n int DEFAULT 5)
 RETURNS TABLE(x int) LANGUAGE sql STABLE AS $function$ SELECT 1 FROM erp_pagar p WHERE p.deleted_at IS NULL FILTRO $function$;`
const so = (f: string) => base.replace('FILTRO', f)
const ambas = ['mutuo_parcela_id', 'mutuo_compensacao_id']
ok(falhasDaMigration(so(''), ambas).length === 2, 'redefinição sem nenhum filtro → reprova (as duas marcas)')
ok(falhasDaMigration(so('AND NOT (p.mutuo_parcela_id IS NOT NULL)'), ambas).length === 1, 'só o filtro da pendência → reprova pelo do par')
ok(falhasDaMigration(so('AND NOT (p.mutuo_parcela_id IS NOT NULL) AND p.mutuo_compensacao_id IS NULL'), ambas).length === 0, 'com as duas marcas → passa')
ok(falhasDaMigration(so(''), ['mutuo_parcela_id']).length === 1, 'antes da V2.1 só a pendência é exigida')
ok(falhasDaMigration('-- só comenta fn_conciliacao_sugerir_match_lote\nSELECT 1;', ambas).length === 0, 'só citar o nome (comentário/chamada) → passa')
ok(falhasDaMigration('DROP FUNCTION IF EXISTS public.fn_conciliacao_qtd_candidatos_lote(uuid[]);', ambas).length === 2, 'DROP sem recriar → reprova')
ok(falhasDaMigration(`CREATE FUNCTION fn_conciliacao_qtd_candidatos_lote(a uuid[]) RETURNS int LANGUAGE sql AS $q$ SELECT 1 $q$; SELECT 'mutuo_parcela_id mutuo_compensacao_id';`, ambas).length === 2,
  'a marca precisa estar DENTRO do corpo (texto fora do corpo não conta)')

// ── repositório ─────────────────────────────────────────────────────────────────────────────────────────────────
const dir = 'supabase/migrations'
const arquivos = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
const desde = new Map<string, string>()   // marca → versão da migration que a trouxe
for (const m of MARCAS) {
  const arq = arquivos.find((f) => f.endsWith(m.sufixo))
  ok(!!arq, `migration que trouxe o filtro (${m.nome}: …${m.sufixo}) presente`)
  if (!arq) continue
  const t = readFileSync(`${dir}/${arq}`, 'utf8')
  ok(FUNCOES.every((n) => t.includes(n)) && m.remendo.test(t), `${arq.slice(0, 14)} aplica o filtro (${m.nome}) nas duas funções`)
  desde.set(m.marca, arq.slice(0, 14))
}
const ruins: string[] = []
for (const f of arquivos) {
  const v = f.slice(0, 14)
  const exigidas = [...desde.entries()].filter(([, d]) => v > d).map(([marca]) => marca)
  if (exigidas.length === 0) continue   // definições anteriores às marcas: os remendos aplicam por cima delas
  for (const x of falhasDaMigration(readFileSync(`${dir}/${f}`, 'utf8'), exigidas)) ruins.push(`${f}: ${x}`)
}
ok(ruins.length === 0, `nenhuma migration posterior tira os filtros do mútuo da conciliação${ruins.length ? ': ' + ruins.join('; ') : ''}`)

if (falhas) { console.error(`\n${falhas} falha(s)`); process.exit(1) }
