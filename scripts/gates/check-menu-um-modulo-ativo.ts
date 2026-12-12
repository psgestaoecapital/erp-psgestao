// Gate (CEO 12/12/2026) — só UM módulo do menu lateral fica marcado em ouro: o de casamento mais específico com a rota.
// Antes, a página inicial da área (/dashboard/pm, /dashboard/gestao-empresarial) casava como prefixo de todas as rotas
// da área e ficava marcada junto com o módulo certo (ex.: "Início" + "Financeiro" em Permutas). E nada < 11 px na barra.
import { readFileSync } from 'node:fs'
import { moduloAtivoId, itemAtivoId } from '../../src/lib/menu/modulo-ativo'
import type { SidebarModuleNode } from '../../src/lib/menu/sidebar-config'

let falhas = 0
const ok = (c: boolean, m: string) => { if (!c) { falhas++; console.error('✗', m) } else console.log('✓', m) }

const m = (o: Partial<SidebarModuleNode> & { id: string }) => o as unknown as SidebarModuleNode
const pm = [
  m({ id: 'bi', label: 'Inteligência BI', href: '/dashboard/pm' }),
  m({ id: 'resultado', label: 'Resultado', items: [{ id: 'margem', label: 'Margem por job', href: '/dashboard/pm/margem-job' }] as never }),
]
ok(moduloAtivoId(pm, '/dashboard/pm/margem-job', null) === 'resultado', 'P&M: em Margem por job só "Resultado" fica marcado (não o BI da página inicial)')
ok(moduloAtivoId(pm, '/dashboard/pm', null) === 'bi', 'P&M: na página inicial, o BI fica marcado')
const ge = [
  m({ id: 'inicio', label: 'Início', href: '/dashboard/gestao-empresarial' }),
  m({ id: 'fin', label: 'Financeiro', items: [
    { id: 'permutas', label: 'Permutas', href: '/dashboard/gestao-empresarial/permutas' },
    { id: 'receber', label: 'Receber', href: '/dashboard/financeiro/receber' },
  ] as never }),
]
ok(moduloAtivoId(ge, '/dashboard/gestao-empresarial/permutas', null) === 'fin', 'GE: em Permutas só "Financeiro" fica marcado (não o Início)')
ok(itemAtivoId(ge[1], '/dashboard/gestao-empresarial/permutas', null) === 'permutas', 'GE: o subitem marcado é Permutas')
ok(moduloAtivoId(ge, '/dashboard/outra-area', null) === null, 'rota de fora do menu: nenhum módulo marcado')
const tab = [m({ id: 'x', label: 'Estoque', items: [
  { id: 'prod', label: 'Produtos', href: '/dashboard/commerce/estoque' },
  { id: 'mov', label: 'Movimentações', href: '/dashboard/commerce/estoque?tab=movimentacoes' },
] as never })]
ok(itemAtivoId(tab[0], '/dashboard/commerce/estoque', 'movimentacoes') === 'mov', 'subitem com ?tab= que bate vence o sem tab')

const sb = readFileSync('src/components/layout/Sidebar.tsx', 'utf8')
ok(/moduloAtivoId\(modulos, pathname, currentTab\)/.test(sb) && /ativoId=\{ativoId\}/.test(sb), 'barra do computador usa o módulo ativo único')
const md = readFileSync('src/components/layout/MobileDrawer.tsx', 'utf8')
ok((md.match(/ativoId=\{moduloAtivoId\(modulos, pathname, currentTab\)\}/g) ?? []).length === 2, 'gaveta do celular usa o módulo ativo único')
for (const f of ['Sidebar', 'SidebarModule', 'SidebarSubItem', 'SidebarHeader', 'SidebarFooter', 'MobileDrawer']) {
  const s = readFileSync(`src/components/layout/${f}.tsx`, 'utf8')
  ok(!/text-\[(9|10|10\.5)px\]/.test(s), `${f}: nenhum texto abaixo de 11 px (regra C do protocolo)`)
}

if (falhas) { console.error(`check-menu-um-modulo-ativo: ${falhas} falha(s)`); process.exit(1) }
console.log('check-menu-um-modulo-ativo: OK')
