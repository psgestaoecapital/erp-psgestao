#!/usr/bin/env tsx
// DEMO-PRIMEIRO PÓS-MERGE — exceção FISCAL/FINANCEIRO do @pos vermelho (CEO 08/12 · a5d2a4e3 item 3).
// O @pos-migration roda DEPOIS do merge, na DEMO de produção. VERMELHO não segura o lote seguinte (a esteira bisseta e
// reverte só a culpada). A ÚNICA trava que fica: um spec VERMELHO de FISCAL ou FINANCEIRO segura as próximas migrations
// FISCAIS/FINANCEIRAS até a culpada sair — risco máximo que não dá para "reauditar depois".
//
// Dois classificadores PUROS (testados por check-fila-lote-critico.ts):
//   specFiscalFinanceiro(spec)        — um spec do @pos é de área fiscal/financeiro? (pelo caminho/nome)
//   migracaoFiscalFinanceiro(arqs)    — a PR candidata (migration + telas) toca fiscal/financeiro? (segura só ela)
// SUBCONJUNTO de QUARENTENA_CRITICOS: só FISCAL e FINANCEIRO (NÃO RLS/NR-36/LGPD/Wealth — esses batelam normalmente).
// A fila faz a mesma classificação de spec por `grep -iE` (mesma lista FF_SPEC_SUBSTR); este módulo classifica a migration.
import type { Arq } from './exige-via-revisada'

// substrings (minúsculas) que marcam um SPEC de área FISCAL ou FINANCEIRO — espelhadas no grep da fila-merge.sh.
export const FF_SPEC_SUBSTR = [
  'fiscal', 'nfse', 'nfe', 'nf-e', 'imposto', 'tribut', 'icms', 'ibs', 'cbs', 'sped', 'reforma-tribut',
  'financeiro', 'financ', 'titulo', 'parcela', 'boleto', 'conciliac', 'cobranca', 'cobranc', 'fatura',
  'pagar', 'receber', 'caixa', 'fluxo-caixa', 'repasse', 'dre', 'conta-banc', 'conta_banc',
] as const

// tabelas de domínio FISCAIS ou FINANCEIRAS (prefixo, minúsculas) — escrita/DDL nelas marca a migration como fiscal/financeiro.
const TABELA_FF =
  /^(titulo|titulos|parcela|conta_bancaria|conciliac|boleto|nfe|nfse|nota_fiscal|imposto|repasse|cobranca|fatura|erp_receber|erp_pagar|erp_titulo|caixa|fluxo_caixa|sped|dre|psgc_dre|ind_dre|ind_fin)/

const nomeDe = (a: Arq): string => (typeof a === 'string' ? a : a.nome)
const conteudoDe = (a: Arq): string | undefined => (typeof a === 'string' ? undefined : a.conteudo)

export function specFiscalFinanceiro(spec: string): boolean {
  const s = spec.toLowerCase()
  return FF_SPEC_SUBSTR.some((t) => s.includes(t))
}

// A migration (SQL) ou qualquer arquivo da PR toca área fiscal/financeiro? Inclui o CORPO de função (um RPC fiscal É
// fiscal — o @pos roda a jornada fiscal toda). Viés INCLUSIVO: na dúvida segura (um atraso curto até a culpada sair é
// barato; deixar passar uma fiscal com o @pos fiscal vermelho é o risco que esta trava existe para evitar).
export function migracaoFiscalFinanceiro(arquivos: Arq[]): boolean {
  for (const a of arquivos) {
    const nome = nomeDe(a).toLowerCase()
    // caminho com nome fiscal/financeiro (migration/tela/spec nomeada) — só para de doc/CI puro
    if (!/^(docs\/|\.github\/|.*\.md$)/.test(nome) && FF_SPEC_SUBSTR.some((t) => nome.includes(t))) return true
    const sql = conteudoDe(a)
    if (sql === undefined) continue
    const s = sql.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')
    // tabela FF citada em qualquer DML/DDL/junção (from/into/update/table/join/on), inclusive dentro de função
    for (const m of s.matchAll(/\b(?:from|into|update|delete\s+from|table|join|on)\s+(?:only\s+)?(?:public\.)?"?([a-z0-9_]+)"?/g)) {
      if (TABELA_FF.test(m[1])) return true
    }
    // função/view/procedure com nome fiscal/financeiro
    if (/\b(?:function|view|procedure|materialized\s+view)\s+(?:if\s+not\s+exists\s+)?(?:or\s+replace\s+)?(?:public\.)?"?[a-z0-9_]*(?:fiscal|financ|nfe|nfse|imposto|tribut|titulo|dre|receber|pagar|boleto|conciliac|repasse)[a-z0-9_]*/.test(s)) return true
  }
  return false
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
  const ff = migracaoFiscalFinanceiro(arquivos)
  process.stdout.write(JSON.stringify({ ff, motivo: ff ? 'toca fiscal/financeiro' : 'fora de fiscal/financeiro' }))
}
if (process.argv[1] && /\/area-fiscal-financeiro\.ts$/.test(process.argv[1])) void main()
