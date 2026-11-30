// P&M · Biblioteca — normalização de tags sugeridas (PRIORIDADE 09/12 · fatia 1, engine)
//
// Lib pura e determinística, testável sem rede nem banco. A IA (rota /api/pm/sugerir-tags) lê o título e a descrição
// da peça e devolve tags cruas; esta função limpa, normaliza e limita a até 5, para a pessoa aceitar ou editar.
// Reusável pela busca e pela marcação automática da Biblioteca.

export const MAX_TAGS = 5

/** remove acentos e caixa, para comparar/deduplicar sem diferenciar "Promoção" de "promocao". */
export function normalizarChave(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
}

/** limpa uma tag crua: tira '#', espaços repetidos e bordas, limita o tamanho. Retorna '' se não sobrar nada útil. */
export function limparTag(raw: string): string {
  const t = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^#+/, '') // tag digitada com hashtag (depois de aparar os espaços das bordas)
    .trim()
    .slice(0, 40)
  // descarta lixo (só pontuação/números soltos)
  if (!/[\p{L}]/u.test(t)) return ''
  return t
}

/**
 * Normaliza uma lista crua de tags (string[] ou texto "a, b, c"):
 * - limpa cada uma (limparTag);
 * - remove vazias e duplicadas (por chave sem acento/caixa; mantém a 1ª grafia);
 * - limita a MAX_TAGS.
 */
export function normalizarTags(bruto: unknown, max: number = MAX_TAGS): string[] {
  let itens: string[] = []
  if (Array.isArray(bruto)) {
    itens = bruto.map((x) => String(x))
  } else if (typeof bruto === 'string') {
    itens = bruto.split(/[,;\n]/)
  }
  const vistas = new Set<string>()
  const saida: string[] = []
  for (const cru of itens) {
    const tag = limparTag(cru)
    if (!tag) continue
    const chave = normalizarChave(tag)
    if (!chave || vistas.has(chave)) continue
    vistas.add(chave)
    saida.push(tag)
    if (saida.length >= max) break
  }
  return saida
}

/** junta tags já existentes com as novas sugeridas, sem duplicar e respeitando o teto. */
export function mesclarTags(existentes: unknown, sugeridas: unknown, max: number = MAX_TAGS): string[] {
  const base = normalizarTags(existentes, max)
  if (base.length >= max) return base
  const chavesBase = new Set(base.map(normalizarChave))
  for (const nova of normalizarTags(sugeridas, max)) {
    if (base.length >= max) break
    if (chavesBase.has(normalizarChave(nova))) continue
    base.push(nova)
  }
  return base
}
