// Folha · P0 do corte de 1.000 linhas (CEO 07/12). Prova, na DEMO Indústria com folha FICTÍCIA de 1.320 linhas
// (110 pessoas × 12 meses, fn_demo_folha_volume_teste), que a lista de competências vem inteira e com os totais certos
// pela RPC fn_folha_competencias_resumo, que as linhas de um mês vêm paginadas sem perder ninguém e que quem chega
// sem permissão (anon) não lê a folha. RD-69/LGPD: só dado fictício. Limpeza devolve a DEMO ao seed padrão.
// @pos-migration: as RPCs entram com esta PR.
import { test, expect } from '../../support/fixtures'
import { rpc, registrarJornada } from '../../support/api'

const DEMO_INDUSTRIA = 'b0700000-0000-4000-a000-000000000005'
type Mes = { competencia: string; n_func: number; total_geral: number; estimados: number }
type Pagina = { total: number; linhas: { matricula: number; total_geral: number }[] }

test.describe('Folha · resumo por competência sem o corte de 1.000 linhas', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-industria-folha-corte-1000', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('1.320 linhas fictícias → 12 competências com os totais do banco; páginas somam o mês; anon é barrado', { tag: '@pos-migration' }, async () => {
    try {
      const seed = await rpc<{ ok: boolean; folha_linhas: number; competencias: number }>('fn_demo_folha_volume_teste', { p_company_id: DEMO_INDUSTRIA })
      expect(seed.ok).toBe(true)
      expect(seed.folha_linhas, 'a carga passa do corte de 1.000').toBeGreaterThan(1000)

      const meses = await rpc<Mes[]>('fn_folha_competencias_resumo', { p_company_id: DEMO_INDUSTRIA })
      expect(meses.length, 'todas as competências aparecem').toBe(seed.competencias)
      expect(meses.reduce((s, m) => s + m.n_func, 0), 'Σ func = linhas no banco').toBe(seed.folha_linhas)
      expect(meses.map((m) => m.competencia), 'mais recente primeiro').toEqual([...meses.map((m) => m.competencia)].sort().reverse())
      expect(meses.map((m) => m.competencia)).toContain('2025-12-01')
      expect(meses.find((m) => m.competencia === '2026-11-01')?.estimados, 'mês sem Encargos = estimado').toBeGreaterThan(0)

      // linhas de um mês em páginas de 40: soma das páginas = total do resumo
      const jun = meses.find((m) => m.competencia === '2026-06-01')!
      let soma = 0, qtd = 0
      for (let off = 0; ; off += 40) {
        const pg = await rpc<Pagina>('fn_folha_competencia_linhas', { p_company_id: DEMO_INDUSTRIA, p_competencia: '2026-06-01', p_limite: 40, p_offset: off })
        soma += pg.linhas.reduce((s, l) => s + Number(l.total_geral), 0); qtd += pg.linhas.length
        if (pg.linhas.length === 0 || qtd >= pg.total) break
      }
      expect(qtd).toBe(jun.n_func)
      expect(Math.round(soma * 100) / 100).toBeCloseTo(Number(jun.total_geral), 2)

      // sem login (anon) a RPC não executa
      const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '')
      const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
      const r = await fetch(`${url}/rest/v1/rpc/fn_folha_competencias_resumo`, {
        method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_company_id: DEMO_INDUSTRIA }),
      })
      expect(r.ok, 'anon não lê a folha').toBe(false)
    } finally {
      await rpc('fn_demo_folha_volume_teste', { p_company_id: DEMO_INDUSTRIA, p_acao: 'limpar' }).catch(() => {})
    }
  })
})
