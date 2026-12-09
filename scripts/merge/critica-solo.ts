#!/usr/bin/env tsx
// DEMO-PRIMEIRO PÓS-MERGE (CEO 08/12, erp_contexto_projeto f98d8964) — fim do SOLO por CATEGORIA.
// Até 08/12 a migration crítica de fiscal, financeiro de cliente, RLS/permissão, NR-36 e LGPD saía SOZINHA (1 por @pos).
// Medido em 08/12: 47 críticas SOLO na fila saindo 1 por @pos (~25 min + ~8 min de espera do demo-e2e) — e o @pos roda
// DEPOIS do deploy, em produção, nas empresas DEMO: esperar o @pos anterior não protege o cliente (a migration já está no
// ar quando ele roda), só isola a culpada, o que a bissecção já faz. Agora essas categorias são BATELÁVEIS (entram no
// LOTE DE CRÍTICAS, com migrations independentes entre si, até LOTE_MIG_MAX) e a reauditoria pós-publicação
// (fiscal/financeiro × DEMO × norma, RD-107) é do Eng. Chefe.
//
// Continua SOLO (1 por @pos):
//   (a) PR com a etiqueta `conserto-main` — tratada pela ETIQUETA na fila (não depende do conteúdo), não entra aqui;
//   (b) migration com ESCRITA DE NÍVEL SUPERIOR em dado de cliente real: backfill/correção que um revert não desfaz.
// Como detectar (b), nesta ordem: 1) tira os comentários; 2) tira todo corpo entre dólares ($…$ … $…$: função e DO —
// o mesmo UPDATE dentro de função NÃO é SOLO, ele só roda quando alguém chama); 3) tira as strings; 4) procura UPDATE,
// DELETE FROM ou INSERT INTO em tabela de DOMÍNIO, comando a comando. Também é SOLO o backfill por função no nível
// superior (`SELECT fn_x(t.id) FROM <tabela de domínio> t`), que escreve linha a linha como um UPDATE.
// Fora da regra (não deixam SOLO): tabelas de CATÁLOGO (erp_ajuda_campo, system_screens, feature_catalog, module_*,
// blueprint_*, screen_route*, plan_modules, area_secao*, rbac_*, demo_por_area, bkp_*, audit_log*), tabela criada na
// própria migration, e comando com guarda `is_demo` ou ids `b0700000-` (só DEMO).
// Viés de SEGURANÇA: migration sem conteúdo → SOLO. Na dúvida, SOLO.
// Entrada: uma linha por arquivo "nome<TAB>conteudo-base64" (conteúdo opcional, só p/ migration/.sql), como o
// exige-via-revisada.ts. Decisão PURA, testada por check-fila-lote-critico.ts.
import type { Arq } from './exige-via-revisada'

export type Solo = { solo: boolean; motivo: string }

const nomeDe = (a: Arq): string => (typeof a === 'string' ? a : a.nome)
const conteudoDe = (a: Arq): string | undefined => (typeof a === 'string' ? undefined : a.conteudo)

// Tabelas de CATÁLOGO/metadado: escrever nelas não é dado de cliente real (não deixa SOLO).
export const TABELA_CATALOGO =
  /^(erp_ajuda_campo|system_screens|feature_catalog|module_[a-z0-9_]*|blueprint_[a-z0-9_]*|screen_route[a-z0-9_]*|plan_modules|area_secao[a-z0-9_]*|rbac_[a-z0-9_]*|demo_por_area|bkp_[a-z0-9_]*|audit_log[a-z0-9_]*|ui_padrao_[a-z0-9_]*|ind_bi_tema|storage\.buckets)$/
// (ui_padrao_tela e ind_bi_tema: conferido no banco em 08/12 — tabelas GLOBAIS, sem company_id; storage.buckets = config do bucket,
//  storage.objects = arquivo de cliente, continua domínio.)
// Guarda de DEMO no próprio comando (antes de tirar as strings: os ids b0700000- vêm em literais).
const GUARDA_DEMO = /\bis_demo\b|b0700000-/
// palavras que podem seguir UPDATE/INSERT sem ser tabela (ON CONFLICT DO UPDATE SET, GRANT UPDATE ON, FOR UPDATE USING,
// gatilho BEFORE INSERT OR UPDATE OF … ON …) — não são escrita em tabela.
const NAO_TABELA = new Set(['set', 'on', 'of', 'or', 'using', 'to', 'with', 'nowait', 'skip'])

/** Limpa o SQL nos passos 1 e 2 (comentários e corpos entre dólares). As strings ficam: a guarda de DEMO as usa. */
export function semComentariosNemCorpos(sql: string): string {
  return sql
    .toLowerCase()
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\$([a-z0-9_]*)\$[\s\S]*?\$\1\$/g, ' corpo_entre_dolares ')
}
const semStrings = (s: string): string => s.replace(/'(?:[^']|'')*'/g, " '' ")

/** Escrita de nível superior em dado de cliente real (regra (b)). Devolve o motivo, ou null. */
export function escritaDadoReal(sql: string): string | null {
  const topo = semComentariosNemCorpos(sql)
  const criadas = new Set<string>()
  for (const m of topo.matchAll(/create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) criadas.add(m[1])
  const dominio = (t: string) => !NAO_TABELA.has(t) && !criadas.has(t) && !TABELA_CATALOGO.test(t)
  for (const cmd of topo.split(';')) {
    if (GUARDA_DEMO.test(cmd)) continue // comando guardado por is_demo / ids da DEMO
    const c = semStrings(cmd)
    for (const m of c.matchAll(/\b(update|delete\s+from|insert\s+into|merge\s+into|truncate(?:\s+table)?)\s+(?:only\s+)?(?:"?([a-z0-9_]+)"?\.)?"?([a-z0-9_]+)"?/g)) {
      const op = m[1].replace(/\s+/g, ' ').toUpperCase()
      const t = m[2] && m[2] !== 'public' ? `${m[2]}.${m[3]}` : m[3]
      if (dominio(t)) return `${op} ${t} no nível superior (dado de cliente real)`
    }
    // backfill por função no nível superior: SELECT … fn_x(…) … FROM <tabela de domínio>
    if (/^\s*select\b[\s\S]*\b(?:public\.)?fn_[a-z0-9_]+\s*\(/.test(c)) {
      for (const m of c.matchAll(/\bfrom\s+(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) {
        if (dominio(m[1])) return `backfill por função sobre ${m[1]} no nível superior (dado de cliente real)`
      }
    }
  }
  return null
}

const SO_DOC_TESTE_CI = /^(docs\/|\.github\/|e2e\/|.*\.md$)/

export function criticaSolo(arquivos: Arq[]): Solo {
  for (const a of arquivos) {
    const nome = nomeDe(a)
    const f = nome.toLowerCase()
    if (SO_DOC_TESTE_CI.test(f)) continue
    if (!(f.startsWith('supabase/migrations/') || f.endsWith('.sql'))) continue // tela/código não deixa SOLO
    const sql = conteudoDe(a)
    if (sql === undefined) return { solo: true, motivo: `migration sem conteúdo p/ avaliar (${nome}) — na dúvida, SOLO` }
    const w = escritaDadoReal(sql)
    if (w) return { solo: true, motivo: `${w} · ${nome} — um revert não desfaz` }
  }
  return { solo: false, motivo: 'crítica batelável (DEMO-primeiro pós-merge, CEO 08/12) — entra no lote de até LOTE_MIG_CRIT_MAX' }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  const arquivos: Arq[] = txt
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf('\t')
      if (i < 0) return l
      const nome = l.slice(0, i)
      const b64 = l.slice(i + 1)
      try {
        return { nome, conteudo: Buffer.from(b64, 'base64').toString('utf8') }
      } catch {
        return nome
      }
    })
  process.stdout.write(JSON.stringify(criticaSolo(arquivos)))
}
if (process.argv[1] && /\/critica-solo\.ts$/.test(process.argv[1])) void main()
