// Permutas 2.0 (CEO 03/12) — tipos, formatos e tokens compartilhados pela lista, ficha, fila e importação.
// Cores só pelos tokens do Padrão de Tela PS (var(--ps-*)), com o mesmo valor de reserva do kit RD-106.
import type { CSSProperties } from 'react'

export const ROTA = '/dashboard/gestao-empresarial/permutas'

export const T = {
  fundo: 'var(--ps-fundo, #FFFFFF)',
  superficie: 'var(--ps-superficie, #FFFFFF)',
  borda: 'var(--ps-borda, #ECE7E1)',
  texto: 'var(--ps-texto, #2A1E16)',
  suave: 'var(--ps-texto-suave, #6B5D50)',
  destaque: 'var(--ps-destaque, #C8941A)',
  verde: 'var(--ps-verde, #34D399)',
  vermelho: 'var(--ps-vermelho, #F87171)',
  amarelo: 'var(--ps-amarelo, #FBBF24)',
  sombra: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
  raioCartao: 'var(--ps-raio-cartao, 12px)',
  raioBotao: 'var(--ps-raio-botao, 8px)',
  campo: 'var(--ps-campo-altura, 40px)',
  fsXs: 'var(--ps-fs-xs, 12px)',
  fsSm: 'var(--ps-fs-sm, 14px)',
  fsBase: 'var(--ps-fs-base, 16px)',
  fsLg: 'var(--ps-fs-lg, 20px)',
  s1: 'var(--ps-space-1, 4px)',
  s2: 'var(--ps-space-2, 8px)',
  s3: 'var(--ps-space-3, 12px)',
  s4: 'var(--ps-space-4, 16px)',
  s5: 'var(--ps-space-5, 24px)',
  titulo: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
} as const

/** mistura de cor com transparência sobre o token (sem cor nova) */
export const tom = (cor: string, pct: number) => `color-mix(in srgb, ${cor} ${pct}%, transparent)`

export const brl = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)
export const un6 = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 6, maximumFractionDigits: 6 }).format(v)
export const num3 = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(v)
export const dataBr = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}
export const mesAno = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const [a, m] = iso.slice(0, 10).split('-')
  return `${m}/${a}`
}

export type Parte = { papel: string; nome: string; documento: string | null; contato: string | null }

export type Unidade = {
  id: string; company_id: string; empresa: string; unidade: string; ativo_descr: string
  edificio: string | null; tipo: string | null; numero: string | null; box: string | null
  contratante: string | null; partes: Parte[]; tipo_contrato: string | null
  indice: string | null; data_base: string | null; regra_cotacao: string | null
  cotacao_base: number | null; cotacao_hoje: number | null; cotacao_competencia: string | null; cotacao_fonte: string | null
  /** competência da série usada como base; indice_base_falta = a série não tem o mês da data-base (cálculo provisório) */
  indice_base_competencia?: string | null; indice_base_falta?: boolean
  /** contrato com índice sem a série lançada: saldo_rs é nominal em R$ (contrato − pago), sem correção */
  saldo_sem_indice?: boolean
  /** contrato inteiro: parte em imóvel + parte em dinheiro (parcelas) */
  valor_imovel?: number; valor_dinheiro?: number; valor_contrato_total?: number; parcelas_dinheiro?: number; dinheiro_recebido?: number
  saldo_imovel?: number; saldo_dinheiro?: number; saldo_total?: number
  a_receber_por_ano_detalhe?: Record<string, PorAnoDetalhe>
  contrato_unidades: number | null; contrato_principal_unidades: number | null
  contrato_base_rs: number; contrato_hoje_rs: number | null
  pago_rs: number; pago_unidades: number; ultimo_pagamento: string | null
  saldo_unidades: number | null; saldo_rs: number | null
  aditivos: number; aditivos_fixos_rs: number; aditivos_fixos_pagos: number; aditivos_fixos_saldo: number
  pct_pago: number; a_receber_por_ano: Record<string, number>
  parcelas_vencidas: number; parcelas_vencidas_valor: number; vencida_desde: string | null
  aguardando_financeiro: number; aguardando_financeiro_valor: number
  data_prevista_chaves: string | null; dias_para_chaves: number | null; lado_chaves: string | null
  quitado: boolean
}

export type PorAnoDetalhe = { imovel: number; dinheiro: number }
export type IndiceFaltando = { indice: string; competencia: string; unidades: number }

export type PainelKpis = {
  contratos_ativos: number; contratos: number; valor_contratado_hoje: number; recebido: number
  saldo_a_receber: number; aguardando_financeiro: number; aguardando_financeiro_valor: number
  parcelas_vencidas: number; parcelas_vencidas_valor: number; a_receber_por_ano: Record<string, number>
  saldo_imovel?: number; saldo_dinheiro?: number
  a_receber_por_ano_detalhe?: Record<string, PorAnoDetalhe>
  indices_faltando?: IndiceFaltando[]
}

export type Painel = { ok: boolean; hoje?: string; kpis?: PainelKpis; unidades?: Unidade[]; erro?: string; porque?: string; o_que_fazer?: string }

/** resposta de erro das RPCs da Permutas 2.0: porquê + o que fazer */
export type ErroRpc = { ok: false; erro: string; porque?: string; o_que_fazer?: string; mensagem?: string }
export const textoErro = (d: { erro?: string; porque?: string; o_que_fazer?: string; mensagem?: string } | null | undefined, padrao: string) =>
  d?.porque ? `${d.porque}${d.o_que_fazer ? ` ${d.o_que_fazer}` : ''}` : (d?.mensagem ?? padrao)

export const botao = (tipo: 'principal' | 'secundario' | 'perigo' = 'secundario'): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: T.s2,
  minHeight: T.campo, paddingInline: T.s4, borderRadius: T.raioBotao,
  fontSize: T.fsSm, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
  border: tipo === 'principal' ? 'none' : `1px solid ${tipo === 'perigo' ? T.vermelho : T.borda}`,
  background: tipo === 'principal' ? T.destaque : T.superficie,
  color: tipo === 'principal' ? 'var(--ps-destaque-contraste, #FFFFFF)' : tipo === 'perigo' ? T.vermelho : T.texto,
})

export const selo = (cor: string): CSSProperties => ({
  display: 'inline-flex', alignItems: 'center', gap: T.s1, fontSize: T.fsXs, fontWeight: 600,
  color: cor, background: tom(cor, 12), borderRadius: 999, paddingInline: T.s2, paddingBlock: 2, whiteSpace: 'nowrap',
})

// ── Ficha da unidade (fatia 3b) e decisão do financeiro por item ──────────────────────────────────────────────────────
export type Decisao = 'pendente' | 'vinculado' | 'nao_vincular'
export type ItemTipo = 'movimento' | 'parcela' | 'chaves' | 'aditivo' | 'reajuste'

export type Vinculo = {
  id: string; decisao: Decisao; motivo: string | null; valor: number | null
  titulo_tipo: 'receber' | 'pagar' | 'baixa_por_permuta' | null; titulo_id: string | null; titulo_status: string | null
  titulo_rota: string | null; decidido_em: string | null; decidido_por: string | null
}

export type FichaAba = {
  chave: string; titulo: string; descricao?: string | null; tipo: 'indexado' | 'fixo'
  valor: number; unidades: number | null; pago?: number | null; saldo?: number | null; quitado?: boolean
  pago_por?: string | null; data_base: string | null; indice: string | null; obs?: string | null
}

export type FichaLinha = {
  aba: string; tipo: 'contrato' | 'aditivo' | 'pagamento' | 'parcela' | 'reajuste' | 'chaves'
  data: string | null; descricao: string; nota: string | null; valor: number | null; acrescimo: number | null
  pago_por: string | null; cotacao: number | null; unidades: number | null; saldo_unidades: number | null; saldo_rs: number | null
  baixada: boolean | null; vencida: boolean; futura: boolean
  item_tipo: ItemTipo | null; item_id: string | null; vinculo: Vinculo | null
}

export type Ficha = {
  ok: boolean; hoje?: string; pode_financeiro?: boolean; unidade?: Unidade; abas?: FichaAba[]; linhas?: FichaLinha[]
  erro?: string; porque?: string; o_que_fazer?: string
}

/** o que o botão "Enviar ao financeiro" faz com cada tipo de item (texto da confirmação) */
export const efeitoEnvio: Record<ItemTipo, string> = {
  movimento: 'Baixa por permuta na nota a receber desta unidade, sem entrada no banco.',
  parcela: 'Cria um título no financeiro com o vencimento e o valor desta parcela.',
  chaves: 'Cria o título do saldo das chaves, no valor de hoje pelo índice do contrato.',
  aditivo: 'Cria um título no financeiro com o saldo deste aditivo.',
  reajuste: 'Lança a atualização monetária do mês no financeiro.',
}

export const rotuloDecisao: Record<Decisao, string> = {
  pendente: 'Aguardando o financeiro',
  vinculado: 'No financeiro',
  nao_vincular: 'Não vai ao financeiro',
}

/** "R$ 400.000,00 em imóvel · R$ 600.000,00 em dinheiro" (só as partes que existem) */
export const partesImovelDinheiro = (imovel: number | null | undefined, dinheiro: number | null | undefined) =>
  [Number(imovel) > 0.005 ? `${brl(imovel)} em imóvel` : null, Number(dinheiro) > 0.005 ? `${brl(dinheiro)} em dinheiro` : null]
    .filter(Boolean).join(' · ')

/** "R$ 400.000,00 em imóvel · R$ 600.000,00 em 10 parcelas" (contrato com parte em dinheiro) */
export const composicaoContrato = (u: Pick<Unidade, 'valor_imovel' | 'valor_dinheiro' | 'parcelas_dinheiro'>) => {
  const n = Number(u.parcelas_dinheiro) || 0
  const din = n > 0 ? `${brl(u.valor_dinheiro)} em ${n} parcela${n === 1 ? '' : 's'}` : `${brl(u.valor_dinheiro)} em dinheiro`
  return Number(u.valor_imovel) > 0.005 ? `${brl(u.valor_imovel)} em imóvel · ${din}` : din
}
