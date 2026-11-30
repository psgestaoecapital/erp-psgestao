'use client'
// RENTABILIDADE POR CLIENTE (P&M) — slice 2 da margem por cliente/serviço (Blueprint P&M §3/§6).
// Mostra as DESPESAS INDIRETAS da GE (erp_pagar tipo=despesa, sem contrato) RATEADAS por cliente, por participação
// no critério configurado (receita ou horas). É a "base da margem": margem = receita − custos diretos − indiretas
// rateadas. Os custos diretos entram num próximo slice; aqui mostramos honestamente só a parte das indiretas +
// as "despesas a classificar" (sem conta no plano) à parte, sem mascarar (RD-38).
// Somente leitura: consome a RPC fn_pm_indiretas_rateio (guarda fn_pm_pode_ver_margem, SECURITY DEFINER). Escopo por
// company_id. "?" em tudo (RD-95). RD-106 (CEO 28/11): casco PaginaPremium + kit + tokens --ps-* (padrão de tela no
// banco), sem hex/fonte solta e sem emoji. Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const ROTA = '/dashboard/pm/rentabilidade'
const TEXTM = 'var(--ps-texto-suave)'; const VERMELHO = 'var(--ps-vermelho)'

const brl = (v: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const num = (v: number) => (v ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const pct = (v: number) => `${(v ?? 0).toFixed(2)}%`

type ClienteRateio = {
  cliente_id: string
  cliente_nome: string
  base: number
  participacao_pct: number
  indiretas_rateadas: number
}
type Rateio = {
  ok: boolean
  erro?: string
  criterio: 'receita' | 'horas'
  base_unidade: 'receita' | 'horas'
  total_indiretas: number
  base_total: number
  nao_classificado: { n: number; valor: number }
  clientes: ClienteRateio[]
}

const hoje = new Date()
const anoAtual = hoje.getFullYear()
const iso = (d: Date) => d.toISOString().slice(0, 10)

export default function RentabilidadePage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [ini, setIni] = useState(`${anoAtual}-01-01`)
  const [fim, setFim] = useState(iso(hoje))
  const [dados, setDados] = useState<Rateio | null>(null)
  const [loading, setLoading] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa || !ini || !fim) return
    setLoading(true); setErro(null)
    try {
      const { data, error } = await supabase.rpc('fn_pm_indiretas_rateio', {
        p_company_id: empresa, p_ini: ini, p_fim: fim,
      })
      if (error) { console.error('rentabilidade: falha na RPC fn_pm_indiretas_rateio', error); setErro('Não foi possível calcular a rentabilidade. Tente novamente.'); setDados(null); return }
      const r = data as Rateio
      if (!r?.ok) {
        setErro(r?.erro === 'sem_acesso'
          ? 'Você não tem permissão para ver margem/rentabilidade nesta empresa.'
          : r?.erro === 'periodo_invalido' ? 'Período inválido.' : 'Não foi possível calcular.')
        setDados(null); return
      }
      setDados(r)
    } catch (e: any) { console.error('rentabilidade: erro ao calcular', e); setErro('Não foi possível calcular a rentabilidade. Tente novamente.'); setDados(null) }
    finally { setLoading(false) }
  }, [empresa, ini, fim])

  useEffect(() => { carregar() }, [carregar])

  const unidade = dados?.base_unidade === 'horas' ? 'horas' : 'receita'
  const totalRateado = useMemo(
    () => (dados?.clientes ?? []).reduce((s, c) => s + (c.indiretas_rateadas ?? 0), 0),
    [dados],
  )

  const label: CSSProperties = { fontSize: 'var(--ps-fs-sm)', color: TEXTM, display: 'flex', alignItems: 'center', gap: 4 }
  const inputS: CSSProperties = {
    border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)',
    color: 'var(--ps-texto)', background: 'var(--ps-superficie)', fontFamily: 'inherit',
  }

  return (
    <PaginaPremium
      titulo="Rentabilidade por cliente"
      subtitulo={`Despesas indiretas da empresa rateadas por cliente, pela participação em ${unidade === 'horas' ? 'horas trabalhadas' : 'receita'}. É a base da margem — os custos diretos de cada etapa entram num próximo passo.`}
    >
      {/* Filtros */}
      <div className="flex flex-wrap items-end" style={{ gap: 'var(--ps-space-4)', marginBottom: 'var(--ps-space-4)' }}>
        <label style={{ ...label, flexWrap: 'wrap', gap: 8 }}>
          <span className="flex items-center" style={{ gap: 4 }}>
            Período <AjudaCampo chave="pm.rentab.periodo" rota={ROTA} />
          </span>
          <input type="date" aria-label="Data inicial" value={ini} onChange={e => setIni(e.target.value)} style={inputS} />
          <span style={{ color: TEXTM }}>até</span>
          <input type="date" aria-label="Data final" value={fim} onChange={e => setFim(e.target.value)} style={inputS} />
        </label>
        {dados && (
          <div style={{ ...label, paddingBottom: 8 }}>
            Critério de rateio: <strong style={{ color: 'var(--ps-texto)' }}>{dados.criterio === 'horas' ? 'Horas' : 'Receita'}</strong>
            <AjudaCampo chave="pm.rentab.criterio" rota={ROTA} />
          </div>
        )}
      </div>

      {erro && <div style={{ marginBottom: 'var(--ps-space-4)' }}><ErroAmigavel titulo="Não foi possível calcular a rentabilidade" descricao={erro} aoTentar={() => void carregar()} /></div>}
      {loading && <div style={{ color: TEXTM, padding: 'var(--ps-space-3)' }}>Calculando…</div>}

      {dados && !loading && (
        <>
          {/* KPIs */}
          <FaixaKpi
            itens={[
              { rotulo: 'Total das indiretas', valor: brl(dados.total_indiretas), ajudaChave: 'pm.rentab.total_indiretas' },
              { rotulo: `Base de rateio (${unidade === 'horas' ? 'horas' : 'receita'})`, valor: unidade === 'horas' ? `${num(dados.base_total)} h` : brl(dados.base_total), ajudaChave: 'pm.rentab.base_total' },
              {
                rotulo: 'Despesas a classificar',
                valor: <span style={{ color: dados.nao_classificado.valor > 0 ? VERMELHO : 'var(--ps-texto)' }}>{brl(dados.nao_classificado.valor)}</span>,
                apoio: `${dados.nao_classificado.n} lançamento(s) — não rateado`,
                ajudaChave: 'pm.rentab.nao_classificado',
              },
            ]}
          />

          {/* RD-98 pilar 1: estado vazio das indiretas — a tela não pode parecer morta. */}
          {dados.total_indiretas === 0 && dados.nao_classificado.valor === 0 && (
            <div style={{ marginBottom: 'var(--ps-space-4)' }}>
              <EstadoVazio
                titulo="Nenhuma despesa indireta para ratear no período"
                descricao="A rentabilidade só aparece quando a empresa tem despesas indiretas lançadas em Contas a pagar (tipo despesa, sem contrato), com conta do plano e data dentro do período. Lance ou classifique essas despesas na Gestão Empresarial para que sejam rateadas entre os clientes."
                acao={(
                  <div className="flex flex-wrap" style={{ gap: 'var(--ps-space-2)' }}>
                    <Link href="/dashboard/financeiro/pagar" style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, textDecoration: 'none' }}>
                      Ir para Contas a pagar
                    </Link>
                    <Link href="/dashboard/cadastros/plano-contas" style={{ background: 'var(--ps-superficie)', color: 'var(--ps-texto)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, textDecoration: 'none' }}>
                      Plano de contas
                    </Link>
                  </div>
                )}
              />
            </div>
          )}

          {dados.nao_classificado.valor > 0 && (
            <div style={{ background: 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--ps-destaque) 35%, transparent)', borderRadius: 'var(--ps-raio-campo)', padding: 12, marginBottom: 'var(--ps-space-4)', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)' }}>
              {brl(dados.nao_classificado.valor)} em {dados.nao_classificado.n} despesa(s) sem conta no plano não entraram no
              rateio. Classifique-as no plano de contas para que sejam distribuídas entre os clientes.
            </div>
          )}

          {/* Tabela */}
          {dados.clientes.length === 0 ? (
            <EstadoVazio
              titulo="Nenhum cliente com base no período"
              descricao={`Não há ${unidade === 'horas' ? 'horas apontadas' : 'receita lançada'} por cliente entre as datas escolhidas. Ajuste o período ou registre o faturamento/apontamento dos clientes.`}
            />
          ) : (
            <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 560 }}>
                <thead>
                  <tr style={{ background: 'var(--ps-fundo)' }}>
                    <th style={th()}>Cliente <AjudaCampo chave="pm.rentab.cliente" rota={ROTA} /></th>
                    <th style={th('right')}>{unidade === 'horas' ? 'Horas' : 'Receita'} <AjudaCampo chave="pm.rentab.base" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Participação <AjudaCampo chave="pm.rentab.participacao" rota={ROTA} alinhar="fim" /></th>
                    <th style={th('right')}>Indiretas rateadas <AjudaCampo chave="pm.rentab.indiretas_rateadas" rota={ROTA} alinhar="fim" /></th>
                  </tr>
                </thead>
                <tbody>
                  {dados.clientes.map((c, i) => (
                    <tr key={`${c.cliente_id}-${i}`} style={{ borderTop: '1px solid var(--ps-borda)' }}>
                      <td style={td()}>{c.cliente_nome}</td>
                      <td style={td('right')}>{unidade === 'horas' ? `${num(c.base)} h` : brl(c.base)}</td>
                      <td style={td('right')}>{pct(c.participacao_pct)}</td>
                      <td style={td('right')}>{brl(c.indiretas_rateadas)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr style={{ borderTop: '2px solid var(--ps-borda)', background: 'var(--ps-fundo)', fontWeight: 700 }}>
                    <td style={td()}>Total ({dados.clientes.length} cliente(s))</td>
                    <td style={td('right')}>{unidade === 'horas' ? `${num(dados.base_total)} h` : brl(dados.base_total)}</td>
                    <td style={td('right')}>100%</td>
                    <td style={td('right')}>{brl(totalRateado)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </PaginaPremium>
  )
}

function th(align: 'left' | 'right' = 'left'): CSSProperties {
  return { textAlign: align, padding: '10px 14px', fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 600, whiteSpace: 'nowrap' }
}
function td(align: 'left' | 'right' = 'left'): CSSProperties {
  return { textAlign: align, padding: '10px 14px', fontSize: 'var(--ps-fs-sm)', color: 'var(--ps-texto)', whiteSpace: 'nowrap' }
}
