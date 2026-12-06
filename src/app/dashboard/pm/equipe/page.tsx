'use client'
// EQUIPE (P&M). Sobre agency_equipe — custo/hora por pessoa é a BASE da margem (sem isso, margem=R$0).
// Escopo por company_id (RD-45). Reusa o padrão de Leads/Propostas.
// LGPD (03/10): custo/hora por pessoa só para quem vê salário, via fn_pm_equipe_custos (registra o acesso); a coluna
// custo_hora não é lida direto. Quem não vê salário vê a equipe sem os valores e não cadastra/edita.
// Onda 3 da P&M da Pdois: "Carga × capacidade" (horas de cada pessoa na janela × jornada), em src/components/pm/CargaEquipe.
// RD-106: casco PaginaPremium + tokens --ps-* (0 hex solto, 0 font-size solto); ícones lucide (0 emoji); exclusão por
// modal (nada de window.confirm). Lógica (LGPD/RBAC/custos) intacta.
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { COLUNAS_EQUIPE, carregarCustosEquipe, carregarSugestoesFolha, type SugestaoFolha } from '@/lib/pm/equipeCustos'
import { resumirPrevia, type PapelPrevia } from '@/lib/pm/papelAgencia'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CargaEquipe } from '@/components/pm/CargaEquipe'
import { AusenciasEquipe } from '@/components/pm/AusenciasEquipe'
import { CampoMoeda } from '@/components/comum/CampoMoeda'
import { CampoDecimal } from '@/components/comum/CampoDecimal'
import { moedaParaNumero, numeroParaMoeda } from '@/lib/moeda-mascara'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { FaixaKpi } from '@/components/comum/FaixaKpi'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { HabilidadesEquipe } from '@/components/pm/HabilidadesEquipe'
import { Plus, Trash2, Check, Pencil } from 'lucide-react'

const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const ESTRUT = 'var(--ps-estrutura)'
const VERMELHO = 'var(--ps-vermelho)'
const brl = (v: number | null | undefined) => (v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
// competência 'AAAA-MM-DD' -> 'MM/AAAA' (origem visível da sugestão da folha)
const fmtComp = (c: string | null | undefined) => (c && /^\d{4}-\d{2}/.test(c) ? `${c.slice(5, 7)}/${c.slice(0, 4)}` : '')

type Membro = {
  id: string; company_id: string; user_id: string | null; nome: string; cargo: string | null
  setor: string | null; custo_hora: number | null; jornada_horas_dia: number | null; ativo: boolean
}

export default function EquipePage() {
  const { selInfo, companyIds } = useCompanyIds()
  const empresa = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null)
  const [membros, setMembros] = useState<Membro[]>([])
  // Quantas pessoas foram REMOVIDAS (soft-delete) desta equipe — para o estado vazio ser honesto:
  // "ninguém ativo, mas N já estiveram aqui; traga de volta ou cadastre" em vez de "nunca cadastrada".
  const [removidos, setRemovidos] = useState(0)
  const [loading, setLoading] = useState(true)
  const [edit, setEdit] = useState<Partial<Membro> | null>(null)
  const [custoHoraTxt, setCustoHoraTxt] = useState('') // ref 6874 — texto mascarado do Custo/hora (R$) durante a edição
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [podeVer, setPodeVer] = useState(false)
  const [sugestoesFolha, setSugestoesFolha] = useState<Map<string, SugestaoFolha>>(new Map()) // Z2 item 1: custo/hora da folha por membro
  const [papeis, setPapeis] = useState<{ slug: string; nome: string }[]>([])
  const [papelSel, setPapelSel] = useState('')
  const [previa, setPrevia] = useState<PapelPrevia | null>(null)
  const [versao, setVersao] = useState(0) // recarrega a carga quando a equipe muda (jornada)
  const [confirmExcluir, setConfirmExcluir] = useState(false) // exclusão por modal (RD-106: sem window.confirm)
  // Go-live P&M item 2 (CEO 25/11): "Trazer pessoas da empresa" — puxa os usuários da empresa (nome + e-mail)
  // para a equipe da agência, em vez de redigitar. Cargo e custo/hora são definidos depois em cada membro.
  const [trazerOpen, setTrazerOpen] = useState(false)
  const [disp, setDisp] = useState<{ id: string; full_name: string | null; email: string | null }[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())

  const carregar = async () => {
    if (!empresa) { setMembros([]); setLoading(false); return }
    setLoading(true)
    const [{ data }, c, sug, rem] = await Promise.all([
      supabase.from('agency_equipe').select(COLUNAS_EQUIPE).eq('company_id', empresa).is('excluido_em', null).order('nome'),
      carregarCustosEquipe(supabase, empresa),
      carregarSugestoesFolha(supabase, empresa),
      supabase.from('agency_equipe').select('id', { count: 'exact', head: true }).eq('company_id', empresa).not('excluido_em', 'is', null),
    ])
    setPodeVer(c.podeVer)
    setSugestoesFolha(sug)
    setRemovidos(rem.count ?? 0)
    setMembros(((data ?? []) as Omit<Membro, 'custo_hora'>[]).map((m) => ({ ...m, custo_hora: c.custos.get(m.id) ?? null })))
    setLoading(false); setVersao((v) => v + 1)
  }
  useEffect(() => {
    void supabase.from('rbac_papel').select('slug,nome').eq('vertical', 'pm').neq('slug', 'pm_cliente').order('nome')
      .then(({ data }) => setPapeis((data ?? []) as { slug: string; nome: string }[]))
  }, [])
  async function verPrevia(userId: string, slug: string) {
    if (!empresa || !slug) { setPrevia(null); return }
    const { data, error } = await supabase.rpc('fn_pm_papel_agencia_previa', { p_company: empresa, p_user: userId, p_slug: slug })
    setPrevia(error ? { ok: false, erro: erroAmigavel(error, 'Não foi possível calcular a prévia do papel. Tente de novo.') } : (data as PapelPrevia))
  }
  async function aplicarPapel() {
    if (!empresa || !edit?.user_id || !papelSel) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_pm_papel_agencia_aplicar', { p_company: empresa, p_user: edit.user_id, p_slug: papelSel })
    setBusy(false)
    const r = data as PapelPrevia | null
    if (error || !r?.ok) { setToast(erroAmigavel(error, r?.erro ?? 'Não foi possível gravar o papel na agência. Tente de novo.')); return }
    setToast('Papel na agência GRAVADO.'); setPrevia(null)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  // Membros ativos = cadastro da equipe (agency_equipe). A "Carga × capacidade" abaixo é outra coisa:
  // lista quem TEM trabalho atribuído (pode incluir pessoas ainda fora do cadastro). O custo/hora médio
  // só faz sentido sobre quem TEM custo/hora definido — média sobre inativos/zeros mascarava o R$ 0.
  const kpis = useMemo(() => {
    const ativos = membros.filter((m) => m.ativo)
    const comCusto = ativos.filter((m) => Number(m.custo_hora ?? 0) > 0)
    return {
      total: ativos.length,
      comCusto: comCusto.length,
      custoMedio: comCusto.length ? comCusto.reduce((s, m) => s + Number(m.custo_hora ?? 0), 0) / comCusto.length : 0,
    }
  }, [membros])

  async function salvar() {
    if (!empresa || !edit) return
    if (!edit.nome?.trim()) { setToast('Informe o nome.'); return }
    setBusy(true)
    const payload = {
      company_id: empresa, nome: edit.nome.trim(), cargo: edit.cargo ?? null, setor: edit.setor ?? null,
      custo_hora: moedaParaNumero(custoHoraTxt),
      jornada_horas_dia: edit.jornada_horas_dia != null ? Number(edit.jornada_horas_dia) : 8, ativo: edit.ativo ?? true,
    }
    const { error } = edit.id
      ? await supabase.from('agency_equipe').update(payload).eq('id', edit.id)
      : await supabase.from('agency_equipe').insert(payload)
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível salvar o membro. Tente de novo.')); return }
    setEdit(null); setToast(edit.id ? 'Membro ALTERADO.' : 'Membro CRIADO.'); void carregar()
  }

  // RD-98 pilar 4 · exclusão RASTREÁVEL: soft-delete auditado por fn_agency_equipe_excluir (grava
  // excluido_em/por/motivo + audit_log; a lista filtra excluido_em IS NULL). Reversível pela auditoria.
  async function excluir() {
    if (!edit?.id) return
    setConfirmExcluir(false)
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_equipe_excluir', { p_id: edit.id, p_motivo: null })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) {
      const amigavel = r?.erro === 'sem_acesso' ? 'Você não tem acesso a este membro.'
        : r?.erro === 'membro_nao_encontrado' ? 'Membro não encontrado (pode já ter sido excluído).'
        : 'Não foi possível excluir o membro. Tente de novo.'
      setToast(erroAmigavel(error, amigavel))
      return
    }
    setEdit(null); setToast('Membro EXCLUÍDO.'); void carregar()
  }

  // Abre a janela e carrega os usuários da empresa que ainda não estão na equipe (reusa fn_usuarios_da_empresa,
  // que já guarda por company_id). Não traz salário/custo — nome e e-mail só; LGPD mantida.
  async function abrirTrazer() {
    if (!empresa) return
    setTrazerOpen(true); setDisp(null); setSel(new Set())
    const { data, error } = await supabase.rpc('fn_usuarios_da_empresa', { p_company_id: empresa })
    if (error) { setToast(erroAmigavel(error, 'Não foi possível listar os usuários da empresa. Tente de novo.')); setTrazerOpen(false); return }
    const jaNaEquipe = new Set(membros.map((m) => m.user_id).filter(Boolean) as string[])
    const rows = ((data ?? []) as { id: string; full_name: string | null; email: string | null; is_active: boolean }[])
      .filter((u) => u.is_active !== false && !jaNaEquipe.has(u.id))
      .map((u) => ({ id: u.id, full_name: u.full_name, email: u.email }))
    setDisp(rows)
  }
  function toggleSel(id: string) { setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }) }
  async function trazerSelecionados() {
    if (!empresa || sel.size === 0) return
    setBusy(true)
    const escolhidos = (disp ?? []).filter((u) => sel.has(u.id))
    // upsert por (company_id, user_id): traz quem é novo e reativa quem tinha sido excluído, sem estourar 23505.
    const payload = escolhidos.map((u) => ({
      company_id: empresa, user_id: u.id, nome: (u.full_name?.trim() || u.email || 'Sem nome'),
      cargo: null, setor: null, custo_hora: null, jornada_horas_dia: 8, ativo: true, excluido_em: null,
    }))
    const { error } = await supabase.from('agency_equipe').upsert(payload, { onConflict: 'company_id,user_id' })
    setBusy(false)
    if (error) { setToast(erroAmigavel(error, 'Não foi possível trazer as pessoas. Tente de novo.')); return }
    setTrazerOpen(false); setToast(`${payload.length} pessoa(s) trazida(s) para a equipe. Defina cargo e custo/hora.`); void carregar()
  }

  if (!empresa) {
    return (
      <PaginaPremium titulo="Equipe" ajudaChave="pm.equipe.kpi_membros_ativos" subtitulo="P&M · Produção">
        <EstadoVazio titulo="Selecione uma empresa" descricao="Escolha uma empresa no topo para ver e cadastrar a equipe (custo/hora é a base da margem)." />
      </PaginaPremium>
    )
  }

  return (
    <PaginaPremium
      titulo="Equipe"
      subtitulo="Custo/hora por pessoa — a base do cálculo de margem."
      acaoPrincipal={podeVer ? <button onClick={() => { setEdit({ ativo: true, jornada_horas_dia: 8 }); setCustoHoraTxt('') }} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Novo membro</button> : undefined}
      acoesSecundarias={podeVer ? [{ rotulo: 'Trazer pessoas da empresa', onClick: () => void abrirTrazer() }] : undefined}
    >
      <div style={{ marginBottom: 'var(--ps-space-3)' }}>
        <FaixaKpi itens={[
          { rotulo: 'Membros ativos', valor: String(kpis.total), apoio: podeVer && kpis.total ? `${kpis.comCusto} com custo/hora` : undefined, ajudaChave: 'pm.equipe.kpi_membros_ativos' },
          { rotulo: 'Custo/hora médio', valor: podeVer ? brl(kpis.custoMedio) : 'restrito', apoio: podeVer && kpis.total ? `${kpis.comCusto} de ${kpis.total} com custo/hora` : undefined, ajudaChave: 'pm.equipe.kpi_custo_medio' },
        ]} carregando={loading} />
      </div>

      <HabilidadesEquipe empresa={empresa} />

      <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 14px' }}>
        &quot;Membros ativos&quot; conta a equipe cadastrada aqui. A &quot;Carga × capacidade&quot; abaixo pode listar
        pessoas com trabalho atribuído que ainda não estão na equipe — cadastre-as para definir o custo/hora e a margem.
      </p>

      <CargaEquipe empresa={empresa} versao={versao} />

      <AusenciasEquipe empresa={empresa} />


      {loading ? <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : membros.length === 0 ? (
          <EstadoVazio
            titulo={removidos > 0 ? 'Nenhuma pessoa ativa na equipe' : 'Equipe ainda não cadastrada'}
            descricao={
              !podeVer
                ? 'Quem vê salário cadastra a equipe e o custo/hora.'
                : removidos > 0
                  ? `${removidos} ${removidos === 1 ? 'pessoa foi removida' : 'pessoas foram removidas'} desta equipe. Traga de volta pela empresa ou cadastre uma nova — o custo/hora é a base da margem (sem equipe, a margem por job sai R$ 0).`
                  : 'Cadastre a equipe com o custo/hora — sem isso a margem por job sai R$ 0.'
            }
            acao={podeVer ? (
              <div style={{ display: 'flex', gap: 'var(--ps-space-2)', flexWrap: 'wrap', justifyContent: 'center' }}>
                <button onClick={() => void abrirTrazer()} style={btnPri}>
                  <Plus size={16} strokeWidth={2} aria-hidden /> Trazer pessoas da empresa
                </button>
                <button onClick={() => { setEdit({ ativo: true, jornada_horas_dia: 8 }); setCustoHoraTxt('') }} style={btnSec}>
                  Cadastrar manualmente
                </button>
              </div>
            ) : undefined}
          />
        ) : (
          <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
            {membros.map((m) => (
              <div key={m.id} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', display: 'flex', gap: 'var(--ps-space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <div style={{ fontWeight: 700, color: TEXTO }}>{m.nome}{!m.ativo && <span style={{ color: VERMELHO, fontSize: 'var(--ps-fs-xs)', fontWeight: 400 }}> · inativo</span>}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>{m.cargo ?? '—'}{m.setor ? ` · ${m.setor}` : ''} · {m.jornada_horas_dia ?? 8}h/dia</div>
                </div>
                {podeVer && <>
                  <div style={{ textAlign: 'right', minWidth: 110 }}>
                    <div style={{ fontWeight: 700, color: m.custo_hora ? TEXTO : VERMELHO }}>{m.custo_hora ? `${brl(Number(m.custo_hora))}/h` : 'sem custo/h'}</div>
                    {(() => {
                      const s = sugestoesFolha.get(m.id)
                      if (!s) return null
                      const igual = m.custo_hora != null && Math.abs(Number(m.custo_hora) - s.custoHora) < 0.005
                      return <div style={{ fontSize: 'var(--ps-fs-xs)', color: igual ? TEXTM : DESTAQUE, marginTop: 2 }}>{igual ? 'conforme folha' : `folha: ${brl(s.custoHora)}/h`}</div>
                    })()}
                  </div>
                  <button onClick={() => { setEdit(m); setCustoHoraTxt(numeroParaMoeda(m.custo_hora)); setPapelSel(''); setPrevia(null) }} style={btnSec}>Editar</button>
                </>}
              </div>
            ))}
          </div>
        )}

      <VagasFuturas empresa={empresa} />

      {edit && (
        <div style={overlay} onClick={() => setEdit(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{edit.id ? 'Editar membro' : 'Novo membro'}</h2>
            <label style={lbl}><span style={rot}>Nome *<AjudaCampo chave="pm.equipe.nome" /></span><input style={inp} value={edit.nome ?? ''} onChange={(e) => setEdit({ ...edit, nome: e.target.value })} /></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }}>
              <label style={lbl}><span style={rot}>Cargo<AjudaCampo chave="pm.equipe.cargo" /></span><input style={inp} value={edit.cargo ?? ''} onChange={(e) => setEdit({ ...edit, cargo: e.target.value })} /></label>
              <label style={lbl}><span style={rot}>Setor<AjudaCampo chave="pm.equipe.setor" /></span><input style={inp} value={edit.setor ?? ''} onChange={(e) => setEdit({ ...edit, setor: e.target.value })} /></label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }}>
              <label style={lbl}><span style={rot}>Custo/hora (R$)<AjudaCampo chave="pm.equipe.custo_hora" /></span><CampoMoeda value={custoHoraTxt} onChange={setCustoHoraTxt} style={inp} placeholder="R$ 0,00" /></label>
              <label style={lbl}><span style={rot}>Jornada (h/dia)<AjudaCampo chave="pm.equipe.jornada" /></span><CampoDecimal value={edit.jornada_horas_dia ?? 8} onChange={(n) => setEdit({ ...edit, jornada_horas_dia: n })} style={inp} placeholder="8" /></label>
            </div>
            {/* Z2 item (1): custo/hora REAL vindo da folha (salário + encargos ÷ horas), origem visível. */}
            {edit.id && (() => {
              const eid = edit?.id
              if (!eid) return null
              const s = sugestoesFolha.get(eid)
              if (!s) return null
              const jaIgual = Math.abs((moedaParaNumero(custoHoraTxt) ?? 0) - s.custoHora) < 0.005
              return (
                <div data-testid="sugestao-folha" style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', flexWrap: 'wrap', background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px' }}>
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, flex: 1, minWidth: 180 }}>
                    <span style={rot}>A folha{fmtComp(s.competencia) ? ` de ${fmtComp(s.competencia)}` : ''} indica <strong style={{ color: TEXTO }}>{brl(s.custoHora)}/h</strong> para esta pessoa.<AjudaCampo chave="pm.equipe.custo_folha" /></span>
                  </span>
                  {jaIgual
                    ? <span style={{ fontSize: 'var(--ps-fs-xs)', color: 'var(--ps-verde)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={14} strokeWidth={3} aria-hidden /> em uso</span>
                    : <button type="button" onClick={() => setCustoHoraTxt(numeroParaMoeda(s.custoHora))} style={btnSec}>Usar valor da folha</button>}
                </div>
              )
            })()}
            <label style={{ ...lbl, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" checked={edit.ativo ?? true} onChange={(e) => setEdit({ ...edit, ativo: e.target.checked })} /> Ativo<AjudaCampo chave="pm.equipe.ativo" />
            </label>
            {edit.id && edit.user_id && (
              <div data-testid="papel-agencia" style={{ marginTop: 14, paddingTop: 12, borderTop: `1px solid ${BORDA}` }}>
                <label style={lbl}>Papel na agência <AjudaCampo chave="pm.equipe.papel_agencia" />
                  <select style={inp} value={papelSel} onChange={(e) => { setPapelSel(e.target.value); void verPrevia(edit.user_id!, e.target.value) }}>
                    <option value="">— escolher —</option>
                    {papeis.map((p) => <option key={p.slug} value={p.slug}>{p.nome}</option>)}
                  </select>
                </label>
                {previa && (
                  <ul style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '8px 0 0', paddingLeft: 18 }}>
                    {resumirPrevia(previa).map((l, i) => <li key={i}>{l}</li>)}
                  </ul>
                )}
                {previa?.ok && <button disabled={busy} onClick={aplicarPapel} style={{ ...btnSec, marginTop: 8 }}>Aplicar papel</button>}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: edit.id ? 'space-between' : 'flex-end', gap: 'var(--ps-space-2)', marginTop: 14, alignItems: 'center' }}>
              {edit.id && (
                <span style={rot}>
                  <button disabled={busy} onClick={() => setConfirmExcluir(true)} data-testid="equipe-excluir" style={btnDel}><Trash2 size={15} strokeWidth={2} aria-hidden /> Excluir</button>
                  <AjudaCampo chave="pm.equipe.excluir" />
                </span>
              )}
              <div style={{ display: 'flex', gap: 'var(--ps-space-2)' }}>
                <button onClick={() => setEdit(null)} style={btnGhost}>Cancelar</button>
                <button disabled={busy} onClick={salvar} style={btnPri}>{busy ? 'Salvando…' : (edit.id ? 'SALVAR' : 'CRIAR')}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {confirmExcluir && edit && (
        <div role="dialog" aria-modal="true" aria-label="Excluir membro" style={overlay} onClick={() => setConfirmExcluir(false)}>
          <div style={{ ...modal, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir {edit.nome ?? 'este membro'} da equipe?</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>
              Ele sai da lista e deixa de contar na margem. A exclusão é rastreável (guarda quem excluiu e quando, reversível pela auditoria). Para afastamento temporário, use “Ativo” em vez de excluir.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setConfirmExcluir(false)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void excluir()} style={btnDelSolido} data-testid="equipe-excluir-confirmar">Excluir</button>
            </div>
          </div>
        </div>
      )}

      {trazerOpen && (
        <div style={overlay} onClick={() => setTrazerOpen(false)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 6px', color: TEXTO }}>Trazer pessoas da empresa</h2>
            <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '0 0 12px' }}>
              Selecione quem já usa o sistema na empresa para entrar na equipe da agência — sem redigitar.
              Depois, defina o cargo e o custo/hora de cada pessoa (sem custo/hora a margem por job sai R$ 0).
            </p>
            {disp === null ? <div style={{ padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM }}>Carregando usuários…</div>
              : disp.length === 0 ? (
                <div style={{ padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM, background: FUNDO, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)' }}>
                  Todos os usuários da empresa já estão na equipe — ou ainda não há outros usuários. Use &quot;Novo membro&quot; para cadastrar alguém de fora do sistema.
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 6, maxHeight: 320, overflow: 'auto' }}>
                  {disp.map((u) => {
                    const on = sel.has(u.id)
                    return (
                      <div key={u.id} role="button" tabIndex={0} onClick={() => toggleSel(u.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleSel(u.id) } }}
                        style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', padding: '10px 12px', cursor: 'pointer',
                          border: `1px solid ${on ? DESTAQUE : BORDA}`, background: on ? 'color-mix(in srgb, var(--ps-destaque) 10%, transparent)' : SUPERF, borderRadius: 'var(--ps-raio-campo)' }}>
                        <span aria-hidden style={{ width: 20, height: 20, borderRadius: 6, border: `2px solid ${on ? DESTAQUE : BORDA}`,
                          background: on ? DESTAQUE : SUPERF, color: 'var(--ps-contraste, var(--ps-fundo))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{on ? <Check size={13} strokeWidth={3} /> : null}</span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 600, color: TEXTO, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.full_name?.trim() || u.email || 'Sem nome'}</div>
                          {u.email && u.full_name && <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>{u.email}</div>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 14 }}>
              <button onClick={() => setTrazerOpen(false)} style={btnGhost}>Cancelar</button>
              <button disabled={busy || sel.size === 0} onClick={() => void trazerSelecionados()} style={{ ...btnPri, opacity: busy || sel.size === 0 ? 0.6 : 1 }}>
                {busy ? 'Trazendo…' : sel.size ? `Trazer ${sel.size} selecionada(s)` : 'Trazer selecionadas'}
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </PaginaPremium>
  )
}

// ── Vagas futuras (tela 121) ──────────────────────────────────────────────
// A agência planeja o que falta na equipe (habilidade + quando) e pode reservar provisoriamente a
// vaga num trabalho antes de contratar. Banco aditivo: agency_vaga_futura + fn_agency_vaga_* (#7349).
type Vaga = {
  id: string; titulo: string; habilidade: string | null; nivel_desejado: number | null
  data_prevista: string | null; status: string; job_id: string | null; job_titulo: string | null; observacao: string | null
}
const VAGA_STATUS = [
  { v: 'planejada', l: 'Planejada' }, { v: 'aberta', l: 'Aberta' },
  { v: 'preenchida', l: 'Preenchida' }, { v: 'cancelada', l: 'Cancelada' },
]
const vagaStatusLabel = (s: string) => VAGA_STATUS.find((x) => x.v === s)?.l ?? s
const fmtData = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—')

function VagasFuturas({ empresa }: { empresa: string }) {
  const [vagas, setVagas] = useState<Vaga[]>([])
  const [loading, setLoading] = useState(true)
  const [jobs, setJobs] = useState<{ id: string; titulo: string }[]>([])
  const [edit, setEdit] = useState<Partial<Vaga> | null>(null)
  const [busy, setBusy] = useState(false)
  const [erro, setErro] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const [excluir, setExcluir] = useState<Vaga | null>(null)

  const carregar = async () => {
    setLoading(true)
    const [lista, js] = await Promise.all([
      supabase.rpc('fn_agency_vaga_listar', { p_company_id: empresa, p_status: null }),
      supabase.from('agency_jobs').select('id,titulo').eq('company_id', empresa).is('excluido_em', null).order('titulo'),
    ])
    const r = lista.data as { ok?: boolean; vagas?: Vaga[] } | null
    setVagas((r?.vagas ?? []) as Vaga[])
    setJobs((js.data ?? []) as { id: string; titulo: string }[])
    setLoading(false)
  }
  useEffect(() => { void carregar() }, [empresa]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3000); return () => clearTimeout(t) }, [toast])

  async function salvar() {
    if (!edit) return
    const titulo = (edit.titulo ?? '').trim()
    if (!titulo) { setErro('Informe o título da vaga (o que você pretende contratar).'); return }
    if (titulo.length > 120) { setErro('O título da vaga passou de 120 caracteres. Encurte.'); return }
    setBusy(true); setErro('')
    const { data, error } = await supabase.rpc('fn_agency_vaga_salvar', {
      p_company_id: empresa, p_titulo: titulo, p_habilidade: edit.habilidade ?? null,
      p_nivel_desejado: null, p_data_prevista: edit.data_prevista || null,
      p_status: edit.status ?? 'planejada', p_job_id: edit.job_id ?? null, p_observacao: edit.observacao ?? null,
      p_id: edit.id ?? null,
    })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string; campo?: string; limite?: number } | null
    if (error || !r?.ok) {
      // CEO 01/12: o aviso diz POR QUE não salvou (campo/limite/regra), nunca só "tente de novo".
      const amigavel = r?.erro === 'titulo_obrigatorio' ? 'Informe o título da vaga.'
        : r?.erro === 'titulo_muito_longo' ? `O título passou de ${r.limite ?? 120} caracteres. Encurte.`
        : r?.erro === 'status_invalido' ? 'A situação da vaga é inválida. Escolha uma da lista.'
        : r?.erro === 'nivel_invalido' ? 'O nível desejado é inválido.'
        : r?.erro === 'job_invalido' ? 'O trabalho escolhido para a alocação provisória não existe nesta empresa.'
        : 'Não foi possível salvar a vaga. Tente de novo.'
      setErro(erroAmigavel(error, amigavel)); return
    }
    setToast(edit.id ? 'Vaga ALTERADA.' : 'Vaga CRIADA.'); setEdit(null); void carregar()
  }
  async function confirmarExcluir() {
    if (!excluir) return
    setBusy(true)
    const { data, error } = await supabase.rpc('fn_agency_vaga_excluir', { p_company_id: empresa, p_id: excluir.id })
    setBusy(false)
    const r = data as { ok?: boolean } | null
    if (error || !r?.ok) { setToast(erroAmigavel(error, 'Não foi possível excluir a vaga. Tente de novo.')); return }
    setToast('Vaga EXCLUÍDA.'); setExcluir(null); void carregar()
  }

  return (
    <section style={{ marginTop: 'var(--ps-space-6)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--ps-space-3)', marginBottom: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO, display: 'inline-flex', alignItems: 'center' }}>
            Vagas futuras<AjudaCampo chave="pm.equipe.vaga_titulo" />
          </h2>
          <p style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, margin: '2px 0 0' }}>Planeje o que falta na equipe e, se quiser, reserve a vaga num trabalho antes de contratar.</p>
        </div>
        <button onClick={() => { setErro(''); setEdit({ status: 'planejada' }) }} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova vaga</button>
      </div>

      {loading ? <div style={{ padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        : vagas.length === 0 ? (
          <EstadoVazio titulo="Nenhuma vaga futura planejada"
            descricao="Cadastre as vagas que pretende abrir (ex.: Social Media Pleno para fevereiro). Ajuda a antecipar contratações e a reservar a pessoa num trabalho antes mesmo de ela existir."
            acao={<button onClick={() => { setErro(''); setEdit({ status: 'planejada' }) }} style={btnPri}><Plus size={16} strokeWidth={2} aria-hidden /> Nova vaga</button>} />
        ) : (
          <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
            {vagas.map((v) => (
              <div key={v.id} style={{ background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: '12px 14px', display: 'flex', gap: 'var(--ps-space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontWeight: 700, color: TEXTO }}>{v.titulo}</div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                    {[v.habilidade, v.data_prevista ? `prevista ${fmtData(v.data_prevista)}` : null, v.job_titulo ? `reservada em ${v.job_titulo}` : null].filter(Boolean).join(' · ') || 'sem detalhes'}
                  </div>
                </div>
                <span style={{ fontSize: 'var(--ps-fs-xs)', fontWeight: 700, color: v.status === 'cancelada' ? TEXTM : v.status === 'preenchida' ? 'var(--ps-verde)' : DESTAQUE }}>{vagaStatusLabel(v.status)}</span>
                <button onClick={() => { setErro(''); setEdit({ ...v }) }} style={btnSec}><Pencil size={14} strokeWidth={2} aria-hidden /> Editar</button>
              </div>
            ))}
          </div>
        )}

      {edit && (
        <div style={overlay} onClick={() => setEdit(null)}>
          <div style={modal} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: '0 0 12px', color: TEXTO }}>{edit.id ? 'Editar vaga' : 'Nova vaga'}</h2>
            <label style={lbl}><span style={rot}>Título da vaga *<AjudaCampo chave="pm.equipe.vaga_titulo" /></span><input style={inp} value={edit.titulo ?? ''} onChange={(e) => setEdit({ ...edit, titulo: e.target.value })} placeholder="Ex.: Social Media Pleno" maxLength={120} /></label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }}>
              <label style={lbl}><span style={rot}>Habilidade desejada<AjudaCampo chave="pm.equipe.vaga_habilidade" /></span><input style={inp} value={edit.habilidade ?? ''} onChange={(e) => setEdit({ ...edit, habilidade: e.target.value })} placeholder="Ex.: Social media" /></label>
              <label style={lbl}><span style={rot}>Data prevista<AjudaCampo chave="pm.equipe.vaga_data_prevista" /></span><input type="date" style={inp} value={edit.data_prevista ?? ''} onChange={(e) => setEdit({ ...edit, data_prevista: e.target.value || null })} /></label>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }}>
              <label style={lbl}><span style={rot}>Situação da vaga<AjudaCampo chave="pm.equipe.vaga_status" /></span>
                <select style={inp} value={edit.status ?? 'planejada'} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>
                  {VAGA_STATUS.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                </select>
              </label>
              <label style={lbl}><span style={rot}>Alocação provisória (trabalho)<AjudaCampo chave="pm.equipe.vaga_alocacao_provisoria" /></span>
                <select style={inp} value={edit.job_id ?? ''} onChange={(e) => setEdit({ ...edit, job_id: e.target.value || null })}>
                  <option value="">— nenhum —</option>
                  {jobs.map((j) => <option key={j.id} value={j.id}>{j.titulo}</option>)}
                </select>
              </label>
            </div>
            {erro && <div style={{ background: 'color-mix(in srgb, var(--ps-vermelho) 12%, transparent)', color: VERMELHO, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-xs)', marginTop: 10 }}>{erro}</div>}
            <div style={{ display: 'flex', justifyContent: edit.id ? 'space-between' : 'flex-end', gap: 'var(--ps-space-2)', marginTop: 14, alignItems: 'center' }}>
              {edit.id && (
                <span style={rot}>
                  <button disabled={busy} onClick={() => { const v = vagas.find((x) => x.id === edit.id); if (v) { setEdit(null); setExcluir(v) } }} style={btnDel}><Trash2 size={15} strokeWidth={2} aria-hidden /> Excluir</button>
                  <AjudaCampo chave="pm.equipe.vaga_acao_excluir" />
                </span>
              )}
              <div style={{ display: 'flex', gap: 'var(--ps-space-2)', alignItems: 'center' }}>
                <button onClick={() => setEdit(null)} style={btnGhost}>Cancelar</button>
                <span style={rot}><button disabled={busy} onClick={() => void salvar()} style={btnPri}>{busy ? 'Salvando…' : (edit.id ? 'SALVAR' : 'CRIAR')}</button><AjudaCampo chave="pm.equipe.vaga_acao_salvar" /></span>
              </div>
            </div>
          </div>
        </div>
      )}

      {excluir && (
        <div role="dialog" aria-modal="true" aria-label="Excluir vaga" style={overlay} onClick={() => setExcluir(null)}>
          <div style={{ ...modal, maxWidth: 'var(--ps-formulario-max)' }} onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO }}>Excluir a vaga &ldquo;{excluir.titulo}&rdquo;?</h2>
            <p style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM, margin: '8px 0 0' }}>A vaga sai do planejamento. A exclusão é rastreável (guarda quem excluiu e quando).</p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--ps-space-2)', marginTop: 'var(--ps-space-4)' }}>
              <button disabled={busy} onClick={() => setExcluir(null)} style={btnGhost}>Cancelar</button>
              <button disabled={busy} onClick={() => void confirmarExcluir()} style={btnDelSolido}>Excluir</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div style={toastStyle}>{toast}</div>}
    </section>
  )
}

const rot: CSSProperties = { display: 'inline-flex', alignItems: 'center' }
const lbl: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 8 }
const inp: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', minHeight: 40, background: SUPERF, color: TEXTO }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontWeight: 700 }
const btnPri: CSSProperties = { ...botaoBase, border: 'none', background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const btnGhost: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', fontWeight: 600, minHeight: 42 }
const btnSec: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 40 }
const btnDel: CSSProperties = { ...botaoBase, border: `1px solid ${VERMELHO}`, color: VERMELHO, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '6px 12px', fontSize: 'var(--ps-fs-xs)', fontWeight: 600, minHeight: 40 }
const btnDelSolido: CSSProperties = { ...botaoBase, border: 'none', background: VERMELHO, color: 'var(--ps-contraste, var(--ps-fundo))', borderRadius: 'var(--ps-raio-botao)', padding: '10px 16px', minHeight: 42 }
const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-texto) 45%, transparent)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 70, overflow: 'auto' }
const modal: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 'var(--ps-formulario-max)', marginTop: 40, boxShadow: 'var(--ps-sombra)' }
const toastStyle: CSSProperties = { position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)', background: ESTRUT, color: 'var(--ps-contraste, var(--ps-fundo))', padding: '10px 18px', borderRadius: 999, fontSize: 'var(--ps-fs-sm)', zIndex: 80 }
