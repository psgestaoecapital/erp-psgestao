// PS EHS · M15 eSocial SST — EHS-3 fatia 1: pré-validação do S-2220.
// Prova (RD-38) que fn_ehs_esocial_sst_prevalidar: (1) dá "pronto" quando ASO + trabalhador estão completos;
// (2) aponta o problema em linguagem simples quando falta um dado (CRM do médico).
// @pos-migration: a função só existe após o deploy. DEMO SST (RD-69/LGPD).
import { test, expect } from '../../support/fixtures'
import { rpc, dbInsert, dbDelete, dbPatch, registrarJornada } from '../../support/api'

const DEMO_SST = 'b0700000-0000-4000-a000-000000000005'

type Problema = { campo: string; mensagem: string; como_corrigir: string }
type Prev = { ok: boolean; erro?: string; pronto?: boolean; problemas?: Problema[] }

test.describe('EHS · pré-validação do S-2220 @pos-migration', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-ehs-esocial-sst-prevalidar', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('pronto quando completo; aponta problema quando falta CRM', async () => {
    const tag = Date.now()
    const cpf = String(30000000000 + (tag % 69999999999)).slice(0, 11)
    const hoje = new Date().toISOString().slice(0, 10)
    let funcId = ''
    const asoIds: string[] = []
    try {
      funcId = (await dbInsert<{ id: string }>('compliance_funcionarios', {
        company_id: DEMO_SST, nome_completo: `Trab S2220 ${tag}`, cpf,
        data_nascimento: '1990-05-10', matricula: `M${tag}`.slice(0, 20), data_admissao: '2022-01-10', ativo: true,
      })).id

      // ASO completo (exame hoje → dentro do prazo) → pronto
      const asoOk = await dbInsert<{ id: string }>('ehs_aso', {
        company_id: DEMO_SST, funcionario_id: funcId, cpf, tipo: 'periodico', data_exame: hoje,
        conclusao: 'apto', medico_nome: 'Dra. Teste', medico_crm: '12345', medico_crm_uf: 'SP', origem: 'interno',
      })
      asoIds.push(asoOk.id)
      const vOk = await rpc<Prev>('fn_ehs_esocial_sst_prevalidar', { p_aso_id: asoOk.id })
      expect(vOk.ok).toBe(true)
      expect(vOk.pronto, `deveria estar pronto; problemas=${JSON.stringify(vOk.problemas)}`).toBe(true)
      expect(vOk.problemas ?? []).toHaveLength(0)

      // ASO sem CRM → não pronto, com problema de CRM em linguagem simples
      const asoFalta = await dbInsert<{ id: string }>('ehs_aso', {
        company_id: DEMO_SST, funcionario_id: funcId, cpf, tipo: 'periodico', data_exame: hoje,
        conclusao: 'apto', medico_nome: 'Dra. Teste', origem: 'interno',
      })
      asoIds.push(asoFalta.id)
      const vFalta = await rpc<Prev>('fn_ehs_esocial_sst_prevalidar', { p_aso_id: asoFalta.id })
      expect(vFalta.ok).toBe(true)
      expect(vFalta.pronto).toBe(false)
      const campos = (vFalta.problemas ?? []).map((p) => p.campo)
      expect(campos).toContain('medico_crm')
      const prob = (vFalta.problemas ?? []).find((p) => p.campo === 'medico_crm')!
      expect(prob.como_corrigir.length).toBeGreaterThan(5)
    } finally {
      for (const id of asoIds) await dbDelete('ehs_aso', `id=eq.${id}`)
      // compliance_funcionarios tem a trava BEFORE DELETE trg_bloqueia_delete_fisico (RD-30) e NÃO tem deleted_at:
      // o hard dbDelete SEMPRE lançava (limpeza nunca rodava) e o gate check-e2e-delete-fisico reprova. Neutraliza o
      // trabalhador de teste por SOFT-UPDATE (ativo=false + nome marcado) — não dispara a trava e some das listas de
      // ativos (RD-98). A linha fica na DEMO SST até o fn_demo_reset. Não usar dbDelete em tabela protegida.
      if (funcId) await dbPatch('compliance_funcionarios', `id=eq.${funcId}`, { ativo: false, nome_completo: `E2E-leftover S2220 ${tag}` })
    }
  })
})
