// Admin › Acessos · "o sistema diz o próximo passo" (CEO 09/12, substitui o "Enviar link de acesso" de 29/09).
// Cada pessoa e cada convite pendente têm o cartão ProximoPasso: e-mail certo para a situação, WhatsApp e (no convite)
// copiar link. A rota /api/acessos/enviar-link é SIMULADA no navegador — nenhum e-mail real sai e nada é gravado no
// auth (RD-87: teste não toca a tabela de autenticação em produção). Confere: o pedido leva a pessoa/convite e a empresa
// certas; a tela mostra "Enviado por e-mail para <mascarado> …"; o e-mail aparece MASCARADO (LGPD); e a Situação 3
// (já entrou) NUNCA expõe link de recuperação (nem no DOM, nem no href do WhatsApp). Demonstração Comércio (GE).

import { test, expect, aguardarConteudo } from '../../support/fixtures'
import { dbSelect, registrarJornada } from '../../support/api'

const DEMO = 'b0700000-0000-4000-a000-000000000004'
const INVITE_ID = '00000000-0000-4000-a000-0000000e2e01'
const INVITE_EMAIL = 'e2e-convite-pendente@exemplo.com'
const INVITE_CODE = 'e2ecode0000000000000000000000000'

test.describe('Acessos — o sistema diz o próximo passo', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-acessos-enviar-link', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('cada pessoa/convite tem o Próximo passo; envia para quem/empresa certos, mostra e-mail mascarado; SIT 3 não expõe link de recuperação', async ({ page }) => {
    const [emp] = await dbSelect<{ is_demo: boolean }>('companies', `id=eq.${DEMO}&select=is_demo`)
    expect(emp?.is_demo, 'só na demonstração').toBe(true)

    const posts: Array<Record<string, unknown>> = []
    await page.route('**/api/acessos/enviar-link**', async (route) => {
      const req = route.request()
      if (req.method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, ultimos_envios: {},
          convites_pendentes: [{ id: INVITE_ID, email: INVITE_EMAIL, invite_code: INVITE_CODE, created_at: '2026-09-20T12:00:00Z', expires_at: '2026-09-25T12:00:00Z' }],
        }) })
      }
      const body = req.postDataJSON() as Record<string, unknown>
      posts.push(body)
      const convite = !!body.invite_id
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        ok: true, rotulo: convite ? 'Convite reenviado' : 'E-mail para criar senha nova enviado',
        destino: convite ? INVITE_EMAIL : 'pessoa@exemplo.com', enviado_em: '2026-09-29T13:05:00Z', por: 'robo@psgestao.com',
      }) })
    })
    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO)
    await page.goto('/dashboard/admin/acessos')
    await aguardarConteudo(page)

    const pessoas = page.locator('[data-testid^="pessoa-"]')
    await expect(pessoas.first(), 'a tela lista as pessoas da empresa').toBeVisible({ timeout: 30000 })

    // pessoa: abrir → o cartão "Próximo passo" aparece com o botão de e-mail
    const primeira = pessoas.first()
    await primeira.locator('button').first().click()
    const pp = primeira.getByTestId('proximo-passo')
    await expect(pp, 'o sistema diz o próximo passo para a pessoa').toBeVisible()
    const email = pp.getByTestId('pp-email')
    await expect(email).toBeVisible()
    await email.click()

    // mostra o resultado com o e-mail MASCARADO (LGPD) e quem enviou
    await expect(pp.getByTestId('pp-enviado'), 'confirma o envio').toContainText('Enviado por e-mail para p***@exemplo.com', { timeout: 15000 })
    await expect(pp.getByTestId('pp-enviado')).toContainText('por robo@psgestao.com')
    expect(posts[0]?.company_id, 'pedido vai para a empresa certa').toBe(DEMO)
    expect(typeof posts[0]?.user_id === 'string' && (posts[0].user_id as string).length === 36, 'pedido leva a pessoa (user_id)').toBe(true)
    expect(posts[0]?.invite_id, 'pessoa com conta não vai como convite').toBeUndefined()

    // 🛡️ SIT 3 (já entrou): o WhatsApp manda o passo a passo de login, NUNCA um link de recuperação
    const waHref = (await pp.getByTestId('pp-whatsapp').getAttribute('href')) ?? ''
    const waTexto = decodeURIComponent(waHref)
    expect(waTexto, 'WhatsApp manda entrar pelo /login').toContain('/login')
    expect(/type=recovery|[?&]token=|access_token|\/auth\/nova-senha/.test(waTexto), 'WhatsApp não leva link de recuperação').toBe(false)
    const domPessoa = await primeira.innerHTML()
    expect(/type=recovery|access_token|\/auth\/nova-senha/.test(domPessoa), 'nenhum link de recuperação no DOM da pessoa').toBe(false)

    // convite pendente (SIT 1): aparece (vencido) e reenvia; o WhatsApp leva o LINK DO CONVITE (não de recuperação)
    const conv = page.getByTestId(`convite-${INVITE_EMAIL}`)
    await expect(conv, 'convite pendente aparece na tela').toBeVisible()
    await expect(conv).toContainText('venceu')
    const convWa = decodeURIComponent((await conv.getByTestId('pp-whatsapp').getAttribute('href')) ?? '')
    expect(convWa, 'WhatsApp do convite leva o link do convite').toContain(`/convite?code=${INVITE_CODE}`)
    await conv.getByTestId('pp-email').click()
    await expect(conv.getByTestId('pp-enviado'), 'convite reenviado').toContainText('Enviado por e-mail para', { timeout: 15000 })
    expect(posts[1]).toEqual({ company_id: DEMO, invite_id: INVITE_ID })
  })

  // PR2: no convite pendente dá para CORRIGIR o e-mail (cancela o antigo e cria um novo copiando tudo) e CANCELAR.
  // As RPCs guardadas são SIMULADAS no navegador (nada é gravado). Confere que os botões aparecem e que a correção
  // manda o e-mail certo para a RPC.
  test('convite pendente: corrigir e-mail e cancelar convite (PR2)', async ({ page }) => {
    await page.route('**/api/acessos/enviar-link**', async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          ok: true, ultimos_envios: {},
          convites_pendentes: [{ id: INVITE_ID, email: INVITE_EMAIL, invite_code: INVITE_CODE, created_at: '2026-12-01T12:00:00Z', expires_at: '2026-12-20T12:00:00Z' }],
        }) })
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, destino: INVITE_EMAIL, enviado_em: '2026-12-09T13:05:00Z', por: 'robo@psgestao.com' }) })
    })
    const rpcCorrigir: Array<Record<string, unknown>> = []
    await page.route('**/rest/v1/rpc/fn_acessos_convite_corrigir_email**', async (route) => {
      rpcCorrigir.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, invite_id: '00000000-0000-4000-a000-0000000e2e02', invite_code: 'novocode', link: '/convite?code=novocode' }) })
    })
    let cancelouRpc = false
    await page.route('**/rest/v1/rpc/fn_acessos_convite_cancelar**', async (route) => {
      cancelouRpc = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, acao: 'cancelado' }) })
    })

    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO)
    await page.goto('/dashboard/admin/acessos')
    await aguardarConteudo(page)

    const conv = page.getByTestId(`convite-${INVITE_EMAIL}`)
    await expect(conv, 'convite pendente aparece').toBeVisible({ timeout: 30000 })
    await expect(conv.getByTestId('pp-corrigir'), 'convite tem Corrigir e-mail').toBeVisible()
    await expect(conv.getByTestId('pp-cancelar'), 'convite tem Cancelar convite').toBeVisible()

    // cancelar convite → confirma e chama a RPC de cancelamento
    page.once('dialog', (d) => void d.accept())
    await conv.getByTestId('pp-cancelar').click()
    await expect.poll(() => cancelouRpc, { timeout: 15000 }).toBe(true)

    // corrigir e-mail → revela o campo, salva e chama a RPC com o e-mail certo
    await conv.getByTestId('pp-corrigir').click()
    await conv.getByTestId('pp-email-novo').fill('certo@exemplo.com')
    await conv.getByTestId('pp-email-salvar').click()
    await expect(conv.getByTestId('pp-enviado'), 'confirma a correção').toContainText('E-mail corrigido', { timeout: 15000 })
    expect(rpcCorrigir[0]?.p_email_novo, 'manda o e-mail certo para a RPC').toBe('certo@exemplo.com')
    expect(rpcCorrigir[0]?.p_invite_id, 'no convite certo').toBe(INVITE_ID)
  })
})
