'use client'

// Folha de pagamento — importar planilha do Domínio (.xls/.xlsx) e extrair
// custo/verbas por competência. LGPD: dado sensível (salário) — escopo por
// empresa (RLS) + tela operacional de RH. O BI final expõe só agregado por setor.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { AbasRH, useAbaRH, type AbaRH } from '@/components/rh/AbasRH'
import { AvisoPontoEC141 } from '@/components/ponto/AvisoPontoEC141'
import { EncargosTab } from './EncargosTab'
import { CargaAno } from './CargaAno'
import { Lock, CheckCircle2, Upload } from 'lucide-react'

const ROTA = '/dashboard/industrial/folha'
// Abas da Folha (CEO 25/11, RH em 5 itens) — a aba vive no ?aba= da URL; "?" por aba (RD-95).
const ABAS_FOLHA: AbaRH[] = [
  { chave: 'folha', rotulo: 'Competências e verbas', ajuda: 'industrial.rh.folha.aba.folha' },
  { chave: 'encargos', rotulo: 'Encargos', ajuda: 'industrial.rh.folha.aba.encargos' },
]

const ESP = 'var(--ps-estrutura)', BG = 'var(--ps-fundo)', GOLD = 'var(--ps-destaque)', GOLD_D = 'color-mix(in srgb, var(--ps-destaque) 80%, var(--ps-estrutura))'
const LINE = 'var(--ps-borda)', MUT = 'color-mix(in srgb, var(--ps-estrutura) 55%, transparent)'
const RED = 'var(--ps-vermelho)', RED_BG = 'color-mix(in srgb, var(--ps-vermelho) 12%, var(--ps-superficie))', GREEN = 'color-mix(in srgb, var(--ps-verde) 55%, var(--ps-estrutura))', GREEN_BG = 'color-mix(in srgb, var(--ps-verde) 16%, var(--ps-superficie))'

const brl = (n: number) => (n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const fmtComp = (d: string) => { const [y, m] = d.split('-'); return `${m}/${y}` }

// P0 corte de 1.000 linhas (CEO 07/12): a lista e os KPIs vêm de fn_folha_competencias_resumo (1 linha por mês,
// agregada no banco) e o "Por verba" de fn_folha_verbas_resumo. Nada de select solto em folha_competencia/folha_verba
// aqui: o PostgREST corta em 1.000 linhas e a tela perdia meses e errava os totais.
type ResumoMes = {
  competencia: string; n_func: number; total_geral: number; remuneracao: number; salario_base: number
  total_vencimentos: number | null; liquido: number | null; estimados: number; n_com_recibo: number; n_com_encargos: number; secoes: string | null
}
type VerbaResumo = { codigo_verba: string; descricao: string | null; valor: number; tipo: string | null; pessoas: number }
function FolhaInner() {
  const { selInfo, sel } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && sel ? sel : null

  const [resumo, setResumo] = useState<ResumoMes[]>([])
  const [compSel, setCompSel] = useState<string | null>(null)
  const [verbas, setVerbas] = useState<VerbaResumo[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [podeVer, setPodeVer] = useState<boolean | null>(null)
  // Lembrete do mês (passo 8): a competência do mês fechado anterior ainda não foi importada.
  const [lembrete, setLembrete] = useState<{ exibir: boolean; mensagem: string | null } | null>(null)
  const cargaRef = useRef<HTMLDivElement>(null) // o banner do lembrete leva à carga do ano (CargaAno), sem fluxo próprio
  const [confirmExcluir, setConfirmExcluir] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const aba = useAbaRH(ABAS_FOLHA, 'folha')

  const carregar = useCallback(async () => {
    if (!empresaUnica) return
    const { data, error } = await supabase.rpc('fn_folha_competencias_resumo', { p_company_id: empresaUnica })
    if (error) { setResumo([]); if (error.code !== '42501') setErro(erroAmigavel(error, 'Não foi possível carregar as competências da folha.')); return }
    setResumo(((data ?? []) as ResumoMes[]).map((r) => ({ ...r, total_geral: Number(r.total_geral) || 0, remuneracao: Number(r.remuneracao) || 0, salario_base: Number(r.salario_base) || 0 })))
  }, [empresaUnica])
  useEffect(() => { void carregar() }, [carregar])

  // LGPD (contenção da folha): só RH/diretoria vê salário; sem permissão a tela mostra "Acesso restrito ao RH".
  useEffect(() => {
    if (!empresaUnica) { setPodeVer(null); return }
    let alive = true
    void supabase.rpc('fn__pode_ver_folha', { p_company_id: empresaUnica }).then(({ data }) => { if (alive) setPodeVer(data === true) })
    return () => { alive = false }
  }, [empresaUnica])

  // Lembrete mensal (passo 8): sem salário, só estado. Falha/função ausente → sem banner (tela honesta).
  useEffect(() => {
    if (!empresaUnica) { setLembrete(null); return }
    let alive = true
    void supabase.rpc('fn_rh_folha_lembrete_pendente', { p_company_id: empresaUnica }).then(({ data, error }) => {
      if (!alive) return
      if (error || !data) { setLembrete(null); return }
      const d = data as { exibir?: boolean; mensagem?: string | null }
      setLembrete({ exibir: d.exibir === true, mensagem: d.mensagem ?? null })
    })
    return () => { alive = false }
  }, [empresaUnica, resumo])

  // a lista já vem ordenada (mais recente primeiro) e agregada do banco
  const competencias = useMemo(() => resumo.map((r) => ({ competencia: r.competencia, n: r.n_func, total: r.total_geral, secoes: r.secoes, estimados: r.estimados })), [resumo])

  useEffect(() => {
    if (!compSel || !empresaUnica) { setVerbas([]); return }
    let alive = true
    void supabase.rpc('fn_folha_verbas_resumo', { p_company_id: empresaUnica, p_competencia: compSel })
      .then(({ data }) => { if (alive) setVerbas((data ?? []) as VerbaResumo[]) })
    return () => { alive = false }
  }, [compSel, empresaUnica])

  const verbasResumo = useMemo(() => verbas.map((v) => ({ codigo: v.codigo_verba, descricao: v.descricao ?? v.codigo_verba, valor: Number(v.valor) || 0, tipo: v.tipo ?? '' })), [verbas])

  const mesSel = useMemo(() => resumo.find((r) => r.competencia === compSel) ?? null, [resumo, compSel])
  const nFuncSel = mesSel?.n_func ?? 0
  const totalSel = mesSel?.total_geral ?? 0
  const salarioBaseSel = mesSel?.salario_base ?? 0
  const remuneracaoSel = mesSel?.remuneracao ?? 0

  async function excluirCompetencia() {
    if (!empresaUnica || !compSel) return
    setExcluindo(true); setErro(null); setOk(null)
    try {
      const { data, error } = await supabase.rpc('fn_folha_competencia_excluir', { p_company_id: empresaUnica, p_competencia: compSel })
      const res = (data ?? {}) as { ok?: boolean; erro?: string; funcionarios?: number; verbas?: number }
      if (error || !res.ok) { setErro(error ? erroAmigavel(error, 'Não foi possível excluir a competência.') : (res.erro || 'Não foi possível excluir a competência.')); return }
      setOk(`EXCLUÍDA a folha ${fmtComp(compSel)} · ${res.funcionarios ?? 0} funcionários · ${res.verbas ?? 0} verbas. Para corrigir, basta reimportar o arquivo certo.`)
      setConfirmExcluir(false); setCompSel(null)
      await carregar()
    } catch (e) { setErro((e as Error).message) } finally { setExcluindo(false) }
  }

  if (!empresaUnica) {
    return <Casca><Box><b style={{ color: ESP }}>Selecione uma empresa</b><div style={{ color: MUT, fontSize: 13, marginTop: 6 }}>A folha é por empresa. Escolha uma empresa específica no topo.</div></Box></Casca>
  }

  if (podeVer === false) {
    return <Casca><Box><b style={{ color: ESP }}>Acesso restrito ao RH</b><div style={{ color: MUT, fontSize: 13, marginTop: 6 }}>Salários e folha de pagamento são visíveis apenas ao RH e à diretoria. Se você precisa deste acesso, fale com o RH.</div></Box></Casca>
  }

  return (
    <Casca>
      <AbasRH abas={ABAS_FOLHA} atual={aba} rota={ROTA} />

      {/* RD-107 (Portaria MTE 2.041/2026, vig. 16/12): a folha usa banco de horas e jornada; o
          sistema ainda não aplica as regras novas no cálculo. Aviso visível para o cliente conferir
          com o RH/contador — nunca calcular errado em silêncio. Mesmo aviso da tela do ponto. */}
      <AvisoPontoEC141 />

      {aba === 'encargos' && empresaUnica && <EncargosTab companyId={empresaUnica} podeVer={podeVer === true} />}

      {aba === 'folha' && <>
      {lembrete?.exibir && lembrete.mensagem && (
        <button
          type="button"
          onClick={() => cargaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          aria-label="Ir para a carga do ano e importar a competência pendente"
          style={{ ...aviso(GOLD_D, 'color-mix(in srgb, var(--ps-destaque) 12%, var(--ps-superficie))'), display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', border: 'none', cursor: 'pointer', font: 'inherit' }}
        >
          <Upload size={15} aria-hidden /> {lembrete.mensagem}
        </button>
      )}
      {erro && <div style={aviso(RED, RED_BG)}>{erro}</div>}
      {ok && <div style={{ ...aviso(GREEN, GREEN_BG), display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={15} aria-hidden /> {ok}</div>}

      {/* Upload — um ou vários arquivos (carga do ano) */}
      <div ref={cargaRef}>
        <CargaAno companyId={empresaUnica} onGravado={async (comp) => { await carregar(); if (comp) setCompSel(comp) }} />
      </div>

      {/* Competências importadas */}
      <section style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: ESP }}>Competências importadas</span>
          <AjudaCampo chave="industrial.folha.competencias" rota={ROTA} />
          {competencias.some((c) => c.estimados > 0) && <AjudaCampo chave="industrial.folha.custo_estimado" rota={ROTA} />}
        </div>
        {competencias.length === 0 ? (
          <div style={{ fontSize: 12, color: MUT }}>Nenhuma folha importada ainda.</div>
        ) : (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {competencias.map((c) => (
              <button key={c.competencia} onClick={() => { setConfirmExcluir(false); setCompSel(compSel === c.competencia ? null : c.competencia) }}
                style={{ textAlign: 'left', cursor: 'pointer', borderRadius: 10, padding: '10px 12px', border: `1px solid ${compSel === c.competencia ? GOLD : LINE}`, background: compSel === c.competencia ? 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)' : 'var(--ps-superficie)' }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: ESP }}>{fmtComp(c.competencia)}</div>
                <div style={{ fontSize: 11, color: MUT }}>{c.n.toLocaleString('pt-BR')} func · {brl(c.total)}</div>
                {c.estimados > 0 && <div style={{ fontSize: 12, fontWeight: 700, color: GOLD_D, marginTop: 2 }}>custo estimado{c.estimados < c.n ? ` (${c.estimados})` : ''}</div>}
                {c.secoes && <div style={{ fontSize: 12, color: c.secoes.includes('13') ? 'color-mix(in srgb, var(--ps-destaque) 80%, var(--ps-estrutura))' : MUT, fontWeight: c.secoes.includes('13') ? 700 : 400, marginTop: 2 }}>{c.secoes}</div>}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Detalhe da competência selecionada */}
      {compSel && (
        <section style={card}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: ESP, marginBottom: 2 }}>Folha {fmtComp(compSel)}</div>
            {!confirmExcluir ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <AjudaCampo chave="industrial.folha.excluir" rota={ROTA} />
                <button onClick={() => setConfirmExcluir(true)} disabled={excluindo}
                  style={{ padding: '7px 12px', borderRadius: 8, border: `1px solid ${RED}`, background: 'var(--ps-superficie)', color: RED, fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                  Excluir competência
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', background: RED_BG, borderRadius: 8, padding: '8px 10px' }}>
                <span style={{ fontSize: 12, color: RED, fontWeight: 600 }}>Excluir a folha {fmtComp(compSel)} ({nFuncSel} func · {brl(totalSel)})? É rastreável; reimporte para corrigir.</span>
                <button onClick={() => void excluirCompetencia()} disabled={excluindo}
                  style={{ padding: '7px 12px', borderRadius: 8, border: 'none', background: RED, color: 'var(--ps-superficie)', fontSize: 12, fontWeight: 700, cursor: 'pointer', opacity: excluindo ? 0.6 : 1 }}>
                  {excluindo ? 'Excluindo…' : 'Sim, excluir'}
                </button>
                <button onClick={() => setConfirmExcluir(false)} disabled={excluindo}
                  style={{ padding: '7px 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: 'var(--ps-superficie)', color: ESP, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                  Cancelar
                </button>
              </div>
            )}
          </div>
          <div style={{ fontSize: 11, color: MUT, marginBottom: 12, display: 'flex', alignItems: 'center', gap: 6 }}><Lock size={14} aria-hidden /> Dado sensível (RH). O BI de Gente expõe só agregado por setor, sem salário individual.</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
            <Kpi t="Funcionários" v={nFuncSel.toLocaleString('pt-BR')} ajuda="industrial.folha.funcionarios" />
            <Kpi t="Σ Salário base" v={brl(salarioBaseSel)} ajuda="industrial.folha.custo.remuneracao" />
            <Kpi t="Σ Remuneração" v={brl(remuneracaoSel || totalSel)} ajuda="industrial.folha.custo.remuneracao" />
            <Kpi t="Custo total" v={brl(totalSel)} destaque ajuda="industrial.folha.custo_total" />
            <Kpi t="Custo médio/func" v={brl(nFuncSel ? totalSel / nFuncSel : 0)} ajuda="industrial.folha.custo_medio" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }}>Por verba</span>
            <AjudaCampo chave="industrial.folha.por_verba" rota={ROTA} />
          </div>
          <div style={{ overflowX: 'auto', border: `0.5px solid ${LINE}`, borderRadius: 8 }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, minWidth: 420 }}>
              <thead style={{ background: BG }}><tr>
                <Th><span style={thAjuda}>Verba<AjudaCampo chave="industrial.folha.col_verba" rota={ROTA} /></span></Th>
                <Th><span style={thAjuda}>Tipo<AjudaCampo chave="industrial.folha.col_tipo" rota={ROTA} /></span></Th>
                <Th><span style={thAjuda}>Total<AjudaCampo chave="industrial.folha.col_total" rota={ROTA} /></span></Th>
              </tr></thead>
              <tbody>
                {verbasResumo.map((v) => (
                  <tr key={v.codigo} style={{ borderTop: `0.5px solid ${LINE}` }}>
                    <Td><b>{v.descricao}</b></Td>
                    <Td style={{ color: MUT }}>{v.tipo}</Td>
                    <Td style={{ fontWeight: 700, color: v.tipo === 'desconto' ? RED : ESP }}>{brl(v.valor)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      </>}
    </Casca>
  )
}

export default function FolhaPage() {
  return (
    <Suspense fallback={null}>
      <FolhaInner />
    </Suspense>
  )
}

function Casca({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '24px 16px' }}>
      <div style={{ maxWidth: 'var(--ps-pagina-max, 1440px)', margin: '0 auto', display: 'grid', gap: 14 }}>
        <header>
          <p style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: GOLD, margin: 0 }}>Industrial · RH</p>
          <h1 style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 28, fontWeight: 700, color: ESP, margin: '4px 0 0' }}>Folha de Pagamento</h1>
        </header>
        {children}
      </div>
    </div>
  )
}
function Box({ children }: { children: React.ReactNode }) { return <div style={{ ...card, textAlign: 'center', padding: 28 }}>{children}</div> }
function Kpi({ t, v, destaque, ajuda }: { t: string; v: string; destaque?: boolean; ajuda?: string }) {
  return <div style={{ background: destaque ? 'color-mix(in srgb, var(--ps-destaque) 8%, transparent)' : BG, border: `0.5px solid ${LINE}`, borderRadius: 10, padding: '10px 12px' }}>
    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      <span style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT, fontWeight: 700 }}>{t}</span>
      {ajuda && <AjudaCampo chave={ajuda} rota={ROTA} />}
    </div>
    <div style={{ fontSize: 20, fontWeight: 700, color: destaque ? GOLD_D : ESP, marginTop: 2 }}>{v}</div>
  </div>
}
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ padding: '10px 14px', textAlign: 'left', fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: MUT }}>{children}</th> }
function Td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) { return <td style={{ padding: '10px 14px', color: ESP, fontVariantNumeric: 'tabular-nums', ...style }}>{children}</td> }
const thAjuda: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4 }
const card: React.CSSProperties = { background: 'var(--ps-superficie)', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 16 }
const aviso = (fg: string, bg: string): React.CSSProperties => ({ background: bg, color: fg, padding: '10px 14px', borderRadius: 8, fontSize: 13, fontWeight: 600 })
