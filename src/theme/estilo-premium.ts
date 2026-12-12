// Estilo ultra premium (CEO 12/12/2026 08:07) — FONTE ÚNICA das 3 escolhas que o usuário faz no seletor de cores do
// topo: a cor da BARRA LATERAL, o tom do OURO (contornos, item ativo, botão principal) e a PALETA INTERNA da tela
// (ícones dos indicadores, etapas, séries de gráfico). Fundo da tela segue branco (padrão do banco).
// Padrão da casa (decisão do CEO 12/12/2026 08:29): barra Verde petróleo · Ouro Mel · paleta Pastel premium
// (antes, 08:07: Verde inglês · Ouro velho · Grafite e ouro).
// Grava junto da preferência do próprio usuário (erp_usuario_preferencia.cores.estilo, RLS do próprio usuário) — só
// ids do catálogo abaixo são aceitos (nunca cor livre vinda do banco). Semáforo (verde/amarelo/vermelho) NÃO muda.

export type OpcaoCor = { id: string; nome: string; cor: string }
export type OpcaoPaleta = { id: string; nome: string; cores: string[] } // 5 cores
export type EstiloPremium = { barra: string; ouro: string; paleta: string }

export const BARRAS: OpcaoCor[] = [
  { id: 'verde_ingles', nome: 'Verde inglês', cor: '#1C3326' },
  { id: 'grafite', nome: 'Grafite', cor: '#2B2D30' },
  { id: 'grafite_profundo', nome: 'Grafite profundo', cor: '#1F2124' },
  { id: 'carvao', nome: 'Carvão', cor: '#141517' },
  { id: 'onix', nome: 'Ônix', cor: '#0E0F11' },
  { id: 'chumbo', nome: 'Chumbo', cor: '#3A3D41' },
  { id: 'ardosia', nome: 'Ardósia', cor: '#2E3A46' },
  { id: 'azul_marinho', nome: 'Azul marinho', cor: '#1E2A3A' },
  { id: 'azul_meia_noite', nome: 'Azul meia-noite', cor: '#121C2B' },
  { id: 'indigo', nome: 'Índigo', cor: '#252A4A' },
  { id: 'cafe_espresso', nome: 'Café espresso', cor: '#3B2A22' },
  { id: 'chocolate', nome: 'Chocolate', cor: '#2A1D17' },
  { id: 'couro', nome: 'Couro', cor: '#4A3326' },
  { id: 'verde_petroleo', nome: 'Verde petróleo', cor: '#163B3A' },
  { id: 'vinho', nome: 'Vinho', cor: '#4A1F2A' },
  { id: 'berinjela', nome: 'Berinjela', cor: '#33202F' },
]

export const OUROS: OpcaoCor[] = [
  { id: 'ouro_velho', nome: 'Ouro velho', cor: '#9C7A2B' },
  { id: 'ouro_classico', nome: 'Ouro clássico', cor: '#C9A227' },
  { id: 'ouro_envelhecido', nome: 'Ouro envelhecido', cor: '#B8962E' },
  { id: 'champanhe', nome: 'Champanhe', cor: '#D4B65A' },
  { id: 'bronze', nome: 'Bronze', cor: '#A67C3D' },
  { id: 'ouro_rose', nome: 'Ouro rosé', cor: '#C08A6B' },
  { id: 'mel', nome: 'Mel', cor: '#D19A2E' },
  { id: 'latao', nome: 'Latão', cor: '#B5A04A' },
]

export const PALETAS_INTERNAS: OpcaoPaleta[] = [
  { id: 'grafite_ouro', nome: 'Grafite e ouro', cores: ['#3A3D41', '#5E6268', '#8A6D12', '#2B2D30', '#A8841A'] },
  { id: 'joias', nome: 'Joias', cores: ['#1F7A5C', '#2B4C8C', '#9B2C3B', '#5B3F8C', '#B7791F'] },
  { id: 'terra', nome: 'Terra', cores: ['#A0522D', '#6B7B3A', '#8C5A3C', '#4F6B4A', '#B08D57'] },
  { id: 'oceano', nome: 'Oceano', cores: ['#1F5F66', '#2F5D8C', '#2A8C8C', '#3B4A8C', '#5B6B7A'] },
  { id: 'ouro_tom_sobre_tom', nome: 'Ouro tom sobre tom', cores: ['#8A6D12', '#A8841A', '#6E5610', '#B89B4A', '#5E4A14'] },
  { id: 'vinho_cobre', nome: 'Vinho e cobre', cores: ['#7A2E3A', '#A0522D', '#5B2A3C', '#B07A4A', '#8C3B2E'] },
  { id: 'floresta', nome: 'Floresta', cores: ['#2E5E3E', '#4F7A3A', '#1F4A3A', '#7A8C3A', '#3A6B5E'] },
  { id: 'nobreza', nome: 'Nobreza', cores: ['#3B2A6B', '#6B2A5B', '#2B3A6B', '#8C6B2A', '#4A2A4A'] },
  { id: 'cafe', nome: 'Café', cores: ['#6B4A2E', '#8C6B4A', '#4A3326', '#A0825E', '#5E4A3A'] },
  { id: 'pastel_premium', nome: 'Pastel premium', cores: ['#5E8C7A', '#7A8CB0', '#B07A8C', '#9C8CB0', '#B09C6B'] },
]

export const ESTILO_PADRAO: EstiloPremium = { barra: 'verde_petroleo', ouro: 'mel', paleta: 'pastel_premium' }

const porId = <T extends { id: string }>(lista: T[], id: unknown, padrao: string): T =>
  lista.find((x) => x.id === id) ?? (lista.find((x) => x.id === padrao) as T)

// Só ids do catálogo: qualquer outra coisa (jsonb do banco é fonte não-confiável) volta ao padrão da casa.
export function sanitizarEstilo(raw: unknown): EstiloPremium {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    barra: porId(BARRAS, src.barra, ESTILO_PADRAO.barra).id,
    ouro: porId(OUROS, src.ouro, ESTILO_PADRAO.ouro).id,
    paleta: porId(PALETAS_INTERNAS, src.paleta, ESTILO_PADRAO.paleta).id,
  }
}

export function coresDoEstilo(e: EstiloPremium) {
  return {
    barra: porId(BARRAS, e.barra, ESTILO_PADRAO.barra).cor,
    ouro: porId(OUROS, e.ouro, ESTILO_PADRAO.ouro).cor,
    paleta: porId(PALETAS_INTERNAS, e.paleta, ESTILO_PADRAO.paleta).cores,
  }
}

// Luminância relativa (WCAG) e contraste — para escolher o texto sobre o ouro (item ativo, botão) com AA (≥ 4,5:1).
function lum(hex: string): number {
  const h = hex.replace('#', '')
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
export function contraste(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}
// Mistura em hex (para gráficos: alguns leem a variável e passam a cor como atributo SVG, onde color-mix não é seguro).
export function misturar(hex: string, alvo: string, pctAlvo: number): string {
  const a = hex.replace('#', ''), b = alvo.replace('#', '')
  const out = [0, 2, 4].map((i) => {
    const v = Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - pctAlvo) + parseInt(b.slice(i, i + 2), 16) * pctAlvo)
    return v.toString(16).padStart(2, '0')
  })
  return `#${out.join('').toUpperCase()}`
}
const ESCURO = '#14110C'
const CLARO = '#FFFFFF'
export function textoSobre(cor: string): string {
  return contraste(cor, ESCURO) >= contraste(cor, CLARO) ? ESCURO : CLARO
}

// Publica o estilo nas variáveis --ps-* (e no --gold das telas antigas). Chamado pelo ThemeApplier DEPOIS do padrão do
// banco e das cores do usuário, e pelo seletor do topo (prévia ao vivo).
export function aplicarEstiloPremium(e: EstiloPremium): void {
  if (typeof document === 'undefined') return
  const { barra, ouro, paleta } = coresDoEstilo(e)
  const root = document.documentElement
  const s = (k: string, v: string) => root.style.setProperty(k, v)
  // barra lateral
  s('--ps-estrutura', barra)
  s('--ps-estrutura-texto', '#F4F1EA')
  s('--ps-estrutura-hover', misturar(barra, '#FFFFFF', 0.08))
  // ouro: contorno das telas, item ativo, botão principal, destaque
  s('--ps-ouro', ouro)
  s('--ps-ouro-texto', textoSobre(ouro))
  s('--ps-moldura', misturar(ouro, '#FFFFFF', 0.3))
  s('--ps-destaque', ouro)
  s('--ps-icone', ouro)
  s('--gold', ouro)
  s('--gold-light', `color-mix(in srgb, ${ouro}, #ffffff 30%)`)
  s('--gold-dark', `color-mix(in srgb, ${ouro}, #000000 30%)`)
  s('--gold-glow', `color-mix(in srgb, ${ouro} 15%, transparent)`)
  s('--gold-subtle', `color-mix(in srgb, ${ouro} 6%, transparent)`)
  // paleta interna: 6 séries categóricas e 8 séries de gráfico
  const serie = [...paleta, ouro]
  serie.forEach((cor, i) => s(`--ps-serie-${i + 1}`, cor))
  const graficos = [...paleta, ouro, misturar(paleta[0], '#FFFFFF', 0.35), misturar(paleta[1], '#FFFFFF', 0.35)]
  graficos.forEach((cor, i) => s(`--ps-grafico-${i + 1}`, cor))
}
