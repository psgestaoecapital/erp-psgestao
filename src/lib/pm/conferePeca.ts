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

export type ApontamentoTexto = { tipo: 'termo_proibido' | 'termo_obrigatorio' | 'dado_pessoal' | 'preco' | 'condicao'; mensagem: string }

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
