// PRIORIDADE 00e (Eng. Chefe 30/11): a Pauta mostrava "falha ao contar" por alguns segundos ao abrir, porque o
// mesmo estado (temJob === null) significava duas coisas — "ainda contando" e "a contagem falhou". Conserto: estados
// separados ("contando" | "falhou" | "vazio" | "tem"). Enquanto a contagem de jobs da empresa não volta, a tela
// mostra "carregando…" (data-testid pauta-contando) e NUNCA a mensagem de falha. Só mostra "falha ao contar" quando
// a consulta de contagem devolve erro de verdade.
//
// Este spec não toca o banco: intercepta as chamadas da própria tela.
//   - fn_pauta_listar devolve lista vazia na hora (itens = [], para o bloco de estado vazio aparecer);
//   - a contagem HEAD de agency_jobs é atrasada ~2,5 s e depois volta com count > 0 ("tem").
// Durante o atraso: aparece "carregando…" e NÃO aparece "falha ao contar".
// Depois do atraso: como não há itens e nenhum filtro, aparece "Nenhum job para mostrar" (nunca "falha ao contar").
import { test, expect, aguardarConteudo } from '../../support/fixtures'
import { registrarJornada } from '../../support/api'

const DEMO_PM = 'b0700000-0000-4000-a000-000000000002'
const ATRASO_CONTAGEM_MS = 2500

test.describe('P&M · Pauta: "contando" nunca vira "falha ao contar" (00e)', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-pm-pauta-contando', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('contagem lenta mostra "carregando…" e nunca a mensagem de falha ao abrir', async ({ page }) => {
    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO_PM)

    // lista vazia imediata: mantém o bloco de estado vazio na tela, sem itens
    await page.route(/\/rest\/v1\/rpc\/fn_pauta_listar\b/, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 0, itens: [] }) }))

    // contagem de jobs (HEAD) atrasada: simula a contagem lenta; depois volta com count > 0 ("tem")
    await page.route(/\/rest\/v1\/agency_jobs\b/, async (route) => {
      if (route.request().method() !== 'HEAD') return route.fallback()
      await new Promise((r) => setTimeout(r, ATRASO_CONTAGEM_MS))
      return route.fulfill({ status: 200, headers: { 'content-range': '*/5' }, body: '' })
    })

    await page.goto('/dashboard/pm/pauta')
    await aguardarConteudo(page)

    // enquanto a contagem não volta: "carregando…", e a mensagem de falha NÃO está na tela
    await expect(page.getByTestId('pauta-contando'), 'durante a contagem aparece o carregando do kit').toBeVisible({ timeout: 8000 })
    await expect(page.getByTestId('pauta-sem-resultado'), 'o bloco com a mensagem de falha não aparece enquanto conta').toHaveCount(0)

    // depois da contagem (sem itens, sem filtro): "Nenhum job para mostrar", jamais "falha ao contar"
    await expect(page.getByTestId('pauta-sem-resultado'), 'contagem OK vira "Nenhum job para mostrar"').toContainText('Nenhum job para mostrar', { timeout: 8000 })
    await expect(page.getByTestId('pauta-contando'), 'o carregando some quando a contagem volta').toHaveCount(0)
    const corpo = (await page.locator('[data-testid="pauta-lista"]').innerText()).toLowerCase()
    expect(corpo, 'a mensagem de falha ao contar nunca aparece com a contagem OK').not.toContain('falha ao contar')
  })
})
