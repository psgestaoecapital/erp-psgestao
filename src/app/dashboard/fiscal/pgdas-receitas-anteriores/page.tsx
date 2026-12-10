'use client'
// PGDAS-D · RECEITAS ANTERIORES À OPÇÃO (Gestão Empresarial · Fiscal · radar RTC item 5). Módulo da RFB
// "Receitas Anteriores à Opção" (03/12/2026): o contador precisa conferir, mês a mês, a receita bruta dos 13
// meses anteriores contra o pré-preenchido do PGDAS-D (RBT12 e Fator R / FS12 da folha). Esta tela é só LEITURA:
// lê a base JÁ computada por fn_fiscal_pgdas_receitas_anteriores (backend #7859, já na main) e mostra, por
// empresa, os 13 meses com receita (NF-e/NFS-e), RBT12, folha, FS12 e Fator R, com exportação em CSV e em PDF
// (impressão) para o contador — como pede o radar RTC item 5 ("exportável CSV/PDF"). RD-98 n/a (não grava).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto, 0 emoji); RD-95: "?" em todo
// indicador/coluna. Sem window.alert/confirm. Escopo por company_id (a função é SECURITY DEFINER e valida a
// empresa do usuário). O PDF usa window.print (sem dependência nova) com cabeçalho só-impressão e @media print.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

const ROTA = '/dashboard/fiscal/pgdas-receitas-anteriores'

const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'

const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Competência "2026-10" → "10/2026" (mês/ano, linguagem do usuário)
const compBR = (s: string | null) => {
  if (!s) return '—'
  const [ano, mes] = s.split('-')
  return mes && ano ? `${mes}/${ano}` : s
}
// Fator R vem como razão (folha12 / receita12), 0..1 → mostra como percentual
const fatorR = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${(Number(v) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`

type Mes = {
  competencia: string
  receita_bruta: number
  receita_nfe: number
  receita_nfse: number
  rbt12: number
  folha_vencimentos: number
  folha_base_inss: number
  fs12: number
  fator_r: number | null
}
type Totais = { folha_13m: number; receita_bruta_13m: number }
type Resp = {
  meses?: Mes[]
  totais?: Totais
  mes_inicio?: string
  mes_fim?: string
  observacao?: string
  fonte?: string
}

export default function PgdasReceitasAnterioresPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [meses, setMeses] = useState<Mes[]>([])
  const [totais, setTotais] = useState<Totais | null>(null)
  const [periodo, setPeriodo] = useState<{ inicio?: string; fim?: string }>({})
  const [observacao, setObservacao] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_pgdas_receitas_anteriores', { p_company_id: empresa })
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar as receitas anteriores agora; tente de novo.'))
      setMeses([]); setTotais(null); setObservacao('')
      return
    }
    const r = (data ?? {}) as Resp
    setMeses((r.meses ?? []) as Mes[])
    setTotais(r.totais ?? { folha_13m: 0, receita_bruta_13m: 0 })
    setPeriodo({ inicio: r.mes_inicio, fim: r.mes_fim })
    setObservacao(r.observacao ?? '')
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])

  const ultimo = useMemo(() => (meses.length ? meses[meses.length - 1] : null), [meses])

  // CSV para o contador conferir contra o pré-preenchido do PGDAS-D
  const exportarCsv = useCallback(() => {
    const cab = ['Competencia', 'Receita bruta', 'Receita NF-e', 'Receita NFS-e', 'RBT12', 'Folha (vencimentos)', 'FS12', 'Fator R (%)']
    const num = (v: number | null | undefined) => (Number(v) || 0).toFixed(2).replace('.', ',')
    const linhas = meses.map((m) => [
      compBR(m.competencia),
      num(m.receita_bruta),
      num(m.receita_nfe),
      num(m.receita_nfse),
      num(m.rbt12),
      num(m.folha_vencimentos),
      num(m.fs12),
      m.fator_r === null || m.fator_r === undefined ? '' : (Number(m.fator_r) * 100).toFixed(2).replace('.', ','),
    ])
    const csv = [cab, ...linhas].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `pgdas-receitas-anteriores-${periodo.inicio ?? ''}_${periodo.fim ?? ''}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [meses, periodo])

  // PDF para o contador: usa a impressão do navegador (sem dependência nova). O @media print branqueia o fundo,
  // esconde controles (.no-print) e mostra o cabeçalho só-impressão (.only-print).
  const imprimirPdf = useCallback(() => { window.print() }, [])

  const colunas: ColunaTabela<Mes>[] = [
    { chave: 'competencia', titulo: 'Competência', ajudaChave: 'fiscal.pgdas_receitas.col_competencia', render: (m) => compBR(m.competencia), larguraMin: 110 },
    { chave: 'receita_bruta', titulo: 'Receita bruta', ajudaChave: 'fiscal.pgdas_receitas.col_receita_bruta', alinhar: 'fim', render: (m) => brl(m.receita_bruta) },
    { chave: 'receita_nfe', titulo: 'NF-e', ajudaChave: 'fiscal.pgdas_receitas.col_nfe', alinhar: 'fim', render: (m) => brl(m.receita_nfe) },
    { chave: 'receita_nfse', titulo: 'NFS-e', ajudaChave: 'fiscal.pgdas_receitas.col_nfse', alinhar: 'fim', render: (m) => brl(m.receita_nfse) },
    { chave: 'rbt12', titulo: 'RBT12', ajudaChave: 'fiscal.pgdas_receitas.col_rbt12', alinhar: 'fim', render: (m) => brl(m.rbt12) },
    { chave: 'folha_vencimentos', titulo: 'Folha', ajudaChave: 'fiscal.pgdas_receitas.col_folha', alinhar: 'fim', render: (m) => brl(m.folha_vencimentos) },
    { chave: 'fs12', titulo: 'FS12', ajudaChave: 'fiscal.pgdas_receitas.col_fs12', alinhar: 'fim', render: (m) => brl(m.fs12) },
    { chave: 'fator_r', titulo: 'Fator R', ajudaChave: 'fiscal.pgdas_receitas.col_fator_r', alinhar: 'fim', render: (m) => fatorR(m.fator_r) },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="PGDAS-D · Receitas anteriores à opção"
        ajudaChave="fiscal.pgdas_receitas.tela"
        subtitulo="Gestão Empresarial · Fiscal · módulo RFB Receitas Anteriores à Opção (03/12/2026)"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para ver a base de conferência do PGDAS-D. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="PGDAS-D · Receitas anteriores à opção"
      ajudaChave="fiscal.pgdas_receitas.tela"
      subtitulo="Base de conferência do contador: receita bruta dos 13 meses, RBT12 e Fator R contra o pré-preenchido da RFB"
    >
      <style>{`@media print { .no-print { display: none !important; } .only-print { display: block !important; } body { background: white !important; } } .only-print { display: none; }`}</style>

      {/* Cabeçalho só-impressão: identifica o PDF que o contador anexa ao papel de trabalho */}
      <div className="only-print" style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 600 }}>PGDAS-D · Receitas anteriores à opção</div>
        <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>
          {periodo.inicio && periodo.fim ? `Período ${compBR(periodo.inicio)} a ${compBR(periodo.fim)} · ` : ''}Emitido em {new Date().toLocaleString('pt-BR')}
        </div>
      </div>

      {/* Ação: baixar PDF (impressão do navegador) — além do CSV da tabela */}
      <div className="no-print" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 'var(--ps-space-3, 12px)' }}>
        <button
          type="button"
          onClick={imprimirPdf}
          disabled={loading || !!erro || meses.length === 0}
          style={{
            background: 'transparent',
            color: 'var(--ps-texto)',
            border: `1px solid ${BORDA}`,
            borderRadius: 'var(--ps-raio-cartao, 12px)',
            padding: '8px 14px',
            fontSize: 'var(--ps-fs-sm)',
            fontWeight: 600,
            cursor: loading || !!erro || meses.length === 0 ? 'not-allowed' : 'pointer',
            opacity: loading || !!erro || meses.length === 0 ? 0.5 : 1,
          }}
        >
          Baixar PDF
        </button>
      </div>

      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: 'var(--ps-texto)', fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Receita bruta (13 meses)', valor: brl(totais?.receita_bruta_13m), apoio: periodo.inicio && periodo.fim ? `${compBR(periodo.inicio)} a ${compBR(periodo.fim)}` : undefined, ajudaChave: 'fiscal.pgdas_receitas.kpi_receita13' },
            { rotulo: 'Folha (13 meses)', valor: brl(totais?.folha_13m), apoio: 'base do Fator R', ajudaChave: 'fiscal.pgdas_receitas.kpi_folha13' },
            { rotulo: 'RBT12 (mês final)', valor: brl(ultimo?.rbt12), apoio: ultimo ? compBR(ultimo.competencia) : undefined, ajudaChave: 'fiscal.pgdas_receitas.kpi_rbt12' },
            { rotulo: 'Fator R (mês final)', valor: fatorR(ultimo?.fator_r), apoio: 'folha ÷ receita (12m)', ajudaChave: 'fiscal.pgdas_receitas.kpi_fator_r' },
          ]}
        />
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : meses.length === 0 ? (
        <EstadoVazio
          titulo="Sem meses para conferir"
          descricao="Não há receita emitida nem folha registrada nos 13 meses anteriores para esta empresa. A base aparece aqui conforme os documentos e a folha são lançados."
        />
      ) : (
        <TabelaPremium<Mes>
          colunas={colunas}
          linhas={meses}
          chaveLinha={(m) => m.competencia}
          aoExportar={exportarCsv}
          carregando={false}
        />
      )}

      {observacao ? (
        <p style={{ marginTop: 'var(--ps-space-4, 16px)', color: TEXTM, fontSize: 'var(--ps-fs-sm)', lineHeight: 1.5 }}>
          {observacao}
        </p>
      ) : null}
    </PaginaPremium>
  )
}
