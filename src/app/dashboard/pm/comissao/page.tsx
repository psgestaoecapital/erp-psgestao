'use client'
// COMISSÃO (P&M · Financeiro). Sobre agency_comissao. Fechamento por competência. Escopo por
// company_id (RD-45). Elo erp_pagar (lancamento_id) fica wired — post só após régua RD-53.
// RD-98 (auditoria 31/10): CRUD completo (incluir/editar lançamento) + exclusão rastreável (soft-delete).
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); confirmações e exclusão por modal
// (nada de window.confirm/prompt).
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { parseNumBR } from '@/lib/num'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { Plus } from 'lucide-react'

const ROTA = '/dashboard/pm/comissao'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura)'
const VERDE = 'var(--ps-verde)'
const VERMELHO = 'var(--ps-vermelho)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// Selo de status: fg = token, fundo = tinta suave rgba (nunca hex solto).
const STATUS: Record<string, { l: string; fg: string; bg: string }> = {
  prevista: { l: 'Prevista', fg: TEXTM, bg: 'color-mix(in srgb, var(--ps-texto-suave) 12%, transparent)' },
  a_pagar: { l: 'A pagar', fg: DESTAQUE, bg: 'color-mix(in srgb, var(--ps-destaque) 14%, transparent)' },
  paga: { l: 'Paga', fg: VERDE, bg: 'color-mix(in srgb, var(--ps-verde) 12%, transparent)' },
  cancelada: { l: 'Cancelada', fg: VERMELHO, bg: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)' },
}
const stCfg = (v: string) => STATUS[v] ?? { l: v, fg: TEXTM, bg: 'color-mix(in srgb, var(--ps-texto-suave) 12%, transparent)' }
const compL = (d: string | null) => { if (!d) return '—'; const [y, m] = d.slice(0, 7).split('-'); return `${m}/${y}` }
// competência <input type=month> usa 'YYYY-MM'; o banco guarda uma date (1º dia do mês)
const toMonth = (d: string | null) => (d ? d.slice(0, 7) : '')
const fromMonth = (m: string) => (m ? `${m}-01` : null)

type Comissao = { id: string; job_id: string | null; vendedor_id: string | null; base_valor: number | null; percentual: number | null; valor_comissao: number | null; competencia: string | null; status: string; lancamento_id: string | null; papel: string | null; tipo: string | null; base_tipo: string | null }
type JobOpt = { id: string; titulo: string }
type Pessoa = { id: string; nome: string }
type FormState = { id: string | null; vendedor_id: string; job_id: string; base_valor: string; percentual: string; competencia: string; papel: string; tipo: string; base_tipo: string }
type Confirmacao = { titulo: string; corpo: string; rotulo: string; destrutiva?: boolean; onConfirm: () => void | Promise<void> }

// Classificação da comissão (req 14fdb9ae/37ecb681): por papel, recorrente × única, base contrato ou fee.
const TIPO_L: Record<string, string> = { recorrente: 'Recorrente', unica: 'Única' }
const BASE_L: Record<string, string> = { contrato: 'Contrato', fee: 'Fee' }

const FORM_VAZIO: FormState = { id: null, vendedor_id: '', job_id: '', base_valor: '', percentual: '', competencia: '', papel: '', tipo: '', base_tipo: '' }

export default function ComissaoPage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [comissoes, setComissoes] = useState<Comissao[]>([]); const [jobs, setJobs] = useState<JobOpt[]>([])
  const [vendedores, setVendedores] = useState<Pessoa[]>([])
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false); const [toast, setToast] = useState<string | null>(null)
  const [form, setForm] = useState<FormState | null>(null)
  // Confirmação por modal (RD-106: sem window.confirm). Exclusão com motivo tem estado próprio (textarea).
  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null)
  const [excluirAlvo, setExcluirAlvo] = useState<Comissao | null>(null); const [motivoExcluir, setMotivoExcluir] = useState('')

  const carregar = async () => {
    if (!empresa) { setLoading(false); return }
    setLoading(true)
    const [c, j, u] = await Promise.all([
      // exclusão rastreável (RD-98): não mostra comissão soft-deleted (deleted_em)
      supabase.from('agency_comissao').select('*').eq('company_id', empresa).is('deleted_em', null).order('competencia', { ascending: false }),
      supabase.from('agency_jobs').select('id, titulo').eq('company_id', empresa).is('excluido_em', null),
      supabase.rpc('fn_usuarios_da_empresa', { p_company_id: empresa }),
    ])
    setComissoes((c.data ?? []) as Comissao[]); setJobs((j.data ?? []) as JobOpt[])
    setVendedores(((u.data ?? []) as { id: string; full_name: string | null; email: string }[]).map((x) => ({ id: x.id, nome: x.full_name ?? x.email })))
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])
  const jobTit = (id: string | null) => jobs.find((x) => x.id === id)?.titulo ?? '—'
  const vendNome = (id: string | null) => vendedores.find((x) => x.id === id)?.nome ?? '—'

  const kpis = useMemo(() => ({
    prevista: comissoes.filter((c) => c.status === 'prevista').reduce((s, c) => s + Number(c.valor_comissao ?? 0), 0),
    aPagar: comissoes.filter((c) => c.status === 'a_pagar').reduce((s, c) => s + Number(c.valor_comissao ?? 0), 0),
    paga: comissoes.filter((c) => c.status === 'paga').reduce((s, c) => s + Number(c.valor_comissao ?? 0), 0),
  }), [comissoes])

  const valorPrevia = useMemo(() => {
    if (!form) return 0
    const b = moedaParaNumero(form.base_valor) ?? 0; const p = parseNumBR(form.percentual) ?? 0 // ref 5660: % aceita vírgula/milhar
    return Math.round(b * p) / 100
  }, [form])

  function fechar() {
    if (!empresa) return
    const prevs = comissoes.filter((c) => c.status === 'prevista')
    if (prevs.length === 0) { setToast('Nenhuma comissão prevista pra fechar.'); return }
    setConfirmacao({
      titulo: `Fechar ${prevs.length} comissão(ões) prevista(s)?`,
      corpo: 'Cada uma vira conta a pagar (erp_pagar) no financeiro da empresa.',
      rotulo: 'Fechar previstas',
      onConfirm: async () => {
        setBusy(true)
        for (const c of prevs) { await supabase.rpc('fn_agency_comissao_aprovar', { p_comissao_id: c.id }) }
        setBusy(false); setToast(`${prevs.length} comissão(ões) → A PAGAR (lançadas no financeiro).`); void carregar()
      },
    })
  }
  function aprovar(c: Comissao) {
    setConfirmacao({
      titulo: 'Aprovar esta comissão?',
      corpo: 'Ela vira uma conta a pagar no financeiro (erp_pagar).',
      rotulo: 'Aprovar → a pagar',
      onConfirm: async () => {
        setBusy(true)
        const { data, error } = await supabase.rpc('fn_agency_comissao_aprovar', { p_comissao_id: c.id })
        setBusy(false)
        const j = data as { ok?: boolean; erro?: string } | null
        if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível aprovar a comissão.') : erroAmigavel(error, 'Não foi possível aprovar a comissão.')); return }
        setToast('Comissão APROVADA → a pagar (lançada no financeiro).'); void carregar()
      },
    })
  }
  function marcarPaga(c: Comissao) {
    setConfirmacao({
      titulo: 'Marcar esta comissão como PAGA?',
      corpo: 'Fica registrado quem marcou e quando.',
      rotulo: 'Marcar paga',
      onConfirm: async () => {
        setBusy(true)
        const { data, error } = await supabase.rpc('fn_agency_comissao_marcar_paga', { p_comissao_id: c.id })
        setBusy(false)
        const j = data as { ok?: boolean; erro?: string } | null
        if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível marcar como paga.') : erroAmigavel(error, 'Não foi possível marcar como paga.')); return }
        setToast('Comissão marcada como PAGA.'); void carregar()
      },
    })
  }

  function abrirNovo() { setForm({ ...FORM_VAZIO, competencia: toMonth(new Date().toISOString()) }) }
  function abrirEditar(c: Comissao) {
    setForm({ id: c.id, vendedor_id: c.vendedor_id ?? '', job_id: c.job_id ?? '', base_valor: numeroParaMoeda(c.base_valor), percentual: String(c.percentual ?? ''), competencia: toMonth(c.competencia), papel: c.papel ?? '', tipo: c.tipo ?? '', base_tipo: c.base_tipo ?? '' })
  }
  async function salvar() {
    if (!empresa || !form) return
    if (!form.vendedor_id) { setToast('Escolha o vendedor.'); return }
    if (!form.competencia) { setToast('Informe a competência.'); return }
    const base = moedaParaNumero(form.base_valor) ?? 0; const pct = parseNumBR(form.percentual) ?? 0 // ref 5660: % aceita vírgula/milhar
    if (!(base >= 0) || !(pct >= 0)) { setToast('Base e percentual não podem ser negativos.'); return }
    setBusy(true)
    const args = {
      p_vendedor_id: form.vendedor_id, p_base_valor: base, p_percentual: pct,
      p_competencia: fromMonth(form.competencia), p_job_id: form.job_id || null,
      p_papel: form.papel.trim() || null, p_tipo: form.tipo || null, p_base_tipo: form.base_tipo || null,
    }
    const { data, error } = form.id
      ? await supabase.rpc('fn_agency_comissao_editar', { p_id: form.id, ...args })
      : await supabase.rpc('fn_agency_comissao_criar', { p_company_id: empresa, ...args })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível salvar a comissão.') : erroAmigavel(error, 'Não foi possível salvar a comissão.')); return }
    setForm(null); setToast(form.id ? 'Comissão atualizada.' : 'Comissão lançada (prevista).'); void carregar()
  }
  async function confirmarExcluir() {
    if (!excluirAlvo) return
    const alvo = excluirAlvo; const motivo = motivoExcluir.trim()
    setExcluirAlvo(null); setMotivoExcluir('')
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_comissao_excluir', { p_id: alvo.id, p_motivo: motivo || null })
    setBusy(false)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setToast(j?.erro ? codigoAmigavel(j.erro, 'Não foi possível excluir a comissão.') : erroAmigavel(error, 'Não foi possível excluir a comissão.')); return }
    setToast('Comissão excluída (registrada na auditoria).'); void carregar()
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Comissão" ajudaChave="pm.comissao.tela" subtitulo="P&M · Financeiro">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver as comissões por vendedor e competência." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Comissão"
      ajudaChave="pm.comissao.tela"
      subtitulo="Por vendedor/competência. Aprovar lança no contas a pagar (erp_pagar)."
      acaoPrincipal={<span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={abrirNovo} style={btnPri} data-testid="comissao-novo"><Plus size={16} strokeWidth={2} aria-hidden /> Novo lançamento</button><AjudaCampo chave="pm.comissao.acao_novo" rota={ROTA} /></span>}
      acoesSecundarias={[{ rotulo: 'Fechar previstas', onClick: () => { if (!busy) fechar() } }]}
    >
      <div style={{ marginBottom: 'var(--ps-space-4)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Prevista', valor: brl(kpis.prevista), ajudaChave: 'pm.comissao.kpi_prevista' },
          { rotulo: 'A pagar', valor: brl(kpis.aPagar), ajudaChave: 'pm.comissao.kpi_a_pagar' },
          { rotulo: 'Paga', valor: brl(kpis.paga), ajudaChave: 'pm.comissao.kpi_paga' },
        ]} carregando={loading} />
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : comissoes.length === 0 ? <EstadoVazio titulo="Sem comissões no período" descricao="Use “Novo lançamento” para registrar a primeira comissão por vendedor e competência." acao={<button onClick={abrirNovo} style={btnPri} data-testid="comissao-vazio-novo"><Plus size={16} strokeWidth={2} aria-hidden /> Novo lançamento</button>} />
        : (
          <div style={{ overflowX: 'auto', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', background: SUPERF }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--ps-fs-sm)', minWidth: 720 }}>
              <thead style={{ background: FUNDO }}><tr><Th chave="pm.comissao.col_competencia">Competência</Th><Th chave="pm.comissao.col_job">Job</Th><Th chave="pm.comissao.col_vendedor">Vendedor</Th><Th chave="pm.comissao.col_base">Base</Th><Th chave="pm.comissao.col_percentual">%</Th><Th chave="pm.comissao.col_comissao">Comissão</Th><Th chave="pm.comissao.col_status">Status</Th><Th chave="pm.comissao.col_acoes">Ações</Th></tr></thead>
              <tbody>
                {comissoes.map((c) => {
                  const cfg = stCfg(c.status)
                  const editavel = c.status === 'prevista'
                  return (
                    <tr key={c.id} style={{ borderTop: `1px solid ${BORDA}` }} data-testid={`comissao-${c.id}`}>
                      <Td>{compL(c.competencia)}</Td>
                      <Td>{jobTit(c.job_id)}</Td>
                      <Td>
                        {vendNome(c.vendedor_id)}
                        {(c.papel || c.tipo || c.base_tipo) && (
                          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                            {[c.papel, c.tipo ? TIPO_L[c.tipo] ?? c.tipo : null, c.base_tipo ? `base ${BASE_L[c.base_tipo] ?? c.base_tipo}` : null].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </Td>
                      <Td>{brl(Number(c.base_valor ?? 0))}</Td>
                      <Td>{Number(c.percentual ?? 0)}%</Td>
                      <Td style={{ fontWeight: 700 }}>{brl(Number(c.valor_comissao ?? 0))}</Td>
                      <Td><span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: cfg.fg, background: cfg.bg, padding: '2px 8px', borderRadius: 999 }}>{cfg.l}</span></Td>
                      <Td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                          {c.status === 'prevista' && <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => aprovar(c)} style={btnOk}>Aprovar → a pagar</button><AjudaCampo chave="pm.comissao.acao_aprovar" rota={ROTA} /></span>}
                          {c.status === 'a_pagar' && <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => marcarPaga(c)} style={btnOk}>Marcar paga</button><AjudaCampo chave="pm.comissao.acao_marcar_paga" rota={ROTA} /></span>}
                          {editavel && <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => abrirEditar(c)} style={btnGhost} data-testid={`comissao-editar-${c.id}`}>Editar</button><AjudaCampo chave="pm.comissao.acao_editar" rota={ROTA} /></span>}
                          {editavel && <span style={{ display: 'inline-flex', alignItems: 'center' }}><button disabled={busy} onClick={() => { setExcluirAlvo(c); setMotivoExcluir('') }} style={btnDel} data-testid={`comissao-excluir-${c.id}`}>Excluir</button><AjudaCampo chave="pm.comissao.acao_excluir" rota={ROTA} /></span>}
                        </div>
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 'var(--ps-space-4)', fontStyle: 'italic' }}>
        Aprovar uma comissão a lança direto no <strong>contas a pagar</strong> da empresa (erp_pagar). Depois é só pagar no financeiro.
        Só comissão <strong>prevista</strong> pode ser editada ou excluída — a pagar/paga exige acerto no financeiro.
      </p>

      {form && (
        <div role="dialog" aria-modal="true" style={modalWrap} onClick={() => !busy && setForm(null)}>
          <div style={modalBox} onClick={(e) => e.stopPropagation()} data-testid="comissao-form">
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{form.id ? 'Editar comissão' : 'Novo lançamento de comissão'}</h2>
            <Campo label="Vendedor" ajuda="pm.comissao.campo_vendedor">
              <select value={form.vendedor_id} onChange={(e) => setForm({ ...form, vendedor_id: e.target.value })} style={inp} data-testid="comissao-f-vendedor">
                <option value="">Selecione…</option>
                {vendedores.map((v) => <option key={v.id} value={v.id}>{v.nome}</option>)}
              </select>
            </Campo>
            <Campo label="Job (opcional)" ajuda="pm.comissao.campo_job">
              <select value={form.job_id} onChange={(e) => setForm({ ...form, job_id: e.target.value })} style={inp} data-testid="comissao-f-job">
                <option value="">— Avulsa (sem job) —</option>
                {jobs.map((j) => <option key={j.id} value={j.id}>{j.titulo}</option>)}
              </select>
            </Campo>
            <Campo label="Papel (opcional)" ajuda="pm.comissao.campo_papel">
              <input type="text" value={form.papel} onChange={(e) => setForm({ ...form, papel: e.target.value })} placeholder="Ex.: novos negócios, atendimento…" style={inp} data-testid="comissao-f-papel" maxLength={60} />
            </Campo>
            <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
              <Campo label="Tipo" ajuda="pm.comissao.campo_tipo" flex>
                <select value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })} style={inp} data-testid="comissao-f-tipo">
                  <option value="">— Não classificado —</option>
                  <option value="unica">Única (paga uma vez)</option>
                  <option value="recorrente">Recorrente (repete)</option>
                </select>
              </Campo>
              <Campo label="Base de cálculo" ajuda="pm.comissao.campo_base_tipo" flex>
                <select value={form.base_tipo} onChange={(e) => setForm({ ...form, base_tipo: e.target.value })} style={inp} data-testid="comissao-f-base-tipo">
                  <option value="">— Não informada —</option>
                  <option value="contrato">Contrato</option>
                  <option value="fee">Fee</option>
                </select>
              </Campo>
            </div>
            <div style={{ display: 'flex', gap: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
              <Campo label="Base (R$)" ajuda="pm.comissao.campo_base" flex>
                <CampoMoeda value={form.base_valor} onChange={(v) => setForm({ ...form, base_valor: v })} placeholder="R$ 0,00" style={inp} testId="comissao-f-base" />
              </Campo>
              <Campo label="Percentual (%)" ajuda="pm.comissao.campo_percentual" flex>
                <input type="text" inputMode="decimal" value={form.percentual} onChange={(e) => setForm({ ...form, percentual: e.target.value })} style={inp} data-testid="comissao-f-percentual" />
              </Campo>
            </div>
            <Campo label="Competência" ajuda="pm.comissao.campo_competencia">
              <input type="month" value={form.competencia} onChange={(e) => setForm({ ...form, competencia: e.target.value })} style={inp} data-testid="comissao-f-competencia" />
            </Campo>
            <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '6px 0 12px' }}>Comissão calculada: <strong style={{ color: TEXTO }} data-testid="comissao-f-previa">{brl(valorPrevia)}</strong></div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)' }}>
              <button disabled={busy} onClick={() => setForm(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={salvar} style={btnPri} data-testid="comissao-f-salvar">{form.id ? 'Salvar' : 'Lançar comissão'}</button>
            </div>
          </div>
        </div>
      )}

      {confirmacao && (
        <div role="dialog" aria-modal="true" aria-label={confirmacao.titulo} style={modalWrap} onClick={() => !busy && setConfirmacao(null)}>
          <div style={{ ...modalBox, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>{confirmacao.titulo}</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>{confirmacao.corpo}</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setConfirmacao(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => { const fn = confirmacao.onConfirm; setConfirmacao(null); void fn() }} style={confirmacao.destrutiva ? btnDelSolido : btnPri}>{confirmacao.rotulo}</button>
            </div>
          </div>
        </div>
      )}

      {excluirAlvo && (
        <div role="dialog" aria-modal="true" aria-label="Excluir comissão" style={modalWrap} onClick={() => setExcluirAlvo(null)}>
          <div style={{ ...modalBox, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir comissão</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>A exclusão é rastreável (soft-delete) e fica registrada na auditoria com o motivo.</p>
            <label style={{ display: 'block', marginTop: 'var(--ps-space-4)' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', fontSize: 'var(--ps-fs-sm)', fontWeight: 600, color: TEXTO }}>Motivo da exclusão<AjudaCampo chave="pm.comissao.acao_excluir" rota={ROTA} /></span>
              <textarea value={motivoExcluir} onChange={(e) => setMotivoExcluir(e.target.value)} rows={3} autoFocus placeholder="Ex.: lançamento em duplicidade…"
                style={{ ...inp, resize: 'vertical' }} data-testid="comissao-excluir-motivo" />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setExcluirAlvo(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void confirmarExcluir()} style={btnDelSolido} data-testid="comissao-excluir-confirmar">Excluir</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

// RD-95: o par "?" vem da prop `ajuda` (nome que o detector de cobertura credita como atributo no ancestral do campo).
function Campo({ label, ajuda, children, flex }: { label: string; ajuda: string; children: ReactNode; flex?: boolean }) {
  return <label data-ajuda={ajuda} style={{ display: 'block', marginBottom: 'var(--ps-space-3)', flex: flex ? '1 1 140px' : undefined }}>
    <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: TEXTM, display: 'inline-flex', alignItems: 'center' }}>{label}<AjudaCampo chave={ajuda} rota={ROTA} /></span>
    {children}
  </label>
}
function Th({ children, chave }: { children?: ReactNode; chave?: string }) { return <th style={{ textAlign: 'left', padding: '8px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, textTransform: 'uppercase', color: TEXTM }}>{children}{chave && <AjudaCampo chave={chave} rota={ROTA} />}</th> }
function Td({ children, style }: { children?: ReactNode; style?: CSSProperties }) { return <td style={{ padding: '8px 12px', color: TEXTO, ...style }}>{children}</td> }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnOk: CSSProperties = { ...botaoBase, border: `1px solid ${VERDE}`, color: VERDE, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnGhost: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDel: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '5px 10px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 36 }
const btnDelSolido: CSSProperties = { ...botaoBase, border: 'none', background: VERMELHO, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const inp: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '9px 10px', fontSize: 'var(--ps-fs-sm)', marginTop: 4, boxSizing: 'border-box', minHeight: 40, color: TEXTO, background: SUPERF }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
const modalWrap: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70 }
const modalBox: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)' }
