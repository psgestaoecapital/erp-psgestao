// Produção · Montar produto (P1): tipos das RPCs fn_prod_montar_* e formatação usada na tela.

export type Passo = {
  id: string; origem_produto_id: string; produto_id: string | null; comum: boolean; ordem: number; nome: string
  cargo_id: string | null; pessoas: number; modo_tempo: 'pecas_em_tempo' | 'seg_por_peca'; tempo_seg: number | null; qtd_pecas: number
  seg_por_peca: number | null; a_medir: boolean; passagem: boolean; recurso: string | null; etapa_id: string
}
export type Origem = {
  origem_produto_id: string; codigo: string; nome: string; estrutura_id: string; rendimento_pct: number | null; rendimento_fonte: string | null
  setor_id: string | null; divisao: 'peso' | 'pecas'; kg_peca_manual: number | null
  cortes: { produto_id: string; codigo: string; nome: string; rendimento_pct: number | null }[]
  comuns: Passo[]; proprios: Passo[]
}
export type CustoHora = { valor: number | null; fonte: 'folha' | 'ficha_rh' | 'manual' | 'sem_dado' | 'sem_cargo'; estimado: boolean; competencia?: string }
export type PassoCusto = {
  id: string; nome: string; comum: boolean; ordem: number; seg_por_peca: number | null; pessoas: number; passagem: boolean; a_medir: boolean
  cargo_id: string | null; custo_hora: number | null; custo_hora_fonte: string | null; custo_hora_estimado: boolean; custo_peca_base: number | null; custo_peca: number | null
}
export type CustoOrigem = {
  estrutura_id: string; origem_produto_id: string; codigo: string; nome: string; rendimento_pct: number | null; rendimento_fonte: string | null
  divisao: 'peso' | 'pecas'; kg_peca_origem: number | null; kg_peca_origem_fonte: string | null; kg_saida_origem: number | null
  soma_rendimento_pct: number; cortes_da_origem: number; fator_comum: number | null
  custo_comum_origem_peca: number; custo_comum_peca: number | null; custo_comum_nao_alocado_peca: number | null; custo_proprio_peca: number; custo_mo_peca: number | null; mo_rs_kg: number | null
  passos: PassoCusto[]; pendencias: string[]
}
export type Montagem = {
  ok: boolean; erro?: string
  produto: { id: string; codigo: string; nome: string; papel: string; peso_aprox_kg: number | null }
  kg_peca: number | null; kg_peca_fonte: 'producao' | 'cadastro' | 'sem_dado'
  origens: Origem[]
  custo: { ok: boolean; competencia: string; kg_peca: number | null; origens: CustoOrigem[] }
  cargos: { id: string; nome: string; custo_hora: CustoHora }[]
  setores: { id: string; nome: string }[]
  outros_montados: { id: string; codigo: string; nome: string }[]
}
// Custeio por absorção · fatia 1: custo do POSTO de cada passo (manutenção, depreciação, outros), por peça e por kg
export type PostoSituacao = 'ok' | 'sem_custo' | 'sem_horas' | 'a_medir' | 'sem_divisao'
export type PostoPasso = {
  passo_id: string; posto_id: string; comum: boolean; vigencia_inicio: string | null
  manutencao_mes: number | null; depreciacao_mes: number | null; outros_mes: number | null; horas_mes: number | null
  total_mes: number; taxa_h: number | null
  manutencao_peca: number | null; depreciacao_peca: number | null; outros_peca: number | null
  custo_peca: number | null; rs_kg: number | null; situacao: PostoSituacao
}
export type PostoOrigem = {
  origem_produto_id: string; codigo: string; custo_peca: number; rs_kg: number | null
  mo_peca: number | null; mo_rs_kg: number | null; conversao_peca: number | null; conversao_rs_kg: number | null
  passos_sem_horas: number; passos_sem_custo: number
}
export type CustoPosto = { ok: boolean; erro?: string; competencia: string; referencia: string; kg_peca: number | null; base_legal: string; passos: PostoPasso[]; origens: PostoOrigem[] }
/** R$/kg a partir do R$/peça e do kg da peça (null quando falta um dos dois) */
export const porKg = (peca: number | null | undefined, kg: number | null | undefined) => (peca != null && kg != null && kg > 0 ? peca / kg : null)

export type Sugestao = { origem_produto_id: string; codigo: string; nome: string; ja_ligada: boolean; dias_juntos: number; rendimento_pct: number | null; rendimento_fonte: string }
export type ModeloPassos = { modelo: string; nome: string; descricao: string | null; passos: { nome: string; comum: boolean; tempo_seg: number | null }[] }

export const brl = (v: number | null | undefined, casas = 2) =>
  v == null ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: casas })
export const num = (v: number | null | undefined, casas = 1) =>
  v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas })

/** 275 → "4:35" */
export function segParaMmss(s: number): string {
  const t = Math.round(s)
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}
/** "4:35" → 275; "45" → 45; inválido → null */
export function mmssParaSeg(txt: string): number | null {
  const t = txt.trim().replace(',', '.')
  if (!t) return null
  const m = t.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/)
  if (m) { const v = Number(m[1]) * 60 + Number(m[2]); return v > 0 ? v : null }
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? n : null
}
export function fmtTempo(p: Pick<Passo, 'modo_tempo' | 'tempo_seg' | 'qtd_pecas' | 'seg_por_peca'>): string {
  if (p.tempo_seg == null) return 'A medir'
  if (p.modo_tempo === 'pecas_em_tempo' && p.qtd_pecas !== 1) return `${num(p.qtd_pecas, 0)} peças em ${segParaMmss(p.tempo_seg)} (${num(p.seg_por_peca, 1)} s/peça)`
  return `${num(p.seg_por_peca, 1)} s por peça`
}

export const PENDENCIA_TEXTO: Record<string, string> = {
  a_medir: 'Há passos "a medir": o custo deles ainda não entra. Meça no celular para completar.',
  sem_cargo: 'Há passo com gente e sem cargo: escolha o cargo para ter custo/hora.',
  sem_custo_hora: 'Há cargo sem custo/hora: ligue o cargo à folha ou informe um valor estimado.',
  sem_peso_origem: 'Falta o peso da origem (kg por peça) para dividir os passos comuns pelo peso.',
  sem_kg_peca: 'Falta o kg por peça do produto: informe o peso aproximado no cadastro.',
  sem_custo_mp: 'Falta o custo da matéria-prima: informe o R$/kg da origem.',
  sem_utilidades: 'Utilidades sem dado: cadastre energia, frio e água em Utilidades para completar o custo.',
  utilidades_sem_leitura: 'Utilidades cadastradas, mas sem mês calculado: lance as leituras e toque em Recalcular em Utilidades.',
  utilidades_mes_anterior: 'Utilidades do último mês calculado (o mês escolhido ainda não tem leitura ou volume).',
  comuns_nao_alocados: 'O que falta: cadastrar os outros cortes desta origem (ex.: a bola toda). Enquanto só alguns cortes estão cadastrados, parte dos passos comuns fica "não distribuída" — ela não entra no custo deste corte.',
}

// Custo do produto (P3): a cascata por origem
export type PassoCustoKg = PassoCusto & { rs_kg: number | null }
export type CascataOrigem = Omit<CustoOrigem, 'passos'> & {
  custo_mp_kg_origem: number | null; mp_rs_kg: number | null; utilidades_rs_kg: number | null
  total_rs_kg: number; total_completo: boolean; passo_mais_caro: PassoCustoKg | null; passos: PassoCustoKg[]
}
export type Cascata = {
  ok: boolean; erro?: string; competencia: string; kg_peca: number | null; kg_peca_fonte: string
  produto: { id: string; codigo: string; nome: string }
  cargos: Record<string, CustoHora & { pessoas?: number; horas_pagas?: number; atrasada?: boolean }>
  nomes_cargos: { id: string; nome: string }[]
  origens: CascataOrigem[]
}
export type FolhaOpcoes = {
  ok: boolean; competencia: string | null; competencias: string[]
  grupos: { tipo: 'setor' | 'funcao'; valor: string; pessoas: number; custo_hora: number | null }[]
  cargos: { id: string; nome: string; setores: string[]; funcoes: string[]; custo_hora: CustoHora & { pessoas?: number } }[]
}
export const mesAno = (iso: string | null | undefined) => {
  if (!iso) return '—'
  const [a, m] = iso.slice(0, 7).split('-')
  return `${['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'][Number(m) - 1]}/${a}`
}
