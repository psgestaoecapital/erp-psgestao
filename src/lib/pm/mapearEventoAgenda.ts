// P&M · Conector Google Agenda (PRIORIDADE 07/07 · b19a4c04 · fatia engine) — regra PURA, sem rede nem banco.
//
// O conector lê a agenda da pessoa que CONSENTIU e transforma cada reunião COM UM PARTICIPANTE DO CLIENTE
// num bloco de atendimento no job daquele cliente. Quem fala com o Google (OAuth + leitura do calendário) e
// quem grava o bloco (fn_agency_conector_evento_registrar, service_role, já em produção) ficam FORA deste módulo:
// aqui está só a tradução determinística "evento do calendário → payload do registrador", para ser testada sem
// credencial e sem banco. A parte online continua DESLIGADA até o CEO cadastrar a credencial do Google no Cofre.
//
// Decisão central: um evento só vira bloco quando TEM participante do cliente. O chamador passa a carteira de
// clientes da empresa (cada cliente com seu job e seus domínios/e-mails); se nenhum participante casar com um
// cliente, o evento é ignorado (retorna null) — reunião interna não vira hora de job. O consentimento da pessoa
// é conferido no banco pelo registrador (este módulo não decide consentimento).

// Evento do Google Calendar (v3 events resource), só os campos que usamos. Mantido tolerante: campos ausentes
// não quebram a tradução.
export type EventoAgenda = {
  id?: string | null
  status?: string | null // 'confirmed' | 'tentative' | 'cancelled'
  summary?: string | null
  start?: { dateTime?: string | null; date?: string | null } | null
  end?: { dateTime?: string | null; date?: string | null } | null
  attendees?: Array<{ email?: string | null; responseStatus?: string | null }> | null
}

// Um cliente da carteira da empresa: o job em que a reunião vira hora, e como reconhecer um participante dele.
export type ClienteAgenda = {
  jobId: string
  dominios?: string[] | null // ex.: 'cliente.com.br' (com ou sem '@')
  emails?: string[] | null // ex.: 'contato@cliente.com.br'
}

export type ContextoAgenda = {
  userId: string // a pessoa dona da agenda (a que consentiu) — vira user_id do bloco
  clientes: ClienteAgenda[] // a carteira de clientes da empresa
}

// Payload pronto para fn_agency_conector_evento_registrar(p_company_id, p_payload).
export type PayloadEventoConector = {
  provedor: 'agenda'
  tipo_evento: 'reuniao'
  external_ref: string
  user_id: string
  job_id: string
  ocorrido_em: string
  duracao_min: number
  titulo: string | null
  dados: { attendee_cliente: string; origem: 'google-agenda' }
}

// Normaliza um e-mail para comparação: minúsculas, sem espaços.
export function normalizarEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase()
}

// Domínio de um e-mail ('contato@cliente.com' → 'cliente.com'); '' se não houver '@'.
export function dominioDoEmail(email: string | null | undefined): string {
  const e = normalizarEmail(email)
  const i = e.lastIndexOf('@')
  return i >= 0 ? e.slice(i + 1) : ''
}

// Normaliza um domínio do cadastro: minúsculas, sem espaços, sem '@' inicial.
export function normalizarDominio(dominio: string | null | undefined): string {
  return (dominio ?? '').trim().toLowerCase().replace(/^@+/, '')
}

// Duração em minutos entre dois instantes ISO; 0 se faltar algum ou se não for positivo.
export function duracaoMinutos(inicioIso: string | null | undefined, fimIso: string | null | undefined): number {
  if (!inicioIso || !fimIso) return 0
  const ini = Date.parse(inicioIso)
  const fim = Date.parse(fimIso)
  if (!Number.isFinite(ini) || !Number.isFinite(fim)) return 0
  const min = Math.round((fim - ini) / 60000)
  return min > 0 ? min : 0
}

// Casa um participante com um cliente da carteira. Preferência determinística: e-mail EXATO primeiro (mais
// específico), depois DOMÍNIO. Percorre participantes na ordem recebida e, para cada um, os clientes na ordem
// recebida. Retorna o primeiro casamento (cliente + e-mail que casou) ou null.
export function acharClienteParticipante(
  attendees: EventoAgenda['attendees'],
  clientes: ClienteAgenda[],
): { cliente: ClienteAgenda; email: string } | null {
  const lista = Array.isArray(attendees) ? attendees : []
  // 1ª passada: e-mail exato
  for (const a of lista) {
    const email = normalizarEmail(a?.email)
    if (!email) continue
    for (const c of clientes || []) {
      const emails = (c.emails ?? []).map(normalizarEmail).filter(Boolean)
      if (emails.includes(email)) return { cliente: c, email }
    }
  }
  // 2ª passada: domínio
  for (const a of lista) {
    const email = normalizarEmail(a?.email)
    if (!email) continue
    const dom = dominioDoEmail(email)
    if (!dom) continue
    for (const c of clientes || []) {
      const doms = (c.dominios ?? []).map(normalizarDominio).filter(Boolean)
      if (doms.includes(dom)) return { cliente: c, email }
    }
  }
  return null
}

// Traduz um evento do calendário no payload do registrador, ou null quando o evento não deve virar bloco:
//  - evento cancelado;
//  - sem id (não dá para deduplicar: external_ref é obrigatório);
//  - evento de dia inteiro ou sem horário de início/fim (não medimos duração de reunião sem hora);
//  - duração não positiva;
//  - sem participante do cliente (reunião interna não vira hora de job).
export function mapearEventoAgenda(
  evento: EventoAgenda | null | undefined,
  contexto: ContextoAgenda,
): PayloadEventoConector | null {
  if (!evento) return null
  if (normalizarEmail(evento.status) === 'cancelled') return null

  const externalRef = (evento.id ?? '').trim()
  if (!externalRef) return null

  const inicio = evento.start?.dateTime ?? null // dia inteiro traz só 'date' → ignorado de propósito
  const fim = evento.end?.dateTime ?? null
  const duracao = duracaoMinutos(inicio, fim)
  if (!inicio || duracao <= 0) return null

  const casado = acharClienteParticipante(evento.attendees, contexto.clientes || [])
  if (!casado) return null

  const titulo = (evento.summary ?? '').trim() || null
  return {
    provedor: 'agenda',
    tipo_evento: 'reuniao',
    external_ref: externalRef,
    user_id: contexto.userId,
    job_id: casado.cliente.jobId,
    ocorrido_em: inicio,
    duracao_min: duracao,
    titulo,
    dados: { attendee_cliente: casado.email, origem: 'google-agenda' },
  }
}

// Conveniência: traduz um lote de eventos, descartando os que não viram bloco.
export function mapearEventosAgenda(
  eventos: Array<EventoAgenda | null | undefined>,
  contexto: ContextoAgenda,
): PayloadEventoConector[] {
  const out: PayloadEventoConector[] = []
  for (const e of eventos || []) {
    const p = mapearEventoAgenda(e, contexto)
    if (p) out.push(p)
  }
  return out
}
