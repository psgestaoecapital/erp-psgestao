// PS EHS · M6 saúde ocupacional — EHS-2 fatia 3: importar ASO externo casando por CPF (base do S-2220).
// Prova (RD-38) que fn_ehs_aso_importar: (1) casa o trabalhador pelo CPF da própria empresa (origem=importado_externo);
// (2) quando o CPF não existe na empresa, grava o ASO sem vínculo (casado=false) guardando o CPF para o vínculo depois;
// (3) normaliza o CPF (aceita com pontuação) e recusa CPF inválido.
// @pos-migration: a função só existe após o deploy. DEMO SST (RD-69/LGPD).
import { test, expect } from '../../support/fixtures'
import { rpc, dbInsert, dbDelete, dbPatch, registrarJornada } from '../../support/api'

const DEMO_SST = 'b0700000-0000-4000-a000-000000000005'

type Imp = { ok: boolean; erro?: string; aso_id?: string; casado?: boolean; funcionario_id?: string | null; cpf?: string }

test.describe('EHS · importar ASO externo casando por CPF @pos-migration', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-ehs-aso-importar-externo-cpf', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('casa por CPF; sem vínculo grava sem casar; normaliza e valida', async () => {
    const tag = Date.now()
    const cpfDigitos = String(10000000000 + (tag % 89999999999)).slice(0, 11)
    const cpfPontuado = `${cpfDigitos.slice(0, 3)}.${cpfDigitos.slice(3, 6)}.${cpfDigitos.slice(6, 9)}-${cpfDigitos.slice(9)}`
    let funcId = ''
    const asoIds: string[] = []
    try {
      funcId = (await dbInsert<{ id: string }>('compliance_funcionarios', {
        company_id: DEMO_SST, nome_completo: `Trabalhador ASO Teste ${tag}`, cpf: cpfPontuado, ativo: true,
      })).id

      // 1) CPF (com pontuação) casa o trabalhador da empresa
      const casado = await rpc<Imp>('fn_ehs_aso_importar', {
        p_company_id: DEMO_SST, p_cpf: cpfDigitos, p_tipo: 'periodico',
        p_data_exame: '2026-12-01', p_conclusao: 'apto', p_medico_nome: 'Dra. Teste', p_medico_crm: '12345', p_medico_crm_uf: 'SP',
      })
      expect(casado.ok, 'import casado deve dar ok').toBe(true)
      if (casado.aso_id) asoIds.push(casado.aso_id)
      expect(casado.casado, 'CPF existente casa o trabalhador').toBe(true)
      expect(casado.funcionario_id, 'casou no funcionário certo').toBe(funcId)
      expect(casado.cpf, 'CPF guardado normalizado (só dígitos)').toBe(cpfDigitos)

      // 2) CPF sem funcionário na empresa → grava sem vínculo (casado=false), mas cria o ASO guardando o CPF
      const semVinculo = String(20000000000 + (tag % 79999999999)).slice(0, 11)
      const solto = await rpc<Imp>('fn_ehs_aso_importar', {
        p_company_id: DEMO_SST, p_cpf: semVinculo, p_tipo: 'admissional', p_data_exame: '2026-12-02', p_conclusao: 'apto',
      })
      expect(solto.ok).toBe(true)
      if (solto.aso_id) asoIds.push(solto.aso_id)
      expect(solto.casado, 'CPF sem funcionário não casa').toBe(false)
      expect(solto.funcionario_id ?? null, 'sem vínculo').toBeNull()
      expect(solto.cpf).toBe(semVinculo)

      // 3) CPF inválido é recusado (não grava)
      const invalido = await rpc<Imp>('fn_ehs_aso_importar', {
        p_company_id: DEMO_SST, p_cpf: '123', p_tipo: 'periodico', p_data_exame: '2026-12-03',
      })
      expect(invalido.ok).toBe(false)
      expect(invalido.erro).toBe('cpf_invalido')
    } finally {
      for (const id of asoIds) await dbDelete('ehs_aso', `id=eq.${id}`)
      // compliance_funcionarios tem a trava BEFORE DELETE trg_bloqueia_delete_fisico (RD-30) e NÃO tem deleted_at:
      // o hard dbDelete SEMPRE lançava (limpeza nunca rodava) e o gate check-e2e-delete-fisico reprova. Neutraliza o
      // trabalhador de teste por SOFT-UPDATE (ativo=false + nome marcado) — não dispara a trava e some das listas de
      // ativos (RD-98). A linha fica na DEMO SST até o fn_demo_reset. Não usar dbDelete em tabela protegida.
      if (funcId) await dbPatch('compliance_funcionarios', `id=eq.${funcId}`, { ativo: false, nome_completo: `E2E-leftover ASO ${tag}` })
    }
  })
})
