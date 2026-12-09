// Gate (Jordana · núcleo) — cada ABA do navegador mantém o seu próprio MÓDULO (área).
// Prova, estático e por simulação de 2 abas, que:
//  (1) a área ativa é POR ABA (sessionStorage), com localStorage só como memória da última escolha;
//  (2) o resolver faz a URL mandar (rota ACIMA da escolha persistida da aba);
//  (3) os consumidores não leem mais `localStorage.getItem('ps_area_sel')` direto (passam pelo helper);
//  (4) não há listener de `storage` amarrado à área ativa (o que reintroduziria a propagação entre abas).
// Empresa ativa (`ps_empresa_sel`) segue GLOBAL de propósito (ver PR) — este gate não a bloqueia.
import { readFileSync } from 'node:fs'
import {
  resolverAreaAtiva,
  lerAreaDaAba,
  lerUltimaAreaEscolhida,
  gravarAreaDaAba,
  limparAreaDaAba,
} from '../../src/lib/menu/area-ativa'

let falhas = 0
const ok = (cond: boolean, msg: string) => { if (!cond) { falhas++; console.error('✗', msg) } else console.log('✓', msg) }
const ler = (p: string) => readFileSync(p, 'utf8')

// ───────────────────────────── (1) helper por aba ─────────────────────────────
const helper = ler('src/lib/menu/area-ativa.ts')
ok(/sessionStorage/.test(helper), 'helper usa sessionStorage (isolado por aba)')
ok(/export function resolverAreaAtiva/.test(helper), 'helper exporta o resolver puro')
// a rota (areaDoPath) tem de vir ANTES da escolha persistida da aba (areaDaAba) no corpo do resolver
const corpoResolver = helper.slice(helper.indexOf('export function resolverAreaAtiva'))
ok(corpoResolver.indexOf('areaDoPath') < corpoResolver.indexOf('areaDaAba'),
   'resolver: rota (areaDoPath) acima da escolha da aba (areaDaAba) — a URL manda')

// ───────────────────── (2) simulação de DUAS ABAS (API real do helper) ─────────────────────
// Fake de Storage simples (por aba o sessionStorage é próprio; o localStorage é compartilhado).
class FakeStorage {
  private m = new Map<string, string>()
  getItem(k: string) { return this.m.has(k) ? this.m.get(k)! : null }
  setItem(k: string, v: string) { this.m.set(k, String(v)) }
  removeItem(k: string) { this.m.delete(k) }
}
const localCompartilhado = new FakeStorage() // localStorage é 1 só entre abas (memória da última escolha)
const sessionAbaA = new FakeStorage()
const sessionAbaB = new FakeStorage()
const g = globalThis as unknown as { window?: unknown }

function entrarNaAba(session: FakeStorage) {
  g.window = { sessionStorage: session, localStorage: localCompartilhado }
}

// Aba A escolhe Oficina
entrarNaAba(sessionAbaA)
gravarAreaDaAba('oficina')
ok(lerAreaDaAba() === 'oficina', 'aba A: área da aba = oficina (sessionStorage)')
ok(lerUltimaAreaEscolhida() === 'oficina', 'aba A: última escolha espelhada no localStorage')

// Aba B (outra aba): sessionStorage próprio e VAZIO — não herda a troca da aba A
entrarNaAba(sessionAbaB)
ok(lerAreaDaAba() === null, 'aba B: a troca da aba A NÃO vazou para a aba B (sessionStorage isolado)')
ok(lerUltimaAreaEscolhida() === 'oficina', 'aba B: enxerga só a MEMÓRIA da última escolha (localStorage), não a aba ao vivo')
// Aba B escolhe GE; a aba A continua em Oficina
gravarAreaDaAba('gestao_empresarial')
ok(lerAreaDaAba() === 'gestao_empresarial', 'aba B: área da aba = GE')
entrarNaAba(sessionAbaA)
ok(lerAreaDaAba() === 'oficina', 'aba A: continua em Oficina mesmo depois de a aba B trocar para GE')

// resolver: a URL manda, e a escolha persistida só preenche quando a rota não indica área
ok(resolverAreaAtiva({ queryArea: 'pm', areaDoPath: 'oficina', areaDaAba: 'gestao_empresarial', fallback: 'gestao_empresarial' }) === 'pm',
   'resolver: ?area= manda acima de tudo')
ok(resolverAreaAtiva({ areaDoPath: 'oficina', areaDaAba: 'gestao_empresarial', ultimaEscolha: 'gestao_empresarial', fallback: 'gestao_empresarial' }) === 'oficina',
   'resolver: aba nova numa tela de módulo abre NAQUELE módulo (rota acima da memória)')
ok(resolverAreaAtiva({ areaDaAba: null, areaDoPath: null, ultimaEscolha: 'oficina', fallback: 'gestao_empresarial' }) === 'oficina',
   'resolver: aba nova em rota sem área usa a última escolha salva')
ok(resolverAreaAtiva({ fallback: 'gestao_empresarial' }) === 'gestao_empresarial', 'resolver: fallback quando não há nada')

limparAreaDaAba()
g.window = undefined

// ───────────────── (3) consumidores passam pelo helper (sem localStorage.getItem da área) ─────────────────
const AREA_RE = /localStorage\s*\.\s*getItem\(\s*['"]ps_area_sel['"]\s*\)/
const consumidores = [
  'src/components/layout/AreaSwitcher.tsx',
  'src/lib/menu/useSidebarModulos.ts',
  'src/components/layout/RouteAccessGuard.tsx',
  'src/components/manual/ManualLeitura.tsx',
]
for (const f of consumidores) {
  const src = ler(f)
  ok(!AREA_RE.test(src), `${f}: não lê localStorage.getItem('ps_area_sel') direto (usa o helper por aba)`)
  ok(/area-ativa/.test(src), `${f}: importa o helper area-ativa`)
}
// o poll do sidebar lê a aba, não o localStorage global
const sidebar = ler('src/lib/menu/useSidebarModulos.ts')
ok(/lerAreaDaAba\(\)/.test(sidebar), 'useSidebarModulos: o poll de 800ms lê a área DA ABA (sessionStorage)')

// ───────────────── (4) nenhum listener de `storage` amarrado à área ativa ─────────────────
// (listener de `storage` para EMPRESA é permitido — empresa segue global.)
for (const f of [...consumidores, 'src/components/layout/SidebarHeader.tsx',
  'src/app/dashboard/classico/page.tsx', 'src/app/dashboard/oficina/comparativo/page.tsx']) {
  const src = ler(f)
  const temStorage = /addEventListener\(\s*['"]storage['"]/.test(src)
  if (temStorage) ok(!/ps_area_sel/.test(src), `${f}: listener de 'storage' não referencia a área ativa (sem propagação entre abas)`)
}

if (falhas) { console.error(`\ncheck-contexto-por-aba: ${falhas} falha(s)`); process.exit(1) }
console.log('check-contexto-por-aba OK')
