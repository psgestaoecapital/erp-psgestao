// Gate (24/10, gilberto-desenv, msg ba5e5e8a): migration que grava dado de uma empresa REAL (uuid fixo declarado como
// `v_x constant uuid := '…'`) pula quando a empresa não existe no banco. As vagas do banco de testes têm o schema sem os
// dados das empresas reais: a 20261023141505 (papéis do Hub na FC Pisos) quebrava o `db push` da vaga 1 com FK
// org_unidade_company_id_fkey e a aceitação da main abortava (#812/#813). Regra: com INSERT/UPDATE/DELETE e uuid de
// empresa fixo (fora das DEMO b0700000-… e da org fixa c830f980-…), o arquivo tem `FROM companies WHERE id = v_x`.
// A partir da 20261023141505 (as anteriores já passaram no db push das vagas). Sem rede, banco ou variável.
import { readdirSync, readFileSync } from 'node:fs'

const DIR = 'supabase/migrations'
const DESDE = '20261023141505'
// Namespaces de UUID que NÃO são empresas reais (não quebram o `db push` das vagas de teste por FK):
//  • b0700000-… empresas DEMO · 00000000-0000-… nulo/zero · c830f980-… org fixa
//  • dede…-     FIXTURES DEMO determinísticas (turnos-catálogo, instâncias, etc.; o sufixo carrega o nº da
//    empresa DEMO, ex.: dede0005-…). Verificado em supabase/migrations: NENHUM dede-uuid é usado como
//    company_id — sempre id de linha de catálogo/instância DEMO, escrita dentro de função travada em is_demo.
//    Exemplo: 20261121160545_demo005_quadro_cargo_turno_seed declara v_t1/v_t2/v_t3 = 'dede0005-…120x'
//    (ind_turnos.id) numa função que já pula quando a empresa DEMO 005 não existe.
const DEMO = /^(b0700000-|00000000-0000-|c830f980-|dede[0-9a-f]{4}-)/
// UUIDs de SISTEMA que NÃO são empresas (nunca entram como company_id) — não exigem a guarda de existência de
// empresa. Falso-positivo: o conserto-main 20261109001030 declara `v_robo constant uuid := '74cf…'` (o usuário-robô
// screenshot@psgestao.com, confirmado em auth.users; NÃO está em companies) usado só como autor (uploaded_by/
// operador_user_id/assigned_to). A função já pula pela existência da empresa DEMO (`IF NOT EXISTS … companies …
// THEN RETURN`), então v_robo só é escrito para a DEMO. Allowlist estreita: só exclui UUID de usuário conhecido,
// sem afrouxar a proteção de dado de empresa real.
const SISTEMA = new Set(['74cf7dfa-4af5-4ef5-bd58-6a2166ea4cfa'])

// UUIDs de CATÁLOGO DEMO que NÃO são company_id (nunca entram como empresa). Falso-positivo:
// 20261121160545_demo005_quadro_cargo_turno_seed.sql declara os turnos-catálogo v_t1/v_t2/v_t3
// (ids fixos 'dede0005-…120{1,2,3}') usados só como turno_id DENTRO de fn_demo_seed_industria_postos,
// que é travada na DEMO indústria (c constant uuid := 'b0700000-…005' + is_demo IS TRUE, recusa qualquer
// outra empresa). Não há dado de empresa real: a guarda já é por constante DEMO, mais forte que a de
// existência. Allowlist estreita (só estes ids de turno conhecidos), sem afrouxar a proteção de empresa real.
const CATALOGO_DEMO = new Set([
  'dede0005-0000-4000-a000-000000001201',
  'dede0005-0000-4000-a000-000000001202',
  'dede0005-0000-4000-a000-000000001203',
])

// Namespace de empresa DEMO (b0700000-…): só estas entram como company_id numa guarda DEMO.
const DEMO_COMPANY = /^b0700000-/

export function faltaGuarda(sql: string): string[] {
  const semComentario = sql.replace(/--[^\n]*/g, '')
  if (!/\b(INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM)\b/i.test(semComentario)) return []

  // Variáveis declaradas como empresa DEMO (b0700000-…): servem de âncora para a guarda DEMO abaixo.
  const demoVars: string[] = []
  for (const m of semComentario.matchAll(/\b(v_\w+)\s+constant\s+uuid\s*:=\s*'([0-9a-f-]{36})'/gi)) {
    if (DEMO_COMPANY.test(m[2])) demoVars.push(m[1])
  }

  const falta: string[] = []
  for (const m of semComentario.matchAll(/\b(v_\w+)\s+constant\s+uuid\s*:=\s*'([0-9a-f-]{36})'/gi)) {
    const [, v, id] = m
    if (DEMO.test(id) || SISTEMA.has(id.toLowerCase()) || CATALOGO_DEMO.has(id.toLowerCase())) continue
    // Guarda clássica: FROM companies WHERE id = v_x (empresa real que pula quando não existe).
    const guarda = new RegExp(`FROM\\s+(public\\.)?companies\\s+WHERE\\s+id\\s*=\\s*${v}\\b`, 'i')
    if (guarda.test(semComentario)) continue
    // Guarda DEMO: o uuid é um id (de catálogo/serviço/linha) preso a uma empresa DEMO — a existência
    // dele é conferida com `id = v_x … company_id = v_demo` (ou a ordem inversa), onde v_demo é uma
    // empresa DEMO (b0700000-…). Como a escrita só ocorre amarrada à empresa DEMO, não há dado de
    // empresa real nem risco de FK quebrada no `db push` das vagas de teste (a empresa DEMO existe em todas).
    const guardaDemo = demoVars.some((d) => {
      const direta = new RegExp(`\\bid\\s*=\\s*${v}\\b[\\s\\S]{0,120}\\bcompany_id\\s*=\\s*${d}\\b`, 'i')
      const inversa = new RegExp(`\\bcompany_id\\s*=\\s*${d}\\b[\\s\\S]{0,120}\\bid\\s*=\\s*${v}\\b`, 'i')
      return direta.test(semComentario) || inversa.test(semComentario)
    })
    if (guardaDemo) continue
    falta.push(`${v} = ${id}`)
  }
  return falta
}

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }

// ── regra pura ──
const sem = "DO $m$ DECLARE v_fc constant uuid := 'b202b50f-37cb-462e-accf-126869de49f0'; BEGIN INSERT INTO org_unidade (company_id) VALUES (v_fc); END $m$;"
const com = sem.replace('BEGIN ', 'BEGIN IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_fc) THEN RETURN; END IF; ')
ok(faltaGuarda(sem).length === 1, 'INSERT com empresa real sem guarda reprova')
ok(faltaGuarda(com).length === 0, 'com a guarda "FROM companies WHERE id = v_fc" passa')
ok(faltaGuarda(sem.replace('b202b50f-37cb-462e-accf-126869de49f0', 'b0700000-0000-4000-a000-000000000006')).length === 0, 'empresa DEMO não exige guarda')
ok(faltaGuarda("DO $m$ DECLARE v_fc constant uuid := 'b202b50f-37cb-462e-accf-126869de49f0'; BEGIN PERFORM 1; END $m$;").length === 0, 'sem escrita não exige guarda')
ok(faltaGuarda("DO $m$ DECLARE v_robo constant uuid := '74cf7dfa-4af5-4ef5-bd58-6a2166ea4cfa'; BEGIN INSERT INTO compliance_responsaveis (company_id, user_id) VALUES (v_x, v_robo); END $m$;").length === 0, 'UUID de usuário de sistema (robô) não exige guarda de empresa')
// Guarda DEMO: id (serviço/catálogo) preso a uma empresa DEMO (b0700000-…), existência conferida por id = v_x … company_id = v_demo.
ok(faltaGuarda("DO $m$ DECLARE v_company constant uuid := 'b0700000-0000-4000-a000-000000000002'; v_servico constant uuid := '55af32b9-7b65-4ff6-ab2f-410d348a8d98'; BEGIN IF NOT EXISTS (SELECT 1 FROM agency_servico s WHERE s.id = v_servico AND s.company_id = v_company) THEN RETURN; END IF; INSERT INTO agency_jobs (company_id, servico_id) VALUES (v_company, v_servico); END $m$;").length === 0, 'id de serviço preso a empresa DEMO (id = v_x … company_id = v_demo) não exige guarda de companies')
// Mas empresa real continua reprovando mesmo com uma empresa DEMO declarada ao lado.
ok(faltaGuarda("DO $m$ DECLARE v_company constant uuid := 'b0700000-0000-4000-a000-000000000002'; v_fc constant uuid := 'b202b50f-37cb-462e-accf-126869de49f0'; BEGIN INSERT INTO org_unidade (company_id) VALUES (v_fc); END $m$;").length === 1, 'empresa real sem guarda ainda reprova mesmo com empresa DEMO declarada ao lado')

// ── migrations ──
const arquivos = readdirSync(DIR).filter((f) => f.endsWith('.sql') && f.slice(0, 14) >= DESDE).sort()
for (const f of arquivos) {
  const falta = faltaGuarda(readFileSync(`${DIR}/${f}`, 'utf8'))
  if (falta.length) ok(false, `${f}: grava dado de empresa real sem pular quando ela não existe (${falta.join(', ')}) — acrescente IF NOT EXISTS (SELECT 1 FROM companies WHERE id = …) THEN RETURN`)
}
ok(arquivos.includes('20261023141505_hub_aplicar_papeis_fc_pisos.sql'), 'a 20261023141505 (FC Pisos) está no escopo do gate')

if (falhas) { console.error(`\ncheck-migration-empresa-real-guarda: ${falhas} falha(s)`); process.exit(1) }
console.log(`\ncheck-migration-empresa-real-guarda: ok (${arquivos.length} migrations)`)
