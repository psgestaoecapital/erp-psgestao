// Gate (Eng. Chefe 12/12, pedido do CEO 12/12 09:58 — "nenhum chamado de cliente sem tarefa"): o roteador de chamados
// (cron 102, fn_chamados_rotear) ficou PARADO de 02/12 a 12/12 porque o aviso "sem dev ativo" era mandado à caixa
// 'eng_chefe', que não existe em erp_agente_rotina (FK) — a exceção desfazia a rodada inteira. Este gate trava a
// regressão na definição VIGENTE (última migration que recria cada função). Estático, sem rede.
import { readFileSync, readdirSync } from 'node:fs'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

const migs = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
function ultimaDef(fn: string): { arq: string | null; corpo: string } {
  const re = new RegExp(`CREATE\\s+OR\\s+REPLACE\\s+FUNCTION\\s+public\\.${fn}\\s*\\(`, 'i')
  let arq: string | null = null
  for (const f of migs) if (re.test(readFileSync(`supabase/migrations/${f}`, 'utf8'))) arq = f
  if (!arq) return { arq, corpo: '' }
  const sql = readFileSync(`supabase/migrations/${arq}`, 'utf8')
  const ini = sql.search(re)
  const resto = sql.slice(ini)
  const abre = resto.match(/AS\s+(\$[a-zA-Z_]*\$)/)
  const tag = abre?.[1] ?? '$function$'
  const a = resto.indexOf(tag)
  const b = resto.indexOf(tag, a + tag.length)
  return { arq, corpo: a >= 0 && b > a ? resto.slice(a + tag.length, b) : resto }
}

const semComentario = (s: string) => s.replace(/--.*$/gm, '')

const rot = ultimaDef('fn_chamados_rotear')
ok(rot.arq !== null, 'existe migration que define fn_chamados_rotear')
const r = semComentario(rot.corpo)
console.log(`· definição vigente de fn_chamados_rotear: ${rot.arq}`)
ok(!/fn_agente_mensagem_enviar\(\s*'eng_chefe'/.test(r),
  "o roteador NUNCA envia para a caixa 'eng_chefe' (não existe em erp_agente_rotina: a FK derrubava a rodada inteira)")
ok(/fn_chamado_dev_por_vertical\(c\.rota,\s*c\.area\)/.test(r), 'o roteador escolhe primeiro o dono da VERTICAL (rota/área)')
ok(/EXCEPTION\s+WHEN\s+OTHERS/i.test(r), 'o aviso de "sem dev ativo" nunca derruba a rodada (EXCEPTION WHEN OTHERS)')
ok((r.match(/t\.assunto ~ \('#' \|\| s\.numero/g) ?? []).length >= 2,
  'tarefa aberta é reconhecida também pelo "#<número>" no assunto (sem duplicar tarefa mandada à mão)')

const pool = ultimaDef('fn_devs_pool')
const p = semComentario(pool.corpo)
console.log(`· definição vigente de fn_devs_pool: ${pool.arq}`)
ok(/erp_agente_papel/.test(p) && /NOT\s+p\.pausado/i.test(p), 'fn_devs_pool lê erp_agente_papel e exclui Code PAUSADO')
ok(!/desenvolvedor_4_g|dev7claudeps|rodrigo-code|jordana-code/.test(p), 'fn_devs_pool não é lista fixa de nomes')

const vert = ultimaDef('fn_chamado_dev_por_vertical')
const v = semComentario(vert.corpo)
ok(vert.arq !== null, 'existe fn_chamado_dev_por_vertical')
ok(/projetos\|orcamentos\|hub[\s\S]{0,200}'auditor_pdca_1'/.test(v), 'Hub de Projetos → Dev 2 (auditor_pdca_1)')
ok(/ehs[\s\S]{0,120}'auditor_pdca_2'/.test(v), 'EHS → Dev 4 (auditor_pdca_2)')
ok(/fiscal\|financeiro[\s\S]{0,160}'code-desenvolvedor-3'/.test(v), 'núcleo financeiro/fiscal → Dev 3 (code-desenvolvedor-3)')
ok(/fn_devs_pool\(\)/.test(v), 'o dono da vertical só vale se estiver no pool (ativo e não pausado)')
ok(!/desenvolvedor_4_g/.test(v), 'nunca roteia para o Dev 1 (pausado)')

if (falhas) { console.error(`\n${falhas} falha(s) no roteador de chamados por vertical`); process.exit(1) }
console.log('\nRoteador de chamados por vertical: ok')
