// PRIORIDADE 02/06 (CEO 29/11) — prova @pos-migration de que a DEMO P&M não tem mais JOB com marca de teste
// ([BOT]/[DOT] no título ou valor R$ 2,00). Depende da migration 20261202231045 (limpeza só-DEMO, exclusão lógica). Read-only: não
// escreve nada (seguro em produção). Depois que a migration da limpeza do CLIENTE de teste entrar, acrescenta-se aqui
// a asserção do cliente.
import { test, expect } from '../../support/fixtures'
import { dbSelect, registrarJornada } from '../../support/api'

const DEMO_PM = 'b0700000-0000-4000-a000-000000000002'
const marcado = (titulo: string, valor: number | string | null) =>
  /^\[BOT\]|^\[DOT\]/.test(titulo || '') || Number(valor) === 2

test.describe('DEMO P&M sem job de teste (limpeza 02/06)', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-demo-pm-sem-jobs-teste', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('nenhum job [BOT]/[DOT] nem R$ 2,00 visível na DEMO P&M', { tag: '@pos-migration' }, async () => {
    const jobs = await dbSelect<{ id: string; titulo: string; valor_job: string | number | null }>(
      'agency_jobs', `company_id=eq.${DEMO_PM}&excluido_em=is.null&select=id,titulo,valor_job&limit=2000`)
    const lixo = jobs.filter((j) => marcado(j.titulo, j.valor_job))
    expect(lixo.map((j) => j.titulo), `jobs de teste ainda na DEMO P&M: ${lixo.map((j) => j.titulo).join(' | ')}`).toEqual([])
  })
})
