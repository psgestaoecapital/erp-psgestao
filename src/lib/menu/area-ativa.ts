'use client'

// Módulo ("área") ativo POR ABA (Jordana · uma aba por módulo ao mesmo tempo).
//
// PROBLEMA (RD-38): a área ativa vivia só em localStorage ('ps_area_sel'), que é
// COMPARTILHADO entre abas. O useSidebarModulos relia essa chave a cada 800 ms; quando
// uma aba trocava de módulo, a outra seguia junto no ciclo seguinte. Não havia coluna no
// banco (erp_usuario_preferencia só guarda tema/modo/cores) — a escolha é do navegador.
//
// SOLUÇÃO: a área ativa passa a morar em sessionStorage, que é ISOLADO por aba. O
// localStorage continua guardando a ÚLTIMA escolha, usada só para SEMEAR uma aba NOVA
// aberta numa rota sem área definida — nunca para sincronizar abas já abertas (elas leem
// o próprio sessionStorage). Assim trocar de módulo numa aba não mexe na outra, e a URL
// manda (abrir/F5/nova aba numa tela de um módulo abre naquele módulo).
//
// A sincronização que DEVE ser global (login/logout e a sessão de auth) continua pelo
// Supabase (onAuthStateChange no AuthProvider) — não passa por aqui.
//
// Empresa ativa ('ps_empresa_sel') segue GLOBAL por ora (ver PR): é lida direto do
// localStorage por dezenas de telas e é a fronteira de RLS; torná-la por aba com segurança
// é um passo à parte. Como a empresa é única/global, toda chamada ao banco continua
// enviando a mesma empresa — sem risco de misturar dados entre empresas.

const AREA_KEY = 'ps_area_sel'

// Área ativa DESTA aba (sessionStorage · isolado por aba).
export function lerAreaDaAba(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.sessionStorage.getItem(AREA_KEY)
  } catch {
    return null
  }
}

// Última área escolhida (localStorage · memória entre sessões). Serve só para semear uma
// aba NOVA quando a rota não indica área. Nunca é lida por abas já abertas no dia a dia.
export function lerUltimaAreaEscolhida(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(AREA_KEY)
  } catch {
    return null
  }
}

// Grava a área DESTA aba e espelha como "última escolha" (memória p/ abas futuras).
// O espelho em localStorage NÃO sincroniza abas já abertas: elas só leem sessionStorage.
export function gravarAreaDaAba(slug: string): void {
  if (typeof window === 'undefined' || !slug) return
  try {
    window.sessionStorage.setItem(AREA_KEY, slug)
  } catch {
    /* noop */
  }
  try {
    window.localStorage.setItem(AREA_KEY, slug)
  } catch {
    /* noop */
  }
}

// Limpa a área desta aba (e a memória) — ex.: slug órfão (usuário não tem mais a área).
export function limparAreaDaAba(): void {
  if (typeof window === 'undefined') return
  try {
    window.sessionStorage.removeItem(AREA_KEY)
  } catch {
    /* noop */
  }
  try {
    window.localStorage.removeItem(AREA_KEY)
  } catch {
    /* noop */
  }
}

export interface FontesAreaAtiva {
  queryArea?: string | null // ?area= na URL (escolha explícita do clique no switcher)
  areaDoPath?: string | null // área que a ROTA atual indica (a URL manda)
  areaDaAba?: string | null // escolha persistida DESTA aba (sessionStorage)
  ultimaEscolha?: string | null // última escolha salva (localStorage · memória p/ aba nova)
  fallback?: string | null // padrão final (ex.: gestao_empresarial)
}

// Resolver PURO (sem window · testável): a URL manda.
// Ordem: ?area= > rota > escolha desta aba > última escolha salva > fallback.
// Path ACIMA de persisted garante que abrir/atualizar/abrir-em-nova-aba uma tela de um
// módulo abra naquele módulo, sem depender do que outra aba escolheu.
export function resolverAreaAtiva(fontes: FontesAreaAtiva): string | null {
  return (
    fontes.queryArea ||
    fontes.areaDoPath ||
    fontes.areaDaAba ||
    fontes.ultimaEscolha ||
    fontes.fallback ||
    null
  )
}
