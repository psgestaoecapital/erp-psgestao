// PP3 (CEO 29/11) — mede o PADRÃO DE TELA (RD-106) no NAVEGADOR em cada rota de /dashboard/pm/* e /dashboard/producao
// na DEMO P&M e grava a nota em erp_auditor_matriz_resultados (RPC fn_pp3_padrao_registrar), para o gráfico
// "Qualidade por vertical" atualizar. Mede 6 critérios: (a) toda fonte com família genérica; (b) fundo = --ps-fundo,
// uma superfície só; (c) largura pelo token, sem max-w interno; (d) ≤ 5 tamanhos de fonte; (e) zero emoji como ícone;
// (f) zero cor cravada inline. Regras puras em src/lib/dev/padraoTela.ts (testadas pelo gate check-pp3-padrao-tela).
//
// AVISO, NÃO BLOQUEIO (CEO 29/11): o spec SEMPRE passa enquanto conseguir medir e registrar — não reprova por nota baixa.
// Vira bloqueio quando a P&M toda passar (o Eng. Chefe troca a asserção). Depende da RPC fn_pp3_padrao_registrar
// (migration 20261201200045) e do módulo puro → @pos-migration. A gravação é só na matriz de operação (sem dado de
// cliente, sem custo de IA); a leitura das rotas sai de system_screens (sempre atual).
// Usa o `test` base (não o de fixtures): a guarda auto REPROVA se uma tela tentar ação real, e este spec é AVISO —
// nunca deve bloquear a fila. Mesmo assim, por segurança da DEMO, abortamos silenciosamente qualquer chamada a
// provedor externo (sem falhar): só navegamos e medimos, nunca agimos.
import { test } from '@playwright/test'
import { aguardarConteudo } from '../../support/fixtures'
import { dbSelect, registrarJornada, rpc } from '../../support/api'
import { avaliarTela, type MedidaTela } from '../../../src/lib/dev/padraoTela'

const BLOQUEIO_EXTERNO = /(focusnfe\.com|sefaz\.|api\.resend\.com|graph\.facebook\.com|api\.twilio\.com|z-api\.io)|\/api\/(fiscal\/nfe|fiscal\/nfse|boleto|cnab|remessa|whatsapp|email)(\/|$|\?)/i

const DEMO_PM = 'b0700000-0000-4000-a000-000000000002'
const AREA = 'pm'
const MAX_ROTAS = 40 // teto de segurança: a P&M tem dezenas de telas; evita run eterno

type Screen = { rota: string; screen_id: string | null; titulo: string | null }

/** Coletor que roda NO NAVEGADOR: devolve os dados crus do padrão de tela da página atual. Autossuficiente. */
function coletarMedida(): Omit<MedidaTela, 'rota'> {
  const dentro = (document.querySelector('.ps-pagina') as HTMLElement | null)
    || (document.querySelector('main') as HTMLElement | null)
    || document.body
  const TETO = 2500
  const nos = Array.from(dentro.querySelectorAll('*')).slice(0, TETO) as HTMLElement[]

  // --ps-fundo resolvido para rgb (via elemento de prova).
  let fundoEsperado: string | null = null
  try {
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'var(--ps-fundo)'
    document.documentElement.appendChild(probe)
    const c = getComputedStyle(probe).backgroundColor
    document.documentElement.removeChild(probe)
    fundoEsperado = c && c !== 'rgba(0, 0, 0, 0)' ? c : null
  } catch { /* noop */ }

  // Fundos das superfícies: o casco + seus ancestrais até o body (pega tela em tema escuro/alt).
  const fundos = new Set<string>()
  let sup: HTMLElement | null = dentro
  let saltos = 0
  while (sup && saltos < 8) {
    const bg = getComputedStyle(sup).backgroundColor
    if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') fundos.add(bg)
    sup = sup.parentElement
    saltos++
  }

  const familias = new Set<string>()
  const tamanhos = new Set<number>()
  const emojis = new Set<string>()
  const hexInline: string[] = []
  const reEmoji = /\p{Extended_Pictographic}/gu
  const reHex = /#[0-9a-fA-F]{3,8}\b/
  const reRgb = /\brgba?\(\s*\d/

  for (const el of nos) {
    // texto direto (não dos filhos) → fonte/tamanho realmente usados num rótulo
    const textoDireto = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => (n.textContent || '').trim())
      .join('')
    if (textoDireto) {
      const cs = getComputedStyle(el)
      if (cs.fontFamily) familias.add(cs.fontFamily)
      const fs = Math.round(parseFloat(cs.fontSize))
      if (Number.isFinite(fs) && fs > 0) tamanhos.add(fs)
      const m = textoDireto.match(reEmoji)
      if (m) for (const e of m) emojis.add(e)
    }
    // cor cravada inline: style sem o que está DENTRO de var(...) (o token --ps-* com fallback hex é permitido)
    const style = el.getAttribute('style')
    if (style) {
      const semVar = style.replace(/var\([^)]*\)/g, '')
      if (reHex.test(semVar) || reRgb.test(semVar)) hexInline.push(semVar.slice(0, 80))
    }
  }

  // max-width interno cravado: elemento DENTRO do casco (não o próprio) com style max-width ou classe max-w-[…]
  let maxWidthsInternos = 0
  for (const el of nos) {
    if (el === dentro) continue
    const style = el.getAttribute('style') || ''
    const cls = el.getAttribute('class') || ''
    if (/max-width\s*:/.test(style) || /\bmax-w-\[/.test(cls)) maxWidthsInternos++
  }

  return {
    familias: Array.from(familias),
    tamanhos: Array.from(tamanhos).sort((a, b) => a - b),
    fundos: Array.from(fundos),
    fundoEsperado,
    maxWidthsInternos,
    emojis: Array.from(emojis),
    hexInline,
  }
}

test.describe('PP3 — padrão de tela da P&M medido no navegador (aviso)', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-pp3-padrao-tela-pm', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('mede /dashboard/pm/* e /dashboard/producao e grava a nota', { tag: '@pos-migration' }, async ({ page }) => {
    test.setTimeout(8 * 60_000)
    const anota = (desc: string) => test.info().annotations.push({ type: 'pp3', description: desc })

    // Segurança da DEMO: aborta chamada a provedor externo SEM reprovar (só navegamos/medimos).
    await page.route('**/*', (route) => (BLOQUEIO_EXTERNO.test(route.request().url()) ? route.abort() : route.continue()))

    // Rotas da vertical, sempre atuais, de system_screens (pm/* e producao).
    const telas = await dbSelect<Screen>('system_screens', 'select=rota,screen_id,titulo&order=rota.asc').catch(() => [] as Screen[])
    const rotas = telas
      .filter((s) => typeof s.rota === 'string'
        && (s.rota.startsWith('/dashboard/pm/') || s.rota === '/dashboard/producao' || s.rota.startsWith('/dashboard/producao/')))
      .filter((s) => !/[:[\]*]/.test(s.rota)) // pula rota com parâmetro dinâmico
      .slice(0, MAX_ROTAS)
    if (rotas.length === 0) { anota('AVISO: nenhuma rota de P&M em system_screens — nada a medir'); return }

    // Seleciona a DEMO P&M para todas as navegações desta página.
    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO_PM)

    const resultados: Array<Record<string, unknown>> = []
    for (const s of rotas) {
      const t0 = Date.now()
      try {
        await page.goto(s.rota, { waitUntil: 'domcontentloaded' })
        await aguardarConteudo(page).catch(() => {})
        const crua = await page.evaluate(coletarMedida)
        const aval = avaliarTela({ rota: s.rota, ...crua })
        resultados.push({
          rota_base: s.rota,
          rota_completa: `${s.rota}?company_id=${DEMO_PM}`,
          modulo_id: s.screen_id || s.rota,
          modulo_nome: s.titulo || null,
          screen_id: s.screen_id,
          score_pct: aval.score_pct,
          bugs: aval.bugs,
          tempo_segundos: Math.round((Date.now() - t0) / 1000),
        })
        anota(`${s.rota} → ${aval.score_pct}${aval.bugs.length ? ` · ${aval.bugs.join(' | ')}` : ''}`)
      } catch (e) {
        // uma rota que não abre não derruba o run (aviso): registra 0 com o motivo.
        resultados.push({
          rota_base: s.rota,
          rota_completa: `${s.rota}?company_id=${DEMO_PM}`,
          modulo_id: s.screen_id || s.rota,
          screen_id: s.screen_id,
          score_pct: 0,
          bugs: [`[rota] não abriu: ${(e as Error).message.slice(0, 120)}`],
          tempo_segundos: Math.round((Date.now() - t0) / 1000),
        })
      }
    }

    anota(`mediu ${resultados.length} rota(s)`)

    // Grava a nota (aviso: um erro da RPC — ex.: migration ainda não aplicada — não reprova o run).
    try {
      const res = await rpc<Array<{ run_id: number; total: number; media: number }>>('fn_pp3_padrao_registrar', {
        p_area_id: AREA,
        p_company_id: DEMO_PM,
        p_resultados: resultados,
        p_observacao: 'PP3 padrão de tela P&M (medido no navegador)',
      })
      const r = Array.isArray(res) ? res[0] : (res as unknown as { run_id: number; total: number; media: number })
      anota(`gravado run ${r?.run_id} · ${r?.total} rotas · nota média ${r?.media}`)
    } catch (e) {
      anota(`AVISO: não gravou a nota (segue verde): ${(e as Error).message.slice(0, 160)}`)
    }
  })
})
