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
