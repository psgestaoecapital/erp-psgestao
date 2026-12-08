// P&M · Conferência de peça por IMAGEM (PRIORIDADE 11/12 · fatia 2) — regras PURAS, sem rede nem banco, testáveis.
// A conferência de TEXTO é a fatia 1 (conferePeca.ts). Aqui tratamos a IMAGEM: a IA de visão (rota, fatia 2b)
// devolve uma ANÁLISE estruturada da peça; este módulo compara a análise com o KIT DA MARCA do cliente e devolve
// a LISTA do que conferir, SEM bloquear — a pessoa decide (igual à conferência de texto).
//
// Duas conferências nesta fatia:
//  - LOGO: o kit tem logo e a visão não achou nenhum logo na peça → apontamento.
//  - CORES: cada cor dominante da peça é comparada com a paleta do kit por distância perceptual (ΔE CIE76);
//    cor cuja menor distância à paleta passa da tolerância = "fora da paleta" → apontamento.
//
// Por que ΔE (Lab) e não só RGB: a distância em Lab aproxima a percepção humana, então variações de sombra/compressão
// ficam "dentro" e uma cor claramente de outra família (vermelho onde a paleta é verde) é apontada. Tolerância
// configurável; o padrão aceita pequenas variações e aponta diferenças nítidas.

export type CorKit = { hex: string; nome?: string }
// cor dominante vinda da visão; proporcao 0..1 = fração da área da peça (opcional)
export type CorDetectada = { hex: string; proporcao?: number | null }
export type AnaliseImagem = {
  // a visão achou algo que parece um logo na peça? true/false quando sabe; null/undefined = não soube dizer
  logo_detectado?: boolean | null
  cores_dominantes?: CorDetectada[]
  // tela 131 · req 6ba6fc1f · fatia 4 — USO DE IMAGEM: a visão achou uma PESSOA identificável (rosto/figura humana)
  // na peça? true/false quando sabe; null/undefined = não soube dizer. Pessoa na arte exige direito de uso de imagem.
  pessoas_detectadas?: boolean | null
}
export type KitVisual = { logos?: unknown[] | null; cores?: CorKit[] | null }
export type ApontamentoImagem = {
  tipo: 'logo' | 'cor_fora_paleta' | 'uso_imagem'
  mensagem: string
  cor?: string // hex da cor apontada (quando tipo = cor_fora_paleta)
}

// ΔE a partir do qual consideramos a cor "fora da paleta" (aceita variações de sombra/compressão; aponta hue diferente)
export const TOLERANCIA_COR_PADRAO = 25
// só confere cor que ocupe ao menos esta fração da peça (ignora respingos/ruído); cor sem proporcao sempre conta
export const PROPORCAO_MINIMA_PADRAO = 0.08

// '#rgb' | '#rrggbb' (com ou sem '#') → [r,g,b] 0..255, ou null se inválido
export function hexParaRgb(hex: string): [number, number, number] | null {
  const h = (hex || '').trim().replace(/^#/, '')
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
}

function canalLinear(c: number): number {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

// sRGB → Lab (D65). Determinística; usada só para medir distância entre cores.
function rgbParaLab([r, g, b]: [number, number, number]): [number, number, number] {
  const rl = canalLinear(r), gl = canalLinear(g), bl = canalLinear(b)
  // sRGB linear → XYZ (D65), escala 0..100
  const x = (rl * 0.4124 + gl * 0.3576 + bl * 0.1805) * 100
  const y = (rl * 0.2126 + gl * 0.7152 + bl * 0.0722) * 100
  const z = (rl * 0.0193 + gl * 0.1192 + bl * 0.9505) * 100
  // normaliza pelo branco de referência D65
  const fx = f(x / 95.047), fy = f(y / 100.0), fz = f(z / 108.883)
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}
function f(t: number): number {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116
}

// Distância perceptual ΔE (CIE76) entre dois hex; null se algum hex for inválido.
export function distanciaCor(h1: string, h2: string): number | null {
  const a = hexParaRgb(h1), b = hexParaRgb(h2)
  if (!a || !b) return null
  const [l1, a1, b1] = rgbParaLab(a), [l2, a2, b2] = rgbParaLab(b)
  return Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2)
}

// Menor distância de uma cor à paleta e a cor da paleta mais próxima; null se não houver paleta/hex válidos.
export function corMaisProxima(
  hex: string,
  paleta: CorKit[],
): { distancia: number; cor: CorKit } | null {
  let melhor: { distancia: number; cor: CorKit } | null = null
  for (const c of paleta || []) {
    const d = distanciaCor(hex, c?.hex ?? '')
    if (d === null) continue
    if (!melhor || d < melhor.distancia) melhor = { distancia: d, cor: c }
  }
  return melhor
}

// Conferência de IMAGEM da peça: devolve a lista do que conferir, sem bloquear.
export function conferirImagemPeca(
  analise: AnaliseImagem | null,
  kit: KitVisual | null,
  opcoes?: { toleranciaCor?: number; proporcaoMinima?: number },
): ApontamentoImagem[] {
  const tol = opcoes?.toleranciaCor ?? TOLERANCIA_COR_PADRAO
  const propMin = opcoes?.proporcaoMinima ?? PROPORCAO_MINIMA_PADRAO
  const ap: ApontamentoImagem[] = []

  // LOGO: só aponta quando o kit tem logo E a visão disse explicitamente que não achou nenhum.
  const kitTemLogo = Array.isArray(kit?.logos) && (kit!.logos as unknown[]).length > 0
  if (kitTemLogo && analise?.logo_detectado === false) {
    ap.push({ tipo: 'logo', mensagem: 'O logo do cliente não foi identificado na peça. Confira se ele deveria aparecer.' })
  }

  // USO DE IMAGEM (fatia 4): peça com pessoa identificável precisa de direito de uso de imagem. Só aponta quando a visão
  // disse explicitamente que HÁ pessoa (true); null/false não gera ruído. Não bloqueia — é um lembrete de compliance.
  if (analise?.pessoas_detectadas === true) {
    ap.push({ tipo: 'uso_imagem', mensagem: 'A peça mostra uma pessoa. Confirme o direito de uso de imagem (autorização/termo) antes de publicar.' })
  }

  // CORES: compara cada cor dominante (com área relevante) à paleta do kit.
  const paleta = (kit?.cores ?? []).filter((c) => c && typeof c.hex === 'string')
  if (paleta.length > 0) {
    for (const cor of analise?.cores_dominantes ?? []) {
      const hex = (cor?.hex ?? '').trim()
      if (!hexParaRgb(hex)) continue
      const prop = cor?.proporcao
      if (typeof prop === 'number' && prop < propMin) continue // ignora respingos/ruído
      const prox = corMaisProxima(hex, paleta)
      if (prox && prox.distancia > tol) {
        const nome = prox.cor.nome ? ` (mais próxima: ${prox.cor.nome} ${prox.cor.hex})` : ` (mais próxima da paleta: ${prox.cor.hex})`
        ap.push({ tipo: 'cor_fora_paleta', cor: hex, mensagem: `A cor ${hex} parece fora da paleta da marca${nome}.` })
      }
    }
  }

  return ap
}
