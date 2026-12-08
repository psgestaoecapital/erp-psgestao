// HB0 (blueprint hub_projetos tela 30, req 94e1a04e) — CONFIRMAR que o botão "Novo" da Engenharia
// (/dashboard/projetos/engenharia) abre o formulário e salva o take-off SEM congelar a tela (regressão
// corrigida no #2364). Jornada de usuário real na DEMO Construtora (b0700000-...-0006), só a empresa de
// demonstração é tocada. Escreve um take-off novo na DEMO (tabela isolada por company_id); o fn_demo_reset
// limpa. Não depende de migration — teste de jornada do código já publicado.

import { test, expect, aguardarConteudo } from '../../support/fixtures'
import { registrarJornada } from '../../support/api'

const DEMO = 'b0700000-0000-4000-a000-000000000006'

test.describe('HB0 — "Novo" da Engenharia abre e salva sem congelar', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-hb0-engenharia-novo-jornada', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('clicar em Novo, nomear e Criar deixa o take-off salvo e a tela responsiva', async ({ page }) => {
    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO)
    await page.goto('/dashboard/projetos/engenharia')
    await aguardarConteudo(page)

    // A tela carregou com seu título próprio.
    await expect(page.getByRole('heading', { name: 'Take-off por ambiente' })).toBeVisible({ timeout: 30000 })

    // Abre o formulário de novo take-off (o botão "Novo" não pode travar a tela).
    await page.getByRole('button', { name: 'Novo' }).click()
    const nome = page.getByLabel('Nome do take-off')
    await expect(nome).toBeVisible({ timeout: 10000 })

    // Nomeia e cria — o nome carrega um marcador do teste para ser inequívoco na DEMO.
    const titulo = `Jornada Novo ${Date.now()}`
    await nome.fill(titulo)
    await page.getByRole('button', { name: 'Criar' }).click()

    // Salvou sem congelar: a confirmação aparece e o passo de ambientes abre para o take-off recém-criado.
    await expect(page.getByText('Take-off criado. Adicione ambientes e vincule serviços.')).toBeVisible({ timeout: 30000 })
    await expect(page.getByText(`${titulo} · Ambientes`)).toBeVisible({ timeout: 30000 })

    // A tela continua respondendo (não congelou): o botão "Novo" volta a abrir o formulário.
    await page.getByRole('button', { name: 'Novo' }).click()
    await expect(page.getByLabel('Nome do take-off')).toBeVisible({ timeout: 10000 })
  })
})
