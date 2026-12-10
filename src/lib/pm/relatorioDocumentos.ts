// P&M · Relatório de Documentos (blueprint v8 tela 116 · req 1b542419): fee e orçamento (a PI entra com o PM-L).
// Valores do DOCUMENTO comercial; nada é lançado no financeiro. O REALIZADO lido da GE entra numa fatia posterior
// (toca financeiro de cliente = núcleo). Colunas configuráveis (máx. 25), lembradas por pessoa neste navegador.
// Regras puras, sem rede. Code: desenvolvedor_5_g.
export const MAX_COLUNAS = 27
export type TipoDoc = 'fee' | 'orcamento'
export interface Documento {
  id: string; tipo: TipoDoc; numero: string | null; titulo: string | null; cliente_id: string | null
  valor: number | null; desconto: number | null; valor_a_faturar: number | null
  status: string | null; data_inicio: string | null; data_fim: string | null; responsavel_id: string | null
  // Campos adicionais do documento comercial (fatia das 25 colunas — só leitura do próprio documento):
  criado_em: string | null; fee_mensal: number | null; valor_projeto: number | null
  numero_parcelas: number | null; dia_vencimento: number | null; condicao_pagamento: string | null
  prazo_execucao: string | null; data_envio: string | null; data_aprovacao: string | null; observacoes: string | null
  // REALIZADO lido da GE (fatia 2 · req 1b542419): só leitura, por vínculo de contrato. null = sem título ligado.
  realizado_faturado: number | null; realizado_recebido: number | null
}
/** Realizado da GE por documento (fn_pm_documentos_realizado). Chave = doc_id (id do fee / da proposta). */
export interface RealizadoDoc { origem: 'fee' | 'orcamento'; doc_id: string; faturado: number | null; recebido: number | null }
/** Mapa doc_id -> { faturado, recebido } a partir da RPC, para casar com cada linha sem nova consulta. */
export function indexarRealizado(linhas: RealizadoDoc[] | null | undefined): Record<string, { faturado: number | null; recebido: number | null }> {
  const m: Record<string, { faturado: number | null; recebido: number | null }> = {}
  for (const l of linhas ?? []) if (l && l.doc_id) m[l.doc_id] = { faturado: l.faturado, recebido: l.recebido }
  return m
}
/** Aplica o realizado da GE sobre os documentos já montados (casa pelo id). Puro: sem rede, não muda a ordem. */
export function aplicarRealizado(docs: Documento[], realizado: Record<string, { faturado: number | null; recebido: number | null }>): Documento[] {
  return docs.map((d) => {
    const r = realizado[d.id]
    return r ? { ...d, realizado_faturado: r.faturado, realizado_recebido: r.recebido } : d
  })
}
/** 'tipo' da coluna decide formatação e alinhamento (moeda/num/pct à direita). */
export type TipoColuna = 'texto' | 'moeda' | 'data' | 'num' | 'pct'
export interface Coluna { chave: keyof Documento | 'cliente' | 'responsavel' | 'desconto_pct' | 'duracao_dias' | 'dias_aberto' | 'vigencia'; rotulo: string; padrao: boolean; tipo: TipoColuna }
// Catálogo de 27 colunas (tela × PDF × Excel): 25 do documento + 2 do realizado da GE (fatia 2). Ordem = ordem exibida.
export const COLUNAS: Coluna[] = [
  { chave: 'tipo', rotulo: 'Tipo', padrao: true, tipo: 'texto' },
  { chave: 'numero', rotulo: 'Número', padrao: true, tipo: 'texto' },
  { chave: 'titulo', rotulo: 'Título', padrao: true, tipo: 'texto' },
  { chave: 'cliente', rotulo: 'Cliente', padrao: true, tipo: 'texto' },
  { chave: 'responsavel', rotulo: 'Responsável', padrao: false, tipo: 'texto' },
  { chave: 'status', rotulo: 'Situação', padrao: true, tipo: 'texto' },
  { chave: 'valor', rotulo: 'Valor', padrao: true, tipo: 'moeda' },
  { chave: 'desconto', rotulo: 'Desconto', padrao: false, tipo: 'moeda' },
  { chave: 'desconto_pct', rotulo: 'Desconto %', padrao: false, tipo: 'pct' },
  { chave: 'valor_a_faturar', rotulo: 'Valor a faturar', padrao: true, tipo: 'moeda' },
  { chave: 'realizado_faturado', rotulo: 'Faturado (realizado)', padrao: false, tipo: 'moeda' },
  { chave: 'realizado_recebido', rotulo: 'Recebido (realizado)', padrao: false, tipo: 'moeda' },
  { chave: 'fee_mensal', rotulo: 'Fee mensal', padrao: false, tipo: 'moeda' },
  { chave: 'valor_projeto', rotulo: 'Valor do projeto', padrao: false, tipo: 'moeda' },
  { chave: 'numero_parcelas', rotulo: 'Parcelas', padrao: false, tipo: 'num' },
  { chave: 'dia_vencimento', rotulo: 'Dia de vencimento', padrao: false, tipo: 'num' },
  { chave: 'condicao_pagamento', rotulo: 'Condição de pagamento', padrao: false, tipo: 'texto' },
  { chave: 'prazo_execucao', rotulo: 'Prazo de execução', padrao: false, tipo: 'texto' },
  { chave: 'data_inicio', rotulo: 'Início', padrao: false, tipo: 'data' },
  { chave: 'data_fim', rotulo: 'Fim / validade', padrao: false, tipo: 'data' },
  { chave: 'criado_em', rotulo: 'Criado em', padrao: false, tipo: 'data' },
  { chave: 'data_envio', rotulo: 'Enviado em', padrao: false, tipo: 'data' },
  { chave: 'data_aprovacao', rotulo: 'Aprovado em', padrao: false, tipo: 'data' },
  { chave: 'duracao_dias', rotulo: 'Duração (dias)', padrao: false, tipo: 'num' },
  { chave: 'dias_aberto', rotulo: 'Dias em aberto', padrao: false, tipo: 'num' },
  { chave: 'vigencia', rotulo: 'Vigência', padrao: false, tipo: 'texto' },
  { chave: 'observacoes', rotulo: 'Observações', padrao: false, tipo: 'texto' },
]
const num = (n: number | null | undefined) => (typeof n === 'number' && isFinite(n) ? n : 0)

/** Limita a escolha a colunas conhecidas, sem repetir, no máximo MAX_COLUNAS; vazio = padrão. */
export function colunasValidas(escolhidas: string[] | null | undefined): string[] {
  const conhecidas = new Set(COLUNAS.map((c) => c.chave as string))
  const uniq = [...new Set((escolhidas ?? []).filter((c) => conhecidas.has(c)))].slice(0, MAX_COLUNAS)
  return uniq.length ? uniq : COLUNAS.filter((c) => c.padrao).map((c) => c.chave as string)
}

export interface FiltroDoc { tipo?: TipoDoc; clientes?: string[]; status?: string[]; de?: string; ate?: string }
export function filtrarDocs(docs: Documento[], f: FiltroDoc): Documento[] {
  return docs.filter((d) =>
    (!f.tipo || d.tipo === f.tipo) &&
    (!f.clientes?.length || (d.cliente_id !== null && f.clientes.includes(d.cliente_id))) &&
    (!f.status?.length || (d.status !== null && f.status.includes(d.status))) &&
    (!f.de || (d.data_inicio ?? '9999') >= f.de) && (!f.ate || (d.data_inicio ?? '0000') <= f.ate))
}
export function totais(docs: Documento[]) {
  const r = (n: number) => Math.round(n * 100) / 100
  return { quantidade: docs.length, valor: r(docs.reduce((s, d) => s + num(d.valor), 0)), aFaturar: r(docs.reduce((s, d) => s + num(d.valor_a_faturar), 0)) }
}
/** Contrato de fee: valor = fee mensal (ou valor do projeto). Proposta: valor_final já é líquido do desconto. */
export function deContrato(c: { id: string; tipo: string | null; fee_mensal: number | null; valor_projeto: number | null; status: string | null; data_inicio: string | null; data_fim: string | null; cliente_id: string | null; responsavel_id: string | null; criado_em?: string | null; numero_parcelas?: number | null; dia_vencimento?: number | null; observacoes?: string | null }): Documento {
  const v = num(c.fee_mensal) || num(c.valor_projeto)
  return {
    id: c.id, tipo: 'fee', numero: null, titulo: c.tipo, cliente_id: c.cliente_id, valor: v, desconto: null, valor_a_faturar: v,
    status: c.status, data_inicio: c.data_inicio, data_fim: c.data_fim, responsavel_id: c.responsavel_id,
    criado_em: c.criado_em ?? null, fee_mensal: c.fee_mensal, valor_projeto: c.valor_projeto,
    numero_parcelas: c.numero_parcelas ?? null, dia_vencimento: c.dia_vencimento ?? null, condicao_pagamento: null,
    prazo_execucao: null, data_envio: null, data_aprovacao: null, observacoes: c.observacoes ?? null,
    realizado_faturado: null, realizado_recebido: null,
  }
}
export function dePropostas(p: { id: string; numero: string | null; titulo: string | null; cliente_id: string | null; valor_total: number | null; desconto: number | null; valor_final: number | null; status: string | null; created_at: string | null; validade_proposta: string | null; responsavel_id: string | null; condicao_pagamento?: string | null; prazo_execucao?: string | null; data_envio?: string | null; data_aprovacao?: string | null; observacoes?: string | null }): Documento {
  return {
    id: p.id, tipo: 'orcamento', numero: p.numero, titulo: p.titulo, cliente_id: p.cliente_id, valor: num(p.valor_total), desconto: p.desconto,
    valor_a_faturar: num(p.valor_final) || num(p.valor_total) - num(p.desconto), status: p.status, data_inicio: p.created_at?.slice(0, 10) ?? null, data_fim: p.validade_proposta, responsavel_id: p.responsavel_id,
    criado_em: p.created_at, fee_mensal: null, valor_projeto: null, numero_parcelas: null, dia_vencimento: null,
    condicao_pagamento: p.condicao_pagamento ?? null, prazo_execucao: p.prazo_execucao ?? null,
    data_envio: p.data_envio ?? null, data_aprovacao: p.data_aprovacao ?? null, observacoes: p.observacoes ?? null,
    realizado_faturado: null, realizado_recebido: null,
  }
}

/** Diferença em dias entre duas datas ISO (fim − início); null se faltar alguma. */
function dias(ini: string | null, fim: string | null): number | null {
  if (!ini || !fim) return null
  const a = Date.parse(ini), b = Date.parse(fim)
  if (!isFinite(a) || !isFinite(b)) return null
  return Math.round((b - a) / 86400000)
}
const soData = (s: string | null) => (s ? s.slice(0, 10) : null)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBr = (s: string | null) => { const d = soData(s); return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—' }

/** Valor bruto de exibição de uma coluna (derivadas incluídas). `hojeISO` deixa o cálculo puro/testável. */
export function valorCelula(d: Documento, chave: string, nomes: { clientes: Record<string, string>; responsaveis: Record<string, string> }, hojeISO?: string): string {
  switch (chave) {
    case 'cliente': return nomes.clientes[d.cliente_id ?? ''] ?? '—'
    case 'responsavel': return nomes.responsaveis[d.responsavel_id ?? ''] ?? '—'
    case 'tipo': return d.tipo === 'fee' ? 'Fee' : 'Orçamento'
    case 'valor': return brl(num(d.valor))
    case 'desconto': return d.desconto === null || d.desconto === undefined ? '—' : brl(num(d.desconto))
    case 'valor_a_faturar': return brl(num(d.valor_a_faturar))
    case 'realizado_faturado': return d.realizado_faturado === null || d.realizado_faturado === undefined ? '—' : brl(num(d.realizado_faturado))
    case 'realizado_recebido': return d.realizado_recebido === null || d.realizado_recebido === undefined ? '—' : brl(num(d.realizado_recebido))
    case 'fee_mensal': return d.fee_mensal === null ? '—' : brl(num(d.fee_mensal))
    case 'valor_projeto': return d.valor_projeto === null ? '—' : brl(num(d.valor_projeto))
    case 'desconto_pct': {
      const base = num(d.valor)
      if (!base || d.desconto === null || d.desconto === undefined) return '—'
      return `${((num(d.desconto) / base) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
    }
    case 'duracao_dias': { const n = dias(d.data_inicio, d.data_fim); return n === null ? '—' : String(n) }
    case 'dias_aberto': { const n = dias(d.data_inicio, (hojeISO ?? new Date().toISOString()).slice(0, 10)); return n === null || n < 0 ? '—' : String(n) }
    case 'vigencia': {
      const fim = soData(d.data_fim)
      if (!fim) return '—'
      return fim >= (hojeISO ?? new Date().toISOString()).slice(0, 10) ? 'Vigente' : 'Vencido'
    }
    case 'numero_parcelas': return d.numero_parcelas === null ? '—' : String(d.numero_parcelas)
    case 'dia_vencimento': return d.dia_vencimento === null ? '—' : String(d.dia_vencimento)
    case 'data_inicio': return dataBr(d.data_inicio)
    case 'data_fim': return dataBr(d.data_fim)
    case 'criado_em': return dataBr(d.criado_em)
    case 'data_envio': return dataBr(d.data_envio)
    case 'data_aprovacao': return dataBr(d.data_aprovacao)
    default: {
      const v = d[chave as keyof Documento]
      return v === null || v === undefined || v === '' ? '—' : String(v)
    }
  }
}
/** Alinhamento da coluna pela natureza do dado (moeda/num/pct à direita). */
export function alinhamentoColuna(chave: string): 'left' | 'right' {
  const c = COLUNAS.find((x) => x.chave === chave)
  return c && (c.tipo === 'moeda' || c.tipo === 'num' || c.tipo === 'pct') ? 'right' : 'left'
}

const esc = (s: string) => (/[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
/** Célula do CSV: número cru com vírgula decimal (o Excel lê como número), vazio onde faltar; sem símbolo de moeda. */
function celulaCsv(d: Documento, chave: string, nomes: { clientes: Record<string, string>; responsaveis: Record<string, string> }, hojeISO?: string): string {
  switch (chave) {
    case 'cliente': return nomes.clientes[d.cliente_id ?? ''] ?? ''
    case 'responsavel': return nomes.responsaveis[d.responsavel_id ?? ''] ?? ''
    case 'tipo': return d.tipo === 'fee' ? 'Fee' : 'Orçamento'
    case 'desconto_pct': { const base = num(d.valor); if (!base || d.desconto === null || d.desconto === undefined) return ''; return String(Math.round((num(d.desconto) / base) * 1000) / 10).replace('.', ',') }
    case 'duracao_dias': { const n = dias(d.data_inicio, d.data_fim); return n === null ? '' : String(n) }
    case 'dias_aberto': { const n = dias(d.data_inicio, (hojeISO ?? new Date().toISOString()).slice(0, 10)); return n === null || n < 0 ? '' : String(n) }
    case 'vigencia': { const fim = soData(d.data_fim); return !fim ? '' : (fim >= (hojeISO ?? new Date().toISOString()).slice(0, 10) ? 'Vigente' : 'Vencido') }
    default: { const v = d[chave as keyof Documento]; return v === null || v === undefined ? '' : String(v).replace('.', ',') }
  }
}
export function linhasCsv(docs: Documento[], colunas: string[], nomes: { clientes: Record<string, string>; responsaveis: Record<string, string> }, hojeISO?: string): string {
  const cols = colunasValidas(colunas).map((k) => COLUNAS.find((c) => c.chave === k)!)
  return [cols.map((c) => esc(c.rotulo)).join(';'), ...docs.map((d) => cols.map((c) => esc(celulaCsv(d, c.chave as string, nomes, hojeISO))).join(';'))].join('\n')
}
