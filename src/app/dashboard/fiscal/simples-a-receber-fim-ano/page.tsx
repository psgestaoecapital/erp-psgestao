'use client'
// SIMPLES · A RECEBER EM 31/12 (Gestão Empresarial · Fiscal · radar RTC item 6). Resolução CGSN 196/2026: a empresa
// do Simples Nacional que apura pelo regime de CAIXA deve incluir, na competência de dezembro, os valores de vendas
// já realizadas e AINDA NÃO RECEBIDAS até 31/12. Esta tela é a fatia 2 (o relatório para o contador): lê a base JÁ
// computada por fn_fiscal_simples_a_receber_fim_ano (fatia 1 backend, já na main) e mostra, por empresa e ano, os
// títulos a receber em aberto no corte, com saldo e exportação em CSV. Leitura only (RD-98 n/a: não grava).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto, 0 emoji); RD-95: "?" em todo
// indicador/filtro/coluna. Sem window.alert/confirm. Escopo por company_id (a função é SECURITY DEFINER e valida a
// empresa do usuário; fora do Simples devolve vazio).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

const ROTA = '/dashboard/fiscal/simples-a-receber-fim-ano'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'

const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (s: string | null) =>
  s ? new Date(`${s}T00:00:00`).toLocaleDateString('pt-BR', { dateStyle: 'short' }) : '—'

type Titulo = {
  receber_id: string
  cliente_nome: string | null
  numero_documento: string | null
  numero_nf: string | null
  data_emissao: string | null
  data_vencimento: string | null
  valor: number
  recebido_ate_corte: number
  saldo_a_receber: number
  data_corte: string | null
}

const ANO_ATUAL = new Date().getFullYear()
const ANOS = [ANO_ATUAL + 1, ANO_ATUAL, ANO_ATUAL - 1, ANO_ATUAL - 2]

export default function SimplesAReceberFimAnoPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [ano, setAno] = useState<number>(ANO_ATUAL)
  const [titulos, setTitulos] = useState<Titulo[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    setErro(null)
    const { data, error } = await supabase.rpc('fn_fiscal_simples_a_receber_fim_ano', { p_company_id: empresa, p_ano: ano })
    setLoading(false)
    if (error) {
      setErro(erroAmigavel(error, 'Não foi possível carregar os títulos a receber do corte agora; tente de novo.'))
      setTitulos([])
      return
    }
    setTitulos((data ?? []) as Titulo[])
  }, [empresa, ano])
  useEffect(() => { void carregar() }, [carregar])

  const resumo = useMemo(() => {
    const saldo = titulos.reduce((s, t) => s + (Number(t.saldo_a_receber) || 0), 0)
    const corte = titulos[0]?.data_corte ?? `${ano}-12-31`
    return { saldo, qtd: titulos.length, corte }
  }, [titulos, ano])

  // CSV para o contador bater contra o pré-preenchido do PGDAS-D / módulo do Simples
  const exportarCsv = useCallback(() => {
    const cab = ['Cliente', 'Documento', 'NF', 'Emissao', 'Vencimento', 'Valor', 'Recebido ate 31/12', 'Saldo a receber']
    const num = (v: number | null | undefined) => (Number(v) || 0).toFixed(2).replace('.', ',')
    const linhas = titulos.map((t) => [
      t.cliente_nome ?? '',
      t.numero_documento ?? '',
      t.numero_nf ?? '',
      dataBR(t.data_emissao),
      dataBR(t.data_vencimento),
      num(t.valor),
      num(t.recebido_ate_corte),
      num(t.saldo_a_receber),
    ])
    const csv = [cab, ...linhas].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const blob = new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `simples-a-receber-${ano}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }, [titulos, ano])

  const colunas: ColunaTabela<Titulo>[] = [
    { chave: 'cliente_nome', titulo: 'Cliente', ajudaChave: 'fiscal.simples_receber_fim.col_cliente', render: (t) => t.cliente_nome || '—', larguraMin: 180 },
    { chave: 'numero_documento', titulo: 'Documento', ajudaChave: 'fiscal.simples_receber_fim.col_documento', render: (t) => t.numero_documento || '—', larguraMin: 120 },
    { chave: 'numero_nf', titulo: 'NF', ajudaChave: 'fiscal.simples_receber_fim.col_nf', render: (t) => t.numero_nf || '—', larguraMin: 90 },
    { chave: 'data_emissao', titulo: 'Emissão', ajudaChave: 'fiscal.simples_receber_fim.col_emissao', render: (t) => dataBR(t.data_emissao), larguraMin: 110 },
    { chave: 'data_vencimento', titulo: 'Vencimento', ajudaChave: 'fiscal.simples_receber_fim.col_vencimento', render: (t) => dataBR(t.data_vencimento), larguraMin: 110 },
    { chave: 'valor', titulo: 'Valor', ajudaChave: 'fiscal.simples_receber_fim.col_valor', alinhar: 'fim', render: (t) => brl(t.valor) },
    { chave: 'recebido_ate_corte', titulo: 'Recebido até 31/12', ajudaChave: 'fiscal.simples_receber_fim.col_recebido', alinhar: 'fim', render: (t) => brl(t.recebido_ate_corte) },
    { chave: 'saldo_a_receber', titulo: 'Saldo a receber', ajudaChave: 'fiscal.simples_receber_fim.col_saldo', alinhar: 'fim', render: (t) => brl(t.saldo_a_receber) },
  ]

  if (!empresa) {
    return (
      <PaginaPremium
        titulo="Simples · A receber em 31/12"
        ajudaChave="fiscal.simples_receber_fim.tela"
        subtitulo="Gestão Empresarial · Fiscal · Resolução CGSN 196/2026"
      >
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa específica no topo para ver os títulos a receber em aberto na virada do ano. Esta tela é por empresa."
        />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Simples · A receber em 31/12"
      ajudaChave="fiscal.simples_receber_fim.tela"
      subtitulo="Resolução CGSN 196/2026: títulos a receber ainda em aberto no corte, para incluir na competência de dezembro"
    >
      {erro ? (
        <div role="alert" style={{ marginBottom: 'var(--ps-space-4, 16px)', padding: '10px 14px', borderRadius: 'var(--ps-raio-cartao, 12px)', border: `1px solid ${BORDA}`, background: 'color-mix(in srgb, var(--ps-vermelho) 8%, transparent)', color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
          {erro}
        </div>
      ) : null}

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)' }}>
        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Saldo a receber (31/12)', valor: brl(resumo.saldo), apoio: `corte ${dataBR(resumo.corte)}`, ajudaChave: 'fiscal.simples_receber_fim.kpi_saldo' },
            { rotulo: 'Títulos em aberto', valor: String(resumo.qtd), apoio: 'com saldo no corte', ajudaChave: 'fiscal.simples_receber_fim.kpi_titulos' },
            { rotulo: 'Data de corte', valor: dataBR(resumo.corte), apoio: `ano ${ano}`, ajudaChave: 'fiscal.simples_receber_fim.kpi_corte' },
          ]}
        />
      </div>

      <div style={{ marginBottom: 'var(--ps-space-4, 16px)', maxWidth: 220 }}>
        <label style={{ display: 'block' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>
            Ano
            <AjudaCampo chave="fiscal.simples_receber_fim.filtro_ano" rota={ROTA} />
          </span>
          <select
            value={ano}
            onChange={(e) => setAno(Number(e.target.value))}
            style={inp}
            data-testid="simples-receber-filtro-ano"
          >
            {ANOS.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
      ) : titulos.length === 0 ? (
        <EstadoVazio
          titulo="Nada a incluir na virada do ano"
          descricao="Esta base lista os títulos a receber ainda em aberto em 31/12 das empresas do Simples Nacional. Aparece vazia quando a empresa não é do Simples (a regra não se aplica) ou quando não há saldo em aberto no corte do ano escolhido."
        />
      ) : (
        <TabelaPremium<Titulo>
          colunas={colunas}
          linhas={titulos}
          chaveLinha={(t) => t.receber_id}
          aoExportar={exportarCsv}
          carregando={false}
        />
      )}

      <p style={{ marginTop: 'var(--ps-space-4, 16px)', color: TEXTM, fontSize: 'var(--ps-fs-sm)', lineHeight: 1.5 }}>
        Base de conferência: o saldo de cada título desconta os recebimentos lançados até 31/12. O valor que vale é o apurado e transmitido pelo contador no PGDAS-D.
      </p>
    </PaginaPremium>
  )
}

const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
