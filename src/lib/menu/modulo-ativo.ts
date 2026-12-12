// Regra de "qual módulo/subitem do menu lateral está ativo" (pura, sem React/Supabase — testável no gate).
import type { SidebarModuleNode } from '@/lib/menu/sidebar-config'

export function itemMatches(pathname: string, currentTab: string | null, href: string, matchPaths?: string[], exact?: boolean): boolean {
  // Extrai pathname + tab do href configurado
  const [hrefPath, hrefQs = ''] = href.split('?')
  let hrefTab: string | null = null
  try { hrefTab = new URLSearchParams(hrefQs).get('tab') } catch { /* noop */ }

  // exact (landing id===area): só a rota-raiz casa — não os descendentes. Sem isto,
  // '/dashboard/wealth' casaria '/dashboard/wealth/suitability' etc. e sequestraria o
  // realce/auto-expand pra a seção do landing (a 1), afundando as demais seções.
  const pathHit = exact
    ? (matchPaths?.some((p) => pathname === p) ?? false)
    : (matchPaths?.some((p) => pathname === p || pathname.startsWith(p + '/')) ?? false)
  const hrefPathHit = exact ? pathname === hrefPath : (pathname === hrefPath || pathname.startsWith(hrefPath + '/'))

  if (!pathHit && !hrefPathHit) return false
  // Se href especifica tab, exige que a tab atual da URL bata.
  if (hrefTab) return currentTab === hrefTab
  // Caso href sem tab, qualquer tab (ou sem) ainda casa pelo pathname.
  // Pra evitar sub-itens "sem tab" pegarem fogo quando ha sub-itens com tab,
  // so mata se tem outro sub-item com tab vazio (proximo SOC).
  return true
}

// Quanto um href "casa" com a rota atual: 0 = não casa; senão, o tamanho do caminho que casou (o mais específico vence).
// CEO 12/12/2026: com o item ativo marcado em ouro, apareciam DOIS módulos marcados (ex.: "Início" /dashboard/gestao-empresarial
// e "Financeiro" › Permutas; "Inteligência BI" /dashboard/pm e "Resultado" › Margem por job) porque o href da página inicial da
// área é prefixo de todas as rotas dela. Agora só o módulo com o casamento MAIS ESPECÍFICO fica marcado.
export function pontuacao(pathname: string, currentTab: string | null, href: string | undefined, matchPaths?: string[], exact?: boolean): number {
  if (!href || !itemMatches(pathname, currentTab, href, matchPaths, exact)) return 0
  const hrefPath = href.split('?')[0]
  const candidatos = [hrefPath, ...(matchPaths ?? [])].filter((p) => (exact ? pathname === p : pathname === p || pathname.startsWith(p + '/')))
  const base = Math.max(0, ...candidatos.map((p) => p.length))
  return base + (href.includes('?tab=') ? 1 : 0) // tab que bate desempata a favor do item com tab
}

export function itemAtivoId(modulo: SidebarModuleNode, pathname: string, currentTab: string | null): string | null {
  let melhor: string | null = null, nota = 0
  for (const it of modulo.items ?? []) {
    const n = pontuacao(pathname, currentTab, it.href, it.matchPaths, it.exact)
    if (n > nota) { nota = n; melhor = it.id }
  }
  return melhor
}

export function moduloAtivoId(modulos: SidebarModuleNode[], pathname: string, currentTab: string | null): string | null {
  let melhor: string | null = null, nota = 0
  for (const m of modulos) {
    const proprio = pontuacao(pathname, currentTab, m.href, m.matchPaths, m.exact)
    const filhos = Math.max(0, ...(m.items ?? []).map((it) => pontuacao(pathname, currentTab, it.href, it.matchPaths, it.exact)))
    const n = Math.max(proprio, filhos)
    if (n > nota) { nota = n; melhor = m.id }
  }
  return melhor
}
