// Gate · categoria sensível 'saude' (RBAC EHS parte D · LGPD art. 11 · sigilo médico).
// Sem rede, estático. Invariante que não pode regredir em NENHUMA migration:
//   (1) 'saude' só é concedida em rbac_nivel_categoria aos níveis 'medico' e 'enfermagem';
//       qualquer outro nível (owner/admin/adm/socio/acesso_total/diretor…) com 'saude' reprova;
//   (2) a migration que cria a categoria amplia os DOIS CHECKs (module_catalog e
//       rbac_nivel_categoria) para incluir 'saude';
//   (3) fn_acesso_categoria_ok trata 'saude' como fail-closed ANTES dos bypasses
//       (equipe PS / propriedade / "qualquer papel → true").
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

let falhas = 0
const ok = (c: boolean, m: string) => { if (c) console.log('✓', m); else { falhas++; console.error('✗', m) } }

const DIR = 'supabase/migrations'
const arqs = readdirSync(DIR).filter((f) => f.endsWith('.sql'))
const semComentario = (sql: string) => sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')

// (1) Varre TODAS as migrations por tuplas (nivel,'saude') em INSERT de rbac_nivel_categoria.
//     Casa pares ('<nivel>','saude') e ('saude' ...) — qualquer ordem — só dentro de blocos que
//     citam rbac_nivel_categoria, para não pegar outras tabelas.
const PERMITIDOS = new Set(['medico', 'enfermagem'])
let viuSaudeGrant = false
for (const f of arqs) {
  const sql = semComentario(readFileSync(join(DIR, f), 'utf8'))
  if (!/rbac_nivel_categoria/i.test(sql) || !/'saude'/i.test(sql)) continue
  // isola cada INSERT ... INTO ... rbac_nivel_categoria ... ; e lê as tuplas de VALUES
  const re = /INSERT\s+INTO\s+(?:public\.)?rbac_nivel_categoria[\s\S]*?;/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(sql))) {
    const bloco = m[0]
    if (!/'saude'/i.test(bloco)) continue
    const tuplas = bloco.match(/\(\s*'[^']+'\s*,\s*'[^']+'\s*\)/g) || []
    for (const t of tuplas) {
      const [, a, b] = t.match(/\(\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/) || []
      const nivel = b === 'saude' ? a : a === 'saude' ? b : null
      if (b !== 'saude' && a !== 'saude') continue
      viuSaudeGrant = true
      ok(!!nivel && PERMITIDOS.has(nivel), `só médico/enfermagem com 'saude' (${f}: ${t.trim()})`)
    }
  }
}
ok(viuSaudeGrant, "alguma migration concede 'saude' a médico/enfermagem em rbac_nivel_categoria")

// (2) e (3): a migration fundação da categoria 'saude'.
const fund = arqs.filter((f) => f.endsWith('_rbac_ehs_categoria_saude.sql'))
ok(fund.length >= 1, 'existe a migration *_rbac_ehs_categoria_saude.sql')
if (fund.length) {
  const sql = semComentario(readFileSync(join(DIR, fund[0]), 'utf8'))
  ok(/module_catalog_categoria_sensivel_chk[\s\S]*?'saude'/.test(sql), "CHECK de module_catalog.categoria_sensivel inclui 'saude'")
  ok(/rbac_nivel_categoria_categoria_check[\s\S]*?'saude'/.test(sql), "CHECK de rbac_nivel_categoria.categoria inclui 'saude'")
  // 'saude' fail-closed ANTES dos bypasses: o bloco IF p_categoria = 'saude' aparece antes
  // do bloco da equipe PS (left(u.system_role,3) = 'PS_').
  const iSaude = sql.indexOf("p_categoria = 'saude'")
  const iPs = sql.indexOf("'PS_'")
  ok(iSaude > -1 && iPs > -1 && iSaude < iPs, "fn_acesso_categoria_ok trata 'saude' antes do bypass da equipe PS")
  // e o bloco 'saude' só libera pelos papéis clínicos ou pelo nível em rbac_nivel_categoria
  ok(/'ehs_medico_trabalho'\s*,\s*'ehs_enfermagem'/.test(sql), "bloco 'saude' libera só papéis ehs_medico_trabalho/ehs_enfermagem")
}

if (falhas) { console.error(`\n[check-rbac-saude-categoria] ${falhas} falha(s)`); process.exit(1) }
console.log('\n[check-rbac-saude-categoria] ok')
