// RD-106 (CEO 28/11) — Padrão de Tela PS NO BANCO. Ponto ÚNICO que lê os tokens do design system (fonte única:
// public.fn_ui_padrao_vigente()) e publica TUDO como variáveis CSS (--ps-*). O kit premium (PaginaPremium) e o
// graficoTema só consomem essas variáveis. Fundo branco é o padrão para todo usuário sem preferência.
//
// Resiliência (preview/build): a migration ui_padrao_tela só entra na main; antes disso a RPC não existe. Por isso
// os tokens default abaixo ESPELHAM o seed v1 da migration e são aplicados na hora (sem piscar). Ao ler a RPC com
// sucesso, reaplica com o que vier do banco. Falha de rede/RPC ausente → segue nos defaults.
import { supabase } from '@/lib/supabase'

export type UiPadraoTokens = {
  cores: {
    fundo: string
    superficie: string
    borda: string
    texto: string
    texto_suave: string
    estrutura: string
    estrutura_texto: string // texto sobre a estrutura (sidebar/lateral) — --ps-estrutura-texto
    estrutura_hover: string // hover dos itens da estrutura — --ps-estrutura-hover
    destaque: string
    icone: string
    graficos: string[] // 8 séries
    azul: string // informativo/neutro (--ps-azul)
    serie: string[] // 6 cores categóricas (--ps-serie-1..6), identidade PS
  }
  semaforo: { verde: string; amarelo: string; vermelho: string }
  fontes: { titulo: string; texto: string; tamanhos: Record<string, number> }
  espacamento: number[]
  larguras: { pagina_max: number; formulario_max: number; margem_lateral: number; margem_lateral_celular: number }
  raios: { campo: number; botao: number; cartao: number }
  sombra: string
  icones: { biblioteca: string; tamanho: number; traco: number }
  campos: { altura: number; rotulo: string; ajuda: string }
  botoes: { principal_por_area: number }
}

// Espelho EXATO do seed v1 (migration 20261130120045_ui_padrao_tela_rd106.sql). Mantenha os dois em sincronia.
export const UI_PADRAO_DEFAULT: UiPadraoTokens = {
  cores: {
    fundo: '#FFFFFF',
    superficie: '#FFFFFF',
    borda: '#ECE7E1',
    texto: '#2A1E16',
    texto_suave: '#6B5D50',
    estrutura: '#14532D',
    estrutura_texto: '#F0FDF4',
    estrutura_hover: '#166534',
    destaque: '#C8941A',
    icone: '#C8941A',
    // UP-A1 (CEO 07/12): paleta default premium com o VERDE PS na 1ª série (antes era marrom). 8 cores de marca,
    // todas com contraste AA sobre #FFFFFF e diferença visível entre vizinhas (hues alternados). Semáforo NÃO entra aqui.
    graficos: ['#14532D', '#C8941A', '#4A6FA5', '#A65A3C', '#4F7A68', '#6B5B73', '#8B6914', '#5A3A24'],
    // RD-106 (Eng. Chefe 30/11): azul informativo + 6 séries categóricas. Valores CLAROS, contraste AA sobre #FFFFFF
    // (a superfície real do --ps). Paleta escura fica registrada na migration (cores.serie_escuro) para quando a
    // superfície --ps trocar com o modo. Espelha o seed v2 (migration 20261203130045).
    azul: '#2F5AA8',
    serie: ['#5A3A24', '#8B6914', '#4F7A68', '#4A6FA5', '#A65A3C', '#6B5B73'],
  },
  semaforo: { verde: '#34D399', amarelo: '#FBBF24', vermelho: '#F87171' },
  fontes: { titulo: 'Plus Jakarta Sans', texto: 'Plus Jakarta Sans', tamanhos: { xs: 12, sm: 14, base: 16, lg: 20, xl: 28 } },
  espacamento: [4, 8, 12, 16, 24, 32],
  // UP-C1 (RD-106 · Eng. Chefe 07/12): página fluida 100% com TETO de 2400px (acima centraliza), em vez de 1440px fixo
  // (faixas brancas em monitores largos). Espelha o seed ui_padrao_tela v3 (migration 20261209074045).
  larguras: { pagina_max: 2400, formulario_max: 720, margem_lateral: 32, margem_lateral_celular: 16 },
  raios: { campo: 8, botao: 8, cartao: 12 },
  sombra: '0 1px 3px rgba(42,30,22,0.08), 0 1px 2px rgba(42,30,22,0.04)',
  icones: { biblioteca: 'lucide', tamanho: 18, traco: 1.75 },
  campos: { altura: 40, rotulo: 'acima', ajuda: 'ao_lado_do_rotulo' },
  botoes: { principal_por_area: 1 },
}

// Override parcial do padrão (banco OU cores do usuário): cada grupo pode vir incompleto. Mantém os tipos honestos —
// aplicarPadraoUi aceita trocar só algumas cores (ex.: o usuário muda só o fundo) sem exigir o objeto cores inteiro.
export type UiPadraoOverride = {
  cores?: Partial<UiPadraoTokens['cores']>
  semaforo?: Partial<UiPadraoTokens['semaforo']>
  fontes?: Partial<Omit<UiPadraoTokens['fontes'], 'tamanhos'>> & { tamanhos?: Record<string, number> }
  espacamento?: number[]
  larguras?: Partial<UiPadraoTokens['larguras']>
  raios?: Partial<UiPadraoTokens['raios']>
  sombra?: string
  icones?: Partial<UiPadraoTokens['icones']>
  campos?: Partial<UiPadraoTokens['campos']>
  botoes?: Partial<UiPadraoTokens['botoes']>
}

// Mescla raso: usa o que veio do banco e completa os buracos com o default (robusto a tokens parciais).
function mesclar(base: UiPadraoTokens, over: UiPadraoOverride | null | undefined): UiPadraoTokens {
  if (!over || typeof over !== 'object') return base
  return {
    cores: { ...base.cores, ...(over.cores ?? {}) },
    semaforo: { ...base.semaforo, ...(over.semaforo ?? {}) },
    fontes: { ...base.fontes, ...(over.fontes ?? {}), tamanhos: { ...base.fontes.tamanhos, ...(over.fontes?.tamanhos ?? {}) } },
    espacamento: over.espacamento ?? base.espacamento,
    larguras: { ...base.larguras, ...(over.larguras ?? {}) },
    raios: { ...base.raios, ...(over.raios ?? {}) },
    sombra: over.sombra ?? base.sombra,
    icones: { ...base.icones, ...(over.icones ?? {}) },
    campos: { ...base.campos, ...(over.campos ?? {}) },
    botoes: { ...base.botoes, ...(over.botoes ?? {}) },
  }
}

// Monta a cadeia de font-family a partir do nome do token, terminando sempre numa família genérica segura.
// Cita o nome quando tem espaço/caractere não-identificador (um único family-name válido no CSS).
function familiaComGenerico(nome: string): string {
  const limpo = (nome ?? '').trim()
  if (!limpo) return 'system-ui, sans-serif'
  const primeiro = /^[a-zA-Z][a-zA-Z0-9-]*$/.test(limpo) ? limpo : `"${limpo.replace(/"/g, '\\"')}"`
  return `${primeiro}, system-ui, sans-serif`
}

// Publica os tokens como variáveis CSS --ps-* no <html>. NÃO toca --bg-*/--input-*/--green etc. (namespace isolado).
export function aplicarPadraoUi(parcial?: UiPadraoOverride | null): void {
  if (typeof document === 'undefined') return
  const t = mesclar(UI_PADRAO_DEFAULT, parcial)
  const root = document.documentElement
  const s = (k: string, v: string | number) => root.style.setProperty(k, String(v))

  // Cores
  s('--ps-fundo', t.cores.fundo)
  s('--ps-superficie', t.cores.superficie)
  s('--ps-borda', t.cores.borda)
  s('--ps-texto', t.cores.texto)
  s('--ps-texto-suave', t.cores.texto_suave)
  s('--ps-estrutura', t.cores.estrutura)
  s('--ps-estrutura-texto', t.cores.estrutura_texto)
  s('--ps-estrutura-hover', t.cores.estrutura_hover)
  s('--ps-destaque', t.cores.destaque)
  s('--ps-icone', t.cores.icone)
  t.cores.graficos.forEach((cor, i) => s(`--ps-grafico-${i + 1}`, cor))

  // RD-106 (Eng. Chefe 30/11): azul informativo/neutro + 6 séries categóricas (identidade PS). Valores claros com
  // contraste AA sobre a superfície real (--ps-superficie = #FFFFFF). Publicados como as demais cores de marca.
  s('--ps-azul', t.cores.azul)
  t.cores.serie.forEach((cor, i) => s(`--ps-serie-${i + 1}`, cor))

  // Semáforo FIXO (RD-106): não muda com a preferência do usuário
  s('--ps-verde', t.semaforo.verde)
  s('--ps-amarelo', t.semaforo.amarelo)
  s('--ps-vermelho', t.semaforo.vermelho)

  // Fontes — sempre com família genérica no fim da cadeia: se a fonte nomeada não estiver carregada/instalada
  // (ex.: Plus Jakarta Sans sem next/font em Windows), o navegador cai em system-ui/sans-serif, nunca no serifado
  // padrão (Times New Roman). Nome com espaço é citado para ser um único family-name válido. (RD-106, causa raiz nº1)
  s('--ps-font-title', familiaComGenerico(t.fontes.titulo))
  s('--ps-font-body', familiaComGenerico(t.fontes.texto))
  Object.entries(t.fontes.tamanhos).forEach(([k, v]) => s(`--ps-fs-${k}`, `${v}px`))

  // Espaçamento (escala)
  t.espacamento.forEach((v, i) => s(`--ps-space-${i + 1}`, `${v}px`))

  // Larguras
  s('--ps-pagina-max', `${t.larguras.pagina_max}px`)
  s('--ps-formulario-max', `${t.larguras.formulario_max}px`)
  s('--ps-margem-lateral', `${t.larguras.margem_lateral}px`)
  s('--ps-margem-lateral-celular', `${t.larguras.margem_lateral_celular}px`)

  // Raios, sombra
  s('--ps-raio-campo', `${t.raios.campo}px`)
  s('--ps-raio-botao', `${t.raios.botao}px`)
  s('--ps-raio-cartao', `${t.raios.cartao}px`)
  s('--ps-sombra', t.sombra)

  // Ícones, campos
  s('--ps-icone-tamanho', `${t.icones.tamanho}px`)
  s('--ps-icone-traco', t.icones.traco)
  s('--ps-campo-altura', `${t.campos.altura}px`)
}

// RD-106 (CEO 28/11) — cores escolhidas pelo usuário (erp_usuario_preferencia.cores), aplicadas POR CIMA do padrão
// de tela. Fonte não-confiável (jsonb do banco) → whitelist estrita das cores que o usuário pode trocar e validação
// de hex, para nunca injetar valor arbitrário numa var CSS. Semáforo e cores da marca (documentos) NUNCA entram aqui.
// Fatia 3b (RD-106) — o conjunto Escuro precisa trocar também superfície do texto/linha/estrutura: por isso a
// whitelist aceita fundo/superfície/ícone/destaque/gráficos E texto/texto_suave/borda/estrutura. Mesma validação
// estrita de hex; sem preferência salva, nada muda (fundo branco do banco).
const HEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const ehHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v.trim())

export function sanitizarCoresUsuario(raw: unknown): Partial<UiPadraoTokens['cores']> | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const out: Partial<UiPadraoTokens['cores']> = {}
  for (const k of ['fundo', 'superficie', 'icone', 'destaque', 'texto', 'texto_suave', 'borda', 'estrutura', 'estrutura_texto', 'estrutura_hover'] as const) {
    if (ehHex(src[k])) out[k] = (src[k] as string).trim()
  }
  if (Array.isArray(src.graficos)) {
    const g = src.graficos.filter(ehHex).map((c) => (c as string).trim()).slice(0, 8)
    if (g.length > 0) out.graficos = g
  }
  return Object.keys(out).length > 0 ? out : null
}

// Lê a RPC vigente (fonte única). Resiliente: RPC ausente/erro → null (o chamador segue nos defaults).
export async function buscarPadraoUi(): Promise<UiPadraoOverride | null> {
  try {
    const { data, error } = await supabase.rpc('fn_ui_padrao_vigente')
    if (error || !data) return null
    return data as UiPadraoOverride
  } catch {
    return null
  }
}
