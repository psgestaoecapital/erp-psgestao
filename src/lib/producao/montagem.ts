// Indústria · Metal-mecânica (montagem de implementos rodoviários): tipos das RPCs fn_mm_* e formatação das telas.
// Arquivo NOVO de propósito: o montar.ts (P1/P3 do épico de Produção) é de outra frente e não é tocado aqui.

export type RamoPlanta = {
  id: string; nome: string; setores: number; cargos: number
  faltam_setores: string[]; faltam_cargos: string[]
}
export type RamoModelo = { id: string; codigo: string | null; nome: string; revisao: number; opcionais: number; conjuntos: number; dado_exemplo: boolean }
export type PrecoConfig = {
  indireto_hora: number; modo_preco: 'margem' | 'markup'; margem_alvo_pct: number; markup_pct: number
  ipi_pct: number; icms_pct: number; pis_cofins_pct: number; ibs_cbs_pct: number; comissao_pct: number; frete_valor: number
  aliquotas_confirmadas: boolean; aliquotas_obs: string | null; atualizado_em?: string
}
export type RamoResumo = {
  ok: boolean; ramo_ativo: boolean; industria_subtipo: string | null; demo: boolean
  plantas: RamoPlanta[]
  preset: { ramo_nome: string; cnae: string; setores: string[]; cargos: string[]; conjuntos: string[] } | null
  modelos: RamoModelo[]; itens_producao: number; preco_config: PrecoConfig | null
}

export const ROTA_MM = '/dashboard/industrial/metalmecanica'

export const brl = (v: number | null | undefined, casas = 2) =>
  v == null || Number.isNaN(v) ? 'sem dado' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: casas, maximumFractionDigits: casas })
export const num = (v: number | null | undefined, casas = 2) =>
  v == null || Number.isNaN(v) ? 'sem dado' : v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
export const pct = (v: number | null | undefined, casas = 1) => (v == null || Number.isNaN(v) ? 'sem dado' : `${num(v, casas)}%`)

// ── M2 · Ficha do produto ─────────────────────────────────────────────────────────────────────────────────────
export type Metodo = 'direto' | 'chapa_m2' | 'perfil_m'
export type FichaItem = {
  id: string; tipo_item: 'material' | 'terceiro'; produto_id: string | null; codigo: string | null; nome: string; unidade: string | null
  quantidade: number; perda_pct: number; metodo: Metodo | null; params: Record<string, number | string | null> | null; memoria: string | null
  custo_unit: number | null; custo_estimado: boolean; fornecedor: string | null; obs: string | null
  acao_opcional?: 'soma' | 'troca' | null; substitui_produto_id?: string | null; substitui_nome?: string | null
}
export type FichaPasso = {
  id: string; ordem: number; nome: string; tipo: string; setor_id: string | null; cargo_id: string | null
  pessoas: number; tempo_min: number | null; custo_hora_manual: number | null
}
export type FichaConjunto = { id: string; nome: string; ordem: number; itens: FichaItem[]; passos: FichaPasso[] }
export type Ficha = {
  ok: boolean
  ficha: { id: string; codigo: string | null; nome: string; descricao: string | null; tipo: 'modelo' | 'opcional'; modelo_id: string | null; modelo_nome: string | null
    revisao: number; preco_praticado: number | null; plant_id: string | null; dado_exemplo: boolean; atualizado_em: string }
  conjuntos: FichaConjunto[]
  soltos: { itens: FichaItem[]; passos: FichaPasso[] }
  opcionais: { id: string; codigo: string | null; nome: string }[]
  alteracoes: { o_que: string; em: string; por: string; revisao: number | null }[]
  revisoes: { versao: number; resumo: string; em: string; por: string; custo_total: number | null }[]
  pendentes: number
  setores: { id: string; nome: string }[]
  cargos: { id: string; nome: string }[]
}
export type ModeloLista = {
  id: string; codigo: string | null; nome: string; descricao: string | null; revisao: number; preco_praticado: number | null
  dado_exemplo: boolean; conjuntos: number; itens: number; passos: number; pendentes: number
  opcionais: { id: string; codigo: string | null; nome: string; descricao: string | null; preco_praticado: number | null; revisao: number; acoes: string[] }[]
}
export type ItemEstoque = { id: string; codigo: string; nome: string; unidade: string | null; custo: number | null; estimado: boolean; kg_m: number | null; categoria: string | null }

export const TIPOS_PASSO: { v: string; r: string }[] = [
  { v: 'corte', r: 'Corte' }, { v: 'dobra', r: 'Dobra' }, { v: 'solda', r: 'Solda' }, { v: 'montagem', r: 'Montagem' },
  { v: 'pintura', r: 'Pintura' }, { v: 'eletrica', r: 'Elétrica' }, { v: 'inspecao', r: 'Inspeção' }, { v: 'expedicao', r: 'Expedição' }, { v: 'outro', r: 'Outro' },
]
export const METODOS: { v: Metodo; r: string }[] = [
  { v: 'direto', r: 'Quantidade direta' }, { v: 'chapa_m2', r: 'Chapa: m² × espessura' }, { v: 'perfil_m', r: 'Perfil: metros × kg/m' },
]
export const dataHora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')
/** número digitado em pt-BR ("1.234,5") → number; vazio → null */
export const lerNum = (s: string): number | null => {
  const t = s.trim(); if (!t) return null
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t)
  return Number.isFinite(n) ? n : null
}

// ── M3 · Custo e preço ────────────────────────────────────────────────────────────────────────────────────────
export type PrecoCfg = {
  indireto_hora: number; modo_preco: 'margem' | 'markup'; margem_alvo_pct: number; markup_pct: number; ipi_pct: number; icms_pct: number
  pis_cofins_pct: number; ibs_cbs_pct: number; comissao_pct: number; frete_valor: number; aliquotas_confirmadas: boolean
  aliquotas_obs: string | null; atualizado_em: string | null; origem: 'empresa' | 'padrao'
}
export type PrecoCalc = {
  preco: number; custo: number; frete: number; impostos_rs: number; comissao_rs: number; margem_rs: number; margem_pct: number | null
  modo?: string; preco_com_ipi?: number; ipi_rs?: number; erro?: string
}
export type CustoBloco = { materiais: number; terceiros: number; mo: number; indiretos: number; horas: number; kg: number }
export type CustoItem = {
  id: string; conjunto_id: string | null; tipo_item: 'material' | 'terceiro'; codigo: string | null; nome: string; unidade: string | null
  quantidade: number; perda_pct: number; produto_id: string | null; acao_opcional: string | null; memoria: string | null
  custo_unit: number | null; estimado: boolean; sem_custo: boolean; kg: number; total: number; custo_revisao: number | null; subiu_pct: number | null
}
export type CustoPasso = {
  id: string; conjunto_id: string | null; nome: string; tipo: string; pessoas: number; tempo_min: number | null; a_medir: boolean
  setor: string | null; cargo: string | null; horas: number; custo_hora: number | null; fonte: string; estimado: boolean; mo: number; indiretos: number
}
export type CustoOpcional = CustoBloco & {
  id: string; codigo: string | null; nome: string; selecionado: boolean; item_trocado: number; custo: number
  preco: PrecoCalc | null; preco_praticado: number | null; praticado: PrecoCalc | null
}
export type CustoPreco = {
  ok: boolean; competencia: string
  ficha: { id: string; codigo: string | null; nome: string; revisao: number; preco_praticado: number | null; dado_exemplo: boolean; plant_id: string | null }
  revisao: { versao: number; em: string } | null
  config: PrecoCfg
  conjuntos: (CustoBloco & { id: string | null; nome: string; ordem: number; total: number })[]
  modelo: CustoBloco & { custo: number }
  totais: CustoBloco & { custo: number; utilidades: number; opcionais: number }
  preco: PrecoCalc | null
  praticado: PrecoCalc | null
  opcionais: CustoOpcional[]
  top_materiais: CustoItem[]
  horas_setor: { setor: string; horas: number; mo: number }[]
  itens: CustoItem[]
  passos: CustoPasso[]
  alertas: {
    subiu: { codigo: string; nome: string; antes: number; agora: number; pct: number }[]
    a_medir: number; mo_estimada: number; mo_sem_custo: number; material_estimado: number; material_sem_custo: number
    aliquotas_confirmadas: boolean; config_padrao: boolean
  }
}
