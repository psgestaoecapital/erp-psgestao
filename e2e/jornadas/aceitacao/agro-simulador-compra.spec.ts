// Agro · Simulador de compra de gado (CEO 07/12, P0). Na DEMO Fazenda Modelo (b0700000-…-009), sem dado real (RD-69/LGPD):
// a base do simulador vem com o período de 12 meses fechados, o custo por cabeça por dia segue a fórmula
// (custo / (rebanho médio × dias)), as vendas de referência e o motivo "sem pesagens" quando não há GMD medido;
// salvar → listar → excluir uma simulação; o cenário do CEO dá R$ 23,66/kg; e quem chega sem login (anon) é barrado.
// @pos-migration: as RPCs e a tabela entram com esta PR.
import { test, expect } from '../../support/fixtures'
import { rpc, registrarJornada } from '../../support/api'
import { calcular, referenciaVenda, arrobaParaKg, CENARIO_ACEITACAO } from '@/lib/agro/simuladorCompra'
import { calcularCria, CENARIO_CRIA } from '@/lib/agro/simuladorCria'

const DEMO_AGRO = 'b0700000-0000-4000-a000-000000000009'
type Base = {
  ok: boolean
  periodo: { inicio: string; fim: string; meses: number; dias: number }
  custo: { direto: number; administrativo: number; rebanho_medio: number; custo_cab_dia_direto: number | null; custo_cab_dia_total: number | null; categorias: unknown[] }
  vendas: { categoria: string; vendas: number; preco_kg: number | null }[]
  gmd: { geral: { gmd: number } | null; motivo: string | null }
  alertas: { codigo: string }[]
}

test.describe('Agro · simulador de compra de gado', () => {
  test.afterEach(async ({}, testInfo) => {
    await registrarJornada('aceitacao-agro-simulador-compra', testInfo.status === testInfo.expectedStatus ? 'verde' : 'vermelho', testInfo.title)
  })

  test('base da DEMO, cenário do CEO, salvar/listar/excluir e anon barrado', { tag: '@pos-migration' }, async () => {
    const b = await rpc<Base>('fn_agro_simulador_base', { p_company_id: DEMO_AGRO, p_meses: 12 })
    expect(b.ok).toBe(true)
    expect(b.periodo.meses).toBe(12)
    expect(b.periodo.dias).toBeGreaterThanOrEqual(365)
    if (b.custo.rebanho_medio > 0 && b.custo.direto > 0) {
      expect(b.custo.custo_cab_dia_direto).toBeCloseTo(b.custo.direto / (b.custo.rebanho_medio * b.periodo.dias), 1)
    }
    if (!b.gmd.geral) expect(b.gmd.motivo).toBe('sem pesagens')

    // cenário de aceitação do CEO (custo R$ 1,31): preço máximo R$ 23,66/kg, R$ 4.732,60 por cabeça, 556 dias, equilíbrio R$ 26,39
    const r = calcular(CENARIO_ACEITACAO)
    expect(Math.round(r.preco_max_kg * 100) / 100).toBe(23.66)
    expect(Math.round(r.preco_max_cabeca * 100) / 100).toBe(4732.6)
    expect(Math.round(r.dias)).toBe(556)
    expect(Math.round(r.equilibrio_kg * 100) / 100).toBe(26.39)
    // 2ª entrega (CEO 07/12): os 5 passos da memória de cálculo e a arroba
    expect(Math.round(r.receita * 100) / 100).toBe(6006.42)
    expect(Math.round(r.receita_apos_margem * 100) / 100).toBe(5460.38)
    expect(Math.round(r.manutencao * 100) / 100).toBe(727.78)
    expect(Math.round(r.sobra_animal * 100) / 100).toBe(4732.6)
    expect(Math.round(arrobaParaKg(564, 'reposicao30') * 100) / 100).toBe(18.8)
    expect(Math.round(arrobaParaKg(392.88, 'carcaca', 52) * 100) / 100).toBe(13.62)
    // P0: categoria de venda vazia → nenhuma referência de preço de venda (nunca a da categoria de compra)
    expect(referenciaVenda(b.vendas, '')).toBeNull()

    const salva = await rpc<{ ok: boolean; id: string }>('fn_agro_simulacao_salvar', {
      p_company_id: DEMO_AGRO, p_entradas: CENARIO_ACEITACAO, p_resultado: r, p_fornecedor: 'Teste e2e', p_observacao: 'aceitação',
    })
    try {
      expect(salva.ok).toBe(true)
      const l = await rpc<{ total: number; itens: { id: string }[] }>('fn_agro_simulacao_listar', { p_company_id: DEMO_AGRO, p_limite: 5, p_offset: 0 })
      expect(l.itens.map((i) => i.id)).toContain(salva.id)
    } finally {
      const ex = await rpc<{ ok: boolean }>('fn_agro_simulacao_excluir', { p_company_id: DEMO_AGRO, p_id: salva.id })
      expect(ex.ok).toBe(true)
    }

    // sem login (anon) a RPC não executa
    const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '')
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || ''
    const resp = await fetch(`${url}/rest/v1/rpc/fn_agro_simulador_base`, {
      method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_company_id: DEMO_AGRO }),
    })
    expect(resp.ok, 'anon não lê a base').toBe(false)
  })

  test('modelo Cria: base com custo por UA e indicadores, salvar com objetivo cria', { tag: '@pos-migration' }, async () => {
    const b = await rpc<{ ok: boolean; custo: { ua_media: number; custo_ua_dia_direto: number | null }; cria: { ua_categorias: { matriz: { ua: number } }; taxa_prenhez: number | null; taxa_prenhez_motivo: string | null } }>(
      'fn_agro_simulador_base', { p_company_id: DEMO_AGRO, p_meses: 12 })
    expect(b.ok).toBe(true)
    expect(b.custo.ua_media).toBeGreaterThanOrEqual(0)
    expect(b.cria.ua_categorias.matriz.ua).toBeGreaterThan(0)
    if (b.cria.taxa_prenhez == null) expect(b.cria.taxa_prenhez_motivo).toBeTruthy()

    const r = calcularCria(CENARIO_CRIA)
    expect(Math.round(r.preco_max_cabeca * 100) / 100).toBe(11325.55)
    const salva = await rpc<{ ok: boolean; id: string; objetivo: string }>('fn_agro_simulacao_salvar', {
      p_company_id: DEMO_AGRO, p_entradas: { ...CENARIO_CRIA, objetivo: 'cria' }, p_resultado: { preco_max_kg: r.preco_max_kg, vpl: r.vpl }, p_fornecedor: 'Teste e2e cria', p_observacao: 'aceitação',
    })
    try {
      expect(salva.objetivo).toBe('cria')
      const l = await rpc<{ itens: { id: string; objetivo: string; categoria: string }[] }>('fn_agro_simulacao_listar', { p_company_id: DEMO_AGRO, p_limite: 5, p_offset: 0 })
      const item = l.itens.find((i) => i.id === salva.id)
      expect(item?.objetivo).toBe('cria')
      expect(item?.categoria).toBe('novilha_prenha')
    } finally {
      await rpc('fn_agro_simulacao_excluir', { p_company_id: DEMO_AGRO, p_id: salva.id })
    }
  })
})
