'use client'
// IA PREÇO ÓTIMO (P&M). Tira a tela do preview (RD-98 p1): sugere o preço do job a partir do CUSTO REAL de jobs
// semelhantes (horas apontadas × custo/hora, via fn_pm_job_custos) e da MARGEM-ALVO, nunca por achismo (RD-38).
// Jornada: escolher serviço → (margem-alvo) → Sugerir preço → Usar na proposta. Margem-alvo é configurável por
// serviço/empresa, com exclusão rastreável (RD-98 p2/p4). "?" (AjudaCampo, RD-95) em cada campo/indicador/ação.
// Escopo por company_id. RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (sem hex/fonte solta e sem emoji).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { parseNumBR } from '@/lib/num'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'

// Tokens do padrão de tela (RD-106): publicados pelo ThemeApplier como variáveis CSS --ps-*.
const ESTRUT = 'var(--ps-texto)'; const SURF = 'var(--ps-superficie)'; const DOURADO = 'var(--ps-destaque)'
const BORDA = 'var(--ps-borda)'; const TEXTM = 'var(--ps-texto-suave)'; const GREEN = 'var(--ps-verde)'; const RED = 'var(--ps-vermelho)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

type Servico = { id: string; nome: string }
type Margem = { id: string; servico_id: string | null; servico_nome: string; margem_pct: number; observacao: string | null }
type Resultado = {
  ok: boolean; margem_pct: number; fonte_margem: 'parametro' | 'servico' | 'geral' | 'padrao'
  custo_base: number | null; fonte_custo: 'real' | 'estimado' | 'sem_custo'
  custo_direto: number | null; custo_indireto: number | null; custo_indireto_hora: number | null
  indiretas_periodo: number | null; horas_periodo: number | null
  n_jobs_real: number; n_jobs_estimado: number; horas_media: number | null
  // tela 135 item 5 (req de05cacd): quando não há horas de jobs, a base de horas do rateio é o
  // tempo padrão aprendido nas últimas 4 semanas. Campos opcionais: só vêm quando a função nova está no banco.
  horas_padrao?: number | null; fonte_horas?: 'jobs' | 'tempo_padrao' | 'sem_dado'
  valor_medio_praticado: number | null; n_jobs_valor: number
  preco_sugerido: number | null; lucro_estimado: number | null; markup_pct: number | null
}

const FONTE_CUSTO: Record<string, string> = { real: 'custo real apurado', estimado: 'custo estimado (sem apontamento)', sem_custo: 'sem custo' }
const FONTE_MARGEM: Record<string, string> = { parametro: 'margem que você informou', servico: 'margem-alvo do serviço', geral: 'margem-alvo geral da empresa', padrao: 'padrão (30%)' }

export default function IaPrecoPage() {
  const router = useRouter()
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)

  const [servicos, setServicos] = useState<Servico[]>([])
  const [margens, setMargens] = useState<Margem[]>([])
  const [loading, setLoading] = useState(true)
  const [servicoSel, setServicoSel] = useState<string>('')      // '' = toda a carteira / geral
  const [margemInput, setMargemInput] = useState<string>('')     // '' = usa a margem-alvo cadastrada
  const [resultado, setResultado] = useState<Resultado | null>(null)
  const [calculando, setCalculando] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  // RD-106: exclusão por MODAL de confirmação (sem window.confirm).
  const [excluirAlvo, setExcluirAlvo] = useState<Margem | null>(null)

  const carregar = useCallback(async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [sv, mg] = await Promise.all([
      supabase.from('agency_servico').select('id, nome').eq('company_id', empresa).is('deleted_at', null).eq('ativo', true).order('nome'),
      supabase.rpc('fn_pm_margem_alvo_listar', { p_company_id: empresa }),
    ])
    setServicos((sv.data ?? []) as Servico[])
    setMargens(((mg.data ?? []) as Margem[]))
    setLoading(false)
  }, [empresa])

  useEffect(() => { void carregar() }, [carregar])

  const sugerir = useCallback(async () => {
    if (!empresa) return
    setCalculando(true); setMsg(null); setResultado(null)
    const margem = margemInput.trim() === '' ? null : (parseNumBR(margemInput) ?? NaN)
    if (margem !== null && (!Number.isFinite(margem) || margem < 0 || margem >= 100)) {
      setMsg({ tipo: 'erro', texto: 'A margem-alvo deve ser um número entre 0 e 99,9.' }); setCalculando(false); return
    }
    const { data, error } = await supabase.rpc('fn_pm_preco_sugerido', {
      p_company_id: empresa, p_servico_id: servicoSel || null, p_tipo: null, p_margem_pct: margem,
    })
    if (error) { setMsg({ tipo: 'erro', texto: erroAmigavel(error, 'Não foi possível calcular o preço sugerido. Tente de novo.') }) }
    else { setResultado(data as Resultado) }
    setCalculando(false)
  }, [empresa, servicoSel, margemInput])

  const salvarMargem = useCallback(async () => {
    if (!empresa) return
    const margem = parseNumBR(margemInput) ?? NaN
    if (!Number.isFinite(margem) || margem < 0 || margem >= 100) {
      setMsg({ tipo: 'erro', texto: 'Informe a margem-alvo (0 a 99,9) para salvar.' }); return
    }
    setSalvando(true); setMsg(null)
    const { data, error } = await supabase.rpc('fn_pm_margem_alvo_salvar', {
      p_company_id: empresa, p_servico_id: servicoSel || null, p_margem_pct: margem, p_observacao: null,
    })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error, 'Não foi possível salvar a margem-alvo. Tente de novo.') : codigoAmigavel(r?.erro, 'Não foi possível salvar a margem-alvo. Tente de novo.') }) }
    else {
      setMsg({ tipo: 'ok', texto: servicoSel ? 'Margem-alvo do serviço salva.' : 'Margem-alvo geral da empresa salva.' })
      await carregar()
    }
    setSalvando(false)
  }, [empresa, servicoSel, margemInput, carregar])

  // RD-106: abre o modal de confirmação (sem window.confirm); a exclusão real é confirmarExcluirMargem().
  const excluirMargem = useCallback((m: Margem) => { setExcluirAlvo(m) }, [])
  const confirmarExcluirMargem = useCallback(async () => {
    const m = excluirAlvo
    if (!empresa || !m) return
    const { data, error } = await supabase.rpc('fn_pm_margem_alvo_excluir', { p_id: m.id })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setMsg({ tipo: 'erro', texto: error ? erroAmigavel(error, 'Não foi possível excluir a margem-alvo. Tente de novo.') : codigoAmigavel(r?.erro, 'Não foi possível excluir a margem-alvo. Tente de novo.') }) }
    else { setExcluirAlvo(null); setMsg({ tipo: 'ok', texto: 'Margem-alvo excluída.' }); await carregar() }
  }, [empresa, excluirAlvo, carregar])

  const usarNaProposta = useCallback(() => {
    if (!resultado?.preco_sugerido) return
    const q = new URLSearchParams({ preco: String(resultado.preco_sugerido) })
    if (servicoSel) q.set('servico_id', servicoSel)
    router.push(`/dashboard/pm/propostas?${q.toString()}`)
  }, [router, resultado, servicoSel])

  const nomeServicoSel = useMemo(() => servicos.find((s) => s.id === servicoSel)?.nome ?? 'Toda a carteira', [servicos, servicoSel])
  // Já existe margem-alvo cadastrada para o alvo escolhido (serviço ou geral)? Então o form abaixo está editando, não incluindo.
  const margemEmEdicao = useMemo(() => margens.some((m) => (m.servico_id ?? '') === (servicoSel || '')), [margens, servicoSel])

  if (!empresa) return <div style={{ padding: 32, color: TEXTM }}>Selecione uma empresa no topo.</div>

  return (
    <PaginaPremium
      titulo="Preço sugerido"
      subtitulo="O preço sai do custo real de jobs parecidos (horas × custo/hora) e da margem que você quer — com base em dado, não em achismo."
      ajudaChave="pm.ia_preco.tela"
    >
        {/* Rótulo honesto (RD-96): o nome da tela ("IA") não engana — o número vem do histórico de custo, não de IA. */}
        <div data-testid="iapreco-rotulo-historico" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: SURF, border: `1px solid ${BORDA}`, borderRadius: 999, padding: '5px 12px', marginBottom: 12, fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM }}>
          Calculado pelo histórico de custo — não é IA
        </div>

        {/* Simular preço */}
        <section style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '16px 16px', marginBottom: 16 }}>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ flex: '1 1 240px', minWidth: 200 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>Serviço<AjudaCampo chave="pm.ia_preco.servico" /></span>
              <select value={servicoSel} onChange={(e) => setServicoSel(e.target.value)} data-testid="iapreco-servico"
                style={{ width: '100%', minHeight: 42, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: SURF, marginTop: 4 }}>
                <option value="">Toda a carteira (média geral)</option>
                {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
              </select>
            </label>
            <label style={{ flex: '0 1 180px', minWidth: 150 }}>
              <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>Margem-alvo (%)<AjudaCampo chave="pm.ia_preco.margem" /></span>
              <input type="text" inputMode="decimal" placeholder="usa a cadastrada" value={margemInput}
                onChange={(e) => setMargemInput(e.target.value)} data-testid="iapreco-margem"
                style={{ width: '100%', minHeight: 42, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4 }} />
            </label>
            <button type="button" onClick={() => void sugerir()} disabled={calculando} data-testid="iapreco-sugerir"
              style={{ background: ESTRUT, color: 'var(--ps-superficie)', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '0 20px', minHeight: 42, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: calculando ? 'default' : 'pointer', opacity: calculando ? 0.6 : 1 }}>
              {calculando ? 'Calculando…' : 'Sugerir preço'}
            </button>
          </div>
          {msg && <div data-testid="iapreco-msg" style={{ marginTop: 10, fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: msg.tipo === 'ok' ? GREEN : RED }}>{msg.texto}</div>}
        </section>

        {/* Resultado */}
        {resultado && (
          resultado.fonte_custo === 'sem_custo' ? (
            <section data-testid="iapreco-sem-custo" style={{ background: SURF, border: `1px solid ${DOURADO}`, borderRadius: 'var(--ps-raio-cartao)', padding: '16px', marginBottom: 16, fontSize: 'var(--ps-fs-sm)' }}>
              <b>Ainda não dá para sugerir um preço para {nomeServicoSel}.</b> Não há custo apurado nem estimado nos jobs
              semelhantes. Aponte as horas dos jobs e cadastre o custo/hora da equipe (tela Equipe) — aí o preço fecha no custo real.
              <div style={{ marginTop: 8 }}><a href="/dashboard/pm/equipe" style={{ color: ESTRUT, fontWeight: 700 }}>Abrir a tela Equipe →</a></div>
            </section>
          ) : (
            <section style={{ marginBottom: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px,1fr))', gap: 10 }}>
                {/* Preço mínimo = custo apurado (break-even): abaixo dele o job dá prejuízo. Junto com o sugerido, é o
                    "preço mínimo e sugerido por serviço" do requisito (tela 107). Mesma base de custo da tela, antes da
                    margem-alvo (RD-38). Substitui o antigo KPI "Custo base" (mesmo número, rótulo mais claro p/ decisão). */}
                <Kpi l="Preço mínimo" v={brl(resultado.custo_base)} cor={RED} ajuda="pm.ia_preco.preco_minimo" testid="iapreco-preco-minimo" />
                <Kpi l="Preço sugerido" v={brl(resultado.preco_sugerido)} cor={DOURADO} grande ajuda="pm.ia_preco.preco_sugerido" testid="iapreco-preco" />
                <Kpi l="Lucro estimado" v={brl(resultado.lucro_estimado)} cor={GREEN} ajuda="pm.ia_preco.lucro" testid="iapreco-lucro" />
                <Kpi l="Markup" v={resultado.markup_pct == null ? '—' : `${resultado.markup_pct.toFixed(1)}%`} ajuda="pm.ia_preco.markup" testid="iapreco-markup" />
              </div>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
                {resultado.fonte_horas === 'tempo_padrao' ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>Horas (tempo padrão aprendido): <b style={{ color: ESTRUT, marginLeft: 4 }}>{resultado.horas_padrao == null ? '—' : `${resultado.horas_padrao.toLocaleString('pt-BR')} h`}</b> <span style={{ marginLeft: 3 }}>(sem jobs semelhantes: base aprendida em 4 semanas)</span><AjudaCampo chave="pm.ia_preco.horas" /></span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>Horas médias: <b style={{ color: ESTRUT, marginLeft: 4 }}>{resultado.horas_media == null ? '—' : `${resultado.horas_media.toLocaleString('pt-BR')} h`}</b><AjudaCampo chave="pm.ia_preco.horas" /></span>
                )}
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Valor médio praticado: <b style={{ color: ESTRUT, marginLeft: 4 }}>{brl(resultado.valor_medio_praticado)}</b> <span style={{ marginLeft: 3 }}>({resultado.n_jobs_valor} job{resultado.n_jobs_valor === 1 ? '' : 's'})</span><AjudaCampo chave="pm.ia_preco.valor_praticado" /></span>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Base histórica: <b style={{ color: ESTRUT, marginLeft: 4 }}>{resultado.n_jobs_real} com custo real · {resultado.n_jobs_estimado} estimado</b><AjudaCampo chave="pm.ia_preco.n_jobs" /></span>
              </div>
              {resultado.custo_direto != null && (
                <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 6, fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center' }}>Composição do custo mínimo: <b style={{ color: ESTRUT, marginLeft: 4 }}>direto {brl(resultado.custo_direto)}</b> + <b style={{ color: ESTRUT }}>indireto {brl(resultado.custo_indireto)}</b>{resultado.custo_indireto_hora != null && <span style={{ marginLeft: 3 }}>(rateio {brl(resultado.custo_indireto_hora)}/h)</span>}<AjudaCampo chave="pm.ia_preco.composicao_custo" /></span>
                </div>
              )}
              <div style={{ marginTop: 8, fontSize: 'var(--ps-fs-xs)', color: resultado.fonte_custo === 'estimado' ? DOURADO : TEXTM }}>
                Margem {resultado.margem_pct.toLocaleString('pt-BR')}% ({FONTE_MARGEM[resultado.fonte_margem]}) · base de {FONTE_CUSTO[resultado.fonte_custo]}.
              </div>
              <div style={{ marginTop: 12 }}>
                <button type="button" onClick={usarNaProposta} disabled={!resultado.preco_sugerido} data-testid="iapreco-usar-proposta"
                  style={{ display: 'inline-flex', alignItems: 'center', background: DOURADO, color: 'var(--ps-estrutura)', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '10px 18px', fontWeight: 800, fontSize: 'var(--ps-fs-sm)', cursor: 'pointer' }}>
                  Usar na proposta →<AjudaCampo chave="pm.ia_preco.usar_proposta" />
                </button>
              </div>
            </section>
          )
        )}

        {/* Margens-alvo (CRUD) */}
        <section style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '16px', marginBottom: 24 }}>
          <h2 style={{ fontSize: 'var(--ps-fs-base)', fontWeight: 700, margin: 0, display: 'inline-flex', alignItems: 'center' }}>Margens-alvo<AjudaCampo chave="pm.ia_preco.margem_alvo_lista" /></h2>
          {/* Incluir/editar margem-alvo — form próprio do card, afordância explícita (RD-98 p2) */}
          <div style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 12, margin: '10px 0 14px', background: SURF }}>
            <div style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, marginBottom: 8 }}>{margemEmEdicao ? `Editar margem-alvo de ${servicoSel ? nomeServicoSel : 'Padrão da empresa (geral)'}` : 'Incluir margem-alvo'}</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label style={{ flex: '1 1 220px', minWidth: 180 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>Serviço<AjudaCampo chave="pm.ia_preco.servico" /></span>
                <select value={servicoSel} onChange={(e) => setServicoSel(e.target.value)} data-testid="iapreco-incluir-servico"
                  style={{ width: '100%', minHeight: 42, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', background: SURF, marginTop: 4 }}>
                  <option value="">Padrão da empresa (geral)</option>
                  {servicos.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                </select>
              </label>
              <label style={{ flex: '0 1 160px', minWidth: 130 }}>
                <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>Margem-alvo (%)<AjudaCampo chave="pm.ia_preco.margem" /></span>
                <input type="text" inputMode="decimal" placeholder="ex.: 30" value={margemInput}
                  onChange={(e) => setMargemInput(e.target.value)} data-testid="iapreco-incluir-margem"
                  style={{ width: '100%', minHeight: 42, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4 }} />
              </label>
              <button type="button" onClick={() => void salvarMargem()} disabled={salvando} data-testid="iapreco-salvar-margem"
                style={{ display: 'inline-flex', alignItems: 'center', background: ESTRUT, color: 'var(--ps-superficie)', border: 'none', borderRadius: 'var(--ps-raio-botao)', padding: '0 16px', minHeight: 42, fontWeight: 700, fontSize: 'var(--ps-fs-sm)', cursor: salvando ? 'default' : 'pointer', opacity: salvando ? 0.6 : 1 }}>
                {salvando ? 'Salvando…' : margemEmEdicao ? 'Salvar alteração' : (servicoSel ? 'Incluir margem do serviço' : 'Incluir margem geral')}<AjudaCampo chave="pm.ia_preco.margem_alvo_salvar" />
              </button>
              {margemEmEdicao && (
                <button type="button" onClick={() => { setServicoSel(''); setMargemInput('') }} data-testid="iapreco-incluir-limpar"
                  style={{ background: 'none', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao)', padding: '0 14px', minHeight: 42, fontWeight: 600, fontSize: 'var(--ps-fs-sm)', color: TEXTM, cursor: 'pointer' }}>
                  Cancelar edição
                </button>
              )}
            </div>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '8px 0 0' }}>Escolha o serviço (ou deixe no padrão geral), informe a margem e clique em <b>{margemEmEdicao ? 'Salvar alteração' : 'Incluir'}</b>. Sem serviço, vale como padrão da empresa.</p>
          </div>
          {loading ? <div style={{ color: TEXTM, padding: 12 }}>Carregando…</div>
            : margens.length === 0 ? <div style={{ color: TEXTM, fontSize: 'var(--ps-fs-sm)', padding: 12, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }}>Nenhuma margem-alvo cadastrada — a tela usa 30% como padrão.</div>
            : (
              <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 420 }}>
                  <thead style={{ background: SURF }}><tr><Th>Serviço</Th><Th>Margem</Th><Th>Ação</Th></tr></thead>
                  <tbody>
                    {margens.map((m) => (
                      <tr key={m.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`iapreco-margem-${m.servico_id ?? 'geral'}`}>
                        <Td><b>{m.servico_nome}</b></Td>
                        <Td>{Number(m.margem_pct).toLocaleString('pt-BR')}%</Td>
                        <Td>
                          <button type="button" onClick={() => { setServicoSel(m.servico_id ?? ''); setMargemInput(String(m.margem_pct)) }} style={{ background: 'none', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao)', padding: '4px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: ESTRUT, cursor: 'pointer', marginRight: 6, minHeight: 34 }}>Editar</button>
                          <button type="button" onClick={() => void excluirMargem(m)} data-testid={`iapreco-excluir-${m.servico_id ?? 'geral'}`} style={{ display: 'inline-flex', alignItems: 'center', background: 'none', border: `1px solid ${RED}`, borderRadius: 'var(--ps-raio-botao)', padding: '4px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, color: RED, cursor: 'pointer', minHeight: 34 }}>Excluir<AjudaCampo chave="pm.ia_preco.margem_alvo_excluir" /></button>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        </section>
      <Modal
        open={!!excluirAlvo}
        onClose={() => setExcluirAlvo(null)}
        title={`Excluir a margem-alvo de "${excluirAlvo?.servico_nome ?? ''}"?`}
        subtitle="A tela volta a usar a margem geral ou o padrão."
        footer={<>
          <button type="button" onClick={() => setExcluirAlvo(null)}
            style={{ border: `1px solid ${BORDA}`, background: SURF, color: ESTRUT, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 600, cursor: 'pointer', minHeight: 40 }}>Cancelar</button>
          <button type="button" onClick={() => void confirmarExcluirMargem()} data-testid="iapreco-excluir-confirmar"
            style={{ border: 'none', background: RED, color: 'var(--ps-superficie)', borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontWeight: 700, cursor: 'pointer', minHeight: 40 }}>Excluir margem-alvo</button>
        </>}
      >
        <p style={{ margin: 0, fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>
          Esta margem-alvo deixa de valer. Você pode incluí-la de novo depois, a qualquer momento.
        </p>
      </Modal>
    </PaginaPremium>
  )
}

function Kpi({ l, v, cor, grande, ajuda, testid }: { l: string; v: string; cor?: string; grande?: boolean; ajuda?: string; testid?: string }) {
  return <div data-testid={testid} style={{ background: SURF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px' }}>
    <div style={{ fontSize: 'var(--ps-fs-xs)', textTransform: 'uppercase', letterSpacing: 0.5, color: TEXTM, fontWeight: 700, display: 'inline-flex', alignItems: 'center' }}>{l}{ajuda && <AjudaCampo chave={ajuda} />}</div>
    <div style={{ fontSize: grande ? 'var(--ps-fs-xl)' : 'var(--ps-fs-lg)', fontWeight: 800, color: cor ?? ESTRUT, marginTop: 2 }}>{v}</div>
  </div>
}
function Th({ children }: { children?: React.ReactNode }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{children}</th> }
function Td({ children, style }: { children?: React.ReactNode; style?: CSSProperties }) { return <td style={{ padding: '8px 12px', color: ESTRUT, ...style }}>{children}</td> }
