// Produção · UTILIDADES (épico do CEO 07/12, P4): tipos e contas puras da tela. A conta do mês e o rateio ficam no banco
// (fn__prod_util_calcular); aqui só leitura de planilha e formatação.

export type ConsumoMes = { consumo: number | null; leituras: number; parcial?: boolean }
export type Leitura = { id: string; lido_em: string; valor: number; origem: 'manual' | 'importado' | 'conector'; minha: boolean }
export type Medidor = {
  id: string; nome: string; codigo_externo: string | null; leitura_tipo: 'acumulado' | 'consumo'; geral: boolean; fator: number
  consumo_mes: ConsumoMes; ultima: Leitura | null
}
export type Resultado = { consumo: number | null; custo: number | null; base: 'kg' | 'seg'; base_qtd: number | null; rs_por_base: number | null; pendencia: string | null }
export type Consumidor = {
  id: string; nome: string; medidor_id: string | null; pct_fixo: number | null; alocacao: 'sala' | 'passos'; setor_id: string | null
  passos: string[]; resultado: Resultado | null
}
export type RecursoMes = {
  consumo_total: number | null; custo_total: number | null; tarifa_efetiva: number | null; custo_fonte: string
  consumo_rateado: number | null; consumo_nao_rateado: number | null; pendencias: string[]
}
export type Recurso = {
  id: string; nome: string; tipo: TipoRecurso; unidade: string; custo_fonte: 'tarifa' | 'conta_ge'; tarifa: number | null
  ge_fornecedor_id: string | null; ge_fornecedor_nome: string | null; mes: RecursoMes | null; medidores: Medidor[]; consumidores: Consumidor[]
}
export type PassoOpcao = { id: string; nome: string; origem_codigo: string; produto: string | null; comum: boolean }
export type Painel = {
  ok: boolean; competencia: string; gestor: boolean; recursos: Recurso[]; salas: { id: string; nome: string }[]; passos: PassoOpcao[]; meses: string[]
}
export type TipoRecurso = 'energia' | 'agua' | 'frio' | 'vapor' | 'ar' | 'gas' | 'outro'

export const TIPOS: { valor: TipoRecurso; rotulo: string; unidade: string }[] = [
  { valor: 'energia', rotulo: 'Energia elétrica', unidade: 'kWh' },
  { valor: 'agua', rotulo: 'Água', unidade: 'm³' },
  { valor: 'frio', rotulo: 'Frio', unidade: 'TR·h' },
  { valor: 'vapor', rotulo: 'Vapor', unidade: 't' },
  { valor: 'ar', rotulo: 'Ar comprimido', unidade: 'm³' },
  { valor: 'gas', rotulo: 'Gás', unidade: 'm³' },
  { valor: 'outro', rotulo: 'Outro', unidade: 'un' },
]

export const PENDENCIA_UTIL: Record<string, string> = {
  sem_leitura: 'Sem leitura no mês: lance as leituras do medidor geral.',
  sem_tarifa: 'Sem tarifa: informe o R$ por unidade.',
  sem_fornecedor: 'Escolha o fornecedor da conta no Gestão Empresarial.',
  sem_conta_no_mes: 'Não há conta do fornecedor com competência neste mês.',
  sem_consumo: 'Sem consumo no mês (falta leitura do medidor do consumidor).',
  sem_custo: 'Sem custo do recurso no mês.',
  sem_sala: 'Escolha a sala.',
  sem_passos: 'Escolha os passos.',
  sem_volume: 'Falta o volume do mês (peças), informado no BI de Produtividade.',
}

/** Número digitado ou da planilha: com vírgula é formato brasileiro (1.234,5); sem vírgula, ponto decimal (1234.5). */
export function lerValor(txt: string): number | null {
  const t = txt.trim()
  if (t === '') return null
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : null
}

export type LinhaCsv = { medidor: string; data: string; valor: string }

/**
 * Lê CSV de leituras: medidor;data;valor (aceita ; ou , como separador e cabeçalho opcional). Com ; o valor pode ter vírgula
 * decimal. Linhas em branco são puladas. Devolve as linhas e quantas foram descartadas por faltar coluna.
 */
export function lerCsvLeituras(texto: string): { linhas: LinhaCsv[]; descartadas: number } {
  const linhas: LinhaCsv[] = []
  let descartadas = 0
  const brutas = texto.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')
  for (let i = 0; i < brutas.length; i++) {
    const l = brutas[i]
    const sep = l.includes(';') ? ';' : ','
    const cols = l.split(sep).map((c) => c.trim().replace(/^"(.*)"$/, '$1'))
    if (i === 0 && /medidor/i.test(cols[0] ?? '') && /data/i.test(cols[1] ?? '')) continue
    if (cols.length < 3 || !cols[0] || !cols[1] || !cols[2]) { descartadas++; continue }
    linhas.push({ medidor: cols[0], data: cols[1], valor: cols[2] })
  }
  return { linhas, descartadas }
}

const nf = (casas: number) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
export const fmtNum = (v: number | null | undefined, casas = 0) => (v == null ? 'sem dado' : nf(casas).format(v))
export const fmtBrl = (v: number | null | undefined, casas = 2) => (v == null ? 'sem dado' : `R$ ${nf(casas).format(v)}`)

/** Quanto vai para o produto, na linguagem do usuário: R$/kg (sala) ou R$/hora de passo (passos). */
export function fmtRateio(r: Resultado | null): string {
  if (!r || r.rs_por_base == null) return 'sem dado'
  return r.base === 'kg' ? `${fmtBrl(r.rs_por_base, 4)} por kg` : `${fmtBrl(r.rs_por_base * 3600, 2)} por hora de passo`
}

export const hojeIso = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
