// Leitor de contrato de permuta com IA (CEO 03/12, URGENTE Tryo Gesso) — FONTE ÚNICA do formato 'permuta_leitura_v1',
// do parser do JSON que a IA devolve, das validações (as mesmas da RPC fn_permuta_leitura_validar) e do payload
// CONFERIDO que a tela manda para fn_permuta_aplicar_leitura. Puro (sem rede, sem banco): roda na API, na tela e no gate
// de testes (scripts/gates/check-permuta-leitura-contrato.ts).
//
// Regras:
//  • a IA extrai SOMENTE o que o documento diz; campo ausente = null; cada campo vem com {valor, clausula, trecho, confianca};
//  • o parser nunca inventa: número/data que não se lê vira null + alerta; data impossível ("39.09.2031") vira alerta;
//  • as contas (Σ partes = total, Σ parcelas em dinheiro = parte em dinheiro, índice × cotação ≈ R$, datas) são refeitas
//    aqui e na RPC — a tela mostra antes de gravar, a RPC decide.

export const VERSAO_LEITURA = 'permuta_leitura_v1' as const

export type Confianca = 'alta' | 'media' | 'baixa'
export type Campo<T> = { valor: T | null; clausula: string | null; trecho: string | null; confianca: Confianca }
export type Severidade = 'info' | 'atencao' | 'critico'

export const PAPEIS_PARTE = ['contratante', 'contratada', 'permutante', 'vendedora', 'compradora', 'interveniente', 'corretor', 'testemunha'] as const
export const TIPOS_PARCELA = ['entrada', 'mensal', 'reforco', 'chaves', 'final', 'permuta'] as const
export const INDICES = ['INCC-M', 'INCC-DI', 'CUB/SC', 'IGP-M', 'IPCA', 'nenhum'] as const
export const TIPOS_OBRIGACAO = ['pagamento', 'entrega_servico', 'entrega_imovel', 'documento', 'medicao', 'nota_fiscal', 'producao_minima',
  'garantia', 'cessao', 'escritura', 'multa', 'outro'] as const
export const TIPOS_DOC = ['contrato', 'aditivo', 'orcamento_anexo', 'notificacao', 'fichario', 'outro'] as const

export type PermutaLeituraV1 = {
  versao: typeof VERSAO_LEITURA
  documento: { tipo: Campo<string>; titulo: Campo<string>; numero: Campo<string>; data_assinatura: Campo<string>; local: Campo<string>; assinatura_digital: Campo<string> }
  partes: { papel: string; nome: Campo<string>; cnpj_cpf: Campo<string>; representante: Campo<string>; email: Campo<string>; telefone: Campo<string> }[]
  sentido: Campo<'recebemos_imovel' | 'compramos_imovel'>
  objeto: { descricao: Campo<string>; obra: Campo<string>; endereco: Campo<string>; matricula_cno: Campo<string>; quantitativos: { item: string; unidade: string | null; quantidade: number | null }[] }
  unidades: { edificio: Campo<string>; unidade: Campo<string>; vagas: Campo<string>; area_privativa_m2: Campo<number>; valor: Campo<number>; valor_em_indice: Campo<number>; entrega_prevista: Campo<string> }[]
  valores: {
    total: Campo<number>; total_em_indice: Campo<number>
    parte_permuta: { valor: Campo<number>; pct: Campo<number> }
    parte_dinheiro: { valor: Campo<number>; pct: Campo<number> }
    regra_por_nota: { pct_permuta: Campo<number>; pct_dinheiro: Campo<number>; vencimento_dinheiro: Campo<string> }
    corretagem: { valor: Campo<number>; forma: Campo<string>; vencimentos: Campo<string> }
  }
  correcao: {
    indice: Campo<string>; base_mes: Campo<string>; base_valor: Campo<number>; so_variacao_positiva: Campo<boolean>
    indice_pos_chaves: Campo<string>; juros_pos_chaves_pct_am: Campo<number>; sistema_amortizacao: Campo<string>; quem_e_corrigido: Campo<string>
  }
  parcelas: { numero: number | null; total_parcelas: number | null; tipo: string; vencimento: string | null; valor_dinheiro: number | null; valor_permuta: number | null; valor_em_indice: number | null; clausula: string | null }[]
  tabela_precos: { descricao: string; unidade: string | null; quantidade: number | null; preco_unitario: number | null; total: number | null; desconto_pct: number | null; congelada: boolean | null }[]
  prazos: {
    execucao_inicio: Campo<string>; execucao_fim: Campo<string>; entrega_imovel: Campo<string>; tolerancia_dias: Campo<number>
    prazo_entrega_material_dias: Campo<number>; producao_minima: { qtd: number | null; unidade: string | null; periodo: string | null } | null; escritura_dias_apos: Campo<number>
  }
  obrigacoes: { lado: 'nossa' | 'deles'; tipo: string; descricao: string; quando: string | null; data_limite: string | null; recorrencia: string | null; clausula: string | null }[]
  penalidades: { multa_mora_pct: Campo<number>; juros_mora_pct_am: Campo<number>; honorarios_pct: Campo<number>; multa_rescisao_pct: Campo<number>; multa_atraso_dia_pct: Campo<number>; teto_pct: Campo<number>; outras: string[] }
  retencoes: { inss: Campo<string>; iss: Campo<string>; outras: string[] }
  cessao: { permitida: Campo<boolean>; condicao: Campo<string>; taxa_pct: Campo<number> }
  garantia: { prazo: Campo<string>; descricao: Campo<string> }
  foro: Campo<string>
  vinculos: { descricao: string; contrato_referido: string | null }[]
  alertas: { severidade: Severidade; descricao: string; clausula: string | null }[]
  resumo_executivo: string
}

// ── conversores tolerantes (BR) ───────────────────────────────────────────────────────────────────────────────────────
/** "R$ 1.681.081,78" → 1681081.78 · "400.000" → 400000 · "1.090,871" → 1090.871 · "40,2%" → 40.2 · 12 → 12 */
export function numeroBR(x: unknown): number | null {
  if (x == null) return null
  if (typeof x === 'number') return Number.isFinite(x) ? x : null
  if (typeof x === 'object' && x !== null && 'valor' in (x as Record<string, unknown>)) return numeroBR((x as Record<string, unknown>).valor)
  let t = String(x).trim().replace(/[^\d,.\-]/g, '')
  if (!t || !/\d/.test(t)) return null
  if (t.includes(',') && t.includes('.')) {
    t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')
  } else if (t.includes(',')) {
    t = t.replace(',', '.')
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, '') // "400.000" no contrato brasileiro = quatrocentos mil
  }
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

const MESES: Record<string, number> = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 }
const pad = (n: number) => String(n).padStart(2, '0')
function dataValida(a: number, m: number, d: number): boolean {
  if (a < 1900 || a > 2100 || m < 1 || m > 12 || d < 1) return false
  return d <= new Date(Date.UTC(a, m, 0)).getUTCDate()
}

/** aaaa-mm-dd | dd/mm/aaaa | dd.mm.aaaa | "dez/2029" (→ último dia do mês) → ISO; impossível ("39.09.2031") → null */
export function dataISO(x: unknown): string | null {
  if (x == null) return null
  if (typeof x === 'object' && x !== null && 'valor' in (x as Record<string, unknown>)) return dataISO((x as Record<string, unknown>).valor)
  const t = String(x).trim().toLowerCase()
  if (!t) return null
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return dataValida(+m[1], +m[2], +m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null
  m = t.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/)
  if (m) return dataValida(+m[3], +m[2], +m[1]) ? `${m[3]}-${pad(+m[2])}-${pad(+m[1])}` : null
  m = t.match(/^([a-zç]{3})[a-zç]*[/ .\-]+(?:de\s+)?(\d{4})$/)
  if (m && MESES[m[1]]) { const a = +m[2], mm = MESES[m[1]]; return `${a}-${pad(mm)}-${pad(new Date(Date.UTC(a, mm, 0)).getUTCDate())}` }
  m = t.match(/^(\d{1,2})[/.\-](\d{4})$/)
  if (m && +m[1] >= 1 && +m[1] <= 12) { const a = +m[2], mm = +m[1]; return `${a}-${pad(mm)}-${pad(new Date(Date.UTC(a, mm, 0)).getUTCDate())}` }
  return null
}

/** "aaaa-mm" ou "fev/24" do mês-base → 1º dia do mês (ISO) */
export function mesISO(x: unknown): string | null {
  if (x == null) return null
  if (typeof x === 'object' && x !== null && 'valor' in (x as Record<string, unknown>)) return mesISO((x as Record<string, unknown>).valor)
  const t = String(x).trim().toLowerCase()
  let m = t.match(/^(\d{4})-(\d{2})(?:-\d{2})?$/)
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${m[2]}-01`
  m = t.match(/^([a-zç]{3})[a-zç]*[/ .\-]+(?:de\s+)?(\d{2}|\d{4})$/)
  if (m && MESES[m[1]]) { const a = m[2].length === 2 ? 2000 + +m[2] : +m[2]; return `${a}-${pad(MESES[m[1]])}-01` }
  m = t.match(/^(\d{1,2})[/.\-](\d{4})$/)
  if (m && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${pad(+m[1])}-01`
  const d = dataISO(t)
  return d ? d.slice(0, 8) + '01' : null
}

const txt = (x: unknown, max = 2000): string | null => {
  if (x == null) return null
  if (typeof x === 'object' && x !== null && 'valor' in (x as Record<string, unknown>)) return txt((x as Record<string, unknown>).valor, max)
  if (typeof x === 'object') return null
  const s = String(x).trim()
  return s ? s.slice(0, max) : null
}
const bool = (x: unknown): boolean | null => {
  if (typeof x === 'object' && x !== null && 'valor' in (x as Record<string, unknown>)) return bool((x as Record<string, unknown>).valor)
  if (typeof x === 'boolean') return x
  const s = String(x ?? '').trim().toLowerCase()
  if (['sim', 'true', 's', 'yes'].includes(s)) return true
  if (['nao', 'não', 'false', 'n', 'no'].includes(s)) return false
  return null
}
const um = <T extends string>(lista: readonly T[], x: unknown, padrao: T): T => {
  const s = String(x ?? '').trim()
  const achado = lista.find((v) => v.toLowerCase() === s.toLowerCase())
  return achado ?? padrao
}

/** o trecho do contrato que prova o campo: no máximo 25 palavras (o resto vira "…") */
function ate25Palavras(s: string | null): string | null {
  if (!s) return s
  const p = s.split(/\s+/)
  return p.length <= 25 ? s : p.slice(0, 25).join(' ') + '…'
}

function confianca(x: unknown): Confianca {
  const s = String(x ?? '').toLowerCase()
  return s === 'alta' ? 'alta' : s === 'media' || s === 'média' ? 'media' : 'baixa'
}

function campo<T>(raw: unknown, conv: (v: unknown) => T | null): Campo<T> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'valor' in (raw as Record<string, unknown>)) {
    const r = raw as Record<string, unknown>
    const valor = conv(r.valor)
    return {
      valor,
      clausula: txt(r.clausula, 60),
      trecho: ate25Palavras(txt(r.trecho, 400)),
      // se a IA mandou algo e o parser não conseguiu ler, a confiança cai para baixa
      confianca: valor == null && r.valor != null && r.valor !== '' ? 'baixa' : confianca(r.confianca),
    }
  }
  // a IA mandou o valor "solto" (sem o envelope): aceita, mas com confiança baixa
  const valor = conv(raw)
  return { valor, clausula: null, trecho: null, confianca: valor == null ? 'baixa' : 'media' }
}
const cTxt = (r: unknown, max = 2000) => campo<string>(r, (v) => txt(v, max))
const cNum = (r: unknown) => campo<number>(r, numeroBR)
const cData = (r: unknown) => campo<string>(r, dataISO)
const cBool = (r: unknown) => campo<boolean>(r, bool)
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {})
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : [])

const RE_RECORRENCIA = /^(mensal:([1-9]|[12][0-9]|3[01])|semanal:[1-7]|anual:(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]))$/
/** "todo dia 25" / "mensal até o dia 25" / "mensal:25" → "mensal:25"; nada reconhecível → null */
export function recorrencia(x: unknown): string | null {
  const s = String(x ?? '').trim().toLowerCase()
  if (!s) return null
  if (RE_RECORRENCIA.test(s)) return s
  const m = s.match(/(?:todo|todos os|mensal\w*|cada m[eê]s|mensalmente)[^\d]{0,30}(\d{1,2})/) ?? s.match(/dia\s+(\d{1,2})\s+de\s+cada\s+m[eê]s/)
  if (m && +m[1] >= 1 && +m[1] <= 31) return `mensal:${+m[1]}`
  return null
}

const DIAS_SEMANA = ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo']
const MESES_ABREV = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
export type TipoRecorrencia = 'uma_vez' | 'mensal' | 'semanal' | 'anual'
/** código guardado → partes para o seletor ("mensal:25" → { tipo: 'mensal', dia: 25 }) */
export function partesRecorrencia(cod: string | null | undefined): { tipo: TipoRecorrencia; dia: number | null; mes: number | null } {
  const s = String(cod ?? '').trim().toLowerCase()
  if (!RE_RECORRENCIA.test(s)) return { tipo: 'uma_vez', dia: null, mes: null }
  const [t, v] = s.split(':')
  if (t === 'anual') { const [m, d] = v.split('-').map(Number); return { tipo: 'anual', dia: d, mes: m } }
  return { tipo: t as TipoRecorrencia, dia: Number(v), mes: null }
}
/** partes do seletor → código guardado (null = uma vez / incompleto) */
export function codigoRecorrencia(tipo: TipoRecorrencia, dia: number | null, mes: number | null): string | null {
  const c = tipo === 'mensal' && dia ? `mensal:${dia}`
    : tipo === 'semanal' && dia ? `semanal:${dia}`
    : tipo === 'anual' && dia && mes ? `anual:${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
    : null
  return c && RE_RECORRENCIA.test(c) ? c : null
}
/** código → texto em português ("mensal:25" → "Todo mês, dia 25"); sem código → "Uma vez" */
export function rotuloRecorrencia(cod: string | null | undefined): string {
  const p = partesRecorrencia(cod)
  if (p.tipo === 'mensal') return `Todo mês, dia ${p.dia}`
  if (p.tipo === 'semanal') return `Toda semana, ${DIAS_SEMANA[(p.dia ?? 1) - 1]}`
  if (p.tipo === 'anual') return `Todo ano, ${p.dia} de ${MESES_ABREV[(p.mes ?? 1) - 1]}`
  return 'Uma vez'
}
export const NOMES_DIA_SEMANA = DIAS_SEMANA
export const NOMES_MES = MESES_ABREV

/** Extrai o objeto JSON da resposta do modelo (tolera ```json … ``` e texto antes/depois). Inválido → null. */
export function extrairJson(texto: string): unknown {
  const limpo = String(texto ?? '').replace(/```json|```/g, '').trim()
  const ini = limpo.indexOf('{'), fim = limpo.lastIndexOf('}')
  if (ini < 0 || fim <= ini) return null
  try { return JSON.parse(limpo.slice(ini, fim + 1)) } catch { return null }
}

// ── parser: JSON bruto da IA → PermutaLeituraV1 normalizado (+ alertas do parser) ─────────────────────────────────────
type ParcelaLida = PermutaLeituraV1['parcelas'][number]
const MAX_PARCELAS_SERIE = 600

/** soma meses a uma data AAAA-MM-DD mantendo o dia (dia 31 em mês curto → último dia do mês) */
function somarMeses(iso: string, meses: number, dia?: number | null): string {
  const [a, m, d] = iso.split('-').map(Number)
  const tot = a * 12 + (m - 1) + meses
  const ano = Math.floor(tot / 12), mes = tot % 12 + 1
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate()
  return `${ano}-${String(mes).padStart(2, '0')}-${String(Math.min(dia ?? d, ultimo)).padStart(2, '0')}`
}

/**
 * Série de parcelas iguais e seguidas, escrita UMA vez pela IA (saída compacta) e expandida aqui:
 * { quantidade: 10, tipo: "mensal", primeiro_vencimento: "2027-02-10", dia: 10, intervalo_meses: 1, valor_dinheiro: 60000,
 *   numero_inicial: 1, total_parcelas: 10, clausula: "4.2" } → 10 parcelas de 02/2027 a 11/2027.
 */
export function expandirSeries(raw: unknown, conferir?: (bruto: unknown, rotulo: string) => void): ParcelaLida[] {
  const out: ParcelaLida[] = []
  for (const sr of arr(raw)) {
    const o = obj(sr)
    const qtd = Math.trunc(numeroBR(o.quantidade) ?? 0)
    const ini = dataISO(o.primeiro_vencimento)
    if (o.primeiro_vencimento != null && !ini) conferir?.(o.primeiro_vencimento, 'primeiro vencimento de uma série de parcelas')
    if (!ini || qtd < 1) continue
    const passo = Math.max(1, Math.min(12, Math.trunc(numeroBR(o.intervalo_meses) ?? 1)))
    const dia = numeroBR(o.dia)
    const n0 = Math.trunc(numeroBR(o.numero_inicial) ?? 1)
    const total = numeroBR(o.total_parcelas) ?? (n0 === 1 ? qtd : null)
    for (let i = 0; i < qtd && out.length < MAX_PARCELAS_SERIE; i++) {
      out.push({
        numero: n0 + i, total_parcelas: total, tipo: um(TIPOS_PARCELA, o.tipo, 'mensal' as const),
        vencimento: i === 0 ? ini : somarMeses(ini, i * passo, dia != null && dia >= 1 && dia <= 31 ? dia : null),
        valor_dinheiro: numeroBR(o.valor_dinheiro), valor_permuta: numeroBR(o.valor_permuta), valor_em_indice: numeroBR(o.valor_em_indice),
        clausula: txt(o.clausula, 60),
      })
    }
  }
  return out
}

/**
 * Leitura em duas partes: junta as respostas BRUTAS da IA (parte 1 = contrato; parte 2 = parcelas, obrigações e tabela de
 * preços) para normalizar UMA vez — assim as conferências (soma das parcelas × parte em dinheiro) olham o contrato inteiro.
 */
export function juntarPartes(bruto1: unknown, bruto2: unknown): Record<string, unknown> {
  const a = obj(bruto1), b = obj(bruto2)
  const vistos = new Set(arr(a.alertas).map((x) => String(obj(x).descricao ?? '')))
  return {
    ...a,
    series_parcelas: arr(b.series_parcelas).length || arr(b.parcelas).length ? arr(b.series_parcelas) : arr(a.series_parcelas),
    parcelas: arr(b.series_parcelas).length || arr(b.parcelas).length ? arr(b.parcelas) : arr(a.parcelas),
    obrigacoes: arr(b.obrigacoes).length ? arr(b.obrigacoes) : arr(a.obrigacoes),
    tabela_precos: arr(b.tabela_precos).length ? arr(b.tabela_precos) : arr(a.tabela_precos),
    alertas: [...arr(a.alertas), ...arr(b.alertas).filter((x) => !vistos.has(String(obj(x).descricao ?? '')))],
  }
}

/** Server-Sent Events da API de mensagens → texto, motivo de parada e uso (só o que a rota precisa) */
export function lerEventosStream(linhas: string[], acc: { texto: string; stop: string | null; entrada: number; saida: number }) {
  for (const l of linhas) {
    if (!l.startsWith('data:')) continue
    let ev: Record<string, unknown>
    try { ev = JSON.parse(l.slice(5).trim()) } catch { continue }
    const t = ev.type
    if (t === 'content_block_delta') {
      const d = obj(ev.delta)
      if (d.type === 'text_delta' && typeof d.text === 'string') acc.texto += d.text
    } else if (t === 'message_start') {
      const u = obj(obj(ev.message).usage)
      acc.entrada += (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0)
      acc.saida += Number(u.output_tokens) || 0
    } else if (t === 'message_delta') {
      const d = obj(ev.delta), u = obj(ev.usage)
      if (typeof d.stop_reason === 'string') acc.stop = d.stop_reason
      if (u.output_tokens != null) acc.saida = Number(u.output_tokens) || acc.saida
    } else if (t === 'error') {
      acc.stop = 'erro'
    }
  }
  return acc
}

export function normalizarLeitura(raw: unknown): PermutaLeituraV1 {
  const r = obj(raw)
  const doc = obj(r.documento), obj_ = obj(r.objeto), val = obj(r.valores), cor = obj(r.correcao), pra = obj(r.prazos)
  const pen = obj(r.penalidades), ret = obj(r.retencoes), ces = obj(r.cessao), gar = obj(r.garantia)
  const alertas: PermutaLeituraV1['alertas'] = []

  // datas que a IA leu mas que não existem no calendário → alerta (ex.: "39.09.2031" do contrato Paris)
  const conferirData = (rawCampo: unknown, rotulo: string) => {
    const c = obj(rawCampo), bruto = 'valor' in c ? c.valor : rawCampo
    if (bruto != null && bruto !== '' && typeof bruto !== 'object' && dataISO(bruto) == null && mesISO(bruto) == null) {
      alertas.push({ severidade: 'critico', descricao: `Data impossível no contrato (${rotulo}): "${String(bruto)}". Confira com a outra parte qual é a data certa.`, clausula: txt(c.clausula, 60) })
    }
  }

  const leitura: PermutaLeituraV1 = {
    versao: VERSAO_LEITURA,
    documento: {
      tipo: cTxt(doc.tipo, 40), titulo: cTxt(doc.titulo, 300), numero: cTxt(doc.numero, 120), data_assinatura: cData(doc.data_assinatura),
      local: cTxt(doc.local, 120), assinatura_digital: cTxt(doc.assinatura_digital, 60),
    },
    partes: arr(r.partes).map((p) => {
      const o = obj(p)
      return {
        // papel exatamente como o contrato chama (lista conhecida); fora da lista → 'outro'
        papel: (PAPEIS_PARTE as readonly string[]).includes(String(o.papel ?? '').trim().toLowerCase()) ? String(o.papel).trim().toLowerCase() : 'outro',
        nome: cTxt(o.nome, 300), cnpj_cpf: cTxt(o.cnpj_cpf, 40), representante: cTxt(o.representante, 300),
        email: cTxt(o.email, 200), telefone: cTxt(o.telefone, 60),
      }
    }).filter((p) => p.nome.valor),
    sentido: campo(r.sentido, (v) => (v === 'recebemos_imovel' || v === 'compramos_imovel' ? v : null)),
    objeto: {
      descricao: cTxt(obj_.descricao), obra: cTxt(obj_.obra, 300), endereco: cTxt(obj_.endereco, 300), matricula_cno: cTxt(obj_.matricula_cno, 120),
      quantitativos: arr(obj_.quantitativos).map((q) => { const o = obj(q); return { item: txt(o.item, 300) ?? '', unidade: txt(o.unidade, 20), quantidade: numeroBR(o.quantidade) } }).filter((q) => q.item),
    },
    unidades: arr(r.unidades).map((u) => {
      const o = obj(u)
      conferirData(o.entrega_prevista, 'entrega do imóvel')
      return {
        edificio: cTxt(o.edificio, 200), unidade: cTxt(o.unidade, 80), vagas: cTxt(o.vagas, 120), area_privativa_m2: cNum(o.area_privativa_m2),
        valor: cNum(o.valor), valor_em_indice: cNum(o.valor_em_indice), entrega_prevista: cData(o.entrega_prevista),
      }
    }).filter((u) => u.unidade.valor || u.edificio.valor),
    valores: {
      total: cNum(val.total), total_em_indice: cNum(val.total_em_indice),
      parte_permuta: { valor: cNum(obj(val.parte_permuta).valor), pct: cNum(obj(val.parte_permuta).pct) },
      parte_dinheiro: { valor: cNum(obj(val.parte_dinheiro).valor), pct: cNum(obj(val.parte_dinheiro).pct) },
      regra_por_nota: {
        pct_permuta: cNum(obj(val.regra_por_nota).pct_permuta), pct_dinheiro: cNum(obj(val.regra_por_nota).pct_dinheiro),
        vencimento_dinheiro: cTxt(obj(val.regra_por_nota).vencimento_dinheiro, 120),
      },
      corretagem: { valor: cNum(obj(val.corretagem).valor), forma: cTxt(obj(val.corretagem).forma, 300), vencimentos: cTxt(obj(val.corretagem).vencimentos, 300) },
    },
    correcao: {
      indice: campo(cor.indice, (v) => { const s = txt(v, 40); if (!s) return null; const i = INDICES.find((x) => x.toLowerCase() === s.toLowerCase().replace(/\s+/g, '')); return i ?? s }),
      base_mes: campo(cor.base_mes, mesISO), base_valor: cNum(cor.base_valor), so_variacao_positiva: cBool(cor.so_variacao_positiva),
      indice_pos_chaves: cTxt(cor.indice_pos_chaves, 40), juros_pos_chaves_pct_am: cNum(cor.juros_pos_chaves_pct_am),
      sistema_amortizacao: campo(cor.sistema_amortizacao, (v) => { const s = String(v ?? '').toUpperCase(); return s === 'SAC' || s === 'PRICE' ? s : s === 'NENHUM' ? 'nenhum' : null }),
      quem_e_corrigido: campo(cor.quem_e_corrigido, (v) => (['permuta', 'dinheiro', 'ambos'].includes(String(v)) ? String(v) : null)),
    },
    // parcelas: as avulsas + as séries ("10 mensais de R$ X, dia 10, de 02/2027 a 11/2027") expandidas aqui, em ordem
    parcelas: [...arr(r.parcelas).map((p) => {
      const o = obj(p)
      conferirData(o.vencimento, `vencimento da parcela ${o.numero ?? ''}`.trim())
      return {
        numero: numeroBR(o.numero), total_parcelas: numeroBR(o.total_parcelas), tipo: um(TIPOS_PARCELA, o.tipo, 'mensal' as const),
        vencimento: dataISO(o.vencimento), valor_dinheiro: numeroBR(o.valor_dinheiro), valor_permuta: numeroBR(o.valor_permuta),
        valor_em_indice: numeroBR(o.valor_em_indice), clausula: txt(o.clausula, 60),
      }
    }), ...expandirSeries(r.series_parcelas, (bruto, rot) => conferirData(bruto, rot))]
      .sort((a, b) => (a.vencimento ?? '9999').localeCompare(b.vencimento ?? '9999') || (a.numero ?? 0) - (b.numero ?? 0)),
    tabela_precos: arr(r.tabela_precos).map((t) => {
      const o = obj(t)
      return {
        descricao: txt(o.descricao, 500) ?? '', unidade: txt(o.unidade, 20), quantidade: numeroBR(o.quantidade), preco_unitario: numeroBR(o.preco_unitario),
        total: numeroBR(o.total), desconto_pct: numeroBR(o.desconto_pct), congelada: bool(o.congelada),
      }
    }).filter((t) => t.descricao),
    prazos: {
      execucao_inicio: cData(pra.execucao_inicio), execucao_fim: cData(pra.execucao_fim), entrega_imovel: cData(pra.entrega_imovel),
      tolerancia_dias: cNum(pra.tolerancia_dias), prazo_entrega_material_dias: cNum(pra.prazo_entrega_material_dias),
      producao_minima: pra.producao_minima ? { qtd: numeroBR(obj(pra.producao_minima).qtd), unidade: txt(obj(pra.producao_minima).unidade, 20), periodo: txt(obj(pra.producao_minima).periodo, 40) } : null,
      escritura_dias_apos: cNum(pra.escritura_dias_apos),
    },
    obrigacoes: arr(r.obrigacoes).map((x) => {
      const o = obj(x)
      const quando = txt(o.quando, 120)
      return {
        lado: (String(o.lado) === 'deles' ? 'deles' : 'nossa') as 'nossa' | 'deles',
        tipo: um(TIPOS_OBRIGACAO, o.tipo, 'outro' as const), descricao: txt(o.descricao, 1000) ?? '', quando,
        data_limite: dataISO(o.data_limite) ?? dataISO(quando), recorrencia: recorrencia(o.recorrencia) ?? recorrencia(quando),
        clausula: txt(o.clausula, 60),
      }
    }).filter((o) => o.descricao),
    penalidades: {
      multa_mora_pct: cNum(pen.multa_mora_pct), juros_mora_pct_am: cNum(pen.juros_mora_pct_am), honorarios_pct: cNum(pen.honorarios_pct),
      multa_rescisao_pct: cNum(pen.multa_rescisao_pct), multa_atraso_dia_pct: cNum(pen.multa_atraso_dia_pct), teto_pct: cNum(pen.teto_pct),
      outras: arr(pen.outras).map((x) => txt(x, 500)).filter((x): x is string => !!x),
    },
    retencoes: { inss: cTxt(ret.inss, 200), iss: cTxt(ret.iss, 200), outras: arr(ret.outras).map((x) => txt(x, 300)).filter((x): x is string => !!x) },
    cessao: { permitida: cBool(ces.permitida), condicao: cTxt(ces.condicao, 500), taxa_pct: cNum(ces.taxa_pct) },
    garantia: { prazo: cTxt(gar.prazo, 120), descricao: cTxt(gar.descricao, 500) },
    foro: cTxt(r.foro, 200),
    vinculos: arr(r.vinculos).map((v) => { const o = obj(v); return { descricao: txt(o.descricao, 500) ?? '', contrato_referido: txt(o.contrato_referido, 120) } }).filter((v) => v.descricao),
    alertas,
    resumo_executivo: txt(r.resumo_executivo, 1500) ?? '',
  }
  conferirData(doc.data_assinatura, 'assinatura')
  conferirData(pra.execucao_inicio, 'início da execução')
  conferirData(pra.execucao_fim, 'fim da execução')
  conferirData(pra.entrega_imovel, 'entrega do imóvel')

  // alertas da própria IA (vêm por último, depois dos do parser)
  for (const a of arr(r.alertas)) {
    const o = obj(a)
    const descricao = txt(o.descricao, 1000)
    if (!descricao) continue
    const sev = String(o.severidade)
    leitura.alertas.push({ severidade: sev === 'critico' || sev === 'info' ? sev : 'atencao', descricao, clausula: txt(o.clausula, 60) })
  }
  // as contas da leitura (o que a IA não apontou, o parser aponta)
  for (const p of validarPayload(leituraParaPayload(leitura)).filter((x) => x.severidade === 'bloqueio' && x.codigo !== 'valor_total_ausente')) {
    if (!leitura.alertas.some((a) => a.descricao.includes(p.porque))) leitura.alertas.push({ severidade: 'atencao', descricao: `${p.porque} ${p.o_que_fazer}`, clausula: null })
  }
  return leitura
}

// ── payload CONFERIDO (o que a prévia edita e a RPC grava) ────────────────────────────────────────────────────────────
export type PayloadPermuta = {
  numero_contrato: string | null; data_assinatura: string | null; sentido: string | null; contratante: string | null; ativo_descr: string | null
  valor_total: number | null; valor_permuta: number | null; valor_dinheiro: number | null; valor_total_em_indice: number | null
  indice_reajuste: string | null; indice_base_mes: string | null; indice_base_valor: number | null; so_variacao_positiva: boolean | null
  indice_pos_chaves: string | null; juros_pos_chaves_pct_am: number | null; sistema_amortizacao: string | null
  pct_permuta_por_nota: number | null; pct_dinheiro_por_nota: number | null
  multa_mora_pct: number | null; juros_mora_pct_am: number | null; honorarios_pct: number | null; multa_rescisao_pct: number | null
  prazo_execucao_inicio: string | null; prazo_execucao_fim: string | null; entrega_imovel_prevista: string | null; tolerancia_entrega_dias: number | null
  contrato_vinculado_id: string | null; tabela_precos_congelada: boolean | null; foro: string | null
}
export type PayloadAplicar = {
  permuta: PayloadPermuta
  partes: { papel: string; nome: string; cnpj_cpf: string | null; representante: string | null; email: string | null; telefone: string | null }[]
  unidades: { edificio: string | null; endereco: string | null; unidade: string | null; vagas: string | null; area_privativa_m2: number | null; valor: number | null; valor_em_indice: number | null; entrega_prevista: string | null }[]
  parcelas: { numero: number | null; total_parcelas: number | null; tipo: string; vencimento: string | null; valor_dinheiro: number | null; valor_permuta: number | null; valor_em_indice: number | null; descricao?: string | null }[]
  precos: { descricao: string; unidade: string | null; quantidade: number | null; preco_unitario: number | null; total: number | null; desconto_pct: number | null; congelada: boolean | null }[]
  obrigacoes: { lado: 'nossa' | 'deles'; tipo: string; descricao: string; clausula: string | null; data_limite: string | null; recorrencia: string | null; antecedencia_alerta_dias?: number | null }[]
  alertas: { severidade: Severidade; descricao: string; clausula: string | null }[]
  confirmar_divergencias?: boolean
  justificativa?: string | null
}

export function leituraParaPayload(l: PermutaLeituraV1): PayloadAplicar {
  const total = l.valores.total.valor
  let perm = l.valores.parte_permuta.valor.valor, din = l.valores.parte_dinheiro.valor.valor
  // completa a parte que faltar pelo total (só quando uma das duas veio): nunca inventa as duas
  if (total != null && perm != null && din == null) din = Math.round((total - perm) * 100) / 100
  if (total != null && din != null && perm == null) perm = Math.round((total - din) * 100) / 100
  const u1 = l.unidades[0]
  const ativo = u1 ? [u1.unidade.valor, u1.edificio.valor].filter(Boolean).join(' · ') : null
  const contratante = l.partes.find((p) => p.papel === 'contratante' || p.papel === 'vendedora' || p.papel === 'permutante')?.nome.valor ?? null
  return {
    permuta: {
      numero_contrato: l.documento.numero.valor, data_assinatura: l.documento.data_assinatura.valor, sentido: l.sentido.valor,
      contratante, ativo_descr: ativo || l.documento.titulo.valor,
      valor_total: total, valor_permuta: perm, valor_dinheiro: din, valor_total_em_indice: l.valores.total_em_indice.valor,
      indice_reajuste: l.correcao.indice.valor && l.correcao.indice.valor !== 'nenhum' ? l.correcao.indice.valor : null,
      indice_base_mes: l.correcao.base_mes.valor, indice_base_valor: l.correcao.base_valor.valor,
      so_variacao_positiva: l.correcao.so_variacao_positiva.valor, indice_pos_chaves: l.correcao.indice_pos_chaves.valor,
      juros_pos_chaves_pct_am: l.correcao.juros_pos_chaves_pct_am.valor, sistema_amortizacao: l.correcao.sistema_amortizacao.valor,
      pct_permuta_por_nota: l.valores.regra_por_nota.pct_permuta.valor, pct_dinheiro_por_nota: l.valores.regra_por_nota.pct_dinheiro.valor,
      multa_mora_pct: l.penalidades.multa_mora_pct.valor, juros_mora_pct_am: l.penalidades.juros_mora_pct_am.valor,
      honorarios_pct: l.penalidades.honorarios_pct.valor, multa_rescisao_pct: l.penalidades.multa_rescisao_pct.valor,
      prazo_execucao_inicio: l.prazos.execucao_inicio.valor, prazo_execucao_fim: l.prazos.execucao_fim.valor,
      entrega_imovel_prevista: l.prazos.entrega_imovel.valor ?? u1?.entrega_prevista.valor ?? null,
      tolerancia_entrega_dias: l.prazos.tolerancia_dias.valor, contrato_vinculado_id: null,
      tabela_precos_congelada: l.tabela_precos.length ? l.tabela_precos.some((t) => t.congelada === true) : null, foro: l.foro.valor,
    },
    partes: l.partes.map((p) => ({ papel: p.papel, nome: p.nome.valor ?? '', cnpj_cpf: p.cnpj_cpf.valor, representante: p.representante.valor, email: p.email.valor, telefone: p.telefone.valor })),
    unidades: l.unidades.map((u) => ({ edificio: u.edificio.valor, endereco: null, unidade: u.unidade.valor, vagas: u.vagas.valor, area_privativa_m2: u.area_privativa_m2.valor, valor: u.valor.valor, valor_em_indice: u.valor_em_indice.valor, entrega_prevista: u.entrega_prevista.valor })),
    parcelas: l.parcelas.map((p) => ({ numero: p.numero, total_parcelas: p.total_parcelas, tipo: p.tipo, vencimento: p.vencimento, valor_dinheiro: p.valor_dinheiro, valor_permuta: p.valor_permuta, valor_em_indice: p.valor_em_indice })),
    precos: l.tabela_precos.map((t) => ({ ...t })),
    obrigacoes: l.obrigacoes.map((o) => ({ lado: o.lado, tipo: o.tipo, descricao: o.descricao, clausula: o.clausula, data_limite: o.data_limite, recorrencia: o.recorrencia })),
    alertas: l.alertas.map((a) => ({ ...a })),
  }
}

// ── validações (espelho de fn_permuta_leitura_validar) ────────────────────────────────────────────────────────────────
// Três severidades: 'bloqueio' = ERRO (conta que não fecha; trava, só grava com confirmar+motivo), 'atencao' = aviso
// (não trava), 'pendencia' = FALTA de dado (campo vazio; NÃO trava — grava "Incompleta" e completa depois).
export type Problema = { codigo: string; severidade: 'bloqueio' | 'atencao' | 'pendencia'; porque: string; o_que_fazer: string; campo?: string }
export const brl = (v: number) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const nbr = (v: number) => String(v).replace('.', ',')
const TIPOS_FORA_DA_ORDEM = ['chaves', 'reforco', 'balao', 'final', 'permuta']

export function validarPayload(p: PayloadAplicar): Problema[] {
  const out: Problema[] = []
  const c = p.permuta
  const total = c.valor_total, perm = c.valor_permuta ?? 0, din = c.valor_dinheiro ?? 0
  const base = c.indice_base_valor, ind = c.valor_total_em_indice

  if (total == null || total <= 0) {
    out.push({ codigo: 'valor_total_ausente', severidade: 'pendencia', campo: 'valor_total', porque: 'O contrato ficou sem o valor total.', o_que_fazer: 'Preencha o valor total do contrato (está na cláusula de preço/valor).' })
  } else if (Math.abs(perm + din - total) > 0.05) {
    out.push({ codigo: 'soma_partes', severidade: 'bloqueio',
      porque: `Permuta R$ ${brl(perm)} + dinheiro R$ ${brl(din)} = R$ ${brl(perm + din)}, mas o total é R$ ${brl(total)} (diferença R$ ${brl(Math.abs(perm + din - total))}).`,
      o_que_fazer: 'Confira no contrato quanto é pago em imóvel e quanto em dinheiro; a soma tem de fechar o total.' })
  }

  let somaParc = 0, nParc = 0, semVenc = 0, fora = 0, ant: string | null = null
  p.parcelas.forEach((x, i) => {
    const v = x.valor_dinheiro
    if (v != null && v > 0) { somaParc += v; nParc++ }
    if (!x.vencimento || !dataISO(x.vencimento)) semVenc++
    else {
      const ano = +x.vencimento.slice(0, 4)
      if (ano < 1990 || ano > 2100) fora++
      if (!TIPOS_FORA_DA_ORDEM.includes(x.tipo)) { if (ant && x.vencimento < ant) fora++; ant = x.vencimento }
    }
    if (x.valor_em_indice != null && base != null && base > 0 && (v ?? 0) > 0 && Math.abs(x.valor_em_indice * base - (v as number)) > 0.005 * (v as number)) {
      out.push({ codigo: 'parcela_indice_x_cotacao', severidade: 'atencao',
        porque: `Parcela ${x.numero ?? i + 1}: ${nbr(x.valor_em_indice)} no índice × ${nbr(base)} = R$ ${brl(x.valor_em_indice * base)}, mas a parcela diz R$ ${brl(v as number)}.`,
        o_que_fazer: 'Confira a quantidade em índice e o valor da parcela no cronograma do contrato.' })
    }
  })
  if (semVenc > 0) out.push({ codigo: 'parcela_sem_vencimento', severidade: 'pendencia', campo: 'parcelas', porque: `${semVenc} parcela(s) ficaram sem data de vencimento.`, o_que_fazer: 'Preencha o vencimento quando souber; a parcela fica aguardando data e não gera título até lá.' })
  if (nParc > 0 && Math.abs(somaParc - din) > 0.05) {
    out.push({ codigo: 'soma_parcelas_dinheiro', severidade: 'bloqueio',
      porque: `As ${nParc} parcelas em dinheiro somam R$ ${brl(somaParc)}, mas a parte em dinheiro é R$ ${brl(din)} (diferença R$ ${brl(Math.abs(somaParc - din))}).`,
      o_que_fazer: 'Confira o cronograma: falta ou sobra parcela, ou o valor de alguma está errado.' })
  }

  if (ind != null && base != null && total != null && total > 0 && Math.abs(ind * base - total) > 0.005 * total) {
    out.push({ codigo: 'indice_x_cotacao', severidade: 'bloqueio',
      porque: `${nbr(ind)} no índice × cotação base ${nbr(base)} = R$ ${brl(ind * base)}, longe do total de R$ ${brl(total)} (mais de 0,5%).`,
      o_que_fazer: 'Confira a quantidade em índice e o valor do índice no mês-base (ex.: INCC-M fev/24 = 1.090,871).' })
  }
  if ((ind != null) !== (base != null)) {
    out.push({ codigo: 'indice_incompleto', severidade: 'pendencia', campo: 'indice_base_valor', porque: 'O contrato tem só um dos dois: a quantidade em índice ou o valor do índice no mês-base.', o_que_fazer: 'Preencha os dois (ou nenhum) para o sistema conferir a conta e corrigir o saldo.' })
  }

  let somaUn = 0, nUn = 0, nUnSem = 0
  for (const u of p.unidades) {
    if (u.valor != null) { somaUn += u.valor; nUn++ } else { nUnSem++ }
    if (u.valor_em_indice != null && base != null && base > 0 && (u.valor ?? 0) > 0 && Math.abs(u.valor_em_indice * base - (u.valor as number)) > 0.005 * (u.valor as number)) {
      out.push({ codigo: 'unidade_indice_x_cotacao', severidade: 'bloqueio',
        porque: `Imóvel ${u.unidade ?? '?'}: ${nbr(u.valor_em_indice)} no índice × ${nbr(base)} = R$ ${brl(u.valor_em_indice * base)}, mas o valor do imóvel é R$ ${brl(u.valor as number)}.`,
        o_que_fazer: 'Confira o valor do imóvel e a quantidade em índice na cláusula do imóvel.' })
    }
  }
  if (nUnSem > 0) out.push({ codigo: 'unidade_sem_valor', severidade: 'pendencia', campo: 'unidades', porque: `${nUnSem} imóvel(is) ficaram sem valor.`, o_que_fazer: 'Preencha o valor de cada imóvel quando souber.' })
  if (nUn > 0 && perm > 0 && Math.abs(somaUn - perm) > 0.05) {
    out.push({ codigo: 'soma_imoveis', severidade: 'atencao',
      porque: `Os imóveis somam R$ ${brl(somaUn)} e a parte em permuta é R$ ${brl(perm)} (diferença R$ ${brl(Math.abs(somaUn - perm))}).`,
      o_que_fazer: 'Pode ser torna, saldo para aditivo futuro ou erro do contrato. Confira e anote o motivo antes de confirmar.' })
  }

  if (c.pct_permuta_por_nota != null && c.pct_dinheiro_por_nota != null && Math.abs(c.pct_permuta_por_nota + c.pct_dinheiro_por_nota - 100) > 0.1) {
    out.push({ codigo: 'pct_por_nota', severidade: 'bloqueio',
      porque: `Por nota: ${nbr(c.pct_permuta_por_nota)}% em permuta + ${nbr(c.pct_dinheiro_por_nota)}% em dinheiro = ${nbr(c.pct_permuta_por_nota + c.pct_dinheiro_por_nota)}%, não 100%.`,
      o_que_fazer: 'Confira a cláusula da forma de pagamento de cada nota/medição.' })
  }

  const datas: [keyof PayloadPermuta, string][] = [['data_assinatura', 'data assinatura'], ['prazo_execucao_inicio', 'prazo execucao inicio'], ['prazo_execucao_fim', 'prazo execucao fim'], ['entrega_imovel_prevista', 'entrega imovel prevista'], ['indice_base_mes', 'indice base mes']]
  for (const [k, rot] of datas) {
    const v = c[k] as string | null
    if (v && !dataISO(v)) out.push({ codigo: 'data_invalida', severidade: 'bloqueio', campo: k, porque: `A data "${v}" (${rot}) não existe no calendário.`, o_que_fazer: 'Confira a data no contrato (pode ser erro de digitação dele, ex.: 39/09/2031) e corrija aqui.' })
  }
  const ini = dataISO(c.prazo_execucao_inicio), fim = dataISO(c.prazo_execucao_fim), ass = dataISO(c.data_assinatura), ent = dataISO(c.entrega_imovel_prevista)
  // FALTA de data/número = pendência (não trava; grava "Incompleta" e completa depois)
  if (!ini) out.push({ codigo: 'prazo_execucao_inicio', severidade: 'pendencia', campo: 'prazo_execucao_inicio', porque: 'Não foi informado o início da execução.', o_que_fazer: 'Preencha a data de início da obra/serviço quando souber.' })
  if (!fim) out.push({ codigo: 'prazo_execucao_fim', severidade: 'pendencia', campo: 'prazo_execucao_fim', porque: 'Não foi informado o fim da execução.', o_que_fazer: 'Preencha a data de fim da obra/serviço quando souber.' })
  if (!ent) out.push({ codigo: 'entrega_imovel_prevista', severidade: 'pendencia', campo: 'entrega_imovel_prevista', porque: 'Não foi informada a entrega do imóvel.', o_que_fazer: 'Preencha a data prevista de entrega (chaves) quando souber.' })
  if (!(c.numero_contrato && c.numero_contrato.trim())) out.push({ codigo: 'numero_contrato', severidade: 'pendencia', campo: 'numero_contrato', porque: 'O contrato ficou sem número.', o_que_fazer: 'Preencha o número do contrato quando tiver.' })
  if (ini && fim && fim < ini) out.push({ codigo: 'datas_execucao', severidade: 'bloqueio', porque: 'O fim da execução está antes do início.', o_que_fazer: 'Confira as datas de início e fim da obra/serviço.' })
  if (ass && ent && ent < ass) out.push({ codigo: 'datas_entrega', severidade: 'bloqueio', porque: 'A entrega do imóvel está antes da assinatura do contrato.', o_que_fazer: 'Confira a data de entrega (chaves).' })
  if (ass && fim && fim < ass) out.push({ codigo: 'datas_assinatura', severidade: 'atencao', porque: 'O fim da execução está antes da assinatura.', o_que_fazer: 'Confira se o contrato foi assinado depois de executado (regularização).' })
  if (fora > 0) out.push({ codigo: 'parcelas_fora_de_ordem', severidade: 'atencao', porque: `${fora} parcela(s) com vencimento fora de ordem ou fora de 1990–2100.`, o_que_fazer: 'Confira o cronograma de parcelas.' })
  return out
}

export const temBloqueio = (ps: Problema[]) => ps.some((p) => p.severidade === 'bloqueio')
/** FALTAS de dado (campo vazio) — não travam; a permuta grava "Incompleta" e completa depois. */
export const pendencias = (ps: Problema[]) => ps.filter((p) => p.severidade === 'pendencia')
/** ERROS e avisos (contas que não fecham, datas incoerentes) — bloqueio trava; atenção só avisa. */
export const erros = (ps: Problema[]) => ps.filter((p) => p.severidade === 'bloqueio' || p.severidade === 'atencao')

// ── aditivo: compara o contrato vigente com a leitura do aditivo → linhas do diff (aceitar/recusar por linha) ─────────
export type ContratoVigente = Partial<Record<keyof PayloadPermuta | 'unidade_numero' | 'unidade_edificio' | 'data_prevista_chaves', string | number | boolean | null>>
  & { unidades?: { id: string; unidade: string | null; edificio: string | null; vagas: string | null; valor: number | null; entrega_prevista: string | null; area_privativa_m2: number | null }[] }
export type LinhaDiff = { alvo: 'permuta' | 'unidade'; unidade_id?: string; campo: string; rotulo: string; antes: string | number | boolean | null; depois: string | number | boolean | null; clausula: string | null; aceitar: boolean }

const ROTULOS: Record<string, string> = {
  valor_total: 'Valor total', valor_permuta: 'Parte em permuta', valor_dinheiro: 'Parte em dinheiro', valor_total_em_indice: 'Valor em índice',
  indice_reajuste: 'Índice', indice_base_mes: 'Mês-base', indice_base_valor: 'Índice no mês-base', entrega_imovel_prevista: 'Entrega do imóvel',
  tolerancia_entrega_dias: 'Tolerância (dias)', prazo_execucao_inicio: 'Início da execução', prazo_execucao_fim: 'Fim da execução',
  multa_mora_pct: 'Multa de mora', juros_mora_pct_am: 'Juros de mora', multa_rescisao_pct: 'Multa de rescisão',
  pct_permuta_por_nota: '% permuta por nota', pct_dinheiro_por_nota: '% dinheiro por nota', foro: 'Foro', numero_contrato: 'Número do contrato',
  unidade: 'Apartamento/unidade', vagas: 'Vaga(s)', valor: 'Valor do imóvel', entrega_prevista: 'Entrega do imóvel', edificio: 'Edifício', area_privativa_m2: 'Área privativa (m²)',
}
const igual = (a: unknown, b: unknown) => {
  if (a == null || b == null) return a == b // eslint-disable-line eqeqeq
  const na = numeroBR(a), nb = numeroBR(b)
  if (typeof a === 'number' || typeof b === 'number') return na != null && nb != null && Math.abs(na - nb) < 0.005
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase()
}

/** Só entram no diff os campos que o ADITIVO traz preenchidos e que mudam o vigente. */
export function diffAditivo(vigente: ContratoVigente, aditivo: PermutaLeituraV1): LinhaDiff[] {
  const novo = leituraParaPayload(aditivo).permuta
  const linhas: LinhaDiff[] = []
  const camposPermuta: (keyof PayloadPermuta)[] = ['valor_total', 'valor_permuta', 'valor_dinheiro', 'valor_total_em_indice', 'indice_reajuste', 'indice_base_mes',
    'indice_base_valor', 'entrega_imovel_prevista', 'tolerancia_entrega_dias', 'prazo_execucao_inicio', 'prazo_execucao_fim', 'multa_mora_pct',
    'juros_mora_pct_am', 'multa_rescisao_pct', 'pct_permuta_por_nota', 'pct_dinheiro_por_nota', 'foro']
  for (const k of camposPermuta) {
    const d = novo[k]
    if (d == null || d === '') continue
    const a = (vigente as Record<string, unknown>)[k] ?? null
    if (!igual(a, d)) linhas.push({ alvo: 'permuta', campo: k, rotulo: ROTULOS[k] ?? k, antes: a as LinhaDiff['antes'], depois: d, clausula: null, aceitar: true })
  }
  // imóveis: casa pelo número da unidade; "1204 → 1203" quando o contrato tem 1 imóvel e o aditivo troca o número
  const vig = vigente.unidades ?? []
  aditivo.unidades.forEach((u, i) => {
    const alvo = vig.find((v) => v.unidade && u.unidade.valor && igual(v.unidade, u.unidade.valor)) ?? (vig.length === 1 || vig.length === aditivo.unidades.length ? vig[i] ?? vig[0] : undefined)
    if (!alvo) return
    const pares: [keyof typeof alvo, unknown, string | null][] = [
      ['unidade', u.unidade.valor, u.unidade.clausula], ['edificio', u.edificio.valor, u.edificio.clausula], ['vagas', u.vagas.valor, u.vagas.clausula],
      ['valor', u.valor.valor, u.valor.clausula], ['entrega_prevista', u.entrega_prevista.valor, u.entrega_prevista.clausula], ['area_privativa_m2', u.area_privativa_m2.valor, u.area_privativa_m2.clausula],
    ]
    for (const [campo, depois, clausula] of pares) {
      if (depois == null || depois === '') continue
      if (!igual(alvo[campo], depois)) linhas.push({ alvo: 'unidade', unidade_id: alvo.id, campo: String(campo), rotulo: ROTULOS[String(campo)] ?? String(campo), antes: (alvo[campo] ?? null) as LinhaDiff['antes'], depois: depois as LinhaDiff['depois'], clausula, aceitar: true })
    }
  })
  return linhas
}
/** preço por milhão de tokens (US$) — entrada/saída, pela família do modelo. */
export function custoUsd(modelo: string, entrada: number, saida: number): number {
  const m = modelo.toLowerCase()
  const [pi, po] = m.includes('haiku') ? [1, 5] : m.includes('opus') ? [5, 25] : [2, 10]
  return Math.round(((entrada * pi + saida * po) / 1_000_000) * 1e6) / 1e6
}

