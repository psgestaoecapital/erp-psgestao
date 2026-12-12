// Preferência de cores por usuário (CEO 28/11 · RD-106) — FONTE ÚNICA dos conjuntos, paletas e da
// aplicação ao vivo (--ps-*). Extraído da tela Aparência para o acesso rápido do topo reusar a MESMA
// lógica, sem duplicar (UP-B, CEO 07/12). Grava em erp_usuario_preferencia.cores (RLS: só do próprio
// usuário). Semáforo (verde/amarelo/vermelho) e documentos da marca NÃO mudam.
import { supabase } from '@/lib/supabase'
import { UI_PADRAO_DEFAULT } from '@/theme/ui-padrao'

export type CoresTela = {
  fundo: string
  superficie: string
  icone: string
  destaque: string
  texto?: string
  texto_suave?: string
  borda?: string
  estrutura?: string
  graficos?: string[]
  // Estilo ultra premium (CEO 12/12): ids de barra/ouro/paleta do catálogo src/theme/estilo-premium.ts
  estilo?: { barra: string; ouro: string; paleta: string }
}

export type Conjunto = { id: string; nome: string; descricao: string; cores: CoresTela }
export type Paleta = { id: string; nome: string; cores: string[] }

// Paletas de gráfico (8 séries). PS = padrão do banco; Sóbria = tons neutros; Viva = cores fortes.
export const GRAFICOS_PS = UI_PADRAO_DEFAULT.cores.graficos
export const TEXTO_PADRAO = UI_PADRAO_DEFAULT.cores.texto // #2A1E16

export const BRANCO: CoresTela = { fundo: '#FFFFFF', superficie: '#FFFFFF', icone: '#C8941A', destaque: '#C8941A' }

export const CONJUNTOS: Conjunto[] = [
  { id: 'branco', nome: 'Branco PS', descricao: 'O padrão da casa', cores: BRANCO },
  { id: 'areia', nome: 'Areia', descricao: 'Fundo quente e suave', cores: { fundo: '#FAF6EE', superficie: '#FFFFFF', icone: '#A9791A', destaque: '#C8941A' } },
  { id: 'grafite', nome: 'Grafite claro', descricao: 'Cinza frio e sóbrio', cores: { fundo: '#F3F4F6', superficie: '#FFFFFF', icone: '#55606E', destaque: '#3F5E8C' } },
  {
    id: 'escuro',
    nome: 'Escuro',
    descricao: 'Fundo escuro, menos brilho',
    cores: { fundo: '#15110D', superficie: '#211A14', icone: '#E6BE55', destaque: '#E6BE55', texto: '#F4EEE6', texto_suave: '#B9AD9D', borda: '#3A2F26', estrutura: '#E6BE55' },
  },
  // CEO 08/12: conjuntos de 4 para 10. Contraste texto×fundo conferido ≥ 4,5:1 (WCAG AA) em cada um.
  // Verde PS (menu verde) entra junto com o menu por token do UP-A (desenvolvedor_5_g), para não colidir.
  {
    id: 'azul_marinho',
    nome: 'Azul-marinho',
    descricao: 'Fundo marinho, sério',
    cores: { fundo: '#0F1B2D', superficie: '#16263D', icone: '#7FB2E8', destaque: '#4F93D6', texto: '#EAF1FA', texto_suave: '#9DB2CB', borda: '#2A3C55', estrutura: '#4F93D6' },
  },
  {
    id: 'vinho',
    nome: 'Vinho',
    descricao: 'Fundo bordô, elegante',
    cores: { fundo: '#2A0F17', superficie: '#3A1620', icone: '#E6A9B6', destaque: '#C45A72', texto: '#F6E7EB', texto_suave: '#CBA9B2', borda: '#4A2530', estrutura: '#C45A72' },
  },
  {
    id: 'oliva',
    nome: 'Oliva (Campo)',
    descricao: 'Verde oliva para o agro',
    cores: { fundo: '#F4F3E7', superficie: '#FFFFFF', icone: '#6E7F3A', destaque: '#5E7A2E', texto: '#2A2A16', texto_suave: '#6B6B52', borda: '#DCDBC4', estrutura: '#5E7A2E' },
  },
  {
    id: 'oceano',
    nome: 'Oceano',
    descricao: 'Azul-petróleo claro',
    cores: { fundo: '#EEF6F8', superficie: '#FFFFFF', icone: '#0E6E7A', destaque: '#0E7C8A', texto: '#10303A', texto_suave: '#4E6E78', borda: '#CFE4E8', estrutura: '#0E7C8A' },
  },
  {
    id: 'alto_contraste',
    nome: 'Alto contraste',
    descricao: 'Máxima legibilidade (acessibilidade)',
    cores: { fundo: '#FFFFFF', superficie: '#FFFFFF', icone: '#0A0A0A', destaque: '#0A47B8', texto: '#000000', texto_suave: '#1A1A1A', borda: '#000000', estrutura: '#0A47B8' },
  },
]

export const PALETAS: Paleta[] = [
  { id: 'ps', nome: 'PS', cores: GRAFICOS_PS },
  { id: 'sobria', nome: 'Sóbria', cores: ['#4B5563', '#6B7280', '#9CA3AF', '#8B7D6B', '#A8A29E', '#78716C', '#57534E', '#B0A89E'] },
  { id: 'viva', nome: 'Viva', cores: ['#2563EB', '#DB2777', '#16A34A', '#D97706', '#7C3AED', '#0891B2', '#DC2626', '#CA8A04'] },
  // CEO 08/12: de 3 para 7 paletas. Status (ok/atenção/problema) continuam fixos no semáforo.
  { id: 'pastel', nome: 'Pastel', cores: ['#8FB9E8', '#F2A7A7', '#A9D4A0', '#F5CE7A', '#C3A7E8', '#86CFD1', '#E8A7C8', '#C9B79C'] },
  { id: 'terra', nome: 'Terra', cores: ['#9C6B3F', '#C8941A', '#6E7F4A', '#8A5A3C', '#B9A066', '#5E7A6B', '#A8642E', '#7A6A52'] },
  { id: 'oceano', nome: 'Oceano', cores: ['#0B5563', '#1C7FA8', '#2AA3B5', '#3FB68F', '#6FC9C0', '#1D5FA5', '#4AA6D1', '#88C9B0'] },
  // Segura para daltônicos — sequência Okabe-Ito (8 cores de alta distinguibilidade, padrão de acessibilidade).
  { id: 'daltonicos', nome: 'Segura para daltônicos', cores: ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000'] },
]

export function mesmaPaleta(a: string[] | undefined, b: string[]): boolean {
  if (!a || a.length < 8) return false
  return b.every((c, i) => (a[i] ?? '').toLowerCase() === c.toLowerCase())
}

export function mesmoConjunto(a: CoresTela | null | undefined, b: CoresTela): boolean {
  if (!a) return false
  return a.fundo === b.fundo && a.superficie === b.superficie && a.icone === b.icone && a.destaque === b.destaque
}

// Chaves de cor escalar (um valor por variável CSS). 'graficos' é array e não entra aqui.
export type ChaveCor = Exclude<keyof CoresTela, 'graficos' | 'estilo'>
export const CHAVES: ChaveCor[] = ['fundo', 'superficie', 'icone', 'destaque', 'texto', 'texto_suave', 'borda', 'estrutura']
export const VAR: Record<ChaveCor, string> = {
  fundo: '--ps-fundo', superficie: '--ps-superficie', icone: '--ps-icone', destaque: '--ps-destaque',
  texto: '--ps-texto', texto_suave: '--ps-texto-suave', borda: '--ps-borda', estrutura: '--ps-estrutura',
}

// Aplica as cores AO VIVO nas variáveis --ps-* (prévia imediata). Mesma função usada pela tela Aparência
// e pelo acesso rápido do topo, para a prévia ser idêntica nos dois lugares.
export function aplicarCoresLocais(c: CoresTela | null): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const k of CHAVES) {
    const seed = k in UI_PADRAO_DEFAULT.cores ? (UI_PADRAO_DEFAULT.cores as unknown as Record<string, string>)[k] : undefined
    const v = c?.[k] ?? seed
    if (v) root.style.setProperty(VAR[k], v)
  }
  const graficos = c?.graficos && c.graficos.length > 0 ? c.graficos : GRAFICOS_PS
  graficos.slice(0, 8).forEach((cor, i) => root.style.setProperty(`--ps-grafico-${i + 1}`, cor))
}

// Lê a preferência de cores do próprio usuário (RLS). null = sem preferência → padrão da casa.
export async function carregarPreferenciaCores(): Promise<CoresTela | null> {
  try {
    const { data } = await supabase.from('erp_usuario_preferencia').select('cores').maybeSingle()
    return (data?.cores as CoresTela | null) ?? null
  } catch { return null }
}

// Salva (upsert) a preferência do próprio usuário. Retorna true no sucesso.
export async function salvarPreferenciaCores(userId: string, cores: CoresTela): Promise<boolean> {
  // Quem salva só o fundo/gráficos (tela Aparência) não apaga o estilo premium escolhido no topo (e vice-versa).
  if (!cores.estilo) {
    const atual = await carregarPreferenciaCores()
    if (atual?.estilo) cores = { ...cores, estilo: atual.estilo }
  }
  const { error } = await supabase.from('erp_usuario_preferencia')
    .upsert({ user_id: userId, cores, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
  return !error
}

// Volta ao padrão (cores = null).
export async function resetarPreferenciaCores(userId: string): Promise<boolean> {
  const { error } = await supabase.from('erp_usuario_preferencia')
    .upsert({ user_id: userId, cores: null, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
  return !error
}
