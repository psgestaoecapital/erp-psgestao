// P&M · Rascunho do planejamento do mês seguinte, sob demanda (PRIORIDADE 10/12 · fatia 1) — regras PURAS, testáveis.
// A partir do escopo do fee (quantidade contratada por tipo), das datas comemorativas do segmento e do que foi
// aprovado/reprovado no mês atual, propõe os posts do mês seguinte como RASCUNHO. Nada é publicado nem enviado ao
// cliente: a pessoa edita e confirma. Sem cron — só quando clicar (a rota/botão é a fatia seguinte).
//
// Este módulo é só o CÁLCULO: quantos posts por tipo, em que datas, com que assunto. Determinístico e sem rede/banco.

export type EscopoItem = { tipo_servico: string; quantidade_contratada: number; periodicidade?: string | null }
// data: 'MM-DD' (recorrente no ano) ou 'YYYY-MM-DD' (data específica)
export type DataComemorativa = { data: string; nome: string }
export type RascunhoPost = {
  tipo_servico: string
  assunto: string
  publicar_em: string // 'YYYY-MM-DD'
  origem: 'data_comemorativa' | 'escopo'
}
export type ParamsRascunho = {
  mesAlvo: string // 'YYYY-MM'
  escopo: EscopoItem[]
  datasComemorativas?: DataComemorativa[]
  evitarAssuntos?: string[] // assuntos reprovados no mês atual — não repetir
}

const MESES_PT = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

// Quantidade de posts no mês para um item do escopo. 'unica' não é recorrente mensal (não entra no rascunho do mês).
// 'mensal'/vazio = a quantidade contratada por mês; 'semanal' ≈ ×4; 'quinzenal' ≈ ×2. Nunca negativo.
export function quantidadeMensal(item: EscopoItem): number {
  const q = Math.max(0, Math.floor(Number(item?.quantidade_contratada) || 0))
  const p = (item?.periodicidade ?? '').trim().toLowerCase()
  if (p === 'unica' || p === 'única') return 0
  if (p === 'semanal') return q * 4
  if (p === 'quinzenal') return q * 2
  return q // mensal, vazio/null ou desconhecido → por mês
}

export function anoMes(mesAlvo: string): { ano: number; mes: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec((mesAlvo || '').trim())
  if (!m) return null
  const ano = Number(m[1]), mes = Number(m[2])
  if (mes < 1 || mes > 12) return null
  return { ano, mes }
}

export function diasDoMes(mesAlvo: string): number {
  const am = anoMes(mesAlvo)
  if (!am) return 0
  return new Date(am.ano, am.mes, 0).getDate() // dia 0 do mês seguinte = último dia deste mês
}

function dd(n: number): string { return String(n).padStart(2, '0') }

// Datas comemorativas que caem no mês alvo, normalizadas para 'YYYY-MM-DD' e ordenadas pelo dia.
export function datasNoMes(mesAlvo: string, datas: DataComemorativa[]): { dia: number; iso: string; nome: string }[] {
  const am = anoMes(mesAlvo)
  if (!am) return []
  const ult = diasDoMes(mesAlvo)
  const out: { dia: number; iso: string; nome: string }[] = []
  for (const d of datas || []) {
    const s = (d?.data ?? '').trim()
    let mes: number | null = null, dia: number | null = null
    let mEsp = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
    if (mEsp) { if (Number(mEsp[1]) !== am.ano) continue; mes = Number(mEsp[2]); dia = Number(mEsp[3]) }
    else { const mRec = /^(\d{2})-(\d{2})$/.exec(s); if (mRec) { mes = Number(mRec[1]); dia = Number(mRec[2]) } }
    if (mes !== am.mes || !dia || dia < 1 || dia > ult) continue
    out.push({ dia, iso: `${am.ano}-${dd(am.mes)}-${dd(dia)}`, nome: (d?.nome ?? '').trim() || 'Data comemorativa' })
  }
  return out.sort((a, b) => a.dia - b.dia)
}

// Distribui N posts em datas espalhadas pelo mês (dias úteis aproximados: distribuição uniforme 1..últimoDia).
function diasEspalhados(mesAlvo: string, n: number, ocupados: Set<number>): number[] {
  const ult = diasDoMes(mesAlvo)
  if (ult === 0 || n <= 0) return []
  const dias: number[] = []
  // passo uniforme; evita cair em dia já ocupado por data comemorativa
  for (let i = 0; i < n; i++) {
    let dia = Math.min(ult, Math.max(1, Math.round(((i + 1) * ult) / (n + 1))))
    let guard = 0
    while (ocupados.has(dia) && guard < ult) { dia = (dia % ult) + 1; guard++ }
    ocupados.add(dia)
    dias.push(dia)
  }
  return dias.sort((a, b) => a - b)
}

// Rascunho dos posts do mês seguinte. As primeiras vagas do escopo viram as datas comemorativas do mês (assunto = nome
// da data); o restante recebe assunto genérico por tipo, evitando os assuntos reprovados no mês atual.
export function rascunhoProximoMes(p: ParamsRascunho): RascunhoPost[] {
  const am = anoMes(p?.mesAlvo)
  if (!am) return []
  const nomeMes = MESES_PT[am.mes - 1]
  const evitar = new Set((p?.evitarAssuntos ?? []).map((a) => (a || '').trim().toLowerCase()).filter(Boolean))

  // vagas por tipo, na ordem do escopo
  const vagas: string[] = []
  for (const item of p?.escopo ?? []) {
    const q = quantidadeMensal(item)
    for (let i = 0; i < q; i++) vagas.push((item?.tipo_servico ?? '').trim() || 'Post')
  }
  if (vagas.length === 0) return []

  const datas = datasNoMes(p.mesAlvo, p?.datasComemorativas ?? [])
  const ocupados = new Set<number>(datas.map((d) => d.dia))
  const posts: RascunhoPost[] = []

  // 1) datas comemorativas consomem as primeiras vagas
  let vi = 0
  for (const d of datas) {
    if (vi >= vagas.length) break
    posts.push({ tipo_servico: vagas[vi], assunto: d.nome, publicar_em: d.iso, origem: 'data_comemorativa' })
    vi++
  }

  // 2) vagas restantes: assunto genérico por tipo, espalhadas pelo mês, evitando reprovados
  const restantes = vagas.slice(vi)
  const dias = diasEspalhados(p.mesAlvo, restantes.length, ocupados)
  // conta por tipo para numerar o assunto genérico
  const contaTipo = new Map<string, number>()
  for (let i = 0; i < restantes.length; i++) {
    const tipo = restantes[i]
    const n = (contaTipo.get(tipo) ?? 0) + 1
    contaTipo.set(tipo, n)
    let assunto = `${tipo} de ${nomeMes} (${n})`
    if (evitar.has(assunto.toLowerCase())) assunto = `${assunto} — nova ideia`
    const dia = dias[i] ?? Math.min(diasDoMes(p.mesAlvo), i + 1)
    posts.push({ tipo_servico: tipo, assunto, publicar_em: `${am.ano}-${dd(am.mes)}-${dd(dia)}`, origem: 'escopo' })
  }

  return posts.sort((a, b) => a.publicar_em.localeCompare(b.publicar_em))
}
