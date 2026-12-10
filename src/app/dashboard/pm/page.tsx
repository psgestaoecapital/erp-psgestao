'use client'
// BI do P&M · home da agência (rota_raiz /dashboard/pm). KPIs operacionais + 6 indicadores do moat
// (lidos do catálogo area_indicadores_mestres, valor calculado nas RPCs) + gráficos + alertas.
// RD-51: indicador sem dado → "em cálculo" (não zero falso). Pilar 2: RPCs filtram company_id.
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); FaixaKpi no kit.
import Link from 'next/link'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { fmtR } from '@/lib/psgc-tokens'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const VERDE = 'var(--ps-verde)'
const AMARELO = 'var(--ps-amarelo)'
const VERMELHO = 'var(--ps-vermelho)'
// Semáforo FIXO do status do indicador (em_cálculo = neutro, nunca zero falso — RD-51).
const SEM: Record<string, string> = { verde: VERDE, amarelo: AMARELO, vermelho: VERMELHO, em_calculo: TEXTM }
const nf = (n: number) => Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 1 })
// 'YYYY-MM' → 'set/2026' sem passar por Date (evita deslocamento de fuso no limite do mês).
const MESES_BR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
const mesBR = (ym: string) => { const [y, m] = (ym || '').split('-'); const i = Number(m) - 1; return i >= 0 && i < 12 ? `${MESES_BR[i]}/${y}` : (ym || '') }
// Progresso (0–100) do indicador rumo à meta — OKR que "atualiza com o trabalho" (req 57ada1ce).
// Respeita a direção boa: 'maior' = realizado/meta; 'menor' = meta/realizado (atingiu quando está no teto ou abaixo).
// Sem meta, meta zero ou direção neutra → null (não desenha barra, nunca inventa progresso — RD-38/RD-51).
function progressoMeta(valor: number, meta: number | null, dir: string): number | null {
  if (meta == null || meta === 0) return null
  if (dir === 'maior') return Math.max(0, Math.min(100, (valor / meta) * 100))
  if (dir === 'menor') return valor <= 0 ? 100 : Math.max(0, Math.min(100, (meta / valor) * 100))
  return null
}

type Kpis = { empty_state?: boolean; mrr?: number; clientes_ativos?: number; jobs_andamento?: number; horas_mes?: number; comissao_pagar?: number; receber_vencido?: number }
type Ind = { sigla: string; nome: string; meta_numerica: number | null; meta_unidade: string | null; direcao_boa: string; valor_calculado: number | null; status_semaforo: string }
type Serie = { empty_state?: boolean; receita_12m?: { mes: string; valor: number }[]; margem_clientes?: { cliente: string; receita: number; custo: number; margem: number; margem_pct?: number | null }[]; top_clientes?: { cliente: string; mrr: number }[]; alertas?: { jobs_atrasados: number; contratos_renovar_60d: number; titulos_vencidos: number } }

export default function PmBiPage() {
  const { companyIds, selInfo } = useCompanyIds()
  const key = useMemo(() => [...(companyIds ?? [])].sort().join(','), [companyIds])
  const [kpis, setKpis] = useState<Kpis | null>(null)
  const [inds, setInds] = useState<Ind[]>([])
  const [serie, setSerie] = useState<Serie | null>(null)
  // fees no vermelho (margem do mês < meta), por fn_pm_fee_sinal; null = indisponível (RD-38: nunca zero silencioso)
  const [feesVermelho, setFeesVermelho] = useState<number | null>(0)
  // MRA por cliente (3 meses) · Z2 item 05: média das margens reais por cliente + nº abaixo da meta.
  // null = indisponível (sem acesso a margem ou erro); nunca vira zero falso (RD-38).
  const [mraCarteira, setMraCarteira] = useState<{ media: number | null; abaixo: number; meta: number; n: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    const ids = key ? key.split(',').filter(Boolean) : []
    if (ids.length === 0) { setLoading(false); return }
    let alive = true
    void (async () => {
      setLoading(true); setErro(null)
      // janela da MRA por cliente: últimos 3 meses (1º dia do mês 2 meses atrás até hoje), em data local
      const hoje = new Date()
      const ini3m = new Date(hoje.getFullYear(), hoje.getMonth() - 2, 1)
      const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const [k, i, s, feesRes, rentRes] = await Promise.all([
        supabase.rpc('fn_pm_bi_kpis', { p_company_ids: ids }),
        supabase.rpc('fn_pm_bi_indicadores', { p_company_ids: ids }),
        supabase.rpc('fn_pm_bi_series', { p_company_ids: ids }),
        // fn_pm_fee_sinal é por empresa; soma os fees no vermelho das empresas selecionadas (carteira da agência)
        Promise.all(ids.map((id) => supabase.rpc('fn_pm_fee_sinal', { p_company_id: id }))),
        // rentabilidade por cliente (item 04), por empresa, nos últimos 3 meses — agrega a carteira da agência
        Promise.all(ids.map((id) => supabase.rpc('fn_pm_rentabilidade_cliente', { p_company_id: id, p_ini: ymd(ini3m), p_fim: ymd(hoje) }))),
      ])
      if (!alive) return
      if (k.error || i.error || s.error) { setErro(erroAmigavel(k.error || i.error || s.error, 'Não foi possível carregar o painel da agência. Tente de novo.')); setLoading(false); return }
      // resiliente: erro em QUALQUER empresa → indisponível (não mascara como zero); senão soma resumo.vermelho
      const feesVerm = feesRes.some((r) => r.error)
        ? null
        : feesRes.reduce((acc, r) => acc + Number((r.data as { resumo?: { vermelho?: number } } | null)?.resumo?.vermelho ?? 0), 0)
      // MRA por cliente: meta = a mesma do indicador MRA do moat (área config), padrão 30%
      const metaMra = Number(((i.data ?? []) as Ind[]).find((x) => x.sigla === 'MRA')?.meta_numerica ?? 30)
      let mraIndispon = rentRes.some((r) => r.error)
      const pcts: number[] = []
      let abaixo = 0
      if (!mraIndispon) {
        for (const r of rentRes) {
          const d = r.data as { ok?: boolean; clientes?: { margem_pct: number | null }[] } | null
          if (!d || d.ok === false) { mraIndispon = true; break }
          for (const c of (d.clientes ?? [])) {
            if (c.margem_pct == null) continue // sem receita no período → "em cálculo", não entra
            pcts.push(Number(c.margem_pct))
            if (Number(c.margem_pct) < metaMra) abaixo++
          }
        }
      }
      const mediaMra = (!mraIndispon && pcts.length > 0) ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null
      setKpis(k.data as Kpis); setInds((i.data ?? []) as Ind[]); setSerie(s.data as Serie); setFeesVermelho(feesVerm)
      setMraCarteira(mraIndispon ? null : { media: mediaMra, abaixo, meta: metaMra, n: pcts.length }); setLoading(false)
    })()
    return () => { alive = false }
  }, [key])

  const vazio = !kpis || kpis.empty_state
  const maxReceita = Math.max(1, ...(serie?.receita_12m ?? []).map((x) => x.valor))
  // estado-vazio honesto (consistência com os outros 2 cards): série vazia OU toda zerada não vira
  // um gráfico de barras achatado sem explicação — mostra o Vazinho, como Top clientes e Margem por cliente.
  const semReceita12m = (serie?.receita_12m ?? []).every((x) => (x.valor ?? 0) <= 0)
  // Histórico esparso (RD-38): meses sem título a receber lançado são "sem lançamentos", não um faturamento zero.
  // Quando só os meses mais recentes têm dado, uma nota honesta diz desde quando há faturamento — para o gráfico
  // de 12 meses com barras só no fim não parecer quebrado (achado da auditoria P&M: "Receita 12 meses quase vazio").
  const r12 = serie?.receita_12m ?? []
  const mesesComDado = r12.filter((x) => (x.valor ?? 0) > 0).length
  const primeiroComDado = r12.find((x) => (x.valor ?? 0) > 0)?.mes ?? null
  const maxMrr = Math.max(1, ...(serie?.top_clientes ?? []).map((x) => x.mrr))
  const maxMargem = Math.max(1, ...(serie?.margem_clientes ?? []).map((x) => Math.abs(x.margem)))
  const al = serie?.alertas

  const acoes = (
    <div style={{ display: 'flex', gap: 'var(--ps-space-2)', flexWrap: 'wrap' }}>
      <Link href="/dashboard/pm/rentabilidade" style={btnGhost}>Rentabilidade</Link>
      <Link href="/dashboard/pm/comercial" style={btnGhost}>Comercial</Link>
      <Link href="/dashboard/pm/leads" style={btnGhost}>Novo lead</Link>
      <Link href="/dashboard/pm/propostas" style={btnPri}>Nova proposta</Link>
    </div>
  )

  return (
    <PaginaPremium
      titulo="BI da Agência"
      subtitulo={selInfo.tipo === 'empresa' ? selInfo.nome : 'Indicadores da agência — receita, operação e moat.'}
      acaoPrincipal={acoes}
    >
      {loading ? <Box>Carregando indicadores…</Box>
        : erro ? <ErroAmigavel titulo="Erro ao carregar os indicadores" descricao={erro} />
        : vazio ? (
          <EstadoVazio titulo="Ainda sem dados suficientes" descricao="Cadastre clientes/contratos e aponte horas para os indicadores da agência aparecerem." />
        ) : (
          <>
            {/* Faixa 1 — KPIs operacionais (kit FaixaKpi) */}
            <FaixaKpi itens={[
              { rotulo: 'MRR (receita recorrente)', valor: fmtR(kpis!.mrr ?? 0), ajudaChave: 'pm.painel.kpi_mrr' },
              { rotulo: 'Clientes ativos', valor: String(kpis!.clientes_ativos ?? 0), ajudaChave: 'pm.painel.kpi_clientes_ativos' },
              { rotulo: 'Jobs em andamento', valor: String(kpis!.jobs_andamento ?? 0), ajudaChave: 'pm.painel.kpi_jobs_andamento' },
              { rotulo: 'Horas no mês', valor: nf(kpis!.horas_mes ?? 0), ajudaChave: 'pm.painel.kpi_horas_mes' },
              { rotulo: 'Comissão a pagar', valor: fmtR(kpis!.comissao_pagar ?? 0), ajudaChave: 'pm.painel.kpi_comissao_pagar' },
              { rotulo: 'A receber vencido', valor: fmtR(kpis!.receber_vencido ?? 0), apoio: (kpis!.receber_vencido ?? 0) > 0 ? 'há títulos vencidos' : 'em dia', ajudaChave: 'pm.painel.kpi_receber_vencido' },
            ]} />

            {/* Faixa 1b — Rentabilidade real por cliente (Z2 item 05): MRA da carteira nos últimos 3 meses.
                Diferente do indicador MRA do moat (mês corrente, agregado): aqui é a média das margens POR cliente. */}
            <SecTitle>Rentabilidade real por cliente (3 meses)</SecTitle>
            <FaixaKpi itens={[
              {
                rotulo: 'MRA média da carteira',
                valor: mraCarteira === null ? '—' : mraCarteira.media === null ? 'em cálculo' : `${nf(mraCarteira.media)}%`,
                apoio: mraCarteira === null ? 'indisponível' : 'média das margens por cliente',
                ajudaChave: 'pm.painel.kpi_mra_carteira',
              },
              {
                rotulo: 'Clientes abaixo da meta',
                valor: mraCarteira === null ? '—' : String(mraCarteira.abaixo),
                apoio: mraCarteira === null ? 'indisponível' : `meta ${nf(mraCarteira.meta)}%`,
                ajudaChave: 'pm.painel.kpi_clientes_abaixo_meta',
              },
            ]} />

            {/* Faixa 2 — Indicadores do moat */}
            <SecTitle>Indicadores do moat</SecTitle>
            <section style={grid(220)}>
              {inds.map((ind) => {
                const cor = SEM[ind.status_semaforo] ?? SEM.em_calculo
                const emCalc = ind.status_semaforo === 'em_calculo' || ind.valor_calculado == null
                // progresso rumo à meta: só quando há valor calculado e meta (senão fica "em cálculo", sem barra)
                const prog = emCalc ? null : progressoMeta(Number(ind.valor_calculado), ind.meta_numerica, ind.direcao_boa)
                return (
                  <div key={ind.sigla} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 14, borderLeft: `4px solid ${cor}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 'var(--ps-fs-xs)', fontWeight: 800, letterSpacing: 0.5, color: TEXTO }}>{ind.sigla}<AjudaCampo chave={`pm.painel.ind_${ind.sigla.toLowerCase()}`} /></span>
                      <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>meta {nf(Number(ind.meta_numerica ?? 0))} {ind.meta_unidade}</span>
                    </div>
                    <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: emCalc ? TEXTM : cor, marginTop: 6 }}>
                      {emCalc ? 'em cálculo' : `${nf(Number(ind.valor_calculado))}${ind.meta_unidade === '%' ? '%' : ''}`}
                    </div>
                    {/* OKR vivo: progresso rumo à meta, que acompanha o trabalho (req 57ada1ce). Reusa o "?" do indicador. */}
                    {prog !== null && (
                      <div style={{ marginTop: 8 }} aria-label={`${nf(prog)}% da meta`}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 3 }}>
                          <span>progresso</span><span style={{ color: cor, fontWeight: 700 }}>{nf(prog)}% da meta</span>
                        </div>
                        <div style={{ height: 6, background: 'color-mix(in srgb, var(--ps-texto-suave) 12%, transparent)', borderRadius: 4 }}>
                          <div style={{ width: `${Math.max(2, prog)}%`, height: '100%', background: cor, borderRadius: 4 }} />
                        </div>
                      </div>
                    )}
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }}>{ind.nome}</div>
                  </div>
                )
              })}
            </section>

            {/* Faixa 3 — Gráficos */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px,1fr))', gap: 'var(--ps-space-3)', marginTop: 'var(--ps-space-2)' }}>
              <Card titulo="Receita (12 meses)" ajuda="pm.painel.grafico_receita">
                {semReceita12m ? <Vazinho /> : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'flex-end', gap: 4, height: 120 }}>
                      {r12.map((x) => {
                        const temDado = (x.valor ?? 0) > 0
                        return (
                          <div key={x.mes} title={temDado ? `${mesBR(x.mes)}: ${fmtR(x.valor)}` : `${mesBR(x.mes)}: sem lançamentos`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                            {/* mês sem título lançado: traço de base esmaecido (= "sem dado"), nunca uma barra de zero real (RD-38) */}
                            <div style={{ width: '100%', height: temDado ? `${(x.valor / maxReceita) * 100}%` : 2, minHeight: temDado ? 3 : 2, background: temDado ? 'var(--ps-grafico-1)' : 'color-mix(in srgb, var(--ps-texto-suave) 25%, transparent)', borderRadius: 3 }} />
                            <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{x.mes.slice(5)}</span>
                          </div>
                        )
                      })}
                    </div>
                    {mesesComDado > 0 && mesesComDado < 12 && primeiroComDado && (
                      <div data-testid="pm-bi-receita-12m-nota" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>
                        Faturamento lançado a partir de {mesBR(primeiroComDado)}. Os meses anteriores estão sem títulos a receber na base — não é faturamento zero.
                      </div>
                    )}
                  </>
                )}
              </Card>
              <Card titulo="Top clientes por MRR" ajuda="pm.painel.grafico_top_clientes">
                {(serie?.top_clientes ?? []).length === 0 ? <Vazinho /> : (serie?.top_clientes ?? []).map((x) => (
                  <BarRow key={x.cliente} label={x.cliente} valor={fmtR(x.mrr)} pct={(x.mrr / maxMrr) * 100} cor={'var(--ps-grafico-2)'} />
                ))}
              </Card>
              <Card titulo="Margem por cliente e MRA" ajuda="pm.painel.grafico_margem">
                {(serie?.margem_clientes ?? []).length === 0 ? <Vazinho /> : (serie?.margem_clientes ?? []).map((x) => (
                  <BarRow key={x.cliente} label={x.cliente} valor={`${fmtR(x.margem)} · ${x.margem_pct == null ? 'MRA —' : `${x.margem_pct}% MRA`}`} pct={(Math.abs(x.margem) / maxMargem) * 100} cor={x.margem < 0 ? VERMELHO : VERDE} />
                ))}
              </Card>
            </div>

            {/* Faixa 4 — Alertas */}
            <SecTitle>Alertas</SecTitle>
            <section style={grid(220)}>
              <Alerta n={al?.jobs_atrasados ?? 0} l="Jobs atrasados" bom={0} ajuda="pm.painel.alerta_jobs_atrasados" href="/dashboard/pm/painel-jobs" verLabel="Ver jobs" />
              <Alerta n={al?.titulos_vencidos ?? 0} l="Títulos vencidos (a receber)" bom={0} ajuda="pm.painel.alerta_titulos_vencidos" href="/dashboard/pm/cobranca" verLabel="Ver cobrança" />
              <Alerta n={al?.contratos_renovar_60d ?? 0} l="Contratos a renovar (60d)" bom={0} neutro ajuda="pm.painel.alerta_contratos_renovar" href="/dashboard/pm/contratos" verLabel="Ver contratos" />
              {feesVermelho === null
                ? <Alerta n={0} display="—" neutro l="Fees no vermelho (indisponível)" bom={0} ajuda="pm.painel.alerta_fees_vermelho" href="/dashboard/pm/fees" verLabel="Ver fees" />
                : <Alerta n={feesVermelho} l="Fees no vermelho (margem < meta)" bom={0} ajuda="pm.painel.alerta_fees_vermelho" href="/dashboard/pm/fees" verLabel="Ver fees" />}
            </section>
          </>
        )}
    </PaginaPremium>
  )
}

function Alerta({ n, l, bom, neutro, ajuda, href, verLabel, display }: { n: number; l: string; bom: number; neutro?: boolean; ajuda?: string; href?: string; verLabel?: string; display?: string }) {
  const ruim = n > bom
  const cor = neutro ? DESTAQUE : ruim ? VERMELHO : VERDE
  return (
    <div style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 14, borderLeft: `4px solid ${cor}` }}>
      <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: cor }}>{display ?? n}</div>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{l}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      {href && <Link href={href} style={{ display: 'inline-block', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: DESTAQUE, marginTop: 8, textDecoration: 'none' }}>{verLabel ?? 'Ver'} →</Link>}
    </div>
  )
}
function Card({ titulo, ajuda, children }: { titulo: string; ajuda?: string; children: React.ReactNode }) {
  return (
    <div style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 16 }}>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, marginBottom: 12 }}>{titulo}{ajuda && <AjudaCampo chave={ajuda} />}</div>
      {children}
    </div>
  )
}
function BarRow({ label, valor, pct, cor }: { label: string; valor: string; pct: number; cor: string }) {
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--ps-fs-xs)', marginBottom: 3 }}><span style={{ color: TEXTO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '65%' }}>{label}</span><span style={{ color: TEXTM }}>{valor}</span></div>
      <div style={{ height: 8, background: 'color-mix(in srgb, var(--ps-texto-suave) 12%, transparent)', borderRadius: 4 }}><div style={{ width: `${Math.max(2, Math.min(100, pct))}%`, height: '100%', background: cor, borderRadius: 4 }} /></div>
    </div>
  )
}
function SecTitle({ children }: { children: React.ReactNode }) {
  return <h2 style={{ fontFamily: 'var(--ps-font-title)', fontSize: 'var(--ps-fs-lg)', fontWeight: 600, margin: '22px 0 10px', color: TEXTO }}>{children}</h2>
}
function Box({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: 40, textAlign: 'center', background: SUPERF, borderRadius: 'var(--ps-raio-cartao)', border: `1px solid ${BORDA}`, color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>{children}</div>
}
function Vazinho() { return <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Sem dados ainda.</div> }
const grid = (min: number): CSSProperties => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 'var(--ps-space-3)' })
const btnPri: CSSProperties = { border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }
const btnGhost: CSSProperties = { border: `1px solid ${BORDA}`, background: SUPERF, color: TEXTO, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontWeight: 600, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }
