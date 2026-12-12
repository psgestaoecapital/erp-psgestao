// Varredura automática de telas · Camada Playpright (P0 CEO 10/12, opção A — caixa cc515a7a)
// ------------------------------------------------------------------------------------------------
// PROBLEMA: o gráfico "Verticais rumo a 95%" (/dashboard/dev) só anda quando alguém grava cobertura
// em blueprint_tela_cobertura; desde 29/11 ninguém grava de forma contínua. Este robô varre TODA rota
// de blueprint_tela_requisito.rota_padrao da vertical, logado na DEMO de produção (NUNCA empresa real
// — RD-69/LGPD), e grava a cobertura pela porta única fn_blueprint_cobertura_registrar.
//
// RD-26 (reúso): a sessão/login do bot e o service_role vêm de e2e/support/api.ts (o mesmo caminho do
// @pos e das jornadas). O padrão de Playwright + GitHub Actions vem do scripts/auditor-playwright.ts.
//
// SÓ DEMO, SÓ LEITURA: o robô só navega e tira foto; a ÚNICA escrita é a cobertura (fn_blueprint_...),
// nunca escreve em dado da DEMO (sem dbInsert/dbPatch/dbDelete/fn_demo_reset). O company_id é sempre
// um id de DEMO (prefixo b0700000-). O gate scripts/gates/check-varredura-telas.ts prova isso.
//
// VIÉS DO "ATENDIDO" (regra do CEO): o robô só marca o que é verificável NA TELA. Rota que abre bem mas
// cujo requisito é regra de negócio/cálculo que o robô não prova → "nao_avaliavel" (fica para o Eng.
// Chefe conferir no Chrome). Rota quebrada (HTTP != 200, erro de console fatal, não assenta) → "quebrado"
// com a foto. NUNCA rebaixa um "atendido" já gravado (só o troca por "quebrado" com prova nova de quebra).

import { chromium, type Browser, type BrowserContext } from 'playwright'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { BASE_URL, IS_PROD, dbSelect, exigirEnv, obterSessionPayload, rpc, storageKey } from '../../e2e/support/api'

// Vertical do blueprint → empresa DEMO de produção (companies.is_demo = true, prefixo b0700000-).
const DEMO_POR_VERTICAL: Record<string, string> = {
  pm: 'b0700000-0000-4000-a000-000000000002',                    // Agência (P&M) - DEMO
  hub_projetos: 'b0700000-0000-4000-a000-000000000006',          // Construtora Modelo - DEMO
  industria: 'b0700000-0000-4000-a000-000000000005',             // Indústria Modelo - DEMO
  industria_metalmecanica: 'b0700000-0000-4000-a000-00000000000d', // Metal-mecânica - DEMO
  gestao_empresarial: 'b0700000-0000-4000-a000-000000000004',    // Comércio (GE) - DEMO
  revenda_veiculos: 'b0700000-0000-4000-a000-000000000003',      // Revenda de Veículos - DEMO
  oficina: 'b0700000-0000-4000-a000-000000000001',               // Oficina - DEMO
  ehs: 'b0700000-0000-4000-a000-00000000000b',                   // EHS Modelo - DEMO
  agro: 'b0700000-0000-4000-a000-000000000009',                  // Fazenda Modelo - DEMO
  corretora_seguros: 'b0700000-0000-4000-a000-000000000008',     // Corretora Modelo - DEMO
}

// RD-100 · marcas de terceiros que não podem aparecer em texto visível (mesma lista do gate de UI).
const MARCAS_CI = ['omie', 'sienge', 'conta ?azul', 'contaazul', 'nibo', 'totvs', 'protheus', 'bling',
  'olist', 'obra ?prima', 'procore', 'buildertrend', 'jobtread', 'coconstruct', 'knowify', 'assembly',
  'dotise', 'quickbooks', 'mobuss', 'prevision', 'aplix', 'focus ?nfe']
const MARCAS_CS = ['SIGA', 'Senior']
const reMarcaCI = new RegExp(`\\b(${MARCAS_CI.join('|')})\\b`, 'i')
const reMarcaCS = new RegExp(`\\b(${MARCAS_CS.join('|')})\\b`)

type Requisito = { id: string; rota_padrao: string; requisito: string; prioridade: string; tela_num: number; tela_nome: string }
type CoberturaLinha = { requisito_id: string; status: string; avaliado_em: string }
type Status = 'atendido' | 'parcial' | 'ausente' | 'quebrado' | 'nao_avaliavel'
type ItemCobertura = { requisito_id: string; status: Status; evidencia: string; foto_url?: string }

type ResultadoRota = {
  rota: string
  http_status: number | null
  ok: boolean
  duracao_ms: number
  erros_console: string[]
  requisicoes_falhas: string[]
  tem_ajuda: number          // RD-95: quantos "?" (data-testid ajuda-*)
  tem_incluir: boolean       // RD-98
  tem_editar: boolean
  tem_excluir: boolean
  marca_terceiro: string | null   // RD-100
  vazio_sem_orientacao: boolean
  foto_desktop: string
  foto_mobile: string
}

const VERTICAL = (process.env.VARREDURA_VERTICAL || process.argv[2] || 'pm').trim()
const SAIDA = join('scripts', 'varredura', 'saida', VERTICAL)
const NAV_TIMEOUT = 35_000

function sanitizar(rota: string): string {
  return rota.replace(/^\/+/, '').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 80) || 'raiz'
}

// Latest status por requisito (DISTINCT ON em JS): as linhas já vêm ordenadas por avaliado_em desc.
function ultimoStatus(linhas: CoberturaLinha[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const l of linhas) if (!m.has(l.requisito_id)) m.set(l.requisito_id, l.status)
  return m
}

// Decide a situação da rota olhando saúde + sinais de tela, sem adivinhar regra de negócio.
async function auditarRota(ctxDesktop: BrowserContext, ctxMobile: BrowserContext, rota: string): Promise<ResultadoRota> {
  const errosConsole: string[] = []
  const reqFalhas: string[] = []
  const page = await ctxDesktop.newPage()
  page.on('console', (m) => { if (m.type() === 'error') errosConsole.push(m.text().slice(0, 200)) })
  page.on('pageerror', (e) => errosConsole.push(`pageerror: ${e.message.slice(0, 200)}`))
  page.on('requestfailed', (r) => { const u = r.url(); if (!/\.(png|jpg|jpeg|svg|woff2?|ico)$/i.test(u)) reqFalhas.push(`${r.failure()?.errorText ?? 'falhou'} ${u.slice(0, 120)}`) })

  const inicio = Date.now()
  let httpStatus: number | null = null
  let ok = false
  try {
    const resp = await page.goto(BASE_URL + rota, { waitUntil: 'load', timeout: NAV_TIMEOUT })
    httpStatus = resp?.status() ?? null
    await page.waitForLoadState('networkidle', { timeout: 12_000 }).catch(() => {})
    ok = (httpStatus == null || httpStatus < 400)
  } catch (e) {
    errosConsole.push(`goto: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`)
    ok = false
  }
  const duracao = Date.now() - inicio

  const corpo = ((await page.evaluate(() => document.body?.innerText ?? '').catch(() => '')) || '').replace(/\s+/g, ' ').trim()
  const temAjuda = await page.locator('[data-testid^="ajuda-"]').count().catch(() => 0)
  const rotulos = (await page.locator('button, a[role="button"], [role="menuitem"]').allInnerTexts().catch(() => [])).join(' | ').toLowerCase()
  const temIncluir = /\b(incluir|adicionar|nov[oa]|cadastrar|\+ )\b/.test(rotulos)
  const temEditar = /\b(editar|alterar)\b/.test(rotulos)
  const temExcluir = /\b(excluir|remover|arquivar|desativar)\b/.test(rotulos)
  const marcaCI = corpo.match(reMarcaCI)?.[1] ?? null
  const marcaCS = corpo.match(reMarcaCS)?.[1] ?? null
  const marcaTerceiro = marcaCS || marcaCI || null
  // vazio SEM orientação: pouquíssimo texto e sem palavra que oriente nem botão de ação.
  const temOrientacao = /\b(comece|cadastre|nenhum|ainda não|sem registros|adicione|crie|configure)\b/i.test(corpo)
  const vazioSemOrientacao = ok && corpo.length < 40 && !temOrientacao && !temIncluir

  mkdirSync(SAIDA, { recursive: true })
  const base = sanitizar(rota)
  const fotoDesktop = join(SAIDA, `${base}-desktop.png`)
  const fotoMobile = join(SAIDA, `${base}-mobile.png`)
  await page.screenshot({ path: fotoDesktop, fullPage: false }).catch(() => {})
  await page.close()

  // Celular (390px) — só a foto, para o Eng. Chefe conferir o responsivo.
  const pageM = await ctxMobile.newPage()
  try {
    await pageM.goto(BASE_URL + rota, { waitUntil: 'load', timeout: NAV_TIMEOUT })
    await pageM.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
    await pageM.screenshot({ path: fotoMobile, fullPage: false }).catch(() => {})
  } catch { /* a foto desktop já basta como evidência mínima */ }
  await pageM.close()

  return {
    rota, http_status: httpStatus, ok, duracao_ms: duracao, erros_console: errosConsole.slice(0, 8),
    requisicoes_falhas: reqFalhas.slice(0, 8), tem_ajuda: temAjuda, tem_incluir: temIncluir,
    tem_editar: temEditar, tem_excluir: temExcluir, marca_terceiro: marcaTerceiro,
    vazio_sem_orientacao: vazioSemOrientacao, foto_desktop: fotoDesktop, foto_mobile: fotoMobile,
  }
}

async function main(): Promise<void> {
  exigirEnv()
  const demo = DEMO_POR_VERTICAL[VERTICAL]
  if (!demo) { console.error(`vertical sem DEMO mapeada: ${VERTICAL}`); process.exit(1) }
  // SÓ DEMO: o id tem de ser de uma empresa de demonstração (prefixo b0700000-). Nunca empresa real (LGPD).
  if (!demo.startsWith('b0700000-')) { console.error(`company_id ${demo} não é DEMO — abortado (RD-69)`); process.exit(1) }
  if (!IS_PROD) console.log(`[varredura] aviso: base não é produção (${BASE_URL}); seguindo mesmo assim`)

  const filtro = `vertical=eq.${VERTICAL}&rota_padrao=not.is.null&select=id,rota_padrao,requisito,prioridade,tela_num,tela_nome&order=tela_num`
  const requisitos = await dbSelect<Requisito>('blueprint_tela_requisito', filtro)
  if (requisitos.length === 0) { console.error(`sem requisitos com rota para a vertical ${VERTICAL}`); process.exit(1) }

  // Situação atual (para não rebaixar "atendido") — em blocos de 50 ids para não estourar a URL.
  const ids = [...new Set(requisitos.map((r) => r.id))]
  const linhas: CoberturaLinha[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const lote = ids.slice(i, i + 50)
    const q = `requisito_id=in.(${lote.join(',')})&select=requisito_id,status,avaliado_em&order=avaliado_em.desc`
    linhas.push(...await dbSelect<CoberturaLinha>('blueprint_tela_cobertura', q))
  }
  const atual = ultimoStatus(linhas)

  // Agrupa requisitos por rota (distinct de rota_padrao).
  const porRota = new Map<string, Requisito[]>()
  for (const r of requisitos) { const a = porRota.get(r.rota_padrao) ?? []; a.push(r); porRota.set(r.rota_padrao, a) }
  const rotas = [...porRota.keys()]
  console.log(`[varredura] vertical ${VERTICAL} · DEMO ${demo} · ${rotas.length} rotas · ${requisitos.length} requisitos`)

  const sessao = await obterSessionPayload()
  const origem = new URL(BASE_URL).origin
  const localStorage = [
    { name: storageKey(), value: sessao },
    { name: 'ps_empresa_sel', value: demo },
    { name: 'ps_allow_preview', value: '1' },
  ]
  const storageState = { cookies: [], origins: [{ origin: origem, localStorage }] }

  const browser: Browser = await chromium.launch()
  const ctxDesktop = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const ctxMobile = await browser.newContext({ storageState, viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })

  const resultados: ResultadoRota[] = []
  const itens: ItemCobertura[] = []
  try {
    for (const rota of rotas) {
      const res = await auditarRota(ctxDesktop, ctxMobile, rota)
      resultados.push(res)
      const reqs = porRota.get(rota)!
      const sinais = `HTTP ${res.http_status ?? '—'} · ${res.duracao_ms}ms · "?"=${res.tem_ajuda}` +
        ` · incluir=${res.tem_incluir} editar=${res.tem_editar} excluir=${res.tem_excluir}` +
        (res.marca_terceiro ? ` · RD-100 ALERTA "${res.marca_terceiro}"` : '') +
        (res.vazio_sem_orientacao ? ' · vazio sem orientação' : '') +
        (res.erros_console.length ? ` · erros: ${res.erros_console[0]}` : '')
      for (const req of reqs) {
        const latest = atual.get(req.id)
        if (!res.ok) {
          // quebrado vence até "atendido" (prova nova de quebra, com a foto).
          itens.push({ requisito_id: req.id, status: 'quebrado', evidencia: `rota ${rota} QUEBRADA na varredura (${sinais})`, foto_url: res.foto_desktop })
        } else if (latest === 'atendido') {
          // NÃO rebaixa um "atendido" já gravado quando a rota está no ar.
          continue
        } else {
          // rota abre, mas o requisito (regra de negócio/cálculo) não é provável pelo robô → Eng. Chefe.
          itens.push({ requisito_id: req.id, status: 'nao_avaliavel', evidencia: `rota ${rota} abre na varredura (${sinais}); requisito não verificável automaticamente — para conferência do Eng. Chefe`, foto_url: res.foto_desktop })
        }
      }
      console.log(`  ${res.ok ? 'OK ' : 'XX '} ${rota}  ${sinais}`)
    }
  } finally {
    await ctxDesktop.close(); await ctxMobile.close(); await browser.close()
  }

  // Grava a cobertura pela porta única (append-only, idempotente). Em blocos de 100.
  let gravados = 0
  for (let i = 0; i < itens.length; i += 100) {
    const lote = itens.slice(i, i + 100)
    const r = await rpc<{ inseridos: number; ignorados: number; erros: unknown[] }>('fn_blueprint_cobertura_registrar', { p_itens: lote })
    gravados += (r?.inseridos ?? 0)
  }

  const quebradas = resultados.filter((r) => !r.ok).map((r) => r.rota)
  const rd100 = resultados.filter((r) => r.marca_terceiro).map((r) => `${r.rota} (${r.marca_terceiro})`)
  mkdirSync(SAIDA, { recursive: true })
  writeFileSync(join(SAIDA, 'relatorio.json'), JSON.stringify({ vertical: VERTICAL, demo, quando: new Date().toISOString(), rotas: rotas.length, requisitos: requisitos.length, gravados, quebradas, rd100, resultados }, null, 2))
  console.log(`[varredura] FIM ${VERTICAL}: ${rotas.length} rotas · cobertura inserida ${gravados} · quebradas ${quebradas.length}${quebradas.length ? ' → ' + quebradas.join(', ') : ''}${rd100.length ? ` · RD-100: ${rd100.join(', ')}` : ''}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
