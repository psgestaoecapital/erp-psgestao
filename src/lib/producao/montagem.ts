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
