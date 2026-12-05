'use client'
// IA PREDITIVA (P&M). Antecipa problemas da operação a partir de DADO REAL (RD-38) — jobs atrasados / em risco de
// atraso (prazo × ritmo), horas estouradas, margem em risco e sobrecarga de equipe. Cada previsão abre o registro real
// (job / painel da pessoa). Leitura pura (fn_pm_previsoes). "?" (RD-95) em cada indicador/filtro/ação. Escopo por
// company_id. RD-106 (CEO 28/11): casco PaginaPremium + kit premium + tokens --ps-* (padrão de tela no banco), sem
// hex/largura/fonte solta e sem emoji como ícone. Code: desenvolvedor_4_g.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Clock, Timer, TrendingDown, Users, ArrowRight } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio, ErroAmigavel } from '@/components/comum/EstadosTela'
import { TabelaPremium, type ColunaTabela } from '@/components/comum/TabelaPremium'
import { BlocoRiscoDia } from '@/components/pm/BlocoRiscoDia'
import { BlocoMargemAntesAceitar } from '@/components/pm/BlocoMargemAntesAceitar'

type Categoria = 'atraso' | 'horas' | 'margem' | 'sobrecarga'
type Previsao = { categoria: Categoria; severidade: 'alto' | 'medio'; titulo: string; detalhe: string; ref_tipo: string; ref_id: string; rota: string }
type Resposta = { ok: boolean; gerado_em?: string; resumo: { total: number; alto: number; medio: number }; previsoes: Previsao[] }

type Situacao = 'no_prazo' | 'risco' | 'vai_estourar' | 'sem_ritmo'
type ProjJob = {
  job_id: string; titulo: string; status: string; responsavel: string | null
  data_inicio: string | null; data_prazo: string | null; data_prevista: string | null
  dias_vs_prazo: number | null; horas_estimadas: number; horas_realizadas: number; horas_restantes: number
  ritmo_dia: number | null; progresso_pct: number | null; margem_pct: number | null; situacao: Situacao; rota: string
}
type ProjResposta = { ok: boolean; gerado_em?: string; resumo: { total: number; vai_estourar: number; risco: number; no_prazo: number; sem_ritmo: number }; jobs: ProjJob[] }

// Entregas × contratado (tela 108 · req db94c1ef, 2ª lente) — fn_pm_entregas_contratado (já na main)
type SituacaoEc = 'no_prazo' | 'risco' | 'vai_estourar' | 'estourado'
type EcItem = {
  item_id: string; contrato_id: string | null; cliente_nome: string | null; servico: string
  unidade: string | null; periodicidade: string | null; contratado: number; realizado: number
  projetado_fim: number | null; saldo: number; pct: number | null; ritmo_dia: number | null
  dias_restantes: number | null; situacao: SituacaoEc; alerta_ultrapassar: boolean; rota: string
}
type EcResposta = { ok: boolean; gerado_em?: string; mes?: string; resumo: { total: number; estourado: number; vai_estourar: number; risco: number; no_prazo: number; alertas: number }; itens: EcItem[] }

// Sugestão de responsável e prazo (tela 108 · req 8b4af015) — fn_pm_sugestao_responsavel (já na main)
type SugMembro = {
  equipe_id: string; user_id: string | null; nome: string; cargo: string | null; setor: string | null
  jornada_dia: number; carga_horas: number; jobs_ativos: number; dias_fila: number
  livre_em: string | null; prazo_sugerido: string | null; rota: string
}
type SugResposta = { ok: boolean; gerado_em?: string; horas_novo_job: number | null; total_membros: number; sugerido: SugMembro | null; membros: SugMembro[] }

const SIT_LABEL: Record<Situacao, string> = { no_prazo: 'No prazo', risco: 'Risco', vai_estourar: 'Vai estourar', sem_ritmo: 'Sem ritmo' }
const SIT_COR: Record<Situacao, string> = {
  no_prazo: 'var(--ps-verde)', risco: 'var(--ps-amarelo)', vai_estourar: 'var(--ps-vermelho)', sem_ritmo: 'var(--ps-texto-suave)',
}
const EC_LABEL: Record<SituacaoEc, string> = { no_prazo: 'No prazo', risco: 'Risco', vai_estourar: 'Vai estourar', estourado: 'Estourado' }
const EC_COR: Record<SituacaoEc, string> = {
  no_prazo: 'var(--ps-verde)', risco: 'var(--ps-amarelo)', vai_estourar: 'var(--ps-vermelho)', estourado: 'var(--ps-vermelho)',
}
const fmtData = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '—')
const fmtDias = (n: number | null) => (n == null ? '—' : n === 0 ? 'no prazo' : n > 0 ? `+${n} d` : `${n} d`)
const fmtHoras = (n: number) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })

const CATS: { v: Categoria | 'todas'; l: string }[] = [
  { v: 'todas', l: 'Todas' },
  { v: 'atraso', l: 'Atraso' },
  { v: 'horas', l: 'Horas' },
  { v: 'margem', l: 'Margem' },
  { v: 'sobrecarga', l: 'Sobrecarga' },
]
const AJUDA_CAT: Record<Categoria, string> = {
  atraso: 'pm.ia_preditiva.atraso', horas: 'pm.ia_preditiva.horas', margem: 'pm.ia_preditiva.margem', sobrecarga: 'pm.ia_preditiva.sobrecarga',
}
const ICONE_CAT: Record<Categoria, ReactNode> = {
  atraso: <Clock size={18} strokeWidth={1.75} aria-hidden />,
  horas: <Timer size={18} strokeWidth={1.75} aria-hidden />,
  margem: <TrendingDown size={18} strokeWidth={1.75} aria-hidden />,
  sobrecarga: <Users size={18} strokeWidth={1.75} aria-hidden />,
}

export default function IaPreditivaPage() {
  const router = useRouter()
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [resp, setResp] = useState<Resposta | null>(null)
  const [proj, setProj] = useState<ProjResposta | null>(null)
  const [ec, setEc] = useState<EcResposta | null>(null)
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [filtro, setFiltro] = useState<Categoria | 'todas'>('todas')
  const [sug, setSug] = useState<SugResposta | null>(null)
  const [sugHoras, setSugHoras] = useState('')
  const [sugLoading, setSugLoading] = useState(true)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true); setErro(null)
    const [prev, proje, ecr] = await Promise.all([
      supabase.rpc('fn_pm_previsoes', { p_company_id: empresa }),
      supabase.rpc('fn_pm_projecao_ritmo', { p_company_id: empresa }),
      supabase.rpc('fn_pm_entregas_contratado', { p_company_id: empresa }),
    ])
    if (prev.error) { setErro(erroAmigavel(prev.error, 'Não foi possível carregar as previsões. Tente de novo.')); setResp(null) } else { setResp(prev.data as Resposta) }
    if (!proje.error) setProj(proje.data as ProjResposta)
    if (!ecr.error) setEc(ecr.data as EcResposta)
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  // Sugestão de responsável: recalcula quando muda a empresa ou as horas do job novo (prazo depende das horas).
  useEffect(() => {
    if (!empresa) { setSugLoading(false); return }
    const h = Number(sugHoras.replace(',', '.'))
    const p_horas = Number.isFinite(h) && h > 0 ? h : null
    let vivo = true
    setSugLoading(true)
    const t = setTimeout(() => {
      void supabase.rpc('fn_pm_sugestao_responsavel', { p_company_id: empresa, p_horas }).then(({ data, error }) => {
        if (!vivo) return
        if (!error) setSug(data as SugResposta)
        setSugLoading(false)
      })
    }, 350)
    return () => { vivo = false; clearTimeout(t) }
  }, [empresa, sugHoras])

  const lista = useMemo(() => (resp?.previsoes ?? []).filter((p) => filtro === 'todas' || p.categoria === filtro), [resp, filtro])
  const projJobs = useMemo(() => (proj?.jobs ?? []).filter((j) => j.situacao !== 'sem_ritmo'), [proj])

  const abrir = useCallback((p: Previsao) => {
    const chave = p.ref_tipo === 'pessoa' ? 'pessoa' : 'job'
    router.push(`${p.rota}?${chave}=${p.ref_id}`)
  }, [router])

  const colunasProj: ColunaTabela<ProjJob>[] = useMemo(() => [
    { chave: 'titulo', titulo: 'Job', ajudaChave: 'pm.ia_preditiva.proj_job', larguraMin: 200,
      render: (j) => <span style={{ fontWeight: 700 }}>{j.titulo}</span> },
    { chave: 'responsavel', titulo: 'Responsável', ajudaChave: 'pm.ia_preditiva.proj_responsavel',
      render: (j) => <span style={{ color: 'var(--ps-texto-suave)' }}>{j.responsavel || '—'}</span> },
    { chave: 'data_prazo', titulo: 'Prazo', ajudaChave: 'pm.ia_preditiva.proj_prazo', alinhar: 'centro',
      render: (j) => fmtData(j.data_prazo) },
    { chave: 'data_prevista', titulo: 'Previsão', ajudaChave: 'pm.ia_preditiva.proj_prevista', alinhar: 'centro',
      render: (j) => <span style={{ fontWeight: 700 }}>{fmtData(j.data_prevista)}</span> },
    { chave: 'dias_vs_prazo', titulo: 'Folga', ajudaChave: 'pm.ia_preditiva.proj_dias', alinhar: 'centro',
      render: (j) => <span style={{ color: j.dias_vs_prazo != null && j.dias_vs_prazo > 0 ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>{fmtDias(j.dias_vs_prazo)}</span> },
    { chave: 'progresso_pct', titulo: 'Horas feitas', ajudaChave: 'pm.ia_preditiva.proj_progresso', alinhar: 'centro',
      render: (j) => (j.progresso_pct == null ? '—' : `${j.progresso_pct}%`) },
    { chave: 'margem_pct', titulo: 'Margem', ajudaChave: 'pm.ia_preditiva.proj_margem', alinhar: 'centro',
      render: (j) => (j.margem_pct == null ? '—' : <span style={{ fontWeight: 700, color: j.margem_pct < 0 ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>{j.margem_pct}%</span>) },
    { chave: 'situacao', titulo: 'Situação', ajudaChave: 'pm.ia_preditiva.proj_situacao', alinhar: 'centro',
      render: (j) => (
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: SIT_COR[j.situacao], borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{SIT_LABEL[j.situacao]}</span>
      ) },
  ], [])

  const ecItens = useMemo(() => ec?.itens ?? [], [ec])
  const colunasEc: ColunaTabela<EcItem>[] = useMemo(() => [
    { chave: 'cliente_nome', titulo: 'Cliente', ajudaChave: 'pm.ia_preditiva.ec_cliente', larguraMin: 160,
      render: (e) => <span style={{ fontWeight: 700 }}>{e.cliente_nome || '—'}</span> },
    { chave: 'servico', titulo: 'Serviço', ajudaChave: 'pm.ia_preditiva.ec_servico', larguraMin: 160,
      render: (e) => <span style={{ color: 'var(--ps-texto-suave)' }}>{e.servico}</span> },
    { chave: 'contratado', titulo: 'Contratado', ajudaChave: 'pm.ia_preditiva.ec_contratado', alinhar: 'centro',
      render: (e) => <span>{e.contratado}{e.unidade ? ` ${e.unidade}` : ''}</span> },
    { chave: 'realizado', titulo: 'Realizado', ajudaChave: 'pm.ia_preditiva.ec_realizado', alinhar: 'centro',
      render: (e) => <span style={{ fontWeight: 700 }}>{e.realizado}{e.pct != null ? ` (${e.pct}%)` : ''}</span> },
    { chave: 'projetado_fim', titulo: 'Projetado', ajudaChave: 'pm.ia_preditiva.ec_projetado', alinhar: 'centro',
      render: (e) => (e.projetado_fim == null ? '—' : <span style={{ fontWeight: 700, color: e.alerta_ultrapassar ? 'var(--ps-vermelho)' : 'var(--ps-texto)' }}>{e.projetado_fim}</span>) },
    { chave: 'situacao', titulo: 'Situação', ajudaChave: 'pm.ia_preditiva.ec_situacao', alinhar: 'centro',
      render: (e) => (
        <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: EC_COR[e.situacao], borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap' }}>{EC_LABEL[e.situacao]}</span>
      ) },
  ], [])

  const sugMembros = useMemo(() => sug?.membros ?? [], [sug])
  const colunasSug: ColunaTabela<SugMembro>[] = useMemo(() => [
    { chave: 'nome', titulo: 'Pessoa', ajudaChave: 'pm.ia_preditiva.sug', larguraMin: 180,
      render: (m) => (
        <span>
          <span style={{ fontWeight: 700 }}>{m.nome}</span>
          {m.cargo ? <span style={{ display: 'block', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>{m.cargo}</span> : null}
        </span>
      ) },
    { chave: 'carga_horas', titulo: 'Carga em aberto', ajudaChave: 'pm.ia_preditiva.sug_carga', alinhar: 'centro',
      render: (m) => (
        <span>
          <span style={{ fontWeight: 700 }}>{fmtHoras(m.carga_horas)} h</span>
          <span style={{ display: 'block', fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)' }}>{m.jobs_ativos} {m.jobs_ativos === 1 ? 'job' : 'jobs'}</span>
        </span>
      ) },
    { chave: 'livre_em', titulo: 'Livre em', ajudaChave: 'pm.ia_preditiva.sug_livre', alinhar: 'centro',
      render: (m) => fmtData(m.livre_em) },
    { chave: 'prazo_sugerido', titulo: 'Prazo sugerido', ajudaChave: 'pm.ia_preditiva.sug_prazo', alinhar: 'centro',
      render: (m) => (m.prazo_sugerido ? <span style={{ fontWeight: 700 }}>{fmtData(m.prazo_sugerido)}</span> : '—') },
  ], [])

  if (!empresa) {
    return (
      <PaginaPremium titulo="Previsões" subtitulo="Alertas ANTES do problema, do dado real dos jobs." ajudaChave="pm.ia_preditiva.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as previsões da operação." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Previsões"
      subtitulo="Alertas ANTES do problema: atraso, horas estouradas, margem em risco e sobrecarga — do dado real dos jobs. Clique para abrir o registro."
      ajudaChave="pm.ia_preditiva.tela"
    >
      <FaixaKpi
        carregando={loading}
        itens={[
          { rotulo: 'Previsões', valor: String(resp?.resumo.total ?? 0), ajudaChave: 'pm.ia_preditiva.resumo' },
          { rotulo: 'Severidade alta', valor: String(resp?.resumo.alto ?? 0), ajudaChave: 'pm.ia_preditiva.severidade' },
          { rotulo: 'Severidade média', valor: String(resp?.resumo.medio ?? 0), ajudaChave: 'pm.ia_preditiva.severidade' },
        ]}
      />

      {/* Filtro por tipo */}
      <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
        <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', fontWeight: 600 }}>
          Filtrar por tipo<AjudaCampo chave="pm.ia_preditiva.filtro" />
        </span>
        {CATS.map((c) => {
          const ativo = filtro === c.v
          return (
            <button
              key={c.v}
              type="button"
              onClick={() => setFiltro(c.v)}
              data-testid={`iapred-filtro-${c.v}`}
              aria-pressed={ativo}
              style={{
                border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`,
                background: ativo ? 'var(--ps-estrutura)' : 'var(--ps-superficie)',
                color: ativo ? 'var(--ps-contraste, var(--ps-fundo))' : 'var(--ps-texto)',
                borderRadius: 999,
                padding: '6px 14px',
                fontSize: 'var(--ps-fs-sm, 14px)',
                fontWeight: 600,
                cursor: 'pointer',
                minHeight: 36,
              }}
            >
              {c.l}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div style={{ padding: 'var(--ps-space-6, 32px)', textAlign: 'center', color: 'var(--ps-texto-suave)' }}>Analisando os jobs…</div>
      ) : erro ? (
        <ErroAmigavel titulo="Não foi possível gerar as previsões" descricao={erro} aoTentar={() => void carregar()} />
      ) : lista.length === 0 ? (
        <div data-testid="iapred-vazio">
          <EstadoVazio
            titulo={resp && resp.resumo.total > 0 ? 'Nenhuma previsão deste tipo' : 'Operação no ritmo'}
            descricao={resp && resp.resumo.total > 0 ? 'Troque o filtro para ver as previsões de outras categorias.' : 'Nenhum risco previsto agora. Confira se os jobs têm prazo e horas estimadas para as previsões ficarem mais precisas.'}
          />
        </div>
      ) : (
        <div className="flex flex-col" style={{ gap: 'var(--ps-space-3, 12px)' }}>
          {lista.map((p, i) => {
            const cor = p.severidade === 'alto' ? 'var(--ps-vermelho)' : 'var(--ps-amarelo)'
            return (
              <div
                key={`${p.ref_id}-${i}`}
                data-testid={`iapred-item-${p.categoria}`}
                className="flex items-start flex-wrap"
                style={{
                  background: 'var(--ps-superficie)',
                  border: '1px solid var(--ps-borda)',
                  borderLeft: `4px solid ${cor}`,
                  borderRadius: 'var(--ps-raio-cartao, 12px)',
                  padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)',
                  gap: 'var(--ps-space-3, 12px)',
                }}
              >
                <span style={{ color: 'var(--ps-icone)', marginTop: 2 }} aria-hidden>{ICONE_CAT[p.categoria]}</span>
                <div style={{ flex: '1 1 260px', minWidth: 220 }}>
                  <div className="inline-flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2, 8px)' }}>
                    <span style={{ fontWeight: 700 }}>{p.titulo}</span>
                    <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', fontWeight: 800, textTransform: 'uppercase', color: 'var(--ps-contraste, var(--ps-fundo))', background: cor, borderRadius: 999, padding: '2px 8px' }}>{p.severidade}</span>
                    <AjudaCampo chave={AJUDA_CAT[p.categoria]} />
                  </div>
                  <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', marginTop: 3 }}>{p.detalhe}</div>
                </div>
                <button
                  type="button"
                  onClick={() => abrir(p)}
                  data-testid={`iapred-abrir-${p.ref_id}`}
                  className="inline-flex items-center"
                  style={{
                    gap: 'var(--ps-space-1, 4px)',
                    background: 'transparent',
                    border: '1px solid var(--ps-estrutura)',
                    color: 'var(--ps-estrutura)',
                    borderRadius: 'var(--ps-raio-botao, 8px)',
                    padding: '6px 14px',
                    fontSize: 'var(--ps-fs-sm, 14px)',
                    fontWeight: 700,
                    cursor: 'pointer',
                    minHeight: 38,
                    alignSelf: 'center',
                  }}
                >
                  Abrir<ArrowRight size={16} strokeWidth={2} aria-hidden /><AjudaCampo chave="pm.ia_preditiva.abrir" />
                </button>
              </div>
            )
          })}
        </div>
      )}

      {/* Margem antes de aceitar (tela 108 · req 8b4af015) — simulador: o job cabe no fee? (fn_pm_margem_antes_aceitar) */}
      <BlocoMargemAntesAceitar empresa={empresa} />

      {/* Risco do dia (tela 108 · req 8b4af015) — os jobs ativos que precisam de atenção hoje (fn_pm_risco_diario) */}
      <BlocoRiscoDia empresa={empresa} />

      {/* Projeção pelo ritmo (tela 108 · req db94c1ef) — data prevista + margem por job ativo */}
      <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
        <div className="inline-flex items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, margin: 0 }}>Projeção pelo ritmo</h2>
          <AjudaCampo chave="pm.ia_preditiva.proj" />
        </div>
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', margin: '0 0 var(--ps-space-4, 16px)' }}>
          A partir do ritmo de horas de cada job ativo, a data prevista de entrega e a classificação em no prazo, risco ou vai estourar — com a margem prevista. Clique para abrir o job.
        </p>

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Jobs com ritmo', valor: String((proj?.resumo.total ?? 0) - (proj?.resumo.sem_ritmo ?? 0)), ajudaChave: 'pm.ia_preditiva.proj' },
            { rotulo: 'Vai estourar', valor: String(proj?.resumo.vai_estourar ?? 0), ajudaChave: 'pm.ia_preditiva.proj_situacao' },
            { rotulo: 'Em risco', valor: String(proj?.resumo.risco ?? 0), ajudaChave: 'pm.ia_preditiva.proj_situacao' },
            { rotulo: 'No prazo', valor: String(proj?.resumo.no_prazo ?? 0), ajudaChave: 'pm.ia_preditiva.proj_situacao' },
          ]}
        />

        <div style={{ marginTop: 'var(--ps-space-4, 16px)' }}>
          <TabelaPremium<ProjJob>
            colunas={colunasProj}
            linhas={projJobs}
            chaveLinha={(j) => j.job_id}
            carregando={loading}
            acoesPrimarias={[{ rotulo: 'Abrir', icone: <ArrowRight size={16} strokeWidth={2} aria-hidden />, onClick: (j) => router.push(`${j.rota}?job=${j.job_id}`) }]}
            vazio={
              <EstadoVazio
                titulo={proj && proj.resumo.sem_ritmo > 0 ? 'Jobs ainda sem ritmo para projetar' : 'Nenhum job ativo para projetar'}
                descricao="A projeção precisa de prazo, horas estimadas e horas já lançadas. Lance horas nos jobs ativos para a previsão aparecer."
              />
            }
          />
        </div>
      </section>

      {/* Entregas × contratado (tela 108 · req db94c1ef) — quanto do contratado já foi entregue e a projeção de fim do mês */}
      <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
        <div className="inline-flex items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, margin: 0 }}>Entregas × contratado</h2>
          <AjudaCampo chave="pm.ia_preditiva.ec" />
        </div>
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', margin: '0 0 var(--ps-space-4, 16px)' }}>
          Por item do contrato, o que foi contratado no mês, o que já foi entregue e a projeção de fim do mês pelo ritmo — para avisar antes de ultrapassar ou ficar devendo. Clique para abrir o contratado × realizado.
        </p>

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: 'Itens', valor: String(ec?.resumo.total ?? 0), ajudaChave: 'pm.ia_preditiva.ec' },
            { rotulo: 'Vão ultrapassar', valor: String((ec?.resumo.estourado ?? 0) + (ec?.resumo.vai_estourar ?? 0)), ajudaChave: 'pm.ia_preditiva.ec_situacao' },
            { rotulo: 'Em risco', valor: String(ec?.resumo.risco ?? 0), ajudaChave: 'pm.ia_preditiva.ec_situacao' },
            { rotulo: 'No prazo', valor: String(ec?.resumo.no_prazo ?? 0), ajudaChave: 'pm.ia_preditiva.ec_situacao' },
          ]}
        />

        <div style={{ marginTop: 'var(--ps-space-4, 16px)' }}>
          <TabelaPremium<EcItem>
            colunas={colunasEc}
            linhas={ecItens}
            chaveLinha={(e) => e.item_id}
            carregando={loading}
            acoesPrimarias={[{ rotulo: 'Abrir', icone: <ArrowRight size={16} strokeWidth={2} aria-hidden />, onClick: (e) => router.push(e.rota) }]}
            vazio={
              <EstadoVazio
                titulo="Nenhum item de contrato no mês"
                descricao="A visão usa os itens dos contratos ativos com quantidade contratada no mês. Cadastre os itens do contrato para acompanhar entregue × contratado."
              />
            }
          />
        </div>
      </section>

      {/* Sugestão de responsável e prazo (tela 108 · req 8b4af015) — para quem mandar o próximo job e que prazo combinar (fn_pm_sugestao_responsavel) */}
      <section style={{ marginTop: 'var(--ps-space-6, 32px)' }}>
        <div className="inline-flex items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
          <h2 style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, margin: 0 }}>Sugestão de responsável e prazo</h2>
          <AjudaCampo chave="pm.ia_preditiva.sug" />
        </div>
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', margin: '0 0 var(--ps-space-4, 16px)' }}>
          Quem está com menos trabalho na fila aparece primeiro — a melhor pessoa para pegar o próximo job sem sobrecarregar ninguém. Informe as horas do job novo para ver o prazo que cada um consegue cumprir.
        </p>

        <div className="flex items-center flex-wrap" data-ajuda="pm.ia_preditiva.sug_horas" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-4, 16px)' }}>
          <label htmlFor="sug-horas" className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto)', fontWeight: 600, gap: 'var(--ps-space-1, 4px)' }}>
            Horas do job novo<AjudaCampo chave="pm.ia_preditiva.sug_horas" />
          </label>
          <input
            id="sug-horas"
            type="number"
            min={0}
            step="0.5"
            inputMode="decimal"
            value={sugHoras}
            onChange={(e) => setSugHoras(e.target.value)}
            placeholder="opcional"
            data-testid="sug-horas"
            style={{ width: 120, border: '1px solid var(--ps-borda)', background: 'var(--ps-superficie)', color: 'var(--ps-texto)', borderRadius: 'var(--ps-raio-botao, 8px)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm, 14px)', minHeight: 38 }}
          />
        </div>

        {sug?.sugerido ? (
          <div
            data-testid="sug-sugerido"
            style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderLeft: '4px solid var(--ps-verde)', borderRadius: 'var(--ps-raio-cartao, 12px)', padding: 'var(--ps-space-3, 12px) var(--ps-space-4, 16px)', marginBottom: 'var(--ps-space-4, 16px)' }}
          >
            <div style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave)', fontWeight: 600, textTransform: 'uppercase' }}>Sugestão</div>
            <div style={{ fontSize: 'var(--ps-fs-lg, 18px)', fontWeight: 800, color: 'var(--ps-texto)' }}>{sug.sugerido.nome}</div>
            <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', marginTop: 2 }}>
              {fmtHoras(sug.sugerido.carga_horas)} h em aberto · fica livre em {fmtData(sug.sugerido.livre_em)}
              {sug.sugerido.prazo_sugerido ? <> · este job pronto em <strong style={{ color: 'var(--ps-texto)' }}>{fmtData(sug.sugerido.prazo_sugerido)}</strong></> : null}
            </div>
          </div>
        ) : null}

        <TabelaPremium<SugMembro>
          colunas={colunasSug}
          linhas={sugMembros}
          chaveLinha={(m) => m.equipe_id}
          carregando={sugLoading}
          vazio={
            <EstadoVazio
              titulo="Nenhuma pessoa na equipe ativa"
              descricao="Cadastre a equipe em Equipe para o painel sugerir o responsável e o prazo do próximo job."
            />
          }
        />
      </section>
    </PaginaPremium>
  )
}
