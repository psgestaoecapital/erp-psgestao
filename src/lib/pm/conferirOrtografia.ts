// P&M · Conferência de ORTOGRAFIA do texto da peça/legenda (PRIORIDADE 05/07 · fatia própria).
//
// O engine determinístico (conferePeca.ts: termos proibidos/obrigatórios, preço/condição, dado pessoal) deixou a
// ortografia de fora de propósito — ela precisa de IA/dicionário. Esta fatia cobre só a ortografia: a rota
// /api/pm/conferir-texto/ortografia manda o texto para a IA e ESTE módulo (puro, testável sem rede) monta o prompt
// e interpreta a resposta como LISTA do que corrigir, SEM bloquear — a pessoa decide.

export type ApontamentoOrtografia = {
  tipo: 'ortografia'
  trecho: string // a palavra/expressão com o erro, como aparece no texto
  sugestao: string // a forma correta sugerida
  mensagem: string // frase pronta para a pessoa ler
}

const MAX_APONTAMENTOS = 30

/** Prompt enviado à IA. Pede SÓ ortografia (não estilo, não gramática ampla), em JSON, na língua do texto. */
export function promptOrtografia(texto: string): string {
  return `Você revisa a ORTOGRAFIA de textos de redes sociais em português do Brasil.
Aponte apenas erros de ESCRITA (palavra grafada errada, acento faltando/sobrando, junção/separação indevida).
NÃO aponte estilo, pontuação, maiúsculas de marca, hashtags, emojis, gírias ou nomes próprios conhecidos.
Responda SOMENTE com JSON (sem markdown):
{ "erros": [ { "trecho": "palavra como está no texto", "sugestao": "forma correta" } ] }
Se não houver erro de ortografia, devolva { "erros": [] }.

Texto a revisar:
"""
${texto}
"""`
}

/** interpreta a resposta crua da IA em apontamentos. Tolerante a markdown/cercas e a JSON malformado. */
export function parseOrtografia(raw: unknown): ApontamentoOrtografia[] {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    const limpo = raw.replace(/```json|```/g, '').trim()
    try {
      obj = JSON.parse(limpo)
    } catch {
      return []
    }
  }
  const erros = (obj as { erros?: unknown })?.erros
  if (!Array.isArray(erros)) return []

  const vistos = new Set<string>()
  const saida: ApontamentoOrtografia[] = []
  for (const e of erros) {
    const trecho = String((e as { trecho?: unknown })?.trecho ?? '').trim()
    const sugestao = String((e as { sugestao?: unknown })?.sugestao ?? '').trim()
    // precisa do trecho e de uma sugestão DIFERENTE dele (sem acento/caixa) para ser um apontamento útil
    if (!trecho || !sugestao) continue
    if (normalizarOrto(trecho) === normalizarOrto(sugestao)) continue
    const chave = `${normalizarOrto(trecho)}→${normalizarOrto(sugestao)}`
    if (vistos.has(chave)) continue
    vistos.add(chave)
    saida.push({
      tipo: 'ortografia',
      trecho,
      sugestao,
      mensagem: `Possível erro de ortografia: "${trecho}" → "${sugestao}".`,
    })
    if (saida.length >= MAX_APONTAMENTOS) break
  }
  return saida
}

/** remove acento e caixa para comparar trecho × sugestão sem diferenciar "promocao" de "Promoção". */
export function normalizarOrto(s: string): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}
