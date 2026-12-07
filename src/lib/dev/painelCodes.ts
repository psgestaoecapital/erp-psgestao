// Aba "Codes" da Central de Desenvolvimento (CEO 07/10 14:30) — regras puras do painel (sem React, sem rede), para a
// tela e para o gate scripts/gates/check-aba-codes.ts.
//   • sessão ATIVA = lease renovado há menos de 12 min. fn_agente_sessao_encerrar marca o fim gravando
//     renovada_em = now() − 1 dia → quando renovada_em < iniciada_em, a hora real do fim é renovada_em + 1 dia.
//   • FILA = mensagens novas (e recebidas, ainda não iniciadas) não arquivadas, da mais antiga para a mais nova.
//   • EM TESTE = PR com evento aberta/pronta e sem publicada/fechada.
//   • faixa VERDE = houve publicação na última hora E nenhum Code parado com tarefa na fila; senão VERMELHA com a trava.

// CEO 24/10: o painel mostra SÓ os Codes que existem (tarefa agendada ligada: desenvolvedores, esteira, revisor, auditor PDCA)
// mais os dos sócios (Rodrigo e Jordana). gilberto-produto, gilberto-chamados, stephany-code, andre-code e eng-chefe-auto saíram.
// CEO 27/10 (limpeza dos Codes): o painel mostra só os vivos. Ocultos (não apagados): gilberto-desenv, code-desenvolvedor-3,
// desenvolvedor_5_g, desenvolvedor_6_g, gilberto-chamados, gilberto-produto, gilberto-automotivo, gilberto-industria,
// andre-code, stephany-code, eng-chefe-auto. gilberto-revisor fica visível (autoriza PR sensível).
// CEO 29/11: os três ex-auditores viraram desenvolvedores. O painel mostra os 8 Codes ATIVOS (erp_agente_papel.pausado=false),
// na ordem Dev 1..6, Revisor, Esteira. Saem os pausados dev7claudeps, rodrigo-code e jordana-code (ocultos, não apagados);
// entra o desenvolvedor_5_g (Dev 5), que publicava sem aparecer. A fonte da verdade do nome é erp_agente_papel.nome_exibicao.
export const CODES_PRINCIPAIS = ['desenvolvedor_4_g', 'auditor_pdca_1', 'code-desenvolvedor-3', 'auditor_pdca_2',
  'desenvolvedor_5_g', 'aud8claudeps', 'gilberto-revisor', 'gilberto-esteira'] as const
export const CODES_LINHA_FINAL: readonly string[] = []
export const CODES_PAINEL: readonly string[] = [...CODES_PRINCIPAIS, ...CODES_LINHA_FINAL]

// Nome de exibição dos Codes (CEO 29/11): a aba mostra "Dev 1..6 / Revisor / Esteira" no lugar do identificador técnico.
// A fonte é o banco (erp_agente_papel.nome_exibicao, pela RPC fn_codes_nomes); sem nome cadastrado, cai no identificador.
export function nomeCode(code: string, nomes?: Record<string, string> | null): string {
  return (nomes && nomes[code]) || code
}

export const LEASE_MIN = 12
export const STATUS_FILA = ['nova', 'recebida'] as const
const MIN = 60_000
const HORA = 60 * MIN
export const LIMITE_SEM_PUBLICAR_MIN = 30 // CEO 12/10: alerta da esteira dispara com 30 min sem publicar
const DIA = 24 * HORA

export type Entrega = {
  id: number; pr_numero: number; titulo: string; code: string
  evento: 'aberta' | 'pronta' | 'publicada' | 'fechada'
  via: 'rapida' | 'revisada' | null; sha: string; url: string | null; ocorrido_em: string
}
export type Mensagem = {
  id: string; para: string; assunto: string | null; status: string; pr_numero: number | null
  resposta: string | null; arquivada?: boolean | null; criado_em: string; atualizado_em: string | null
}
export type Lease = { agente: string; sessao_ref: string | null; iniciada_em: string; renovada_em: string }
export type Rotina = { agente: string; aciona: boolean; pausado_ate?: string | null }
/** Execução do Code em erp_code_execucao_log (RPC fn_codes_execucao_agora): última atividade e execução aberta agora. */
export type ExecCode = { ultima: Date | null; aberta: boolean }

export type EstadoSessao =
  | { ativa: true; desde: Date; sessaoRef: string | null }
  | { ativa: false; paradoDesde: Date | null }

export function estadoSessao(lease: Lease | undefined, agora: Date): EstadoSessao {
  if (!lease) return { ativa: false, paradoDesde: null }
  const ini = new Date(lease.iniciada_em), ren = new Date(lease.renovada_em)
  if (ren.getTime() >= ini.getTime() && ren.getTime() > agora.getTime() - LEASE_MIN * MIN) {
    return { ativa: true, desde: ini, sessaoRef: lease.sessao_ref }
  }
  // encerrada pela fn_agente_sessao_encerrar (renovada_em = fim − 1 dia) ou expirada (último sinal = renovada_em)
  return { ativa: false, paradoDesde: ren.getTime() < ini.getTime() ? new Date(ren.getTime() + DIA) : ren }
}

// Marco mais recente de atividade do Code (CEO/Eng. Chefe 30/11): o fim da última sessão vem do lease, mas o lease some ao
// encerrar — então entre sessões a verdade é a última execução de erp_code_execucao_log (fn_codes_execucao_resumo). O marco
// é o MAIOR entre "fim da última sessão do lease" e "última execução registrada". Sessão ativa agora → o próprio "agora".
export function ultimaAtividade(lease: Lease | undefined, agora: Date, ultimaExec?: Date | null): Date | null {
  const s = estadoSessao(lease, agora)
  if (s.ativa) return agora
  const ms = [s.paradoDesde?.getTime(), ultimaExec?.getTime()].filter((x): x is number => typeof x === 'number')
  return ms.length ? new Date(Math.max(...ms)) : null
}

// "Sem atividade recente": nenhuma sessão ativa agora E nenhum marco de atividade nas últimas 24 h. O lease some ao encerrar,
// por isso considera também a última execução de erp_code_execucao_log — senão todo Code entre sessões parece morto.
export function semAtividadeRecente(lease: Lease | undefined, agora: Date, ultimaExec?: Date | null): boolean {
  if (estadoSessao(lease, agora).ativa) return false
  const u = ultimaAtividade(lease, agora, ultimaExec)
  return !u || agora.getTime() - u.getTime() > DIA
}

const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : 0)

/** Plantão permanente (CEO 15/10): tarefa que nunca é concluída por desenho — não conta como fila, mais antiga nem backlog. */
export const ehPlantao = (m: Mensagem) => /^\s*plant[ãa]o\s+permanente/i.test(m.assunto ?? '')

export function fila(msgs: Mensagem[], code: string): Mensagem[] {
  return msgs
    .filter((m) => m.para === code && !m.arquivada && !ehPlantao(m) && (STATUS_FILA as readonly string[]).includes(m.status))
    .sort((a, b) => t(a.criado_em) - t(b.criado_em))
}

export function emAndamento(msgs: Mensagem[], code: string): Mensagem[] {
  return msgs
    .filter((m) => m.para === code && !m.arquivada && m.status === 'em_andamento')
    .sort((a, b) => t(b.atualizado_em ?? b.criado_em) - t(a.atualizado_em ?? a.criado_em))
}

export function ultimaResposta(msgs: Mensagem[], code: string): Mensagem | null {
  return msgs
    .filter((m) => m.para === code && !!m.resposta && (m.status === 'concluida' || m.status === 'recusada'))
    .sort((a, b) => t(b.atualizado_em ?? b.criado_em) - t(a.atualizado_em ?? a.criado_em))[0] ?? null
}

export function entregues(entregas: Entrega[], code: string | null, agora: Date, janelaMs = DIA): Entrega[] {
  return entregas
    .filter((e) => e.evento === 'publicada' && (code === null || e.code === code)
      && t(e.ocorrido_em) > agora.getTime() - janelaMs && t(e.ocorrido_em) <= agora.getTime() + MIN)
    .sort((a, b) => t(b.ocorrido_em) - t(a.ocorrido_em))
}

export type PrEmTeste = { pr_numero: number; titulo: string; code: string; url: string | null; via: Entrega['via']; pronta: boolean; desde: string }

export function emTeste(entregas: Entrega[], code: string | null): PrEmTeste[] {
  const porPr = new Map<number, Entrega[]>()
  for (const e of entregas) porPr.set(e.pr_numero, [...(porPr.get(e.pr_numero) ?? []), e])
  const out: PrEmTeste[] = []
  for (const [n, evs] of porPr) {
    if (evs.some((e) => e.evento === 'publicada' || e.evento === 'fechada')) continue
    const ord = [...evs].sort((a, b) => t(b.ocorrido_em) - t(a.ocorrido_em))
    const ult = ord[0]
    if (code !== null && ult.code !== code) continue
    const aberta = [...evs].sort((a, b) => t(a.ocorrido_em) - t(b.ocorrido_em))[0]
    out.push({ pr_numero: n, titulo: ult.titulo, code: ult.code, url: ult.url, via: ult.via,
      pronta: evs.some((e) => e.evento === 'pronta'), desde: aberta.ocorrido_em })
  }
  return out.sort((a, b) => t(a.desde) - t(b.desde))
}

export function duracao(ms: number): string {
  const min = Math.max(0, Math.floor(ms / MIN))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h` : `${Math.floor(h / 24)} dias`
}

const fmtHora = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' })
const fmtDia = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' })
export const hora = (d: Date | string) => fmtHora.format(typeof d === 'string' ? new Date(d) : d)
export const diaMes = (d: Date | string) => fmtDia.format(typeof d === 'string' ? new Date(d) : d)
/** "HH:MM" se for hoje (São Paulo); senão "dd/mm HH:MM". */
export function quando(d: Date | string, agora: Date): string {
  return diaMes(d) === diaMes(agora) ? hora(d) : `${diaMes(d)} ${hora(d)}`
}
/** Dia (YYYY-MM-DD) em São Paulo e o intervalo UTC dele (São Paulo é UTC−3 fixo desde 2019). */
export function diaSP(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
export function intervaloDia(dia: string): { de: string; ate: string } {
  const de = new Date(`${dia}T00:00:00-03:00`)
  return { de: de.toISOString(), ate: new Date(de.getTime() + DIA).toISOString() }
}

export type Faixa = { cor: 'verde' | 'vermelha'; frase: string }

const plural = (n: number, s: string, p: string) => `${n.toLocaleString('pt-BR')} ${n === 1 ? s : p}`

export function faixa(p: { entregas: Entrega[]; msgs: Mensagem[]; leases: Lease[]; agora: Date; codes?: readonly string[]; rotinas?: Rotina[]; execucoes?: Record<string, ExecCode> | null }): Faixa {
  const codes = p.codes ?? CODES_PAINEL
  const agora = p.agora.getTime()
  const pubs = p.entregas.filter((e) => e.evento === 'publicada' && t(e.ocorrido_em) <= agora + MIN)
  const ultimaPub = pubs.reduce((m, e) => Math.max(m, t(e.ocorrido_em)), 0)
  const publicouNaHora = ultimaPub > agora - LIMITE_SEM_PUBLICAR_MIN * MIN
  const prontas = emTeste(p.entregas, null).filter((x) => x.pronta).length
  const parados = codes
    .map((c) => ({ code: c, sessao: estadoSessao(p.leases.find((l) => l.agente === c), p.agora), fila: fila(p.msgs, c).length,
      travado: resumoCode({ code: c, entregas: p.entregas, msgs: p.msgs, leases: p.leases, rotinas: p.rotinas, execucoes: p.execucoes, agora: p.agora }).status === 'travado' }))
    .filter((x) => x.travado && x.fila > 0)
    .sort((a, b) => b.fila - a.fila)

  if (publicouNaHora && parados.length === 0) {
    return { cor: 'verde', frase: `Publicado há ${duracao(agora - ultimaPub)} e nenhum Code parado com tarefa na fila` }
  }
  const trava = (x: (typeof parados)[number]) => {
    const desde = !x.sessao.ativa && x.sessao.paradoDesde ? ` desde ${quando(x.sessao.paradoDesde, p.agora)}` : ''
    return `${x.code} parado${desde} com ${plural(x.fila, 'tarefa', 'tarefas')} na fila`
  }
  if (!publicouNaHora) {
    const ha = ultimaPub ? `há ${duracao(agora - ultimaPub)}` : 'nos últimos 7 dias'
    const extra = parados.length === 1 ? `; ${trava(parados[0])}`
      : parados.length > 1 ? `; ${plural(parados.length, 'Code parado', 'Codes parados')} com tarefa na fila` : ''
    return { cor: 'vermelha', frase: `Nada publicado ${ha} com ${plural(prontas, 'PR pronta', 'PRs prontas')}${extra}` }
  }
  if (parados.length === 1) return { cor: 'vermelha', frase: trava(parados[0]) }
  return { cor: 'vermelha', frase: `${parados.length} Codes parados com tarefa na fila: ${parados.map((x) => x.code).join(', ')}` }
}

// ── Topo da aba (CEO 08/10): faixa da esteira + resumo por Code ─────────────────────────────────────────────────────
// CEO 03/12: os Codes rodam de hora em hora — 15 min marcava "Travado" quem só esperava a próxima rodada.
export const TRAVADO_MIN = 75
export const SESSAO_RECENTE_MIN = TRAVADO_MIN
export const FILA_ANTIGA_H = 24

export type Esteira = { cor: 'verde' | 'amarela' | 'vermelha'; ultimaPub: Date | null; prontas: number; mainVerde: boolean | null; filaTestes: number | null; mainDesde: Date | null; specFalha: string | null
  /** CEO 03/12: o registro de publicações (erp_dev_entrega) parou, mas a main seguiu recebendo merge → a hora do último registro. */
  registroParadoDesde: Date | null }

export const REGISTRO_PARADO_MIN = 120
/** Registro de publicações PARADO (CEO 03/12, painel cego de 02/12 21:22): o último registro em erp_dev_entrega (criado_em)
 *  tem mais de 2 h E houve merge na main depois dele (o último merge vem da própria fila — erp_esteira_fila_ordem /
 *  erp_esteira_pr_estado 'mergeada'). Sem dado do último merge, não acusa (não inventa alarme). */
export function registroParado(ultimoRegistro: Date | null, ultimoMerge: Date | null, agora: Date): Date | null {
  if (!ultimoRegistro || !ultimoMerge) return null
  if (agora.getTime() - ultimoRegistro.getTime() <= REGISTRO_PARADO_MIN * MIN) return null
  return ultimoMerge.getTime() > ultimoRegistro.getTime() ? ultimoRegistro : null
}
export function fraseRegistroParado(desde: Date, agora: Date): string {
  return `Registro de publicações parado desde ${quando(desde, agora)} — os números abaixo estão desatualizados`
}

/** verde = publicou na última hora e main não vermelha; amarela = sem publicação há > 1 h; vermelha = main vermelha ou teste parado > 90 min.
 *  mainVerde/mainDesde/specFalha/filaTestes vêm de fora (erp_dev_main_teste; null = sem dado ainda). */
export function esteira(p: { entregas: Entrega[]; agora: Date; mainVerde?: boolean | null; filaTestes?: number | null; testeParadoMin?: number | null; mainDesde?: Date | null; specFalha?: string | null; ultimoRegistro?: Date | null; ultimoMerge?: Date | null }): Esteira {
  const agora = p.agora.getTime()
  const pubs = p.entregas.filter((e) => e.evento === 'publicada' && t(e.ocorrido_em) <= agora + MIN)
  const ult = pubs.reduce((m, e) => Math.max(m, t(e.ocorrido_em)), 0)
  const mainVerde = p.mainVerde ?? null
  const registroParadoDesde = registroParado(p.ultimoRegistro ?? null, p.ultimoMerge ?? null, p.agora)
  const vermelha = mainVerde === false || (p.testeParadoMin ?? 0) > 90 || registroParadoDesde !== null
  const cor = vermelha ? 'vermelha' : ult > agora - HORA ? 'verde' : 'amarela'
  return { cor, ultimaPub: ult ? new Date(ult) : null, prontas: emTeste(p.entregas, null).filter((x) => x.pronta).length, mainVerde, filaTestes: p.filaTestes ?? null, mainDesde: p.mainDesde ?? null, specFalha: p.specFalha ?? null, registroParadoDesde }
}

export type StatusCode = 'trabalhando' | 'pausado' | 'travado' | 'na_fila' | 'esperando' | 'agendado' | 'dormindo'
export type ResumoCode = {
  code: string; status: StatusCode; desde: Date | null; fazendo: string
  ultimaSessaoMin: number | null; naoLidas: number
  /** "x de 8 trabalhando agora" (CEO 03/12) = execução aberta agora em erp_code_execucao_log (sem o dado: sessão ativa). */
  trabalhandoAgora: boolean; pausadoAte: Date | null
  fila: number; filaAntiga: number; emTeste: number; entreguesHoje: number; rotinaLigada: boolean | null
}

export function resumoCode(p: { code: string; entregas: Entrega[]; msgs: Mensagem[]; leases: Lease[]; rotinas?: Rotina[]; execucoes?: Record<string, ExecCode> | null; agora: Date }): ResumoCode {
  const { code, agora } = p
  const ag = agora.getTime()
  const sessao = estadoSessao(p.leases.find((l) => l.agente === code), agora)
  const todas = fila(p.msgs, code)
  const filaAntiga = todas.filter((m) => t(m.criado_em) < ag - FILA_ANTIGA_H * HORA).length
  // CEO 03/12 (ritmo de hora em hora): a "sessão recente" é o MAIOR entre o lease e a última execução de
  // erp_code_execucao_log — o lease some ao encerrar, a execução fica. TRAVADO = tarefa "nova" mais velha que TRAVADO_MIN
  // (75 min = cadência de 1 h + 15) E nenhuma execução/sessão nos últimos TRAVADO_MIN. Rodou na última hora → nunca Travado.
  const exec = p.execucoes ? (p.execucoes[code] ?? { ultima: null, aberta: false }) : null
  const ultSessao = ultimaAtividade(p.leases.find((l) => l.agente === code), agora, exec?.ultima ?? null)
  const ultimaSessaoMin = ultSessao ? Math.max(0, Math.floor((ag - ultSessao.getTime()) / MIN)) : null
  const sessaoRecente = ultimaSessaoMin !== null && ultimaSessaoMin < SESSAO_RECENTE_MIN
  const novas = todas.filter((m) => m.status === 'nova')
  const travada = !sessaoRecente && novas.some((m) => t(m.criado_em) < ag - TRAVADO_MIN * MIN)
  const naFila = novas.length > 0
  const teste = emTeste(p.entregas, code)
  const andando = emAndamento(p.msgs, code)[0]
  const rotina = p.rotinas?.find((r) => r.agente === code)
  const rotinaLigada = rotina?.aciona ?? null
  // Pausa (CEO 03/12): erp_agente_rotina.pausado_ate no futuro → "Pausado até <dia hh:mm>", nunca Travado.
  const pausadoAte = rotina?.pausado_ate && t(rotina.pausado_ate) > ag ? new Date(rotina.pausado_ate) : null
  const trabalhandoAgora = sessao.ativa || !!exec?.aberta
  // "Dormindo" só se não houve execução em 24 h (CEO 03/12): aciona=false é de propósito no revisor/esteira, que rodam pela
  // agenda de 1 h. Sem o dado de execução (RPC ausente), cai na regra antiga da rotina ligada.
  const ativo24h = ultSessao !== null && ag - ultSessao.getTime() < DIA
  const semDormir = exec ? ativo24h : (rotinaLigada || ativo24h)
  const status: StatusCode = trabalhandoAgora ? 'trabalhando' : pausadoAte ? 'pausado' : travada ? 'travado' : naFila ? 'na_fila'
    : teste.length > 0 ? 'esperando' : semDormir ? 'agendado' : 'dormindo'
  const ultEntrega = entregues(p.entregas, code, agora, 30 * DIA)[0]
  const fazendo = andando?.assunto
    || (teste[0] ? `PR #${teste[0].pr_numero} · ${teste[0].titulo}` : ultEntrega ? `entregou #${ultEntrega.pr_numero} · ${ultEntrega.titulo}` : 'sem atividade recente')
  const hoje = diaSP(agora)
  return {
    code, status, desde: sessao.ativa ? sessao.desde : null, fazendo, ultimaSessaoMin, naoLidas: novas.length,
    trabalhandoAgora: exec ? exec.aberta : sessao.ativa, pausadoAte,
    fila: todas.length - filaAntiga, filaAntiga, emTeste: teste.length,
    entreguesHoje: p.entregas.filter((e) => e.evento === 'publicada' && e.code === code && diaSP(new Date(e.ocorrido_em)) === hoje).length,
    rotinaLigada,
  }
}

// ── Próximas publicações na ORDEM REAL da fila (CEO 03/12) ─────────────────────────────────────────────────────────
// A fila-merge.sh grava a ordem da rodada (FILA_FRENTE, hub, prioridade, FILA_PRIORIDADE, depois a ordem de entrada) em
// erp_esteira_fila_ordem.ordem. A lista segue essa ordem, não o número da PR. PR fora da ordem gravada (entrou depois da
// rodada) vai para o fim, pelo número. PR com migration ATRÁS DO @pos (esperando a main) mostra "na vez: N" — N = posição
// entre as PRs com migration que esperam a main, na ordem da fila.
export type PrFila = { pr_numero: number; tem_migration: boolean; motivo: string | null }
export const esperaPos = (e: PrFila) => e.tem_migration && /@pos|aguardando a main|espera a main|atr[áa]s da anterior/i.test(e.motivo ?? '')
export function ordenarPelaFila<T extends PrFila>(prs: T[], ordem: readonly number[] | null | undefined): { e: T; naVez: number | null }[] {
  const pos = new Map<number, number>()
  ;(ordem ?? []).forEach((n, i) => { if (!pos.has(n)) pos.set(n, i) })
  const idx = (n: number) => pos.get(n) ?? Number.MAX_SAFE_INTEGER
  const ord = [...prs].sort((a, b) => idx(a.pr_numero) - idx(b.pr_numero) || a.pr_numero - b.pr_numero)
  let vez = 0
  return ord.map((e) => ({ e, naVez: esperaPos(e) ? ++vez : null }))
}

// ── Code-Auditor (CEO 16/10): o cartão do eng-chefe-auto mostra a atividade de auditoria, não fila/teste ─────────────
export const AUDITOR_CODE = 'eng-chefe-auto'
export const AUDITOR_NOME = 'Code-Auditor'
export const AUDITOR_LEGENDA = 'Auditor de plantão · guardião da RD-97'
/** Estado "Dormindo" só se não houve sessão nas últimas 24 h; senão ativo (sessão corrente) ou "Em plantão". */
export function estadoAuditor(lease: Lease | undefined, agora: Date): { estado: 'trabalhando' | 'plantao' | 'dormindo'; ultima: Date | null } {
  const s = estadoSessao(lease, agora)
  if (s.ativa) return { estado: 'trabalhando', ultima: agora }
  const ultima = s.paradoDesde
  if (ultima && agora.getTime() - ultima.getTime() < DIA) return { estado: 'plantao', ultima }
  return { estado: 'dormindo', ultima }
}
export type AuditorResumo = {
  prs_hoje: number; telas_hoje: number; vereditos: Record<string, number>
  ultimo: { quando: string; rota: string | null; screen_id: string | null } | null
}
/** Dado do banco nunca derruba a tela: qualquer formato inesperado vira zeros. */
export function lerAuditor(raw: unknown): AuditorResumo | null {
  const r = raw as Record<string, unknown> | null
  if (!r || r.ok !== true) return null
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
  const vs: Record<string, number> = {}
  if (r.vereditos && typeof r.vereditos === 'object') for (const [k, v] of Object.entries(r.vereditos as object)) vs[k] = num(v)
  const u = r.ultimo as Record<string, unknown> | null
  return {
    prs_hoje: num(r.prs_hoje), telas_hoje: num(r.telas_hoje), vereditos: vs,
    ultimo: u && typeof u.quando === 'string' ? { quando: u.quando, rota: typeof u.rota === 'string' ? u.rota : null, screen_id: typeof u.screen_id === 'string' ? u.screen_id : null } : null,
  }
}
