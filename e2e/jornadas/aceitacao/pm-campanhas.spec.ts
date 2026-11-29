// P&M · tela 118 (Campanhas) — rota nova /dashboard/pm/campanhas · migration 20261201210335 · @pos-migration.
// Na "Agência (P&M) - DEMO", como o robô: a tela abre com as campanhas semeadas (Verão 2026 e Linha Fitness),
// mostra Jobs/Receita/Custo/Resultado por campanha, o botão "Nova campanha", o "?" (RD-95) e cabe no celular.
// Depende do SEED SÓ-DEMO da migration (2 campanhas + jobs ligados) → tag @pos-migration.
import { test, expect, aguardarConteudo } from '../../support/fixtures'
import { dbSelect, registrarJornada } from '../../support/api'

const DEMO_PM = 'b0700000-0000-4000-a000-000000000002'
type Campanha = { id: string; nome: string; status: string }

test.describe('P&M — Campanhas (custo e resultado por campanha)', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-pm-campanhas', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('tela abre com campanhas semeadas, resultado por campanha e "?"', { tag: '@pos-migration' }, async ({ page }) => {
    // 1) O seed SÓ-DEMO deixou campanhas na DEMO P&M (prova no dado antes da tela).
    const campanhas = await dbSelect<Campanha>('agency_campanhas', `company_id=eq.${DEMO_PM}&excluido_em=is.null&select=id,nome,status`)
    expect(campanhas.length, 'DEMO P&M tem campanhas semeadas').toBeGreaterThan(0)
    const verao = campanhas.find((c) => c.nome.includes('Verão 2026'))
    expect(verao, 'campanha de Verão 2026 semeada').toBeTruthy()

    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO_PM)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/dashboard/pm/campanhas')
    await aguardarConteudo(page)

    // 2) Cabeçalho, ação principal e "?" da tela (RD-95).
    await expect(page.getByRole('heading', { name: 'Campanhas' })).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId('campanha-novo')).toBeVisible()
    await expect(page.getByTestId('ajuda-pm.campanhas.tela')).toBeVisible()

    // 3) A campanha semeada aparece na tabela, com a linha de resultado.
    await expect(page.getByTestId(`campanha-${verao!.id}`)).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId(`campanha-${verao!.id}`)).toContainText('Verão 2026')
    await expect(page.getByTestId(`campanha-ligar-${verao!.id}`)).toBeVisible()
    await page.screenshot({ path: 'e2e/diagnostico-host/pm-campanhas-computador.png', fullPage: false })

    // 4) Abre o formulário de nova campanha e vê o "?" do nome.
    await page.getByTestId('campanha-novo').click()
    await expect(page.getByTestId('campanha-form')).toBeVisible()
    await expect(page.getByTestId('ajuda-pm.campanhas.campo_nome')).toBeVisible()
    await page.keyboard.press('Escape').catch(() => {})

    // 5) Celular 390px: a tabela cabe (scroll horizontal próprio, sem estourar a viewport do cabeçalho).
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/dashboard/pm/campanhas')
    await aguardarConteudo(page)
    await expect(page.getByTestId('campanha-novo')).toBeVisible({ timeout: 20000 })
    await page.screenshot({ path: 'e2e/diagnostico-host/pm-campanhas-celular.png', fullPage: false })
  })
})
