'use client'
// ESTOQUE DE ABERTURA (Gestão Empresarial · Fiscal · radar RTC — Decreto 13.194/2026 art. 606). Para o crédito de
// transição da Reforma Tributária, a empresa precisa do inventário do estoque na data de corte (padrão 31/12/2026),
// com saldo e custo por produto. Esta tela é só LEITURA: lê a posição já computada por fn_fiscal_estoque_abertura
// (backend já na main — SECURITY DEFINER, valida a empresa do usuário) e mostra, por produto, saldo, custo unitário
// e valor, com o total do estoque positivo (a base do crédito) em destaque, e exportação em CSV para o contador.
// RD-98 n/a (não grava). RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto, 0 emoji);
// RD-95: "?" em todo indicador/coluna. Sem window.alert/confirm. Escopo por company_id (a função valida a empresa).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const DATA_PADRAO = '2026-12-31'

const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'

const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const qtd = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })
// '2026-12-31' → '31/12/2026' (data na língua do usuário)
const dataBR = (s: string) => {
  const [ano, mes, dia] = (s || '').split('-')
  return dia && mes && ano ? `${dia}/${mes}/${ano}` : s
}

type LinhaRpc = {
  produto_id: string
  saldo: number
  custo_unitario: number
  valor_total: number
  positivo: boolean
}
type Linha = LinhaRpc & { nome: string; codigo: string | null; unidade: string | null }

export default function EstoqueAberturaPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [data, setData] = useState<string>(DATA_PADRAO)
  const [linhas, setLinhas] = useState<Linha[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data: rows, error } = await supabase.rpc('fn_fiscal_estoque_abertura', {
      p_company_id: empresa,
      p_data: data,
    })
    if (error) {
      setLoading(false)
      setErro(erroAmigavel(error, 'Não foi possível carregar a posição de estoque agora; tente de novo.'))
      setLinhas([])
      return
    }
    const base = (rows ?? []) as LinhaRpc[]
    // Enriquece o produto_id com nome/código/unidade da própria empresa (RLS protege o escopo)
    const ids = Array.from(new Set(base.map((r) => r.produto_id)))
    const nomes = new Map<string, { nome: string; codigo: string | null; unidade: string | null }>()
    if (ids.length) {
      const { data: prods } = await supabase
        .from('erp_produtos')
        .select('id, nome, codigo, unidade')
        .in('id', ids)
      for (const p of (prods ?? []) as Array<{ id: string; nome: string | null; codigo: string | null; unidade: string | null }>) {
        nomes.set(p.id, { nome: p.nome ?? '—', codigo: p.codigo ?? null, unidade: p.unidade ?? null })
      }
    }
    setLinhas(
      base.map((r) => ({
        ...r,
        nome: nomes.get(r.produto_id)?.nome ?? 'Produto sem cadastro',
        codigo: nomes.get(r.produto_id)?.codigo ?? null,
        unidade: nomes.get(r.produto_id)?.unidade ?? null,
      })),
    )
    setLoading(false)
  }, [empresa, data])
  useEffect(() => { void carregar() }, [carregar])

  const resumo = useMemo(() => {
    let itensPos = 0
    let valorPos = 0
    let valorLiquido = 0
    for (const l of linhas) {
      valorLiquido += Number(l.valor_total) || 0
      if (l.positivo) { itensPos += 1; valorPos += Number(l.valor_total) || 0 }
    }
    return { itensPos, valorPos, valorLiquido, total: linhas.length }
  }, [linhas])

  // CSV do inventário na data de corte, para o contador anexar à apuração do crédito de transição
  const exportarCsv = useCallback(() => {
    const cab = ['Produto', 'Codigo', 'Unidade', 'Saldo', 'Custo unitario', 'Valor total', 'Situacao']
    const num = (v: number | null | undefined) => (Number(v) || 0).toFixed(2).replace('.', ',')
    const corpo = linhas.map((l) => [
      l.nome,
      l.codigo ?? '',
      l.unidade ?? '',
      (Number(l.saldo) || 0).toFixed(3).replace('.', ','),
      num(l.custo_unitario),
      num(l.valor_total),
      l.positivo ? 'Positivo' : 'Negativo',
    ])
    const csv = [cab, ...corpo].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `estoque-abertura-${data}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [linhas, data])

  const colunas: ColunaTabela<Linha>[] = [
    { chave: 'nome', titulo: 'Produto', ajudaChave: 'fiscal.estoque_abertura.col_produto', render: (l) => l.nome, larguraMin: 220 },
    { chave: 'codigo', titulo: 'Código', ajudaChave: 'fiscal.estoque_abertura.col_codigo', render: (l) => l.codigo ?? '—', larguraMin: 110 },
    { chave: 'unidade', titulo: 'Unidade', ajudaChave: 'fiscal.estoque_abertura.col_unidade', render: (l) => l.unidade ?? '—', larguraMin: 90 },
    { chave: 'saldo', titulo: 'Saldo', ajudaChave: 'fiscal.estoque_abertura.col_saldo', alinhar: 'fim', render: (l) => qtd(l.saldo) },
    { chave: 'custo_unitario', titulo: 'Custo unitário', ajudaChave: 'fiscal.estoque_abertura.col_custo', alinhar: 'fim', render: (l) => brl(l.custo_unitario) },
    { chave: 'valor_total', titulo: 'Valor total', ajudaChave: 'fiscal.estoque_abertura.col_valor', alinhar: 'fim', render: (l) => brl(l.valor_total) },
    {
      chave: 'positivo', titulo: 'Situação', ajudaChave: 'fiscal.estoque_abertura.col_situacao',
      render: (l) => (
        <span style={{ color: l.positivo ? 'var(--ps-texto)' : 'var(--ps-texto-suave)', fontSize: 'var(--ps-fs-sm)' }}>
          {l.positivo ? 'Positivo' : 'Negativo'}
        </span>
      ),
      larguraMin: 110,
    },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="Estoque de abertura"
        ajudaChave="fiscal.estoque_abertura.tela"
        subtitulo="Gestão Empresarial · Fiscal · inventário na data de corte para o crédito de transição (Reforma Tributária)"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para ver a posição de estoque na data de corte. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Estoque de abertura"
      ajudaChave="fiscal.estoque_abertura.tela"
      subtitulo={`Inventário na data de corte (padrão ${dataBR(DATA_PADRAO)}) com saldo e custo por produto — base do crédito de transição`}
    >
      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)', display: 'flex', alignItems: 'center', gap: 'var(--ps-space-2, 8px)', flexWrap: 'wrap' }}>
        <label htmlFor="data-corte" style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Data de corte</label>
        <AjudaCampo chave="fiscal.estoque_abertura.data_corte" />
        <input
          id="data-corte"
          type="date"
          value={data}
          onChange={(e) => setData(e.target.value || DATA_PADRAO)}
          style={{ padding: '6px 10px', borderRadius: 'var(--ps-raio-campo, 8px)', border: `1px solid ${BORDA}`, background: 'var(--ps-superficie)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)', fontFamily: 'inherit' }}
        />
      </div>

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Valor do estoque positivo', valor: brl(resumo.valorPos), apoio: 'base do crédito de transição', ajudaChave: 'fiscal.estoque_abertura.kpi_valor_positivo' },
            { rotulo: 'Itens com saldo positivo', valor: String(resumo.itensPos), apoio: `${dataBR(data)}`, ajudaChave: 'fiscal.estoque_abertura.kpi_itens_positivos' },
            { rotulo: 'Produtos com saldo', valor: String(resumo.total), apoio: 'positivo e negativo', ajudaChave: 'fiscal.estoque_abertura.kpi_produtos' },
            { rotulo: 'Valor líquido', valor: brl(resumo.valorLiquido), apoio: 'inclui saldos negativos', ajudaChave: 'fiscal.estoque_abertura.kpi_valor_liquido' },
          ]}
        />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : linhas.length === 0 ? (
        <EstadoVazio
          titulo="Sem saldo de estoque na data"
          descricao="Não há produto com saldo diferente de zero nesta empresa até a data de corte. A posição aparece aqui conforme as entradas e saídas de estoque são lançadas."
        />
      ) : (
        <TabelaPremium<Linha>
          colunas={colunas}
          linhas={linhas}
          chaveLinha={(l) => l.produto_id}
          aoExportar={exportarCsv}
          carregando={false}
        />
      )}

      <p style={{ marginTop: 'var(--ps-space-4, 16px)', color: TEXTM, fontSize: 'var(--ps-fs-sm)', lineHeight: 1.5 }}>
        Posição de estoque no fim do dia da data de corte (horário de Brasília). O custo unitário é o último custo
        registrado para o produto. O valor do estoque positivo é a base para o crédito de transição da Reforma
        Tributária (Decreto 13.194/2026, art. 606). Confira com o contador antes de usar na apuração.
      </p>
    </PaginaPremium>
  )
}
