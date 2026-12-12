#!/usr/bin/env tsx
// FRENTE D — LOTE DE CRÍTICAS (CEO 08/12 21:59, caixa 34644ae5; Eng. Chefe 744cc3b6). Atrás de vars.LOTE_CRITICAS_ATIVO
// (DESLIGADA por padrão — o Eng. Chefe liga depois de revisar). Com ela ligada, este classificador SUBSTITUI o critério
// de SOLO por CATEGORIA (critica-solo.ts: fiscal/financeiro/RLS/NR-36/LGPD) por um critério pelo que a migration FAZ:
//
// SOLO (publica sozinha, 1 por @pos) SÓ quando a migration:
//  (1) ALTERA ou APAGA dado real de cliente: INSERT/UPDATE/DELETE/MERGE/TRUNCATE/COPY executado NA MIGRATION (nível
//      superior ou dentro de bloco DO) em tabela que não é (a) criada na própria migration, (b) catálogo global sem dono
//      (lista abaixo, conferida no banco 09/12) nem (c) guardada por is_demo / ids da DEMO (b0700000-…). Chamada de função
//      no nível superior (SELECT fn(...)) que não seja utilitária nem de DEMO conta como escrita (backfill por função).
//  (2) REMOVE ou MUDA estrutura: DROP TABLE/VIEW/MATERIALIZED VIEW/TYPE/SCHEMA/COLUMN/FUNCTION/PROCEDURE/POLICY/TRIGGER,
//      ALTER COLUMN … TYPE, RENAME (tabela, coluna, função, constraint). Exceção estreita: DROP FUNCTION/POLICY/TRIGGER
//      seguido do CREATE do MESMO nome na mesma migration é SUBSTITUIÇÃO (troca de assinatura/regra), não remoção.
// O resto das críticas — CREATE OR REPLACE FUNCTION, CREATE TABLE/INDEX/POLICY/TRIGGER, ADD COLUMN, GRANT/REVOKE, seed em
// catálogo/DEMO, cron — é BATELÁVEL: entra no lote de até LOTE_CRITICAS_MAX (5, CEO 09/12 18:11) por @pos; o @pos do lote roda a suíte
// COMPLETA (migration → escopo full, escopo-aceitacao.ts) e, se falhar, a bisseção (bissecao-lote.ts) isola a culpada.
// VIÉS DE SEGURANÇA: migration vazia/ilegível, SQL dinâmico (EXECUTE fora de corpo de função), dollar-quote desbalanceado
// → SOLO. `conserto-main` continua SOLO pela etiqueta (tratado na fila, não aqui).
// Entrada (stdin): uma linha por arquivo "nome<TAB>conteudo-base64" — o mesmo formato do critica-solo.ts. Saída: JSON
// { solo, motivo }. Decisão PURA, testada por scripts/gates/check-fila-lote-criticas-d.ts.

export type Arq = string | { nome: string; conteudo?: string }
export type Solo = { solo: boolean; motivo: string }

// Catálogos GLOBAIS (sem coluna de dono company_id/empresa_id/tenant_id/user_id/owner_id — conferido no banco em 09/12).
// Escrita neles não é dado de cliente. Acrescente aqui SÓ depois de conferir no banco que a tabela não tem dono.
export const CATALOGOS_GLOBAIS = new Set<string>([
  'erp_ajuda_campo', 'system_screens', 'blueprint_tela_requisito', 'blueprint_tela_cobertura', 'module_catalog',
  'feature_catalog', 'screen_route_features', 'erp_contexto_projeto', 'ui_padrao_tela', 'ind_bi_tema',
  'module_subgrupos', 'plan_modules', 'storage.buckets',
])
// Funções que podem ser chamadas no nível superior sem escrever dado de cliente.
const FUNCOES_UTILITARIAS = /^(count|coalesce|exists|now|current_setting|set_config|pg_get_functiondef|pg_notify|setval|nextval|schedule|unschedule|alter_job|format|jsonb_build_object|to_regclass|has_function_privilege|fn_conformidade_evento_registrar)$/
const FUNCAO_DEMO = /^(fn_demo_|fn_e2e_)/
const GUARDA_DEMO = /\bis_demo\b|b0700000-/

const nomeDe = (a: Arq) => (typeof a === 'string' ? a : a.nome)
const conteudoDe = (a: Arq) => (typeof a === 'string' ? undefined : a.conteudo)

// Remove comentários e literais (o ';' ou a palavra dentro de texto não conta). Literais com '' como escape.
function limpa(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
}
const semLiterais = (s: string) => s.replace(/'(?:[^']|'')*'/g, "''")

// Separa o SQL em: corpos de FUNÇÃO/PROCEDURE (não executam na migration → fora) e o resto, que EXECUTA — inclusive o
// conteúdo de blocos DO $$ … $$. Devolve null se o dollar-quote estiver desbalanceado (ilegível → SOLO).
function executado(sqlLimpo: string): string | null {
  let s = sqlLimpo
  let saida = ''
  const re = /\$([A-Za-z0-9_]*)\$/g
  let i = 0
  for (;;) {
    re.lastIndex = i
    const m = re.exec(s)
    if (!m) { saida += s.slice(i); break }
    const tag = m[0]
    const fim = s.indexOf(tag, m.index + tag.length)
    if (fim < 0) return null
    const antes = s.slice(i, m.index)
    const corpo = s.slice(m.index + tag.length, fim)
    // é corpo de função/procedure se o comando corrente (desde o último ';') é um CREATE [OR REPLACE] FUNCTION/PROCEDURE
    const cmd = (saida + antes).split(';').pop() ?? ''
    const ehFuncao = /\bcreate\s+(?:or\s+replace\s+)?(?:function|procedure)\b/i.test(semLiterais(cmd))
    saida += antes + (ehFuncao ? ' corpo_de_funcao ' : ` ${corpo} `)
    i = fim + tag.length
  }
  return saida
}

const norm = (t: string) => t.replace(/"/g, '').replace(/^public\./i, '').toLowerCase()

export function criticaSoloLote(arquivos: Arq[]): Solo {
  const migs = arquivos.filter((a) => { const f = nomeDe(a).toLowerCase(); return f.startsWith('supabase/migrations/') || f.endsWith('.sql') })
  if (migs.length === 0) return { solo: false, motivo: 'sem migration — batelável' }
  for (const a of migs) {
    const nome = nomeDe(a)
    const bruto = conteudoDe(a)
    if (bruto === undefined || !limpa(bruto).trim()) return { solo: true, motivo: `migration sem conteúdo legível (${nome}) — na dúvida, SOLO` }
    const exec = executado(limpa(bruto))
    if (exec === null) return { solo: true, motivo: `dollar-quote desbalanceado (${nome}) — ilegível, SOLO` }
    const sql = semLiterais(exec).toLowerCase()
    // a guarda is_demo/b0700000- pode estar num literal: esta versão MANTÉM o texto dos literais (sem ';' dentro deles,
    // para o split por ';' ficar alinhado com o de `sql`)
    const sqlComLiterais = exec.replace(/'(?:[^']|'')*'/g, (l) => l.replace(/;/g, ' ')).toLowerCase()
    // EXECUTE como comando (SQL dinâmico). Não contam: GRANT/REVOKE EXECUTE ON FUNCTION (privilégio) e EXECUTE FUNCTION/
    // PROCEDURE de trigger. EXECUTE de DDL ADITIVA em literal (create …, comment on, grant/revoke, alter table … add/enable
    // — o idempotente "IF NOT EXISTS … EXECUTE 'CREATE POLICY …'") é batelável; qualquer outro EXECUTE → SOLO.
    for (const m of sqlComLiterais.matchAll(/\bexecute\b(?!\s+(?:on|function|procedure)\b)\s*(?:format\s*\(\s*)?('[^']*)?/g)) {
      const lit = (m[1] ?? '').replace(/^'\s*/, '')
      if (!/^(create\s|comment\s+on\s|grant\s|revoke\s|alter\s+table\s+\S+\s+(add|enable)\s)/.test(lit))
        return { solo: true, motivo: `SQL dinâmico (EXECUTE) executado na migration (${nome}) — não dá para saber o que grava, SOLO` }
    }
    const criadas = new Set<string>()
    for (const m of sql.matchAll(/create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?("?[a-z0-9_.]+"?)/g)) criadas.add(norm(m[1]))
    const comandos = sql.split(';').map((c) => c.trim()).filter(Boolean)
    const comandosLit = sqlComLiterais.split(';').map((c) => c.trim()).filter(Boolean)
    // (2) estrutura removida/mudada
    const criadosNome = (tipo: string) => new Set([...sql.matchAll(new RegExp(`create\\s+(?:or\\s+replace\\s+)?${tipo}\\s+(?:if\\s+not\\s+exists\\s+)?("?[a-z0-9_.]+"?)`, 'g'))].map((m) => norm(m[1])))
    const fnsCriadas = criadosNome('(?:function|procedure)')
    const polCriadas = criadosNome('policy')
    const trgCriados = criadosNome('(?:constraint\\s+)?trigger')
    const consAdicionadas = new Set([...sql.matchAll(/add\s+constraint\s+("?[a-z0-9_]+"?)/g)].map((m) => norm(m[1])))
    for (const c of comandos) {
      let m = c.match(/^drop\s+(table|view|materialized\s+view|type|schema|domain|sequence)\b/)
      if (m) return { solo: true, motivo: `remove estrutura (DROP ${m[1].toUpperCase()}) em ${nome}` }
      m = c.match(/^drop\s+(function|procedure)\s+(?:if\s+exists\s+)?("?[a-z0-9_.]+"?)/)
      if (m && !fnsCriadas.has(norm(m[2]))) return { solo: true, motivo: `remove função sem recriar (DROP ${m[1].toUpperCase()} ${norm(m[2])}) em ${nome}` }
      m = c.match(/^drop\s+policy\s+(?:if\s+exists\s+)?("?[^"\s]+"?|"[^"]+")/)
      if (m && !polCriadas.has(norm(m[1]))) return { solo: true, motivo: `remove policy sem recriar (${norm(m[1])}) em ${nome}` }
      m = c.match(/^drop\s+trigger\s+(?:if\s+exists\s+)?("?[a-z0-9_.]+"?)/)
      if (m && !trgCriados.has(norm(m[1]))) return { solo: true, motivo: `remove trigger sem recriar (${norm(m[1])}) em ${nome}` }
      if (/^alter\s+table\b/.test(c)) {
        const t = norm(c.match(/^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?("?[a-z0-9_.]+"?)/)?.[1] ?? '')
        if (!criadas.has(t)) {
          if (/\bdrop\s+(?:column\b|(?!default|not\s+null|identity|expression|constraint)[a-z0-9_"]+\s*(?:,|$|cascade|restrict))/.test(c)) return { solo: true, motivo: `remove coluna de tabela existente (${t}) em ${nome}` }
          // DROP CONSTRAINT x seguido de ADD CONSTRAINT x (mesmo nome) na mesma migration = troca da regra, não remoção
          for (const d of c.matchAll(/\bdrop\s+constraint\s+(?:if\s+exists\s+)?("?[a-z0-9_]+"?)/g)) {
            if (!consAdicionadas.has(norm(d[1]))) return { solo: true, motivo: `remove constraint sem recriar (${norm(d[1])} em ${t}) em ${nome}` }
          }
          if (/\balter\s+(?:column\s+)?[a-z0-9_"]+\s+(?:set\s+data\s+)?type\b/.test(c)) return { solo: true, motivo: `muda o TIPO de coluna existente (${t}) em ${nome}` }
          if (/\brename\b/.test(c)) return { solo: true, motivo: `RENAME em tabela existente (${t}) em ${nome}` }
        }
      }
      if (/^alter\s+(function|procedure|view|materialized\s+view|type|schema|sequence|index)\b[\s\S]*\brename\b/.test(c)) return { solo: true, motivo: `RENAME de objeto existente em ${nome}` }
      if (/^alter\s+type\b[\s\S]*\b(drop|rename)\s+(value|attribute)\b/.test(c)) return { solo: true, motivo: `muda tipo existente (ALTER TYPE … DROP/RENAME) em ${nome}` }
    }
    // (1) escrita em dado real
    for (let k = 0; k < comandos.length; k++) {
      const c = comandos[k]
      const cLit = comandosLit[k] ?? c
      // dentro de DO, o comando pode começar com begin/declare: procura o verbo em qualquer posição de início de frase
      // início de frase: começo do comando, dentro de bloco DO (begin/then/loop/else) ou depois de uma CTE ("with … ) insert")
      // — NUNCA no meio da frase ("for update using" de policy, "after insert or update on" de trigger, "do update set").
      for (const m of c.matchAll(/(?:^|\bbegin\s+|\bthen\s+|\bloop\s+|\belse\s+|\)\s*)(insert\s+into|update|delete\s+from|merge\s+into|truncate(?:\s+table)?|copy)\s+(?:only\s+)?("?[a-z0-9_.]+"?)/g)) {
        const verbo = m[1].split(/\s+/)[0]
        const t = norm(m[2])
        if (verbo === 'update' && /^(set|of)$/.test(t)) continue
        if (criadas.has(t) || CATALOGOS_GLOBAIS.has(t)) continue
        if (verbo !== 'truncate' && GUARDA_DEMO.test(cLit)) continue
        return { solo: true, motivo: `escreve em dado real (${verbo.toUpperCase()} ${t}, fora de is_demo/catálogo) em ${nome}` }
      }
      const f = c.match(/^select\s+(?:[a-z0-9_]+\.)?([a-z0-9_]+)\s*\(/)
      if (f && !FUNCOES_UTILITARIAS.test(f[1]) && !FUNCAO_DEMO.test(f[1])) return { solo: true, motivo: `chama função no nível superior (${f[1]}) — pode ser backfill em dado real, SOLO` }
      for (const p of c.matchAll(/\bperform\s+(?:[a-z0-9_]+\.)?([a-z0-9_]+)\s*\(/g)) {
        if (!FUNCOES_UTILITARIAS.test(p[1]) && !FUNCAO_DEMO.test(p[1])) return { solo: true, motivo: `PERFORM de função em bloco DO (${p[1]}) — pode ser backfill em dado real, SOLO` }
      }
    }
  }
  return { solo: false, motivo: 'crítica batelável (cria/recria função, tabela, índice, policy, grant, catálogo/DEMO) — lote de até LOTE_CRITICAS_MAX' }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  const arquivos: Arq[] = txt.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf('\t')
    if (i < 0) return l
    try { return { nome: l.slice(0, i), conteudo: Buffer.from(l.slice(i + 1), 'base64').toString('utf8') } } catch { return l.slice(0, i) }
  })
  process.stdout.write(JSON.stringify(criticaSoloLote(arquivos)))
}
if (process.argv[1] && /\/critica-solo-lote\.ts$/.test(process.argv[1])) void main()
