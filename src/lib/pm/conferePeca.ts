// P&M · Conferência de texto da peça/legenda (PRIORIDADE 04 e 05) — regras PURAS, sem rede nem banco, testáveis.
// Reusado por: (04) geração de legenda (garantir que termo proibido NUNCA aparece) e (05) conferir a peça antes
// de ir ao cliente (termos proibidos/obrigatórios, preço/condição do briefing, dado pessoal).
//
// Casamento de termo: acento e maiúscula/minúscula ignorados; fronteira de palavra para não pegar "barato" dentro
// de "barataria". Dado pessoal: CPF, CNPJ, telefone, e-mail e CEP — sinais de PII no texto que vai ao público.

export function normalizar(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

// escapa regex e casa o termo como palavra (fronteira por caractere não-alfanumérico, acento já removido)
function regexTermo(termo: string): RegExp {
  const t = normalizar(termo).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^a-z0-9])(${t})([^a-z0-9]|$)`, 'i')
}

// termos (da lista) que APARECEM no texto
export function termosPresentes(texto: string, termos: string[]): string[] {
  const n = normalizar(texto)
  return (termos || []).map((t) => (t || '').trim()).filter(Boolean).filter((t) => regexTermo(t).test(n))
}

// termos obrigatórios que FALTAM no texto
export function termosFaltando(texto: string, obrigatorios: string[]): string[] {
  const n = normalizar(texto)
  return (obrigatorios || []).map((t) => (t || '').trim()).filter(Boolean).filter((t) => !regexTermo(t).test(n))
}

export type PII = { tipo: 'cpf' | 'cnpj' | 'telefone' | 'email' | 'cep'; valor: string }

// sinais de dado pessoal no texto (o texto de uma peça/legenda não deveria conter PII)
export function dadosPessoais(texto: string): PII[] {
  const t = texto || ''
  const achados: PII[] = []
  const push = (tipo: PII['tipo'], re: RegExp) => { for (const m of t.matchAll(re)) achados.push({ tipo, valor: m[0].trim() }) }
  push('cnpj', /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g)
  push('cpf', /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g)
  push('email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g)
  push('cep', /\b\d{5}-?\d{3}\b/g)
  // telefone BR: (xx) 9xxxx-xxxx / xx xxxxx-xxxx — evita colidir com CEP (8 dígitos) exigindo DDD ou +55
  push('telefone', /(?:\+55\s?)?(?:\(?\d{2}\)?[\s.-]?)\s?9?\d{4}[\s.-]?\d{4}\b/g)
  // dedup por valor+tipo (um CPF pode casar em dois padrões sobrepostos)
  const vistos = new Set<string>()
  return achados.filter((a) => { const k = `${a.tipo}:${a.valor}`; if (vistos.has(k)) return false; vistos.add(k); return true })
}

// remove do texto os termos proibidos que tenham escapado (segurança final da geração de legenda)
export function removerTermos(texto: string, proibidos: string[]): string {
  let out = texto || ''
  for (const termo of (proibidos || []).map((t) => (t || '').trim()).filter(Boolean)) {
    const t = termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // casa o termo original (com acento) de forma insensível a caixa, mantendo a pontuação ao redor
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${t})([^\\p{L}\\p{N}]|$)`, 'giu')
    out = out.replace(re, '$1$3')
  }
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?;:])/g, '$1').trim()
}

export type ApontamentoTexto = {
  tipo:
    | 'termo_proibido' | 'termo_obrigatorio' | 'dado_pessoal' | 'preco' | 'condicao'
    // tela 131 · req 6ba6fc1f · fatia 3: conferência DETERMINÍSTICA da peça contra o BRIEFING do job.
    | 'briefing_termo' | 'briefing_publico' | 'briefing_cta' | 'briefing_prazo' | 'briefing_preco'
  mensagem: string
}

// Conferência de texto da peça (fatia 05 · texto): devolve a LISTA do que corrigir, sem bloquear.
// Ortografia não entra aqui (precisa de IA/dicionário) — tratada em fatia própria.
export function conferirTextoPeca(
  texto: string,
  kit: { termos_proibidos?: string[]; termos_obrigatorios?: string[] } | null,
  briefing?: { preco?: string | null; condicao?: string | null },
): ApontamentoTexto[] {
  const ap: ApontamentoTexto[] = []
  for (const t of termosPresentes(texto, kit?.termos_proibidos ?? [])) ap.push({ tipo: 'termo_proibido', mensagem: `Termo proibido pela marca: "${t}".` })
  for (const t of termosFaltando(texto, kit?.termos_obrigatorios ?? [])) ap.push({ tipo: 'termo_obrigatorio', mensagem: `Falta o termo obrigatório: "${t}".` })
  for (const p of dadosPessoais(texto)) ap.push({ tipo: 'dado_pessoal', mensagem: `Possível dado pessoal no texto (${p.tipo}): "${p.valor}". Remova antes de publicar.` })
  if (briefing?.preco && briefing.preco.trim()) {
    const nTxt = normalizar(texto), nPreco = normalizar(briefing.preco)
    if (!nTxt.includes(nPreco)) ap.push({ tipo: 'preco', mensagem: `O preço do briefing ("${briefing.preco}") não aparece igual no texto.` })
  }
  if (briefing?.condicao && briefing.condicao.trim()) {
    const nTxt = normalizar(texto), nCond = normalizar(briefing.condicao)
    if (!nTxt.includes(nCond)) ap.push({ tipo: 'condicao', mensagem: `A condição do briefing ("${briefing.condicao}") não aparece igual no texto.` })
  }
  return ap
}

// ─── tela 131 · req 6ba6fc1f · fatia 3: conferir a peça contra o BRIEFING do job ───────────────────────────────────
// Regras PURAS (sem rede, sem IA, sem custo), determinísticas e de BAIXO ruído: comparam o que o briefing CITA com o
// texto da peça e devolvem a mesma lista "o que corrigir", SEM bloquear — a pessoa decide. Objetivo: cortar rodadas de
// alteração pegando onde a peça foge do briefing (termos-chave, público, chamada para ação, prazo/período e preço).

// Palavras-vazias (PT) e verbos de OBJETIVO ("vender", "gerar"…): não viram termo-chave da peça — a copy não repete o
// verbo do objetivo da agência. Acento/caixa já normalizados por normalizar().
const BR_STOPWORDS = new Set([
  'para','com','sem','das','dos','por','uma','uns','umas','que','nos','nas','mais','menos','ate','seu','sua','seus',
  'suas','the','and','ano','anos','mes','meses','dia','dias','num','numa','pelo','pela','aos','isso','esse','essa',
  'este','esta','estes','estas','sao','ser','ter','faz','fazer','pelos','pelas','entre','sobre','como','todo','toda',
  'todos','todas','cada','seja','sera','sendo','onde','qual','quais','seu','primeira','primeiro','nova','novo','novos',
])
const BR_VERBOS_OBJETIVO = new Set([
  'vender','gerar','aumentar','reduzir','agendar','captar','padronizar','esgotar','atrair','converter','crescer',
  'melhorar','alcancar','fidelizar','engajar','divulgar','promover','lancar','aquecer','acelerar','maximizar',
  'ampliar','dobrar','triplicar','fortalecer','posicionar','consolidar','expandir','recuperar','reativar',
])
// Palavras genéricas de marketing/formato (meta): descrevem a entrega, não a MENSAGEM da peça — não viram termo-chave.
const BR_GENERICOS_MARKETING = new Set([
  'campanha','campanhas','promocao','promocional','oferta','ofertas','material','operacao','gestao','trafego',
  'conteudo','post','posts','peca','pecas','feed','reels','stories','carrossel','midia','anuncio','anuncios',
  'marca','cliente','clientes','publico','redes','sociais','landing','page','digital','online','especial',
])

// Chamadas para ação (CTA) comuns em peça de rede social — verbo imperativo/infinitivo ou expressão feita. Se NENHUMA
// aparece, a peça provavelmente não convida à ação que o briefing quer.
const CTA_TERMOS = [
  'agende','agendar','marque','marcar','compre','comprar','clique','saiba mais','saiba','participe','participar',
  'aproveite','aproveitar','garanta','garantir','inscreva','inscrever','inscreva-se','baixe','baixar','acesse','acessar',
  'fale','chame','peca','peça','visite','confira','reserve','reservar','cadastre','cadastrar','assine','assinar','ligue',
  'solicite','solicitar','descubra','conheca','veja','comece','comecar','experimente','teste','adquira','vem','venha',
  'arraste','link na bio','fale conosco','chama no direct','chama no whats','vagas limitadas','ultimas vagas','corre',
  'nao perca','não perca','quero','me chama','agende ja','agende já','saiba como','fale com a gente','clique aqui',
]

// Datas comemorativas / períodos de campanha — vocabulário FIXO. Se o briefing cita um e a peça não, é um sinal claro.
const PERIODOS_CAMPANHA = [
  'black friday','cyber monday','natal','ano novo','reveillon','dia das maes','dia dos pais','dia dos namorados',
  'pascoa','carnaval','volta as aulas','dia do cliente','dia das criancas','outubro rosa','novembro azul','festa junina',
  'sao joao','dia da mulher','dia dos professores','semana do consumidor','dia dos avos','dia do trabalho','halloween',
]

// termos-chave CONCRETOS de um texto do briefing (objetivo/título): números com ≥2 dígitos e palavras com ≥4 letras
// que não sejam palavra-vazia nem verbo de objetivo. Dedup preservando a forma original para mostrar ao usuário.
function termosChave(texto: string): string[] {
  const vistos = new Set<string>()
  const out: string[] = []
  for (const bruto of (texto || '').split(/[^\p{L}\p{N}]+/u)) {
    const t = bruto.trim()
    if (!t) continue
    const n = normalizar(t)
    const ehNumero = /^\d{2,}$/.test(n)
    if (!ehNumero && (n.length < 4 || BR_STOPWORDS.has(n) || BR_VERBOS_OBJETIVO.has(n) || BR_GENERICOS_MARKETING.has(n))) continue
    if (vistos.has(n)) continue
    vistos.add(n)
    out.push(t)
  }
  return out
}

export type BriefingPeca = {
  titulo?: string | null
  objetivo?: string | null
  publico_alvo?: string | null
  descricao?: string | null
}

// Confere a peça contra o briefing do job. Determinístico e sem custo. Devolve no MÁXIMO um apontamento por categoria
// (termos-chave, público, CTA, prazo/período e preço) para não virar parede de texto. Não bloqueia.
export function conferirPecaContraBriefing(texto: string, briefing: BriefingPeca | null): ApontamentoTexto[] {
  const ap: ApontamentoTexto[] = []
  if (!briefing) return ap
  const n = normalizar(texto)
  const presente = (termo: string) => regexTermo(termo).test(n)

  // 1) termos-chave do objetivo + título do briefing que a peça não menciona (consolidado, até 6).
  const chave = [...termosChave(briefing.objetivo ?? ''), ...termosChave(briefing.titulo ?? '')]
  const faltamChave: string[] = []
  const jaCitado = new Set<string>()
  for (const t of chave) {
    const k = normalizar(t)
    if (jaCitado.has(k)) continue
    jaCitado.add(k)
    if (!presente(t)) faltamChave.push(t)
  }
  if (faltamChave.length) {
    const amostra = faltamChave.slice(0, 6)
    ap.push({ tipo: 'briefing_termo', mensagem: `A peça não menciona termos-chave do briefing: ${amostra.join(', ')}${faltamChave.length > amostra.length ? '…' : ''}.` })
  }

  // 2) público-alvo: se o briefing define um público e NENHUM de seus termos aparece na peça, sinaliza (soft).
  const termosPublico = termosChave(briefing.publico_alvo ?? '')
  if (termosPublico.length && !termosPublico.some((t) => presente(t))) {
    ap.push({ tipo: 'briefing_publico', mensagem: `O público do briefing ("${(briefing.publico_alvo ?? '').trim()}") não aparece citado na peça — confira se a mensagem fala com ele.` })
  }

  // 3) chamada para ação (CTA): se o texto não traz nenhuma, a peça não convida à ação que o briefing busca.
  if (texto.trim() && !CTA_TERMOS.some((t) => presente(t))) {
    ap.push({ tipo: 'briefing_cta', mensagem: 'A peça não tem uma chamada para ação clara (ex.: agende, saiba mais, participe).' })
  }

  // 4) prazo/período de campanha citado no briefing (vocabulário fixo) que a peça não repete.
  const briefTxt = `${briefing.titulo ?? ''} ${briefing.objetivo ?? ''} ${briefing.descricao ?? ''}`
  const nBrief = normalizar(briefTxt)
  const periodoNoBrief = PERIODOS_CAMPANHA.find((p) => nBrief.includes(normalizar(p)))
  if (periodoNoBrief && !n.includes(normalizar(periodoNoBrief))) {
    ap.push({ tipo: 'briefing_prazo', mensagem: `O briefing é da campanha "${periodoNoBrief}" e a peça não cita esse período.` })
  }

  // 5) preço (R$) citado no briefing que não aparece igual na peça.
  const precos = new Set<string>()
  for (const m of briefTxt.matchAll(/r\$\s?\d[\d.]*(?:,\d{2})?/gi)) precos.add(m[0].replace(/\s+/g, ' ').trim())
  const faltamPreco = [...precos].filter((p) => !n.includes(normalizar(p)))
  if (faltamPreco.length) {
    ap.push({ tipo: 'briefing_preco', mensagem: `O preço do briefing (${faltamPreco.join(', ')}) não aparece igual na peça.` })
  }

  return ap
}
