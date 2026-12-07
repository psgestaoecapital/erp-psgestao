'use client'
// HEALTH SCORE DO CLIENTE (P&M). Nota de saúde (0-100) de cada cliente, montada a partir de 4 componentes
// com PESOS EDITÁVEIS por empresa (agency_score_pesos · fn_agency_score_pesos_get/_salvar). A tela entrega a
// CONFIGURAÇÃO dos pesos (soma = 100%, padrão preenchido, rastreável) E o RANKING de clientes por score, com o
// detalhe de cada componente e "dados insuficientes" quando falta base (fn_agency_score_calcular, uma chamada
// set-based que já devolve todos os clientes ativos ordenados). Escopo por company_id (RD-45). RD-95/96/99.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem emoji.
// Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { Check } from 'lucide-react'

const ROTA = '/dashboard/pm/health-score'
// Tokens do padrão de tela (RD-106): publicados pelo ThemeApplier como variáveis CSS --ps-*.
const ESTRUT = 'var(--ps-texto)'; const SURF = 'var(--ps-superficie)'; const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const GREEN = 'var(--ps-verde)'; const VERMELHO = 'var(--ps-vermelho)'

type Pesos = { prazo: number; margem: number; pagamento: number; atividade: number }
const PADRAO: Pesos = { prazo: 30, margem: 30, pagamento: 20, atividade: 20 }

type RankCli = { cliente_id: string; nome: string; prazo: number | null; margem: number | null; pagamento: number | null; atividade: number | null; score: number | null; dados_insuficientes: boolean }
const PERIODOS: { v: number; l: string }[] = [{ v: 90, l: '90 dias' }, { v: 180, l: '180 dias' }, { v: 365, l: '12 meses' }]
// Faixas de saúde (cor do selo do score): semáforo fixo do padrão — verde ≥80, amarelo 40-79, vermelho <40; cinza = sem dado.
const banda = (s: number | null): { cor: string; rot: string } =>
  s == null ? { cor: 'var(--ps-texto-suave)', rot: 'sem nota' }
  : s >= 80 ? { cor: 'var(--ps-verde)', rot: 'saudável' }
  : s >= 60 ? { cor: 'var(--ps-amarelo)', rot: 'atenção' }
  : s >= 40 ? { cor: 'var(--ps-amarelo)', rot: 'em risco' }
  : { cor: 'var(--ps-vermelho)', rot: 'crítico' }
const n1 = (v: number | null) => v == null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`

const COMPONENTES: { k: keyof Pesos; rot: string; chave: string; desc: string }[] = [
  { k: 'prazo', rot: 'Entregas no prazo', chave: 'pm.health_score.peso_prazo', desc: 'Jobs entregues dentro do prazo combinado.' },
  { k: 'margem', rot: 'Margem real do cliente', chave: 'pm.health_score.peso_margem', desc: 'Receita do contrato menos o custo das horas (timesheet × custo/hora).' },
  { k: 'pagamento', rot: 'Pagamento em dia', chave: 'pm.health_score.peso_pagamento', desc: 'Contas a receber do cliente pagas no vencimento (Gestão Empresarial).' },
  { k: 'atividade', rot: 'Atividade recente', chave: 'pm.health_score.peso_atividade', desc: 'Movimento do cliente (jobs) no período.' },
]

export default function HealthScorePage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [pesos, setPesos] = useState<Pesos>(PADRAO)
  const [ehPadrao, setEhPadrao] = useState(true)
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [toast, setToast] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const { data } = await supabase.rpc('fn_agency_score_pesos_get', { p_company_id: empresa })
    const r = (data ?? {}) as { ok?: boolean; padrao?: boolean; peso_prazo?: number; peso_margem?: number; peso_pagamento?: number; peso_atividade?: number }
    if (r.ok) {
      setPesos({ prazo: r.peso_prazo ?? 30, margem: r.peso_margem ?? 30, pagamento: r.peso_pagamento ?? 20, atividade: r.peso_atividade ?? 20 })
      setEhPadrao(!!r.padrao)
    }
    setLoading(false)
  }, [empresa])
  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const soma = useMemo(() => pesos.prazo + pesos.margem + pesos.pagamento + pesos.atividade, [pesos])
  const ok100 = soma === 100
  const set = (k: keyof Pesos, v: string) => { const n = Math.max(0, Math.min(100, Math.round(Number(v) || 0))); setPesos((p) => ({ ...p, [k]: n })) }

  const salvar = async () => {
    if (!empresa || !ok100) return
    setSaving(true)
    const { data, error } = await supabase.rpc('fn_agency_score_pesos_salvar', { p_company_id: empresa, p_prazo: pesos.prazo, p_margem: pesos.margem, p_pagamento: pesos.pagamento, p_atividade: pesos.atividade })
    setSaving(false)
    const r = (data ?? {}) as { ok?: boolean; erro?: string; soma?: number }
    if (error || !r.ok) { setToast(r.erro === 'soma_diferente_100' ? `A soma precisa ser 100 (está ${r.soma}).` : erroAmigavel(error, codigoAmigavel(r.erro, 'Não foi possível salvar. Tente de novo.'))); return }
    setToast('Pesos salvos.'); setEhPadrao(false); await carregar()
  }
  const restaurarPadrao = () => setPesos(PADRAO)

  // Ranking de clientes por score: uma chamada set-based (p_cliente_id = null) que já devolve todos os clientes
  // ativos ordenados por score. Nada de laço por cliente (não chama a função por linha — doutrina 03/10).
  const RANK_PAGINA = 25 // clientes renderizados por vez: a lista pode ter centenas; "mostrar mais" evita a parede de linhas
  const [periodo, setPeriodo] = useState(90)
  const [ranking, setRanking] = useState<RankCli[] | null>(null)
  const [loadingRank, setLoadingRank] = useState(false)
  const [aberto, setAberto] = useState<string | null>(null)
  const [mostrar, setMostrar] = useState(RANK_PAGINA)
  const [verSemDados, setVerSemDados] = useState(false)
  const [mostrarSem, setMostrarSem] = useState(RANK_PAGINA)
  const carregarRanking = useCallback(async () => {
    if (!empresa) { setRanking(null); return }
    setLoadingRank(true)
    const { data } = await supabase.rpc('fn_agency_score_calcular', { p_company_id: empresa, p_cliente_id: null, p_periodo_dias: periodo })
    const r = (data ?? {}) as { ok?: boolean; clientes?: RankCli[] }
    setRanking(r.ok ? (r.clientes ?? []) : [])
    setMostrar(RANK_PAGINA); setAberto(null); setVerSemDados(false); setMostrarSem(RANK_PAGINA)
    setLoadingRank(false)
  }, [empresa, periodo])
  useEffect(() => { void carregarRanking() }, [carregarRanking])

  // O ranking útil é só quem tem score calculável. Clientes sem base para a nota (dados_insuficientes) — incluindo
  // artefatos de teste sem movimento — iam poluir a lista; vão para uma seção recolhida "Sem dados suficientes (N)".
  const comScore = useMemo(() => (ranking ?? []).filter((c) => !c.dados_insuficientes), [ranking])
  const semDados = useMemo(() => (ranking ?? []).filter((c) => c.dados_insuficientes), [ranking])

  // RD-106: faixa de indicadores (FaixaKpi) com o resumo da carteira — tudo derivado do ranking já carregado
  // (fn_agency_score_calcular), sem consulta nova. Semáforo do score: verde >=80, vermelho <40.
  const kpis = useMemo(() => {
    const notas = comScore.map((c) => c.score).filter((s): s is number => s != null)
    const media = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null
    return {
      clientes: comScore.length,
      media,
      saudaveis: comScore.filter((c) => c.score != null && c.score >= 80).length,
      risco: comScore.filter((c) => c.score != null && c.score < 40).length,
    }
  }, [comScore])

  const linhaCliente = (c: RankCli, rank: number | null) => {
    const b = banda(c.score)
    const exp = aberto === c.cliente_id
    return (
      <div key={c.cliente_id} style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', overflow: 'hidden' }}>
        <button type="button" onClick={() => setAberto(exp ? null : c.cliente_id)} data-testid="health-cliente"
          style={{ width: '100%', display: 'flex', gap: 12, alignItems: 'center', background: SURF, border: 'none', padding: '11px 14px', cursor: 'pointer', textAlign: 'left' }}>
          {rank != null && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700, minWidth: 22 }}>{rank}º</span>}
          <span style={{ flex: 1, minWidth: 140, fontWeight: 700, color: ESTRUT }}>{c.nome}</span>
          {c.dados_insuficientes
            ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '2px 8px' }}>dados insuficientes</span>
            : (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', color: b.cor, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3 }}>{b.rot}</span>
                <span style={{ minWidth: 46, textAlign: 'center', background: b.cor, color: 'var(--ps-contraste, var(--ps-fundo))', fontWeight: 700, fontSize: 'var(--ps-fs-base)', borderRadius: 'var(--ps-raio-campo)', padding: '4px 8px' }}>{n1(c.score)}</span>
              </span>
            )}
          <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>{exp ? '▾' : '▸'}</span>
        </button>
        {exp && (
          <div style={{ borderTop: `1px solid ${BORDA}`, background: SURF, padding: '10px 14px' }} data-testid="health-detalhe">
            <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.4, color: TEXTM, fontWeight: 700, marginBottom: 6, display: 'flex', alignItems: 'center' }}>Por que esta nota<AjudaCampo chave="pm.health_score.detalhe" rota={ROTA} /></div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 8 }}>
              {COMPONENTES.map((comp) => {
                const val = c[comp.k] as number | null
                const semDado = val == null
                return (
                  <div key={comp.k} style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', opacity: semDado ? 0.6 : 1 }}>
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>{comp.rot} · {pesos[comp.k]}%</div>
                    <div style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, color: semDado ? TEXTM : ESTRUT, marginTop: 1 }}>{semDado ? 'sem dado' : `${n1(val)}`}</div>
                  </div>
                )
              })}
            </div>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '8px 0 0', fontStyle: 'italic' }}>
              {c.dados_insuficientes
                ? 'Ainda não há base (jobs com prazo, receita/custo, recebimentos ou atividade) para calcular a nota neste período.'
                : 'A nota é a média dos componentes COM dado, ponderada pelos pesos acima; componentes sem dado não entram e os pesos são renormalizados.'}
            </p>
          </div>
        )}
      </div>
    )
  }

  if (!empresa) return <div style={{ padding: 32, color: TEXTM }}>Selecione uma empresa no topo.</div>

  return (
    <PaginaPremium
      titulo="Health Score do cliente"
      subtitulo="A nota de saúde de cada cliente (0 a 100) é a média ponderada de quatro componentes. Defina aqui o peso de cada um — a soma precisa fechar em 100% — e veja abaixo o ranking dos clientes por score, com o detalhe de cada componente."
      ajudaChave="pm.health_score.tela"
    >
        <FaixaKpi
          carregando={loadingRank}
          itens={[
            { rotulo: 'Clientes com nota', valor: kpis.clientes, ajudaChave: 'pm.health_score.kpi_clientes' },
            { rotulo: 'Score médio', valor: n1(kpis.media), ajudaChave: 'pm.health_score.kpi_media' },
            { rotulo: 'Saudáveis', valor: kpis.saudaveis, apoio: 'nota 80 ou mais', ajudaChave: 'pm.health_score.kpi_saudaveis' },
            { rotulo: 'Em risco', valor: kpis.risco, apoio: 'nota abaixo de 40', ajudaChave: 'pm.health_score.kpi_risco' },
          ]}
        />

        <section style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '18px 18px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
            <h2 style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, margin: 0 }}>Pesos dos componentes</h2>
            {!loading && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '3px 8px' }}>{ehPadrao ? 'usando padrão' : 'personalizado'}</span>}
          </div>

          {loading ? <div style={{ padding: 30, textAlign: 'center', color: TEXTM }}>Carregando…</div> : (
            <>
              <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
                {COMPONENTES.map((c) => (
                  <div key={c.k} data-ajuda={c.chave} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderBottom: `1px solid ${BORDA}` }}>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)', display: 'flex', alignItems: 'center' }}>{c.rot}<AjudaCampo chave={c.chave} rota={ROTA} /></div>
                      <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 1 }}>{c.desc}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <input aria-label={`Peso de ${c.rot}`} type="number" min={0} max={100} value={pesos[c.k]} onChange={(e) => set(c.k, e.target.value)}
                        style={{ width: 72, padding: '8px 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, textAlign: 'right', color: ESTRUT }} />
                      <span style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, fontWeight: 700 }}>%</span>
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, flexWrap: 'wrap', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm)', fontWeight: 700 }}>
                  <span>Soma dos pesos</span><AjudaCampo chave="pm.health_score.soma" rota={ROTA} />
                  <span style={{ marginLeft: 8, color: ok100 ? GREEN : VERMELHO }}>{soma}% {ok100 ? <Check size={14} strokeWidth={2.5} style={{ verticalAlign: 'middle' }} /> : `(precisa ser 100%)`}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <button onClick={restaurarPadrao} style={btnGhost(TEXTM)}>Restaurar padrão</button>
                    <AjudaCampo chave="pm.health_score.restaurar" rota={ROTA} />
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>
                    <button onClick={() => void salvar()} disabled={!ok100 || saving} style={{ ...btn(ok100 ? DOURADO : 'var(--ps-borda)'), cursor: ok100 && !saving ? 'pointer' : 'not-allowed' }}>{saving ? 'Salvando…' : 'Salvar pesos'}</button>
                    <AjudaCampo chave="pm.health_score.salvar" rota={ROTA} />
                  </span>
                </div>
              </div>
            </>
          )}
        </section>

        <section style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '18px 18px 14px', marginTop: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, flexWrap: 'wrap', gap: 10 }}>
            <h2 style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center' }}>Ranking de clientes por score<AjudaCampo chave="pm.health_score.ranking" rota={ROTA} /></h2>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center' }}>Período<AjudaCampo chave="pm.health_score.periodo" rota={ROTA} /></span>
              <select value={periodo} onChange={(e) => setPeriodo(Number(e.target.value))} data-testid="health-periodo"
                style={{ padding: '7px 10px', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', fontSize: 'var(--ps-fs-sm)', color: ESTRUT, background: SURF, fontWeight: 700 }}>
                {PERIODOS.map((p) => <option key={p.v} value={p.v}>{p.l}</option>)}
              </select>
            </label>
          </div>

          {loadingRank ? <div style={{ padding: 30, textAlign: 'center', color: TEXTM }}>Calculando…</div>
            : !ranking || ranking.length === 0 ? (
              <div style={{ padding: '26px 20px', textAlign: 'center', color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }} data-testid="health-ranking-vazio">
                Nenhum cliente ativo com base suficiente para o score neste período. Cadastre clientes e registre jobs, horas e recebimentos para a nota aparecer.
              </div>
            ) : (
              <>
                {comScore.length === 0 ? (
                  <div style={{ padding: '26px 20px', textAlign: 'center', color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }} data-testid="health-ranking-sem-score">
                    Nenhum cliente com score calculável neste período. Os clientes ainda sem base aparecem abaixo em “Sem dados suficientes”.
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 8 }} data-testid="health-ranking">
                    {comScore.slice(0, mostrar).map((c, i) => linhaCliente(c, i + 1))}
                    {comScore.length > mostrar && (
                      <div style={{ textAlign: 'center', marginTop: 4 }}>
                        <button type="button" onClick={() => setMostrar((m) => m + RANK_PAGINA)} data-testid="health-ranking-mais"
                          style={{ background: SURF, color: ESTRUT, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' }}>
                          Mostrar mais ({comScore.length - mostrar} restante{comScore.length - mostrar > 1 ? 's' : ''})
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {semDados.length > 0 && (
                  <div style={{ marginTop: comScore.length === 0 ? 12 : 16 }}>
                    <button type="button" onClick={() => setVerSemDados((v) => !v)} data-testid="health-semdados-toggle"
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 8, background: SURF, color: TEXTM, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '10px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer', textAlign: 'left' }}>
                      <span style={{ flex: 1 }}>Sem dados suficientes ({semDados.length})</span>
                      <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 400, fontStyle: 'italic' }}>clientes ainda sem base para a nota</span>
                      <span>{verSemDados ? '▾' : '▸'}</span>
                    </button>
                    {verSemDados && (
                      <div style={{ display: 'grid', gap: 8, marginTop: 8 }} data-testid="health-semdados">
                        {semDados.slice(0, mostrarSem).map((c) => linhaCliente(c, null))}
                        {semDados.length > mostrarSem && (
                          <div style={{ textAlign: 'center', marginTop: 4 }}>
                            <button type="button" onClick={() => setMostrarSem((m) => m + RANK_PAGINA)} data-testid="health-semdados-mais"
                              style={{ background: SURF, color: ESTRUT, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' }}>
                              Mostrar mais ({semDados.length - mostrarSem} restante{semDados.length - mostrarSem > 1 ? 's' : ''})
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
        </section>

        <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 14, fontStyle: 'italic' }}>
          Cada peso define o quanto o componente influencia a nota final. A régua vale para todos os clientes desta empresa
          e a alteração fica registrada para auditoria.
        </p>
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}
function btn(cor: string): CSSProperties { return { background: cor, color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '8px 16px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' } }
function btnGhost(cor: string): CSSProperties { return { background: 'var(--ps-superficie)', color: cor, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 700, cursor: 'pointer' } }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 60 }
