#!/usr/bin/env tsx
// DEMO-PRIMEIRO PÓS-MERGE (CEO 08/12) · regra 3: @pos vermelho NÃO para a esteira inteira.
// O @pos continua rodando depois de cada lote, na DEMO de produção. Vermelho só SEGURA a PR seguinte (com migration
// crítica batelável) quando ela tem relação com o que quebrou:
//   1. a PR toca a ÁREA do spec que falhou (área do nome do spec × arquivos da PR — a MESMA comparação generosa da
//      quarentena, prTocaAreaDoSpec: na dúvida, "toca" → segura);
//   2. EXCEÇÃO: spec vermelho de FISCAL ou FINANCEIRO segura TODAS as próximas PRs fiscais e financeiras até a culpada
//      sair (pelo caminho dos arquivos ou pelo conteúdo da migration);
//   3. @pos vermelho SEM spec identificado (falha de infra) → segura (fail-closed, viés de segurança).
// As demais seguem publicando; a esteira bissecta e reverte só a culpada (PR conserto-main) em até 1 h.
// Entrada (stdin, JSON): { "arquivos": ["…"], "specs": ["e2e/…spec.ts"], "sql": "conteúdo das migrations da PR" }.
import { prTocaAreaDoSpec, tokensDoSpec } from '../../e2e/quarentena'

export type Segura = { segura: boolean; motivo: string }

// fiscal/financeiro: tokens por SUB-PARTE de identificador (fn_nfe_emitir → nfe) ou prefixo (tribut, financeiro…)
const FISC_FIN_PARTE = ['nfe', 'nfce', 'nfse', 'cte', 'mdfe', 'sped', 'icms', 'ibs', 'cbs', 'rtc', 'boleto', 'pix', 'cnab', 'fatura', 'parcela', 'parcelas', 'titulo', 'titulos']
const FISC_FIN_PREFIXO = ['fiscal', 'financeiro', 'financ', 'imposto', 'tribut', 'concilia', 'cobranca', 'receber', 'pagar', 'erp_receber', 'erp_pagar', 'conta_bancaria']

export function ehFiscalFinanceiro(texto: string): boolean {
  const segs = texto.toLowerCase().split(/[^a-z0-9_-]+/).filter(Boolean)
  return segs.some((w) => {
    const partes = w.split(/[_-]+/).filter(Boolean)
    return partes.some((p) => FISC_FIN_PARTE.includes(p) || FISC_FIN_PREFIXO.some((t) => p.startsWith(t)))
      || FISC_FIN_PREFIXO.some((t) => w.startsWith(t))
  })
}

const semComentarios = (sql: string) => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ')

// tokens da área do spec (≥ 3 letras, os mesmos da quarentena) contra os identificadores do SQL sem comentários
export function sqlTocaAreaDoSpec(sql: string, spec: string): boolean {
  if (!sql) return false
  const ids = semComentarios(sql).toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean)
  const toks = tokensDoSpec(spec).filter((t) => !['spec', 'e2e', 'jornada', 'jornadas', 'demo', 'pos', 'migration'].includes(t))
  return ids.some((id) => toks.some((t) => id.includes(t)))
}

export function posSegura(arquivos: string[], specs: string[], sql = ''): Segura {
  if (specs.length === 0) return { segura: true, motivo: '@pos vermelho sem spec identificado (infra) — segura (fail-closed)' }
  const prFiscFin = arquivos.some((f) => !f.startsWith('e2e/') && ehFiscalFinanceiro(f)) || ehFiscalFinanceiro(semComentarios(sql))
  for (const spec of specs) {
    if (prTocaAreaDoSpec(arquivos, spec)) return { segura: true, motivo: `a PR toca a área do spec vermelho ${spec}` }
    // a migration mexe em objeto da área do spec (ex.: spec clientes × alter table erp_clientes) — comparação generosa
    if (sqlTocaAreaDoSpec(sql, spec)) return { segura: true, motivo: `a migration da PR mexe na área do spec vermelho ${spec}` }
    if (ehFiscalFinanceiro(spec) && prFiscFin) return { segura: true, motivo: `spec fiscal/financeiro vermelho (${spec}) segura as PRs fiscais/financeiras até a culpada sair` }
  }
  return { segura: false, motivo: `nenhum spec vermelho é da área da PR (${specs.join(', ')}) — segue no lote` }
}

async function main(): Promise<void> {
  let txt = ''
  for await (const c of process.stdin) txt += c
  try {
    const e = JSON.parse(txt) as { arquivos?: string[]; specs?: string[]; sql?: string }
    process.stdout.write(JSON.stringify(posSegura(e.arquivos ?? [], e.specs ?? [], e.sql ?? '')))
  } catch {
    process.stdout.write(JSON.stringify({ segura: true, motivo: 'entrada ilegível — segura (viés de segurança)' }))
  }
}
if (process.argv[1] && /\/pos-segura\.ts$/.test(process.argv[1])) void main()
