'use client'
// MARGEM POR JOB (P&M). valor_job − custo (Σ agency_timesheet.custo_total) → lucro/margem. Semáforo.
// CEO 01/10: sem custo/hora não há lucro — a tela pede para cadastrar o custo da hora (regra em src/lib/pm/margem.ts).
// Auditoria P&M 31/10: quem vê salário cadastra o custo/hora da equipe SEM sair da tela (editor inline), para zerar os
// jobs sem custo; e a coluna Margem diferencia PREJUÍZO REAL (custo apurado) de CUSTO ESTIMADO (ainda sem apontamento).
// Onda 1 da P&M da Pdois (Parte S): a mesma margem vista por job, cliente, serviço ou fee (contrato) —
// regra em agruparMargem (src/lib/pm/margem.ts). Escopo por company_id (RD-45).
// RD-106 (CEO 28/11): casco PaginaPremium + kit + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem
// emoji como ícone. Code: desenvolvedor_4_g.
import { Fragment, useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { calcularMargem, totaisMargem, agruparMargem, type ApontamentoMargem, type DimensaoMargem } from '@/lib/pm/margem'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { carregarCustosEquipe } from '@/lib/pm/equipeCustos'
import { parseNumBR } from '@/lib/num'

const TEXTM = 'var(--ps-texto-suave)'
const VERDE = 'var(--ps-verde)', AMBAR = 'var(--ps-amarelo)', VERMELHO = 'var(--ps-vermelho)'
const brl = (v: number) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// Perda maior que o próprio valor do job (margem <= -100%) vira rótulo "Prejuízo" em vez de um
// número extremo tipo -2042% (auditoria P&M 31/10). O lucro em R$ (negativo) segue mostrado ao lado.
const fmtMargem = (m: number) => (m <= -100 ? 'Prejuízo' : `${m.toFixed(1)}%`)

type Job = { id: string; titulo: string; numero: string | null; valor_job: number | null; custo_estimado: number | null; status: string; cliente_id: string | null; servico_id: string | null; fee_id: string | null; contrato_id: string | null }
type Nome = { id: string; nome: string }
type Contrato = { id: string; cliente_id: string | null; tipo: string | null; status: string | null }
type Cli = { id: string; nome: string; nome_fantasia: string | null }
// custo_hora por pessoa só para quem vê salário (fn_pm_equipe_custos, LGPD 03/10); os demais veem só os totais
type Membro = { id: string; nome: string; custo_hora: number | null }
// custo do mês por fonte (fn_pm_job_margem #6625): o que falta vincular + a mídia que aguarda a Z3 (RD-38)
type CustoFonte = {
  nao_vinculado_mes: { n: number; valor: number; periodo: { ini: string; fim: string } }
  midia: { disponivel: boolean; motivo: string }
}
// composição do custo MEDIDO por job (fn_pm_job_margem.jobs): horas apontadas + terceiros de evento + terceiros
// vinculados (#6590). A mídia (PI/Z3) ainda não entra — mostra o selo "dado não disponível". Detalhe de leitura:
// abre a composição de onde vem o custo real do job, sem mexer no cálculo da coluna Custo.
type JobFonte = { horas: number; custo_horas: number; terceiros_evento: number; terceiros_vinculados: number; custo_total: number }

// onde se cadastra o custo da hora: tela Equipe do P&M (custo/hora por pessoa)
const ROTA_CUSTO_HORA = '/dashboard/pm/equipe'
// onde se enxergam os títulos a pagar do mês para ligar ao job (vínculo custo → job, #6590)
const ROTA_PAGAR = '/dashboard/financeiro/pagar'
const MESES_BR = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']
// 'YYYY-MM-DD' → 'nov/2026' sem passar por Date (evita deslocamento de fuso no limite do mês)
const mesBR = (iso: string) => { const [y, m] = (iso || '').split('-'); const i = Number(m) - 1; return i >= 0 && i < 12 ? `${MESES_BR[i]}/${y}` : (iso || '') }

const DIMENSOES: { v: DimensaoMargem; l: string }[] = [
  { v: 'job', l: 'Job' }, { v: 'cliente', l: 'Cliente' }, { v: 'servico', l: 'Serviço' }, { v: 'fee', l: 'Fee' },
]
const SEM_GRUPO: Record<DimensaoMargem, string> = { job: '—', cliente: 'Sem cliente', servico: 'Sem serviço', fee: 'Fora de fee (avulso)' }

export default function MargemJobPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [jobs, setJobs] = useState<Job[]>([]); const [ts, setTs] = useState<ApontamentoMargem[]>([]); const [clientes, setClientes] = useState<Cli[]>([])
  const [membros, setMembros] = useState<Membro[]>([])
  const [podeVer, setPodeVer] = useState(false)
  const [loading, setLoading] = useState(true)
  const [servicos, setServicos] = useState<Nome[]>([]); const [contratos, setContratos] = useState<Contrato[]>([])
  const [dim, setDim] = useState<DimensaoMargem>('job')
  // editor inline do custo/hora (só para quem vê salário): id da pessoa → texto digitado
  const [custoEdit, setCustoEdit] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)
  const [msgSalvar, setMsgSalvar] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [custoFonte, setCustoFonte] = useState<CustoFonte | null>(null)
  // composição do custo medido por job (fn_pm_job_margem.jobs) e quais linhas estão com a composição aberta
  const [custoPorJob, setCustoPorJob] = useState<Record<string, JobFonte>>({})
  const [midiaMotivo, setMidiaMotivo] = useState<string>('aguardando PI autorizado (Z3)')
  const [abertos, setAbertos] = useState<Set<string>>(new Set())
  const alternar = useCallback((id: string) => setAbertos((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n }), [])

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [j, t, c, m, custos, sv, co, jm] = await Promise.all([
      supabase.from('agency_jobs').select('id, titulo, numero, valor_job, custo_estimado, status, cliente_id, servico_id, fee_id, contrato_id').eq('company_id', empresa).is('excluido_em', null).order('created_at', { ascending: false }).limit(1000), // RD-98 (exclusão rastreável): não mostra job soft-deleted. PostgREST corta em 1000: sem ordem, o job mais novo some quando a empresa passa disso
      supabase.rpc('fn_pm_job_custos', { p_company_id: empresa }), // agregado por job; ninguém lê custo/hora por pessoa direto (LGPD)
      supabase.from('agency_clientes').select('id, nome, nome_fantasia').eq('company_id', empresa),
      supabase.from('agency_equipe').select('id, nome').eq('company_id', empresa).eq('ativo', true).order('nome'),
      carregarCustosEquipe(supabase, empresa),
      supabase.from('agency_servico').select('id, nome').eq('company_id', empresa),
      supabase.from('agency_contratos').select('id, cliente_id, tipo, status').eq('company_id', empresa),
      supabase.rpc('fn_pm_job_margem', { p_company_id: empresa }), // #6625: custo do mês por fonte (não vinculado + mídia Z3)
    ])
    setServicos((sv.data ?? []) as Nome[]); setContratos((co.data ?? []) as Contrato[])
    const jmd = (jm.data ?? null) as (CustoFonte & { ok?: boolean; jobs?: (JobFonte & { job_id: string })[] }) | null
    setCustoFonte(jmd && jmd.ok !== false && jmd.nao_vinculado_mes ? jmd : null)
    // mapa job_id → composição medida (horas + terceiros). RD-38: só o que a função devolve; mídia fica como selo.
    const mapa: Record<string, JobFonte> = {}
    for (const r of (jmd?.jobs ?? [])) {
      mapa[r.job_id] = {
        horas: Number(r.horas) || 0, custo_horas: Number(r.custo_horas) || 0,
        terceiros_evento: Number(r.terceiros_evento) || 0, terceiros_vinculados: Number(r.terceiros_vinculados) || 0,
        custo_total: Number(r.custo_total) || 0,
      }
    }
    setCustoPorJob(mapa)
    setMidiaMotivo(jmd?.midia?.motivo ?? 'aguardando PI autorizado (Z3)')
    setJobs((j.data ?? []) as Job[]); setTs(((t.data ?? []) as { job_id: string; horas: number; tem_custo: boolean; custo_total: number }[]).map((r) => ({ job_id: r.job_id, horas: Number(r.horas), tem_custo: r.tem_custo, custo_total: Number(r.custo_total) })) as ApontamentoMargem[]); setClientes((c.data ?? []) as Cli[])
    setPodeVer(custos.podeVer)
    setMembros(((m.data ?? []) as { id: string; nome: string }[]).map((x) => ({ ...x, custo_hora: custos.custos.get(x.id) ?? null })))
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const nomeCli = (id: string | null) => { const c = clientes.find((x) => x.id === id); return c ? (c.nome_fantasia ?? c.nome) : '—' }
  const linhas = useMemo(() => jobs.map((j) => {
    const m = calcularMargem(j, ts)
    const tom = m.margem == null ? TEXTM : m.margem >= 50 ? VERDE : m.margem >= 25 ? AMBAR : VERMELHO
    return { j, ...m, tom }
  }).sort((a, b) => (a.margem ?? -1e9) - (b.margem ?? -1e9)), [jobs, ts])

  const tot = useMemo(() => totaisMargem(linhas), [linhas])
  // fee = contrato do job (fee_id; job antigo só tem contrato_id)
  const chaveDe = (j: Job): string | null => dim === 'cliente' ? j.cliente_id : dim === 'servico' ? j.servico_id : (j.fee_id ?? j.contrato_id)
  const nomeGrupo = (id: string | null): string => {
    if (!id) return SEM_GRUPO[dim]
    if (dim === 'cliente') return nomeCli(id)
    if (dim === 'servico') return servicos.find((x) => x.id === id)?.nome ?? 'Serviço'
    const c = contratos.find((x) => x.id === id)
    return c ? `${nomeCli(c.cliente_id)} · ${c.tipo === 'projeto' ? 'projeto' : 'fee'}${c.status && c.status !== 'ativo' ? ` (${c.status})` : ''}` : 'Fee'
  }
  const grupos = useMemo(() => dim === 'job' ? [] : agruparMargem(linhas.map((l) => ({ chave: chaveDe(l.j), linha: l }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linhas, dim])
  // quem está sem custo/hora é dado por pessoa: só aparece para quem vê salário
  const semCustoHoraMembros = useMemo(() => podeVer ? membros.filter((m) => !(Number(m.custo_hora ?? 0) > 0)) : [], [podeVer, membros])
  const semCustoHora = semCustoHoraMembros.map((m) => m.nome)

  // grava o custo/hora inline pelo MESMO caminho da tela Equipe (RLS por empresa; direito de UPDATE da coluna é de quem
  // vê salário). A leitura do valor continua só pela função protegida — aqui só gravamos o que o usuário digitou.
  const salvarCustos = useCallback(async () => {
    if (!empresa) return
    const alvos = Object.entries(custoEdit)
      .map(([id, v]) => ({ id, v: v.trim() === '' ? NaN : (parseNumBR(v) ?? NaN) })) // aceita vírgula e milhar BR (#5660)
      .filter((x) => Number.isFinite(x.v) && x.v > 0)
    if (alvos.length === 0) { setMsgSalvar({ tipo: 'erro', texto: 'Informe um custo/hora maior que zero em pelo menos uma pessoa.' }); return }
    setSalvando(true); setMsgSalvar(null)
    try {
      for (const a of alvos) {
        const { error } = await supabase.from('agency_equipe').update({ custo_hora: a.v }).eq('id', a.id).eq('company_id', empresa)
        if (error) throw error
      }
      setMsgSalvar({ tipo: 'ok', texto: alvos.length === 1 ? 'Custo/hora salvo. Margem recalculada.' : `${alvos.length} custos/hora salvos. Margem recalculada.` })
      setCustoEdit({})
      await carregar()
    } catch (e) {
      setMsgSalvar({ tipo: 'erro', texto: `Não foi possível salvar: ${(e as { message?: string })?.message ?? 'erro'}.` })
    } finally {
      setSalvando(false)
    }
  }, [empresa, custoEdit, carregar])

  if (!empresa) {
    return (
      <PaginaPremium titulo="Margem por Job" subtitulo="Valor − custo das horas apontadas." ajudaChave="pm.margem.tela">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver a margem dos jobs." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Margem por Job"
      subtitulo="Valor − custo (horas apontadas × custo/hora). Custo estimado quando não há apontamento."
      ajudaChave="pm.margem.tela"
    >
      {(tot.semCustoHora > 0 || semCustoHora.length > 0) && (
        <div data-testid="margem-aviso-custo-hora" style={{ background: 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)', border: '1px solid var(--ps-destaque)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', marginBottom: 'var(--ps-space-3)', fontSize: 'var(--ps-fs-sm)' }}>
          <div className="inline-flex items-center"><b>Cadastre o custo da hora da equipe.</b><AjudaCampo chave="pm.equipe.custo_hora" /></div>{' '}
          {tot.semCustoHora > 0
            ? <>Há {tot.semCustoHora === 1 ? '1 job com horas apontadas' : `${tot.semCustoHora} jobs com horas apontadas`} por quem não tem custo/hora — sem isso o lucro sairia igual ao valor do job.</>
            : <>Sem custo/hora, as horas apontadas por essas pessoas não entram no custo do job.</>}

          {/* editor inline: quem vê salário informa o custo/hora de cada pessoa sem sair da tela (auditoria 31/10) */}
          {podeVer && semCustoHoraMembros.length > 0 ? (
            <div data-testid="margem-custo-inline" style={{ marginTop: 10, background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '10px 12px' }}>
              <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 8 }}>Informe o custo/hora de cada pessoa sem custo cadastrado:</div>
              <div className="flex flex-col" style={{ gap: 8 }}>
                {semCustoHoraMembros.map((m) => (
                  <label key={m.id} className="flex items-center flex-wrap" style={{ gap: 8 }}>
                    <span className="inline-flex items-center" style={{ flex: '1 1 160px', minWidth: 140, fontWeight: 600 }}>{m.nome}<AjudaCampo chave="pm.equipe.custo_hora" /></span>
                    <span className="inline-flex items-center" style={{ gap: 4 }}>
                      {/* #6874 · máscara R$ ao digitar; parseNumBR já aceita "R$ 12,50" no salvar */}
                      <CampoMoeda
                        testId={`margem-custo-input-${m.id}`}
                        value={custoEdit[m.id] ?? ''}
                        onChange={(mascarado) => setCustoEdit((prev) => ({ ...prev, [m.id]: mascarado }))}
                        placeholder="R$ 0,00"
                        style={{ width: 120, minHeight: 40, border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)' }}
                      />
                      <span style={{ color: TEXTM, fontSize: 'var(--ps-fs-xs)' }}>/h</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-3)', marginTop: 10 }}>
                <button type="button" onClick={() => void salvarCustos()} disabled={salvando} data-testid="margem-custo-salvar"
                  style={{ background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '8px 16px', fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1, minHeight: 40 }}>
                  {salvando ? 'Salvando…' : 'Salvar custo/hora'}
                </button>
                <a href={ROTA_CUSTO_HORA} data-testid="margem-cadastrar-custo-hora" style={{ color: 'var(--ps-texto)', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', textDecoration: 'underline' }}>
                  Abrir a tela Equipe →
                </a>
                {msgSalvar && <span data-testid="margem-custo-msg" style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: msgSalvar.tipo === 'ok' ? VERDE : VERMELHO }}>{msgSalvar.texto}</span>}
              </div>
            </div>
          ) : (
            <>
              {semCustoHora.length > 0 && <div style={{ color: TEXTM, marginTop: 4 }}>Sem custo/hora: {semCustoHora.join(', ')}.</div>}
              <div style={{ marginTop: 8 }}>
                <a href={ROTA_CUSTO_HORA} data-testid="margem-cadastrar-custo-hora" style={{ display: 'inline-block', background: 'var(--ps-estrutura)', color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontWeight: 700, textDecoration: 'none' }}>
                  Cadastrar custo da hora →
                </a>
                <span style={{ color: TEXTM, marginLeft: 8, fontSize: 'var(--ps-fs-xs)' }}>Tela Equipe: em cada pessoa, campo &quot;Custo/hora (R$)&quot;.</span>
              </div>
            </>
          )}
        </div>
      )}

      <FaixaKpi
        itens={[
          { rotulo: 'Valor total', valor: brl(tot.valor), ajudaChave: 'pm.margem.kpi_valor' },
          { rotulo: 'Custo total', valor: brl(tot.custo), ajudaChave: 'pm.margem.kpi_custo' },
          { rotulo: 'Lucro', valor: <span style={{ color: tot.lucro >= 0 ? VERDE : VERMELHO }}>{brl(tot.lucro)}</span>, ajudaChave: 'pm.margem.kpi_lucro' },
          { rotulo: 'Margem geral', valor: <span style={{ color: tot.margem >= 50 ? VERDE : tot.margem >= 25 ? AMBAR : VERMELHO }}>{`${tot.margem.toFixed(1)}%`}</span>, ajudaChave: 'pm.margem.kpi_margem' },
        ]}
      />
      {(tot.semCustoHora + tot.semCusto) > 0 && (
        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 6 }} data-testid="margem-fora-do-total">
          {tot.semCustoHora + tot.semCusto} job(s) sem custo completo não entram no lucro nem na margem acima.
        </div>
      )}
      {/* legenda: distingue a margem apurada (custo real) da estimada (custo previsto, ainda sem apontamento) */}
      <div className="inline-flex items-center flex-wrap" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginBottom: 'var(--ps-space-3)', gap: 14 }} data-testid="margem-legenda">
        <span className="inline-flex items-center"><span style={{ color: VERDE, fontWeight: 700, marginRight: 4 }}>●</span>margem apurada (custo real)</span>
        <span className="inline-flex items-center"><span style={{ color: AMBAR, fontWeight: 700, marginRight: 4 }}>◍</span>estimada (custo previsto, sem apontamento)<AjudaCampo chave="pm.margem.col_custo" /></span>
      </div>

      {/* Custo do mês por fonte (fn_pm_job_margem #6625): o que falta vincular + a mídia que aguarda a Z3 (RD-38).
          Painel só de leitura, aditivo à margem acima — não altera o cálculo da tabela. */}
      {custoFonte && (
        <div data-testid="margem-custo-fonte" className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px,1fr))', gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }}>
          <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
            <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>
              Custo de terceiros não vinculado no mês<AjudaCampo chave="pm.margem.nao_vinculado" />
            </div>
            {custoFonte.nao_vinculado_mes.n > 0 ? (
              <>
                <div style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, color: 'var(--ps-texto)', marginTop: 2 }} data-testid="margem-nao-vinculado-valor">{brl(custoFonte.nao_vinculado_mes.valor)}</div>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                  {custoFonte.nao_vinculado_mes.n} {custoFonte.nao_vinculado_mes.n === 1 ? 'título' : 'títulos'} de {mesBR(custoFonte.nao_vinculado_mes.periodo.ini)} ainda sem job — fora da margem até vincular.
                </div>
                <a href={ROTA_PAGAR} data-testid="margem-nao-vinculado-link" style={{ display: 'inline-block', marginTop: 8, color: 'var(--ps-texto)', fontWeight: 700, fontSize: 'var(--ps-fs-xs)', textDecoration: 'underline' }}>
                  Ver títulos a pagar →
                </a>
              </>
            ) : (
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: VERDE, fontWeight: 600, marginTop: 6 }} data-testid="margem-nao-vinculado-zero">Tudo vinculado: nenhum título de {mesBR(custoFonte.nao_vinculado_mes.periodo.ini)} ficou fora da margem.</div>
            )}
          </div>
          <div style={{ background: 'var(--ps-superficie)', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
            <div className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700 }}>
              Custo de mídia (PI)<AjudaCampo chave="pm.margem.midia" />
            </div>
            {custoFonte.midia.disponivel ? (
              <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, marginTop: 6 }}>Incluído no custo do job.</div>
            ) : (
              <div data-testid="margem-midia-selo" style={{ marginTop: 6 }}>
                <span style={{ display: 'inline-block', border: '1px solid var(--ps-amarelo)', color: AMBAR, borderRadius: 999, padding: '3px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }}>
                  Dado ainda não disponível
                </span>
                <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 6 }}>{custoFonte.midia.motivo}. Não estimado e não zerado: entra na margem quando o PI autorizado passar a gerar o custo.</div>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center flex-wrap" style={{ gap: 'var(--ps-space-2)', marginBottom: 'var(--ps-space-3)' }} data-testid="margem-ver-por">
        <span className="inline-flex items-center" style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, fontWeight: 700 }}>Ver margem por<AjudaCampo chave="pm.margem.ver_por" /></span>
        {DIMENSOES.map((d) => {
          const ativo = dim === d.v
          return (
            <button key={d.v} type="button" onClick={() => setDim(d.v)} data-testid={`margem-dim-${d.v}`} aria-pressed={ativo}
              style={{ border: `1px solid ${ativo ? 'var(--ps-estrutura)' : 'var(--ps-borda)'}`, background: ativo ? 'var(--ps-estrutura)' : 'var(--ps-superficie)', color: ativo ? 'var(--ps-contraste, var(--ps-fundo))' : 'var(--ps-texto)', borderRadius: 999, padding: '6px 14px', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, cursor: 'pointer', minHeight: 36 }}>
              {d.l}
            </button>
          )
        })}
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM }}>Carregando…</div>
        : linhas.length === 0 ? <EstadoVazio titulo="Sem jobs ainda" descricao="Quando houver jobs com valor e custo, a margem de cada um aparece aqui." />
        : dim !== 'job' ? (
          <div style={{ overflowX: 'auto', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', background: 'var(--ps-superficie)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
              <thead style={{ background: 'var(--ps-fundo)' }}><tr><Th chave="pm.margem.col_dimensao">{DIMENSOES.find((d) => d.v === dim)?.l}</Th><Th chave="pm.margem.col_jobs">Jobs</Th><Th chave="pm.margem.col_valor">Valor</Th><Th chave="pm.margem.col_custo">Custo</Th><Th chave="pm.margem.col_lucro">Lucro</Th><Th chave="pm.margem.grupo">Margem</Th></tr></thead>
              <tbody>
                {grupos.map((g) => {
                  const tom = g.margem == null ? TEXTM : g.margem >= 50 ? VERDE : g.margem >= 25 ? AMBAR : VERMELHO
                  return (
                    <tr key={g.chave ?? 'sem'} style={{ borderTop: '1px solid var(--ps-borda)' }} data-testid={`margem-grupo-${g.chave ?? 'sem'}`}>
                      <Td><b>{nomeGrupo(g.chave)}</b></Td>
                      <Td style={{ color: TEXTM }}>{g.jobs}{g.pendentes > 0 && <span style={{ fontSize: 'var(--ps-fs-xs)', color: AMBAR }}> · {g.pendentes} sem custo</span>}</Td>
                      {g.margem == null ? (
                        <Td colSpan={4} style={{ color: TEXTM }}>Sem custo lançado nos jobs deste grupo</Td>
                      ) : (<>
                        <Td>{brl(g.valor)}</Td>
                        <Td>{brl(g.custo)}</Td>
                        <Td style={{ color: g.lucro >= 0 ? VERDE : VERMELHO, fontWeight: 700 }}>{brl(g.lucro)}</Td>
                        <Td><span style={{ fontWeight: 700, color: tom }}>● {fmtMargem(g.margem)}</span></Td>
                      </>)}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-cartao)', background: 'var(--ps-superficie)' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 620 }}>
              <thead style={{ background: 'var(--ps-fundo)' }}><tr><Th chave="pm.margem.col_job">Job</Th><Th chave="pm.margem.col_cliente">Cliente</Th><Th chave="pm.margem.col_valor">Valor</Th><Th chave="pm.margem.col_custo">Custo</Th><Th chave="pm.margem.col_lucro">Lucro</Th><Th chave="pm.margem.grupo">Margem</Th></tr></thead>
              <tbody>
                {linhas.map((l) => {
                  const cf = custoPorJob[l.j.id]
                  // composição só quando a função mediu alguma fonte de custo real desse job (horas ou terceiros)
                  const temComp = !!cf && (cf.custo_horas > 0 || cf.terceiros_evento > 0 || cf.terceiros_vinculados > 0)
                  const aberto = abertos.has(l.j.id)
                  return (
                  <Fragment key={l.j.id}>
                  <tr style={{ borderTop: '1px solid var(--ps-borda)' }} data-testid={`margem-job-${l.j.id}`}>
                    <Td><b>{l.j.titulo}</b></Td>
                    <Td style={{ color: TEXTM }}>{nomeCli(l.j.cliente_id)}</Td>
                    <Td>{brl(l.valor)}</Td>
                    {l.situacao === 'ok' ? (<>
                      <Td>
                        <span className="inline-flex items-center" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {brl(l.custo)}{l.estimado && <span style={{ fontSize: 'var(--ps-fs-xs)', color: AMBAR }}>(est.)</span>}
                          {temComp && (
                            <button type="button" onClick={() => alternar(l.j.id)} data-testid={`margem-custo-abrir-${l.j.id}`}
                              aria-expanded={aberto} title="Ver de onde vem o custo medido do job (horas + terceiros)"
                              style={{ border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', color: TEXTM, borderRadius: 999, padding: '1px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer', lineHeight: 1.6 }}>
                              {aberto ? 'ocultar fontes' : 'ver fontes'}
                            </button>
                          )}
                        </span>
                      </Td>
                      <Td style={{ color: l.estimado ? AMBAR : ((l.lucro ?? 0) >= 0 ? VERDE : VERMELHO), fontWeight: 700 }}>{brl(l.lucro ?? 0)}</Td>
                      {l.estimado ? (
                        <Td data-testid={`margem-estimado-${l.j.id}`}>
                          <span style={{ fontWeight: 700, color: AMBAR }} title="Custo estimado (previsto no job): ainda não há horas apontadas com custo/hora. O número fecha quando o custo real entrar.">
                            ◍ {(l.margem ?? 0) < 0 ? 'Prejuízo' : fmtMargem(l.margem ?? 0)} · estimado
                          </span>
                        </Td>
                      ) : (
                        <Td><span style={{ fontWeight: 700, color: l.tom }} title="Margem apurada pelo custo real das horas apontadas.">● {fmtMargem(l.margem ?? 0)}</span></Td>
                      )}
                    </>) : l.situacao === 'sem_custo_hora' ? (
                      <Td colSpan={3} style={{ color: AMBAR }}>
                        <a href={ROTA_CUSTO_HORA} style={{ color: AMBAR, fontWeight: 700 }}>Cadastre o custo da hora da equipe</a>
                        {' '}— {l.horasSemCusto.toLocaleString('pt-BR')} h apontada(s) sem custo/hora
                      </Td>
                    ) : (
                      <Td colSpan={3} style={{ color: TEXTM }}>Sem custo lançado — aponte as horas do job ou informe o custo estimado</Td>
                    )}
                  </tr>
                  {temComp && aberto && cf && (
                    <tr data-testid={`margem-custo-fontes-${l.j.id}`} style={{ background: 'var(--ps-fundo)' }}>
                      <Td colSpan={6} style={{ padding: '10px 16px' }}>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, marginBottom: 6 }}>Composição do custo medido</div>
                        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px,1fr))', gap: 'var(--ps-space-2)' }}>
                          <FonteCusto rotulo="Horas apontadas" valor={cf.custo_horas} detalhe={`${cf.horas.toLocaleString('pt-BR')} h`} />
                          <FonteCusto rotulo="Terceiros de evento" valor={cf.terceiros_evento} />
                          <FonteCusto rotulo="Terceiros vinculados" valor={cf.terceiros_vinculados} />
                          <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', background: 'var(--ps-superficie)' }}>
                            <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Mídia (PI)</div>
                            <span data-testid={`margem-custo-fontes-midia-${l.j.id}`} style={{ display: 'inline-block', marginTop: 4, border: '1px solid var(--ps-amarelo)', color: AMBAR, borderRadius: 999, padding: '2px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }}>
                              Dado ainda não disponível
                            </span>
                          </div>
                        </div>
                        <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }}>
                          Soma medida: <b style={{ color: 'var(--ps-texto)' }}>{brl(cf.custo_total)}</b>. {midiaMotivo} — a mídia entra quando o PI autorizado passar a gerar o custo (Z3).
                        </div>
                      </Td>
                    </tr>
                  )}
                  </Fragment>
                )})}
              </tbody>
            </table>
          </div>
        )}
    </PaginaPremium>
  )
}

function Th({ children, chave }: { children?: ReactNode; chave?: string }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{chave ? <span className="inline-flex items-center">{children}<AjudaCampo chave={chave} /></span> : children}</th> }
function Td({ children, style, colSpan }: { children?: ReactNode; style?: CSSProperties; colSpan?: number }) { return <td colSpan={colSpan} style={{ padding: '8px 12px', color: 'var(--ps-texto)', ...style }}>{children}</td> }
// cartão de uma fonte de custo na composição (só leitura): rótulo + valor em R$ + detalhe opcional (ex.: horas)
function FonteCusto({ rotulo, valor, detalhe }: { rotulo: string; valor: number; detalhe?: string }) {
  return (
    <div style={{ border: '1px solid var(--ps-borda)', borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', background: 'var(--ps-superficie)' }}>
      <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)' }}>{rotulo}</div>
      <div style={{ fontSize: 'var(--ps-fs-sm)', fontWeight: 700, color: 'var(--ps-texto)', marginTop: 2 }}>{(valor ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</div>
      {detalhe && <div style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-texto-suave)', marginTop: 2 }}>{detalhe}</div>}
    </div>
  )
}
