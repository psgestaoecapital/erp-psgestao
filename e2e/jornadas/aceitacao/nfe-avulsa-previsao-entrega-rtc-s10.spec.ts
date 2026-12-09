// RTC · Decreto 13.194/2026 art. 11, §10 — previsão de entrega na NF-e avulsa com bloqueio acima do limite de dias.
// Banco (fn_fiscal_entrega_previsao_validar + fiscal_rtc_prazo_parametro) entrou pela banda c (já em produção);
// a ajuda RD-95 da chave fiscal.nfe_avulsa.previsao_entrega entra nesta PR (migration 20261211040045).
// Prova no validador (RPC, não transmite) e na tela (aviso ao vivo). Só na Demonstração (GE) — NUNCA em empresa real.

import { test, expect, aguardarConteudo } from '../../support/fixtures'
import { dbSelect, registrarJornada, obterSessionPayload } from '../../support/api'

const DEMO = 'b0700000-0000-4000-a000-000000000004'
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
let token = ''

function isoHojeMais(dias: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

async function validar(dtEmissao: string | null, dtPrevisao: string | null): Promise<{ ok?: boolean; erro?: string; mensagem?: string; dias?: number; limite_dias?: number }> {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/fn_fiscal_entrega_previsao_validar`, {
    method: 'POST', headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_dt_emissao: dtEmissao, p_dt_previsao: dtPrevisao }),
  })
  if (!resp.ok) throw new Error(`validar: ${resp.status} ${await resp.text()}`)
  return (await resp.json()) as { ok?: boolean }
}

test.describe('NF-e avulsa · previsão de entrega (RTC §10)', () => {
  test.beforeAll(async () => {
    const [emp] = await dbSelect<{ is_demo: boolean }>('companies', `id=eq.${DEMO}&select=is_demo`)
    expect(emp?.is_demo, 'só na demonstração').toBe(true)
    token = (JSON.parse(await obterSessionPayload()) as { access_token: string }).access_token
  })
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-nfe-avulsa-previsao-entrega-rtc-s10', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('validador bloqueia previsão acima do limite e aceita dentro do prazo / vazio', async () => {
    const hoje = isoHojeMais(0)
    const dentro = await validar(hoje, isoHojeMais(30))
    expect(dentro.ok, 'entrega em 30 dias passa').toBe(true)

    const vazio = await validar(hoje, null)
    expect(vazio.ok, 'sem previsão informada passa (campo opcional)').toBe(true)

    const acima = await validar(hoje, isoHojeMais(400))
    expect(acima.ok, 'entrega muito distante é bloqueada').toBe(false)
    expect(acima.erro).toBe('previsao_acima_limite')
    expect((acima.mensagem ?? '')).toContain('§10')

    const antes = await validar(hoje, isoHojeMais(-1))
    expect(antes.ok, 'previsão anterior à emissão é bloqueada').toBe(false)
    expect(antes.erro).toBe('previsao_antes_emissao')
  })

  test('tela mostra o aviso ao vivo quando a previsão passa do limite e some quando volta ao prazo', async ({ page }) => {
    await page.addInitScript((id) => { try { window.localStorage.setItem('ps_empresa_sel', id) } catch { /* noop */ } }, DEMO)
    await page.goto('/dashboard/fiscal/nfe/remessa')
    await aguardarConteudo(page)

    const campo = page.getByTestId('nfe-avulsa-previsao-entrega')
    await expect(campo, 'o campo Previsão de entrega existe na emissão').toBeVisible()

    await campo.fill(isoHojeMais(400))
    await expect(page.getByTestId('nfe-avulsa-previsao-erro'), 'previsão distante mostra o bloqueio da norma').toBeVisible({ timeout: 15000 })

    await campo.fill(isoHojeMais(30))
    await expect(page.getByTestId('nfe-avulsa-previsao-erro'), 'dentro do prazo o aviso some').toHaveCount(0, { timeout: 15000 })
  })
})
