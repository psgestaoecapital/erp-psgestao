// Produção · P5 · BI de Produtividade e Ociosidade — tipos, agregação por nível, diagnóstico por regra fixa e o resumo
// agregado que vai para a IA. Funções puras (testadas no gate scripts/gates/check-bi-produtividade.ts).
// A conta pesada é no banco (fn_bi_produtividade_base); aqui só se soma o que a função devolveu, por nível.

export type PostoBi = {
  id: string; nome: string; ordem: number; sala: string; setor_id: string | null
  origem_id: string; origem_codigo: string; origem_nome: string
  produto_id: string | null; produto_codigo: string | null; produto_nome: string | null; comum: boolean
  pessoas: number; ciclo: number | null; passagem: boolean; a_medir: boolean
  pecas: number; cap_h: number; carga_h: number; ocios_h: number; ocios_rs: number; perda_h: number
  util_pct: number | null; fluxo_max_pc_h: number | null; gargalo: boolean; sem_custo_hora: boolean; horas_estimadas: boolean
}
export type LinhaBi = {
  id: string; codigo: string; nome: string; sala: string; pecas_entrada: number; cap_h: number; carga_h: number; perda_h: number
  util_pct: number | null; ciclo_gargalo: number | null; fluxo_max_pc_h: number | null; gargalo: string | null
}
export type MesBi = { mes: string; cap_h: number; carga_h: number; ocios_h: number; ocios_rs: number; perda_h: number; util_pct: number | null }
export type KpisBi = {
  cap_h: number; carga_h: number; ocios_h: number; ocios_rs: number; perda_h: number; util_pct: number | null
  pessoas: number; pessoas_a_medir: number; passos: number; a_medir: number; horas_estimadas: boolean; sem_custo_hora: boolean
}
export type BaseBi = {
  ok: boolean; erro?: string; mes_ini: string; mes_fim: string; kpis: KpisBi; volume_fonte: string[]; sem_volume: boolean
  postos: PostoBi[]; linhas: LinhaBi[]; serie: MesBi[]
}

// Nível do detalhamento: planta → sala → linha (origem) → produto (ou "comuns da linha")
export type Nivel = { sala?: string; linha?: string; produto?: string }
export const COMUNS = '__comuns__'

export function filtrar(postos: PostoBi[], n: Nivel): PostoBi[] {
  return postos.filter((p) =>
    (n.sala == null || p.sala === n.sala) &&
    (n.linha == null || p.origem_id === n.linha) &&
    (n.produto == null || (n.produto === COMUNS ? p.comum : p.produto_id === n.produto)))
}

export type Grupo = { chave: string; nome: string; cap_h: number; carga_h: number; ocios_h: number; ocios_rs: number; perda_h: number; util_pct: number | null; passos: number }

function somar(chave: string, nome: string, ps: PostoBi[]): Grupo {
  const cap = ps.reduce((a, p) => a + p.cap_h, 0), carga = ps.reduce((a, p) => a + p.carga_h, 0)
  return {
    chave, nome, cap_h: cap, carga_h: carga, ocios_h: cap - carga, ocios_rs: ps.reduce((a, p) => a + p.ocios_rs, 0),
    perda_h: ps.reduce((a, p) => a + p.perda_h, 0), util_pct: cap > 0 ? Math.round(1000 * carga / cap) / 10 : null, passos: ps.length,
  }
}

// Próximo nível abaixo do atual, já agrupado
export function agrupar(postos: PostoBi[], n: Nivel): { nivel: 'sala' | 'linha' | 'produto' | 'passo'; grupos: Grupo[] } {
  const ps = filtrar(postos, n)
  const por = (k: (p: PostoBi) => string, nome: (p: PostoBi) => string) => {
    const m = new Map<string, PostoBi[]>()
    for (const p of ps) m.set(k(p), [...(m.get(k(p)) ?? []), p])
    return [...m.entries()].map(([c, l]) => somar(c, nome(l[0]), l)).sort((a, b) => b.ocios_h - a.ocios_h)
  }
  if (n.sala == null) return { nivel: 'sala', grupos: por((p) => p.sala, (p) => p.sala) }
  if (n.linha == null) return { nivel: 'linha', grupos: por((p) => p.origem_id, (p) => `${p.origem_codigo} · ${p.origem_nome}`) }
  if (n.produto == null) return { nivel: 'produto', grupos: por((p) => (p.comum ? COMUNS : p.produto_id ?? ''), (p) => (p.comum ? 'Comuns da linha' : `${p.produto_codigo} · ${p.produto_nome}`)) }
  return { nivel: 'passo', grupos: ps.map((p) => somar(p.id, p.nome, [p])) }
}

export function totais(ps: PostoBi[]): Grupo { return somar('total', 'Total', ps) }

// Diagnóstico determinístico: só regras fixas sobre os números (nada de IA)
export type Diagnostico = { riscos: string[]; oportunidades: string[]; acoes: string[] }
const h = (v: number) => `${Math.round(v).toLocaleString('pt-BR')} h`
const rs = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

export function diagnosticar(base: Pick<BaseBi, 'kpis' | 'postos' | 'linhas' | 'sem_volume'>): Diagnostico {
  const d: Diagnostico = { riscos: [], oportunidades: [], acoes: [] }
  const k = base.kpis
  if (base.sem_volume) {
    d.riscos.push('Sem volume de produção no período: a carga sai zero e toda a hora paga aparece como ociosa.')
    d.acoes.push('Informe ou importe as peças do mês (botão "Atualizar volumes") antes de ler a ociosidade.')
    return d
  }
  if (k.horas_estimadas) d.riscos.push('Horas pagas estimadas (220 h por pessoa): ligue os cargos à folha em Custo do produto para usar as horas reais.')
  if (k.a_medir > 0) {
    d.riscos.push(`${k.a_medir} passo(s) "a medir" ficam fora da conta (${k.pessoas_a_medir} pessoa(s) sem tempo padrão).`)
    d.acoes.push('Meça os passos "a medir" no celular para completar capacidade e carga.')
  }
  const sobre = base.postos.filter((p) => p.util_pct != null && p.util_pct > 100)
  for (const p of sobre.slice(0, 3)) d.riscos.push(`${p.nome} (${p.origem_codigo}${p.produto_codigo ? ` · ${p.produto_codigo}` : ''}) acima da capacidade: ${p.util_pct}% de utilização.`)
  const quase = base.postos.filter((p) => p.util_pct != null && p.util_pct >= 90 && p.util_pct <= 100)
  for (const p of quase.slice(0, 2)) d.riscos.push(`${p.nome} (${p.origem_codigo}) perto do limite: ${p.util_pct}%. Qualquer aumento de volume para a linha.`)
  for (const l of base.linhas) {
    if (l.gargalo && l.fluxo_max_pc_h) {
      d.oportunidades.push(`Linha ${l.codigo}: o gargalo é ${l.gargalo} (${l.ciclo_gargalo} s por peça, até ${l.fluxo_max_pc_h} peças/h).`)
    }
  }
  if (k.util_pct != null && k.util_pct < 70 && k.ocios_h > 0) {
    d.oportunidades.push(`Utilização de ${k.util_pct}%: ${h(k.ocios_h)} pagas sem trabalho medido (${rs(k.ocios_rs)}).`)
    const folga = [...base.postos].filter((p) => p.ocios_h > 0).sort((a, b) => b.ocios_rs - a.ocios_rs).slice(0, 3)
    if (folga.length) d.acoes.push(`Rever a alocação de gente em ${folga.map((p) => p.nome).join(', ')}: são as maiores folgas em reais.`)
  }
  if (k.perda_h > 0 && k.cap_h > 0 && k.perda_h / k.cap_h > 0.15) {
    d.oportunidades.push(`Perda de balanceamento de ${h(k.perda_h)}: os passos rápidos esperam o gargalo.`)
    d.acoes.push('Dividir o passo gargalo (mais uma pessoa ou repartir a tarefa) e juntar passos rápidos vizinhos.')
  }
  if (k.sem_custo_hora) d.acoes.push('Há cargo sem custo/hora: a ociosidade em reais está incompleta.')
  if (d.acoes.length === 0) d.acoes.push('Sem alerta pelas regras. Acompanhe a série de 12 meses.')
  return d
}

// Resumo AGREGADO que vai para a IA: números por linha e os principais passos. Nunca nome de pessoa.
export function resumoParaIa(base: BaseBi) {
  const top = (arr: PostoBi[], f: (p: PostoBi) => number) => [...arr].sort((a, b) => f(b) - f(a)).slice(0, 8)
  const passo = (p: PostoBi) => ({
    passo: p.nome, linha: p.origem_codigo, produto: p.produto_codigo ?? 'comum', pessoas: p.pessoas, ciclo_s: p.ciclo,
    util_pct: p.util_pct, ocios_h: Math.round(p.ocios_h), ocios_rs: Math.round(p.ocios_rs), perda_h: Math.round(p.perda_h),
  })
  return {
    periodo: { de: base.mes_ini, ate: base.mes_fim },
    kpis: {
      capacidade_h: Math.round(base.kpis.cap_h), carga_h: Math.round(base.kpis.carga_h), ociosidade_h: Math.round(base.kpis.ocios_h),
      ociosidade_rs: Math.round(base.kpis.ocios_rs), utilizacao_pct: base.kpis.util_pct, perda_balanceamento_h: Math.round(base.kpis.perda_h),
      pessoas: base.kpis.pessoas, passos_a_medir: base.kpis.a_medir, horas_estimadas: base.kpis.horas_estimadas,
    },
    linhas: base.linhas.map((l) => ({ linha: l.codigo, nome: l.nome, pecas: l.pecas_entrada, util_pct: l.util_pct, gargalo: l.gargalo, ciclo_gargalo_s: l.ciclo_gargalo, fluxo_max_pc_h: l.fluxo_max_pc_h, perda_h: Math.round(l.perda_h) })),
    mais_ociosos: top(base.postos.filter((p) => p.cap_h > 0), (p) => p.ocios_rs).map(passo),
    mais_carregados: top(base.postos.filter((p) => p.util_pct != null), (p) => p.util_pct ?? 0).map(passo),
    serie: base.serie.map((s) => ({ mes: s.mes.slice(0, 7), util_pct: s.util_pct, ocios_h: Math.round(s.ocios_h) })),
  }
}

export const mesCurto = (iso: string) => {
  const [a, m] = iso.slice(0, 7).split('-')
  return `${['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'][Number(m) - 1]}/${a.slice(2)}`
}
