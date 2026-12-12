'use client'
// P&M · Tela 1 · Metas/OKRs da agência (req 57ada1ce)
//   "Metas mensuráveis ligadas ao trabalho (jobs/entregas) que atualizam com o progresso."
// FRONT da fatia banco entregue na #8293: a agência cria Objetivos num período e, dentro de cada um,
// Resultados-chave (KRs) com um ALVO e uma FONTE de progresso. A fonte 'manual' usa um valor digitado;
// as fontes automáticas ('jobs_concluidos' / 'horas_apontadas') leem o trabalho VIVO da empresa dentro
// do período — é assim que a meta "atualiza com o progresso" sem ninguém redigitar.
// Lê e grava SÓ pelas RPCs com guarda de empresa (SECURITY DEFINER, RLS por company_id):
//   fn_pm_okr_listar / fn_pm_okr_salvar / fn_pm_okr_kr_salvar / fn_pm_okr_excluir / fn_pm_okr_kr_excluir.
// RD-106: casco PaginaPremium + kit + tokens --ps-* (sem hex/fonte solta e sem emoji como ícone).
// RD-95: "?" em todo campo/ação (chaves pm.metas.* semeadas na migration desta PR).
// RD-98: incluir/editar/excluir visíveis; a exclusão é rastreável (soft-delete nas RPCs).
// CEO 01/12: o aviso de erro diz POR QUE não salvou (campo que falta / regra), via mensagemErro/erroAmigavel.
// Escopo por company_id (RD-45): precisa de UMA agência escolhida no topo. Code: desenvolvedor_5_g.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Plus, Pencil, Trash2, Target, ListChecks } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { EstadoVazio, ErroAmigavel, Esqueleto } from '@/components/comum/EstadosTela'
import Modal from '@/components/ui/Modal'

const BORDA = 'var(--ps-borda)'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const SUPERF = 'var(--ps-superficie)'
const DESTAQUE = 'var(--ps-destaque)'
const VERDE = 'var(--ps-verde)'
const AMARELO = 'var(--ps-amarelo)'

const inp: CSSProperties = {
  width: '100%', height: 'var(--ps-campo-altura, 40px)', padding: '0 10px',
  border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-botao, 8px)',
  background: SUPERF, color: TEXTO, fontSize: 'var(--ps-fs-sm, 14px)',
}
const botaoBase: CSSProperties = {
  height: 'var(--ps-campo-altura, 40px)', padding: '0 16px', borderRadius: 'var(--ps-raio-botao, 8px)',
  fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer',
}
const botaoPrimario: CSSProperties = { ...botaoBase, background: DESTAQUE, color: 'var(--ps-destaque-contraste)', border: 'none' }
const botaoSecundario: CSSProperties = { ...botaoBase, background: SUPERF, color: TEXTO, border: `1px solid ${BORDA}` }
const botaoPeq: CSSProperties = { ...botaoSecundario, height: 32, padding: '0 10px', fontWeight: 600 }

// Invólucro de campo com "?" (RD-95): delega ao CampoFormulario do kit (rótulo ACIMA + AjudaCampo pela chave).
function Campo({ rotulo, chave, obrigatorio, erro, children }: { rotulo: string; chave: string; obrigatorio?: boolean; erro?: string; children: ReactNode }) {
  return <CampoFormulario rotulo={rotulo} ajudaChave={chave} obrigatorio={obrigatorio} erro={erro}>{children}</CampoFormulario>
}

type Kr = {
  id: string; titulo: string; fonte: 'manual' | 'jobs_concluidos' | 'horas_apontadas'
  cliente_id: string | null; unidade: string | null
  alvo: number; atual: number; pct: number
}
type Okr = {
  id: string; titulo: string; descricao: string | null
  periodo_inicio: string; periodo_fim: string; responsavel_id: string | null
  krs: Kr[]
}
type Opcao = { id: string; rotulo: string }

const FONTE_ROTULO: Record<Kr['fonte'], string> = {
  manual: 'Valor digitado (manual)',
  jobs_concluidos: 'Jobs concluídos no período',
  horas_apontadas: 'Horas apontadas no período',
}

type FormOkr = { id: string | null; titulo: string; descricao: string; periodo_inicio: string; periodo_fim: string; responsavel_id: string }
const okrVazio: FormOkr = { id: null, titulo: '', descricao: '', periodo_inicio: '', periodo_fim: '', responsavel_id: '' }

type FormKr = { id: string | null; okr_id: string; titulo: string; fonte: Kr['fonte']; alvo: string; valor_manual: string; cliente_id: string; unidade: string }
const krVazio: FormKr = { id: null, okr_id: '', titulo: '', fonte: 'manual', alvo: '', valor_manual: '0', cliente_id: '', unidade: '' }

function dataBr(iso: string): string {
  const [a, m, d] = (iso ?? '').split('-')
  return d && m && a ? `${d}/${m}/${a}` : iso
}
function num(n: number): string {
  return Number(n).toLocaleString('pt-BR', { maximumFractionDigits: 2 })
}
function corProgresso(pct: number): string {
  if (pct >= 100) return VERDE
  if (pct >= 60) return AMARELO
  return DESTAQUE
}

// erro cru da RPC → frase na língua do usuário (RD-95 'f'); o resto passa por erroAmigavel.
function mensagemErro(error: unknown): string {
  const raw = (error as { message?: string } | null)?.message ?? ''
  if (/nome ao objetivo/i.test(raw)) return 'Dê um nome ao objetivo.'
  if (/nome ao resultado/i.test(raw)) return 'Dê um nome ao resultado-chave.'
  if (/período do objetivo/i.test(raw)) return 'Informe o início e o fim do período.'
  if (/antes do início/i.test(raw)) return 'O fim do período não pode ser antes do início.'
  if (/alvo.*maior que zero|maior que zero/i.test(raw)) return 'A meta (alvo) precisa ser maior que zero.'
  if (/Objetivo não encontrado/i.test(raw)) return 'Este objetivo não foi encontrado (pode já ter sido excluído).'
  if (/Resultado-chave não encontrado/i.test(raw)) return 'Este resultado-chave não foi encontrado (pode já ter sido excluído).'
  if (/permissão nesta empresa|Entre de novo/i.test(raw)) return 'Você não tem acesso a esta empresa. Entre de novo e tente outra vez.'
  return erroAmigavel(error, 'Não foi possível salvar agora. Confira os dados e tente de novo.')
}

export default function MetasPage() {
  const { companyIds } = useCompanyIds()
  const companyId = companyIds.length === 1 ? companyIds[0] : null
  const key = useMemo(() => companyId ?? '', [companyId])

  const [okrs, setOkrs] = useState<Okr[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)

  const [equipe, setEquipe] = useState<Opcao[]>([])
  const [clientes, setClientes] = useState<Opcao[]>([])

  // formulário do Objetivo
  const [okrAberto, setOkrAberto] = useState(false)
  const [formOkr, setFormOkr] = useState<FormOkr>(okrVazio)
  const [salvandoOkr, setSalvandoOkr] = useState(false)
  const [erroOkr, setErroOkr] = useState<string | null>(null)

  // formulário do Resultado-chave
  const [krAberto, setKrAberto] = useState(false)
  const [formKr, setFormKr] = useState<FormKr>(krVazio)
  const [salvandoKr, setSalvandoKr] = useState(false)
  const [erroKr, setErroKr] = useState<string | null>(null)

  const [excluirOkr, setExcluirOkr] = useState<Okr | null>(null)
  const [excluirKr, setExcluirKr] = useState<{ okr: Okr; kr: Kr } | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  async function carregar() {
    if (!companyId) { setLoading(false); return }
    setLoading(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_pm_okr_listar', { p_company_id: companyId })
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as metas agora. Tente de novo.')); setLoading(false); return }
    setOkrs((data ?? []) as Okr[]); setLoading(false)
  }
  useEffect(() => { void carregar() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [key])

  async function carregarOpcoes() {
    if (!companyId) return
    const [eq, cl] = await Promise.all([
      supabase.from('agency_equipe').select('id,nome').eq('company_id', companyId).is('excluido_em', null).eq('ativo', true).order('nome'),
      supabase.from('agency_clientes').select('id,nome').eq('company_id', companyId).is('excluido_em', null).order('nome'),
    ])
    setEquipe(((eq.data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
    setClientes(((cl.data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, rotulo: x.nome })))
  }

  // ---- Objetivo ----
  function abrirNovoOkr() {
    setFormOkr(okrVazio); setErroOkr(null); setOkrAberto(true); void carregarOpcoes()
  }
  function abrirEdicaoOkr(o: Okr) {
    setErroOkr(null)
    setFormOkr({ id: o.id, titulo: o.titulo, descricao: o.descricao ?? '', periodo_inicio: o.periodo_inicio, periodo_fim: o.periodo_fim, responsavel_id: o.responsavel_id ?? '' })
    setOkrAberto(true); void carregarOpcoes()
  }
  async function salvarOkr() {
    if (!companyId) return
    if (!formOkr.titulo.trim()) { setErroOkr('Dê um nome ao objetivo.'); return }
    if (!formOkr.periodo_inicio || !formOkr.periodo_fim) { setErroOkr('Informe o início e o fim do período.'); return }
    if (formOkr.periodo_fim < formOkr.periodo_inicio) { setErroOkr('O fim do período não pode ser antes do início.'); return }
    setSalvandoOkr(true); setErroOkr(null)
    const { error } = await supabase.rpc('fn_pm_okr_salvar', {
      p_company_id: companyId,
      p_id: formOkr.id,
      p_titulo: formOkr.titulo.trim(),
      p_descricao: formOkr.descricao.trim() || null,
      p_periodo_inicio: formOkr.periodo_inicio,
      p_periodo_fim: formOkr.periodo_fim,
      p_responsavel_id: formOkr.responsavel_id || null,
    })
    setSalvandoOkr(false)
    if (error) { setErroOkr(mensagemErro(error)); return }
    setOkrAberto(false); void carregar()
  }

  // ---- Resultado-chave ----
  function abrirNovoKr(o: Okr) {
    setFormKr({ ...krVazio, okr_id: o.id }); setErroKr(null); setKrAberto(true); void carregarOpcoes()
  }
  function abrirEdicaoKr(o: Okr, k: Kr) {
    setErroKr(null)
    setFormKr({ id: k.id, okr_id: o.id, titulo: k.titulo, fonte: k.fonte, alvo: String(k.alvo), valor_manual: String(k.fonte === 'manual' ? k.atual : 0), cliente_id: k.cliente_id ?? '', unidade: k.unidade ?? '' })
    setKrAberto(true); void carregarOpcoes()
  }
  async function salvarKr() {
    if (!companyId) return
    if (!formKr.titulo.trim()) { setErroKr('Dê um nome ao resultado-chave.'); return }
    const alvo = Number(formKr.alvo.replace(',', '.'))
    if (!Number.isFinite(alvo) || alvo <= 0) { setErroKr('A meta (alvo) precisa ser maior que zero.'); return }
    const valorManual = formKr.fonte === 'manual' ? Number((formKr.valor_manual || '0').replace(',', '.')) : 0
    setSalvandoKr(true); setErroKr(null)
    const { error } = await supabase.rpc('fn_pm_okr_kr_salvar', {
      p_company_id: companyId,
      p_id: formKr.id,
      p_okr_id: formKr.okr_id,
      p_titulo: formKr.titulo.trim(),
      p_fonte: formKr.fonte,
      p_alvo: alvo,
      p_valor_manual: Number.isFinite(valorManual) ? Math.max(0, valorManual) : 0,
      p_cliente_id: formKr.fonte === 'manual' ? null : (formKr.cliente_id || null),
      p_unidade: formKr.unidade.trim() || null,
      p_ordem: 0,
    })
    setSalvandoKr(false)
    if (error) { setErroKr(mensagemErro(error)); return }
    setKrAberto(false); void carregar()
  }

  async function confirmarExclusaoOkr() {
    if (!excluirOkr || !companyId) return
    setExcluindo(true)
    const { error } = await supabase.rpc('fn_pm_okr_excluir', { p_company_id: companyId, p_id: excluirOkr.id })
    setExcluindo(false)
    if (error) { setErro(mensagemErro(error)); setExcluirOkr(null); return }
    setExcluirOkr(null); void carregar()
  }
  async function confirmarExclusaoKr() {
    if (!excluirKr || !companyId) return
    setExcluindo(true)
    const { error } = await supabase.rpc('fn_pm_okr_kr_excluir', { p_company_id: companyId, p_id: excluirKr.kr.id })
    setExcluindo(false)
    if (error) { setErro(mensagemErro(error)); setExcluirKr(null); return }
    setExcluirKr(null); void carregar()
  }

  const acaoPrincipal = (
    <button type="button" style={botaoPrimario} onClick={abrirNovoOkr} disabled={!companyId}>
      <Plus size={16} strokeWidth={2} /> Novo objetivo
    </button>
  )

  return (
    <PaginaPremium
      titulo="Metas e OKRs"
      subtitulo="P&M · metas da agência que atualizam com o trabalho (jobs e horas)"
      ajudaChave="pm.metas.titulo"
      acaoPrincipal={acaoPrincipal}
    >
      {!companyId ? (
        <EstadoVazio
          icone={<Target size={28} strokeWidth={1.5} />}
          titulo="Escolha uma empresa"
          descricao="Selecione uma única agência no topo para ver e definir as metas (OKRs)."
        />
      ) : loading ? (
        <Esqueleto linhas={5} />
      ) : erro ? (
        <ErroAmigavel descricao="Não foi possível carregar as metas agora. Tente de novo em instantes." aoTentar={() => void carregar()} />
      ) : okrs.length === 0 ? (
        <EstadoVazio
          icone={<Target size={28} strokeWidth={1.5} />}
          titulo="Nenhuma meta definida ainda"
          descricao="Crie o primeiro objetivo da agência e ligue resultados-chave ao trabalho — jobs concluídos e horas apontadas atualizam o progresso sozinhos."
          acao={<button type="button" style={botaoPrimario} onClick={abrirNovoOkr}><Plus size={16} strokeWidth={2} /> Novo objetivo</button>}
        />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4, 16px)' }}>
          {okrs.map((o) => (
            <section key={o.id} style={{ border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-card, 12px)', background: SUPERF, overflow: 'hidden' }}>
              <header className="flex items-start justify-between gap-3" style={{ padding: 'var(--ps-space-4, 16px)', borderBottom: `1px solid ${BORDA}` }}>
                <div className="min-w-0">
                  <h2 style={{ fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg, 20px)', fontWeight: 600, margin: 0, color: TEXTO }}>
                    {o.titulo}
                  </h2>
                  <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, marginTop: 4 }}>
                    {dataBr(o.periodo_inicio)} a {dataBr(o.periodo_fim)}
                    {o.descricao ? ` · ${o.descricao}` : ''}
                  </p>
                </div>
                <div className="flex items-center" style={{ gap: 6, flexShrink: 0 }}>
                  <button type="button" style={botaoPeq} onClick={() => abrirNovoKr(o)}><Plus size={14} strokeWidth={2} /> Resultado-chave</button>
                  <button type="button" aria-label="Editar objetivo" style={{ ...botaoPeq, padding: '0 8px' }} onClick={() => abrirEdicaoOkr(o)}><Pencil size={14} strokeWidth={1.75} /></button>
                  <button type="button" aria-label="Excluir objetivo" style={{ ...botaoPeq, padding: '0 8px', color: 'var(--ps-vermelho)' }} onClick={() => setExcluirOkr(o)}><Trash2 size={14} strokeWidth={1.75} /></button>
                </div>
              </header>

              {o.krs.length === 0 ? (
                <div style={{ padding: 'var(--ps-space-4, 16px)' }}>
                  <EstadoVazio
                    icone={<ListChecks size={24} strokeWidth={1.5} />}
                    titulo="Sem resultados-chave"
                    descricao="Adicione um resultado-chave com um alvo. Escolha jobs concluídos ou horas apontadas para o progresso andar sozinho."
                    acao={<button type="button" style={botaoSecundario} onClick={() => abrirNovoKr(o)}><Plus size={14} strokeWidth={2} /> Adicionar resultado-chave</button>}
                  />
                </div>
              ) : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                  {o.krs.map((k) => (
                    <li key={k.id} style={{ padding: 'var(--ps-space-4, 16px)', borderBottom: `1px solid ${BORDA}` }}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0" style={{ flex: 1 }}>
                          <div className="flex items-center justify-between gap-3" style={{ marginBottom: 6 }}>
                            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: TEXTO }}>{k.titulo}</span>
                            <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTM, whiteSpace: 'nowrap' }}>
                              {num(k.atual)} / {num(k.alvo)}{k.unidade ? ` ${k.unidade}` : ''} · {k.pct}%
                            </span>
                          </div>
                          <div aria-hidden style={{ height: 8, borderRadius: 999, background: 'var(--ps-borda)', overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${Math.max(0, Math.min(100, k.pct))}%`, background: corProgresso(k.pct), borderRadius: 999 }} />
                          </div>
                          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: TEXTM, marginTop: 4, display: 'inline-block' }}>
                            Progresso: {FONTE_ROTULO[k.fonte]}
                          </span>
                        </div>
                        <div className="flex items-center" style={{ gap: 6, flexShrink: 0 }}>
                          <button type="button" aria-label="Editar resultado-chave" style={{ ...botaoPeq, padding: '0 8px' }} onClick={() => abrirEdicaoKr(o, k)}><Pencil size={14} strokeWidth={1.75} /></button>
                          <button type="button" aria-label="Excluir resultado-chave" style={{ ...botaoPeq, padding: '0 8px', color: 'var(--ps-vermelho)' }} onClick={() => setExcluirKr({ okr: o, kr: k })}><Trash2 size={14} strokeWidth={1.75} /></button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      )}

      {/* Formulário do Objetivo */}
      <FormularioLateral
        aberto={okrAberto}
        aoFechar={() => setOkrAberto(false)}
        titulo={formOkr.id ? 'Editar objetivo' : 'Novo objetivo'}
        subtitulo="Uma meta da agência num período"
        ajudaChave="pm.metas.objetivo"
        rodape={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setOkrAberto(false)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvarOkr()} disabled={salvandoOkr}>
              {salvandoOkr ? 'Salvando…' : 'Salvar objetivo'}
            </button>
          </>
        }
      >
        {erroOkr ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroOkr}</div> : null}
        <Campo rotulo="Objetivo" chave="pm.metas.objetivo" obrigatorio>
          <input style={inp} value={formOkr.titulo} onChange={(e) => setFormOkr({ ...formOkr, titulo: e.target.value })} placeholder="Ex.: Crescer a base de clientes recorrentes" maxLength={160} />
        </Campo>
        <Campo rotulo="Descrição" chave="pm.metas.descricao">
          <textarea style={{ ...inp, height: 'auto', minHeight: 90, padding: '10px', lineHeight: 1.5, resize: 'vertical' }} value={formOkr.descricao} onChange={(e) => setFormOkr({ ...formOkr, descricao: e.target.value })} placeholder="Por que esta meta importa agora (opcional)." />
        </Campo>
        <div style={{ display: 'flex', gap: 'var(--ps-space-4, 16px)' }}>
          <div style={{ flex: 1 }}>
            <Campo rotulo="Início do período" chave="pm.metas.periodo_inicio" obrigatorio>
              <input type="date" style={inp} value={formOkr.periodo_inicio} onChange={(e) => setFormOkr({ ...formOkr, periodo_inicio: e.target.value })} />
            </Campo>
          </div>
          <div style={{ flex: 1 }}>
            <Campo rotulo="Fim do período" chave="pm.metas.periodo_fim" obrigatorio>
              <input type="date" style={inp} value={formOkr.periodo_fim} onChange={(e) => setFormOkr({ ...formOkr, periodo_fim: e.target.value })} />
            </Campo>
          </div>
        </div>
        <Campo rotulo="Responsável" chave="pm.metas.responsavel">
          <select style={inp} value={formOkr.responsavel_id} onChange={(e) => setFormOkr({ ...formOkr, responsavel_id: e.target.value })}>
            <option value="">— sem responsável —</option>
            {equipe.map((m) => <option key={m.id} value={m.id}>{m.rotulo}</option>)}
          </select>
        </Campo>
      </FormularioLateral>

      {/* Formulário do Resultado-chave */}
      <FormularioLateral
        aberto={krAberto}
        aoFechar={() => setKrAberto(false)}
        titulo={formKr.id ? 'Editar resultado-chave' : 'Novo resultado-chave'}
        subtitulo="A medida com alvo e a fonte do progresso"
        ajudaChave="pm.metas.kr"
        rodape={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setKrAberto(false)}>Cancelar</button>
            <button type="button" style={botaoPrimario} onClick={() => void salvarKr()} disabled={salvandoKr}>
              {salvandoKr ? 'Salvando…' : 'Salvar resultado-chave'}
            </button>
          </>
        }
      >
        {erroKr ? <div style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-vermelho)' }}>{erroKr}</div> : null}
        <Campo rotulo="Resultado-chave" chave="pm.metas.kr" obrigatorio>
          <input style={inp} value={formKr.titulo} onChange={(e) => setFormKr({ ...formKr, titulo: e.target.value })} placeholder="Ex.: Fechar 15 jobs no trimestre" maxLength={160} />
        </Campo>
        <Campo rotulo="Como medir o progresso" chave="pm.metas.fonte" obrigatorio>
          <select style={inp} value={formKr.fonte} onChange={(e) => setFormKr({ ...formKr, fonte: e.target.value as Kr['fonte'] })}>
            <option value="manual">{FONTE_ROTULO.manual}</option>
            <option value="jobs_concluidos">{FONTE_ROTULO.jobs_concluidos}</option>
            <option value="horas_apontadas">{FONTE_ROTULO.horas_apontadas}</option>
          </select>
        </Campo>
        <div style={{ display: 'flex', gap: 'var(--ps-space-4, 16px)' }}>
          <div style={{ flex: 1 }}>
            <Campo rotulo="Meta (alvo)" chave="pm.metas.alvo" obrigatorio>
              <input style={inp} inputMode="decimal" value={formKr.alvo} onChange={(e) => setFormKr({ ...formKr, alvo: e.target.value })} placeholder="Ex.: 15" />
            </Campo>
          </div>
          <div style={{ flex: 1 }}>
            <Campo rotulo="Unidade" chave="pm.metas.unidade">
              <input style={inp} value={formKr.unidade} onChange={(e) => setFormKr({ ...formKr, unidade: e.target.value })} placeholder="Ex.: jobs, horas, R$" maxLength={24} />
            </Campo>
          </div>
        </div>
        {formKr.fonte === 'manual' ? (
          <Campo rotulo="Valor atual" chave="pm.metas.valor_manual">
            <input style={inp} inputMode="decimal" value={formKr.valor_manual} onChange={(e) => setFormKr({ ...formKr, valor_manual: e.target.value })} placeholder="Quanto já foi alcançado (você atualiza quando mudar)" />
          </Campo>
        ) : (
          <Campo rotulo="Cliente (filtro do progresso)" chave="pm.metas.cliente">
            <select style={inp} value={formKr.cliente_id} onChange={(e) => setFormKr({ ...formKr, cliente_id: e.target.value })}>
              <option value="">— todos os clientes —</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.rotulo}</option>)}
            </select>
          </Campo>
        )}
      </FormularioLateral>

      {/* Excluir objetivo */}
      <Modal
        open={!!excluirOkr}
        onClose={() => setExcluirOkr(null)}
        title="Excluir objetivo"
        subtitle={excluirOkr ? excluirOkr.titulo : undefined}
        footer={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setExcluirOkr(null)}>Cancelar</button>
            <button type="button" style={{ ...botaoPrimario, background: 'var(--ps-vermelho)' }} onClick={() => void confirmarExclusaoOkr()} disabled={excluindo}>
              {excluindo ? 'Excluindo…' : 'Excluir'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, margin: 0 }}>
          O objetivo e seus resultados-chave saem da lista. A exclusão é rastreável (o histórico fica guardado). Deseja continuar?
        </p>
      </Modal>

      {/* Excluir resultado-chave */}
      <Modal
        open={!!excluirKr}
        onClose={() => setExcluirKr(null)}
        title="Excluir resultado-chave"
        subtitle={excluirKr ? excluirKr.kr.titulo : undefined}
        footer={
          <>
            <button type="button" style={botaoSecundario} onClick={() => setExcluirKr(null)}>Cancelar</button>
            <button type="button" style={{ ...botaoPrimario, background: 'var(--ps-vermelho)' }} onClick={() => void confirmarExclusaoKr()} disabled={excluindo}>
              {excluindo ? 'Excluindo…' : 'Excluir'}
            </button>
          </>
        }
      >
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: TEXTO, margin: 0 }}>
          O resultado-chave sai do objetivo. A exclusão é rastreável (o histórico fica guardado). Deseja continuar?
        </p>
      </Modal>
    </PaginaPremium>
  )
}
