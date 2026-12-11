'use client'

// RD-41 · Visão de EXECUÇÃO (papel Auxiliar = CLIENT_OPERATOR). Mobile/tablet-first.
// Só o necessário pra executar: diagnóstico (leitura) · peças + marcar trocada ·
// solicitar nova peça · apontar hora · registro fotográfico (foto + descrição).
// 🚫 ZERO R$ aqui (Pilar 2 — a defesa real é no backend; a tela só não pede/mostra valor).
import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { X, Play, Square, Wrench, Package, Image as ImageIcon, Plus, Check, Undo2, ClipboardCheck, Printer } from 'lucide-react'
import SolicitarPecaModal from './SolicitarPecaModal'
import FotosOS from './FotosOS'   // #135 item 6 · fotos em lote
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel } from '@/lib/erroAmigavel'

const ESP = '#3D2314', BG = '#FAF7F2', GOLD = '#C8941A', LINE = '#E7DECF', ESP60 = 'rgba(61,35,20,0.55)'
const OK = '#166534', RED = '#A32D2D', AMBER = '#B45309'

type OSResumo = { numero?: string | number | null; placa?: string | null; marca?: string | null; modelo?: string | null; cliente_nome?: string | null }
type DiagItem = { tipo: string; descricao: string; tempo_estimado_h?: number | string | null; severidade?: string; observacao?: string | null }
type Peca = { id: string; descricao: string | null; quantidade: number | null; status: string; foto_path: string | null }
type Apont = { id: string; status: string; tempo_real_h: number | null; iniciado_em: string | null } | null
type ItemAp = { item_id: string; descricao: string; tempo_estimado_h: number | null; severidade: string; apontamento: Apont }

const SEV_COR: Record<string, string> = { critico: RED, recomendado: AMBER, futuro: ESP60 }
const STATUS_PECA: Record<string, { l: string; c: string }> = {
  solicitado: { l: 'Solicitada', c: AMBER }, aprovado: { l: 'Aprovada', c: OK }, comprado: { l: 'Comprada', c: OK },
  recusado: { l: 'Recusada', c: RED }, trocada: { l: 'Trocada ✓', c: OK },
}

function fmtH(h: number | null | undefined): string {
  if (h == null) return '—'
  const n = Number(h)
  return n < 1 ? `${Math.round(n * 60)}min` : `${n.toFixed(n % 1 === 0 ? 0 : 1)}h`
}
const tituloCase = (s: string): string => (s ?? '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())

type MecOS = { id: string; mecanico_nome: string; papel: string; ativo: boolean }
type MecCad = { id: string; nome: string; papel: string }

type ItemConf = { id: string; tipo: string; descricao: string; executado_em: string | null; executado_mecanico_nome: string | null }

export default function VisaoExecucaoModal({ companyId, osId, osResumo, mecanicoNome, aberto, onFechar, onAtualizou }: {
  companyId: string; osId: string; osResumo: OSResumo; mecanicoNome?: string | null
  aberto: boolean; onFechar: () => void; onAtualizou?: () => void
}) {
  const [diag, setDiag] = useState<{ texto: string; itens: DiagItem[] }>({ texto: '', itens: [] })
  const [pecas, setPecas] = useState<Peca[]>([])
  const [apont, setApont] = useState<ItemAp[]>([])
  const [mecanico, setMecanico] = useState(mecanicoNome ?? '')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [msgErro, setMsgErro] = useState(false)   // cor do aviso (sem emoji · gate de ícones premium)
  const [solicitarAberto, setSolicitarAberto] = useState(false)
  // SPEC4 · conferência de execução (modelo tablet, só onde o parâmetro está ligado)
  const [exigeConf, setExigeConf] = useState(false)
  const [isMaster, setIsMaster] = useState(false)
  const [osStatus, setOsStatus] = useState<string>('')
  const [itensConf, setItensConf] = useState<ItemConf[]>([])
  const [justAberta, setJustAberta] = useState(false)
  const [justTexto, setJustTexto] = useState('')
  // mecânico da OS (responsável + auxiliar) — mesma via do card de gestão e da ficha (fn_os_designar_responsavel /
  // fn_os_add_auxiliar / fn_os_remover_mecanico); lista de nomes cadastrados de fn_oficina_mecanicos_cadastrados.
  const [mecsOS, setMecsOS] = useState<MecOS[]>([])
  const [mecCad, setMecCad] = useState<MecCad[]>([])
  const [novoMec, setNovoMec] = useState('')
  const [mecSelId, setMecSelId] = useState<string | null>(null)
  const [salvandoMec, setSalvandoMec] = useState(false)
  const [mecErro, setMecErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    if (!companyId || !osId) return
    const [d, p, a] = await Promise.all([
      supabase.rpc('fn_oficina_diagnostico_obter', { p_company_id: companyId, p_os_id: osId }),
      supabase.rpc('fn_oficina_peca_solicitacoes_listar', { p_company_id: companyId, p_os_id: osId }),
      supabase.rpc('fn_oficina_apontamento_obter', { p_company_id: companyId, p_os_id: osId }),
    ])
    const dd = d.data as { os?: { diagnostico?: string }; itens?: DiagItem[] } | null
    setDiag({ texto: dd?.os?.diagnostico ?? '', itens: dd?.itens ?? [] })
    setPecas((p.data as Peca[]) ?? [])
    setApont(((a.data as { itens?: ItemAp[] } | null)?.itens) ?? [])
    // SPEC4 · parâmetro da empresa + master + status da OS + itens aprovados (serviços e peças) com "feito"
    const [par, mst, os, itens] = await Promise.all([
      supabase.from('erp_oficina_parametros').select('exige_conferencia_execucao').eq('company_id', companyId).maybeSingle(),
      supabase.rpc('fn_oficina_pode_ver_custo', { p_company_id: companyId }),
      supabase.from('erp_os').select('status').eq('id', osId).maybeSingle(),
      supabase.from('erp_os_diagnostico_item')
        .select('id,tipo,descricao,executado_em,executado_mecanico_nome,ordem')
        .eq('company_id', companyId).eq('os_id', osId).eq('aprovado', true).order('ordem'),
    ])
    setExigeConf(!!(par.data as { exige_conferencia_execucao?: boolean | null } | null)?.exige_conferencia_execucao)
    setIsMaster(mst.data === true)
    setOsStatus(((os.data as { status?: string } | null)?.status) ?? '')
    setItensConf(((itens.data as ItemConf[] | null) ?? []))
  }, [companyId, osId])

  useEffect(() => { if (aberto) void carregar() }, [aberto, carregar])
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(t) }, [msg])

  // mecânicos da OS + lista de cadastrados (seletor)
  const carregarMecs = useCallback(async () => {
    if (!companyId || !osId) return
    const [l, c] = await Promise.all([
      supabase.rpc('fn_os_mecanicos_listar', { p_os_id: osId }),
      supabase.rpc('fn_oficina_mecanicos_cadastrados', { p_company_id: companyId }),
    ])
    setMecsOS((Array.isArray(l.data) ? l.data : []) as MecOS[])
    setMecCad((c.data as MecCad[]) ?? [])
  }, [companyId, osId])
  useEffect(() => { if (aberto) void carregarMecs() }, [aberto, carregarMecs])

  // designa responsável / adiciona auxiliar / remove — RPC com trilha no banco (RD-98)
  const designarMec = async (rpc: 'fn_os_designar_responsavel' | 'fn_os_add_auxiliar') => {
    const nome = novoMec.trim(); if (!nome) return
    setSalvandoMec(true); setMecErro(null)
    const { data, error } = await supabase.rpc(rpc, { p_os_id: osId, p_nome: nome, p_mecanico_id: mecSelId })
    setSalvandoMec(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setMecErro(error ? erroAmigavel(error, 'Não foi possível designar o mecânico. Tente de novo.') : (r?.erro ?? 'Não foi possível designar o mecânico.')); return }
    setNovoMec(''); setMecSelId(null); void carregarMecs(); onAtualizou?.()
  }
  const removerMec = async (id: string) => {
    setSalvandoMec(true); setMecErro(null)
    const { data, error } = await supabase.rpc('fn_os_remover_mecanico', { p_os_mecanico_id: id })
    setSalvandoMec(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || !r?.ok) { setMecErro(error ? erroAmigavel(error, 'Não foi possível remover.') : (r?.erro ?? 'Não foi possível remover.')); return }
    void carregarMecs(); onAtualizou?.()
  }

  const marcarTrocada = async (pc: Peca) => {
    setBusy(pc.id)
    const { data, error } = await supabase.rpc('fn_oficina_peca_marcar_trocada', { p_company_id: companyId, p_solicitacao_id: pc.id })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(error?.message || j?.erro || 'falha'); setMsgErro(true); return }
    setMsg('Peça marcada como trocada.'); setMsgErro(false); void carregar()
  }

  const iniciar = async (it: ItemAp) => {
    setBusy(it.item_id)
    const { data, error } = await supabase.rpc('fn_oficina_apontamento_iniciar', {
      p_company_id: companyId, p_os_id: osId, p_item_id: it.item_id, p_mecanico_nome: mecanico || null,
    })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || j?.ok === false) { setMsg((error?.message || j?.erro) ?? 'falha'); setMsgErro(true); return }
    void carregar()
  }
  const concluir = async (it: ItemAp) => {
    if (!it.apontamento) return
    setBusy(it.item_id)
    const { data, error } = await supabase.rpc('fn_oficina_apontamento_concluir', {
      p_company_id: companyId, p_apontamento_id: it.apontamento.id, p_tempo_real_h: null, p_mecanico_nome: mecanico || null, p_observacao: null,
    })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string; tempo_real_h?: number } | null
    if (error || j?.ok === false) { setMsg((error?.message || j?.erro) ?? 'falha'); setMsgErro(true); return }
    setMsg(`${fmtH(j?.tempo_real_h)} registradas.`); setMsgErro(false); void carregar()
  }

  // SPEC4 · conferência: marcar/desmarcar feito, marcar pronta, liberar com justificativa (master)
  const marcarFeito = async (it: ItemConf) => {
    setBusy(it.id)
    const { data, error } = await supabase.rpc('fn_oficina_item_marcar_feito', { p_company_id: companyId, p_os_id: osId, p_item_id: it.id, p_mecanico_nome: mecanico || null })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(error ? erroAmigavel(error) : j?.erro ?? 'falha'); setMsgErro(true); return }
    void carregar()
  }
  const desmarcarFeito = async (it: ItemConf) => {
    setBusy(it.id)
    const { data, error } = await supabase.rpc('fn_oficina_item_desmarcar_feito', { p_company_id: companyId, p_os_id: osId, p_item_id: it.id })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(error ? erroAmigavel(error) : j?.erro ?? 'falha'); setMsgErro(true); return }
    void carregar()
  }
  const marcarPronta = async () => {
    setBusy('__pronta__')
    const { error } = await supabase.from('erp_os').update({ status: 'pronta', updated_at: new Date().toISOString() }).eq('id', osId).eq('company_id', companyId)
    setBusy(null)
    if (error) { setMsg(erroAmigavel(error)); setMsgErro(true); return }   // trava do banco chega clara (RD-74)
    setMsg('OS marcada como pronta.'); setMsgErro(false); onAtualizou?.(); setTimeout(onFechar, 900)
  }
  const liberarComJust = async () => {
    setBusy('__lib__')
    const { data, error } = await supabase.rpc('fn_oficina_os_pronta_com_justificativa', { p_company_id: companyId, p_os_id: osId, p_justificativa: justTexto })
    setBusy(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || !j?.ok) { setMsg(error ? erroAmigavel(error) : j?.erro ?? 'falha'); setMsgErro(true); return }
    setMsg('OS liberada como pronta (com justificativa).'); setMsgErro(false); setJustAberta(false); setJustTexto(''); onAtualizou?.(); setTimeout(onFechar, 900)
  }

  if (!aberto) return null
  const inp: React.CSSProperties = { width: '100%', padding: '10px 12px', fontSize: 14, borderRadius: 10, border: `1px solid ${LINE}`, background: '#fff', color: ESP, boxSizing: 'border-box' }
  const secTit: React.CSSProperties = { fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.6, color: GOLD, display: 'flex', alignItems: 'center', gap: 6, margin: '18px 0 8px' }
  const veic = [osResumo.marca, osResumo.modelo].filter(Boolean).join(' ')
  // SPEC4 · progresso da conferência
  const totalConf = itensConf.length
  const feitosConf = itensConf.filter((i) => i.executado_em).length
  const faltamConf = totalConf - feitosConf
  const osFinalizada = ['pronta', 'entregue', 'cancelada'].includes(osStatus)
  const mostraConf = exigeConf && totalConf > 0
  const btnFeito: React.CSSProperties = { minHeight: 48, padding: '0 16px', borderRadius: 10, border: 'none', fontWeight: 800, fontSize: 14, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }

  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onFechar() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.45)', zIndex: 120, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
      <div style={{ background: BG, borderRadius: '16px 16px 0 0', padding: 16, width: '100%', maxWidth: 560, maxHeight: '94vh', overflowY: 'auto' }}>
        {/* header (sem R$) */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
          <div>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700 }}>🔧 Execução da OS {osResumo.numero ?? ''}</div>
            <div style={{ fontSize: 18, fontWeight: 800, color: ESP, marginTop: 2 }}>{osResumo.placa ?? 'Sem placa'}</div>
            <div style={{ fontSize: 13, color: ESP60 }}>{[veic, osResumo.cliente_nome].filter(Boolean).join(' · ') || '—'}</div>
          </div>
          <button onClick={onFechar} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ESP60 }}><X size={22} /></button>
        </div>

        {/* SPEC4 · CONFERÊNCIA DE EXECUÇÃO (modelo tablet, só com o parâmetro ligado) */}
        {mostraConf && (
          <div data-ajuda="oficina.execucao.item_feito" style={{ marginTop: 12, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 12, padding: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ ...secTit, margin: 0 }}><ClipboardCheck size={14} /> Conferência<AjudaCampo chave="oficina.execucao.item_feito" rota="/dashboard/oficina/patio" /></span>
              <span style={{ fontSize: 14, fontWeight: 800, color: feitosConf === totalConf ? OK : ESP }}>{feitosConf} de {totalConf} feitos</span>
            </div>
            <div style={{ height: 8, borderRadius: 999, background: '#EFE7D8', overflow: 'hidden', margin: '8px 0 10px' }}>
              <div style={{ height: '100%', width: `${totalConf ? Math.round((feitosConf / totalConf) * 100) : 0}%`, background: feitosConf === totalConf ? OK : GOLD, transition: 'width .25s' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {itensConf.map((it) => {
                const feito = !!it.executado_em
                return (
                  <div key={it.id} data-testid={`exec-item-${it.id}`}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '10px 12px', borderRadius: 10,
                      background: feito ? '#EAF3DE' : '#FFF7E8', border: `1px solid ${feito ? '#CDE3B4' : '#F0D9A6'}` }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14, color: ESP, fontWeight: 600 }}>
                        {it.tipo === 'peca' || it.tipo === 'peça' ? <Package size={13} style={{ verticalAlign: -2 }} /> : <Wrench size={13} style={{ verticalAlign: -2 }} />} {it.descricao}
                      </div>
                      {feito && <div style={{ fontSize: 11, color: ESP60 }}>feito{it.executado_mecanico_nome ? ` por ${it.executado_mecanico_nome}` : ''} · {new Date(it.executado_em as string).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</div>}
                    </div>
                    {feito ? (
                      <button onClick={() => void desmarcarFeito(it)} disabled={busy === it.id || osFinalizada}
                        title={osFinalizada ? 'OS já finalizada' : 'Desfazer'} style={{ ...btnFeito, minHeight: 40, background: 'none', color: ESP60, border: `1px solid ${LINE}`, opacity: osFinalizada ? 0.5 : 1 }}>
                        <Undo2 size={15} /> Desfazer
                      </button>
                    ) : (
                      <button onClick={() => void marcarFeito(it)} disabled={busy === it.id}
                        data-testid={`exec-feito-${it.id}`} style={{ ...btnFeito, background: OK, color: '#fff' }}>
                        <Check size={17} /> Feito
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
            {!osFinalizada && (
              <button onClick={() => void marcarPronta()} disabled={faltamConf > 0 || busy === '__pronta__'}
                data-testid="exec-marcar-pronta"
                style={{ marginTop: 10, width: '100%', minHeight: 52, borderRadius: 12, border: 'none', fontSize: 15, fontWeight: 800,
                  background: faltamConf > 0 ? '#E7DECF' : OK, color: faltamConf > 0 ? ESP60 : '#fff', cursor: faltamConf > 0 ? 'not-allowed' : 'pointer' }}>
                {faltamConf > 0 ? `Faltam ${faltamConf} ${faltamConf === 1 ? 'item' : 'itens'}` : 'Marcar como pronta'}
              </button>
            )}
            {osFinalizada && <div style={{ marginTop: 10, fontSize: 13, fontWeight: 700, color: OK, textAlign: 'center' }}>OS {osStatus}.</div>}
            {/* master: liberar como pronta com justificativa, mesmo com pendência */}
            {isMaster && !osFinalizada && faltamConf > 0 && (
              <div style={{ marginTop: 10, borderTop: `1px dashed ${LINE}`, paddingTop: 10 }}>
                {!justAberta ? (
                  <button onClick={() => setJustAberta(true)} data-testid="exec-liberar-abrir"
                    style={{ width: '100%', minHeight: 44, borderRadius: 10, border: `1px solid ${AMBER}`, background: '#fff', color: AMBER, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
                    Liberar como pronta com justificativa
                  </button>
                ) : (
                  <div>
                    <span style={{ fontSize: 12, fontWeight: 700, color: ESP, display: 'flex', alignItems: 'center' }}>Justificativa (obrigatória)<AjudaCampo chave="oficina.execucao.liberar_justificativa" rota="/dashboard/oficina/patio" /></span>
                    <textarea value={justTexto} onChange={(e) => setJustTexto(e.target.value)} rows={3} data-testid="exec-liberar-justificativa"
                      placeholder="Por que a OS vai como pronta com item pendente? (mín. 10 letras)" style={{ ...inp, marginTop: 4 }} />
                    <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                      <button onClick={() => { setJustAberta(false); setJustTexto('') }} style={{ flex: 1, minHeight: 44, borderRadius: 10, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontWeight: 700, cursor: 'pointer' }}>Cancelar</button>
                      <button onClick={() => void liberarComJust()} disabled={justTexto.trim().length < 10 || busy === '__lib__'} data-testid="exec-liberar-confirmar"
                        style={{ flex: 2, minHeight: 44, borderRadius: 10, border: 'none', background: justTexto.trim().length < 10 ? '#E7DECF' : AMBER, color: justTexto.trim().length < 10 ? ESP60 : '#fff', fontWeight: 800, cursor: justTexto.trim().length < 10 ? 'not-allowed' : 'pointer' }}>
                        Liberar como pronta
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* mecânico (assina apontamento/registro) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 12 }}>
          <input value={mecanico} onChange={(e) => setMecanico(e.target.value)} placeholder="Seu nome (mecânico/auxiliar)" style={{ ...inp, flex: 1, marginTop: 0 }} />
          <AjudaCampo chave="oficina.execucao.mecanico_assina" rota="/dashboard/oficina/patio" />
        </div>

        {/* MECÂNICO DA OS — responsável + auxiliar (RD-98: incluir, trocar, remover). Indica quem é da OS;
            aparece aqui, no card de gestão e na ficha. Mesma via (RPCs) do card de gestão do pátio. */}
        <div style={secTit}><Wrench size={14} /> Mecânico da OS</div>
        <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12 }}>
          {mecsOS.filter((m) => m.ativo).length === 0 && (
            <div style={{ fontSize: 13, color: ESP60, marginBottom: 8 }}>Sem mecânico designado.</div>
          )}
          {mecsOS.filter((m) => m.ativo).map((m) => (
            <div key={m.id} data-testid="exec-mec-chip" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '6px 0' }}>
              <span style={{ fontSize: 14, color: ESP, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                {m.papel === 'responsavel' ? <Wrench size={14} /> : <Plus size={14} />}<b>{tituloCase(m.mecanico_nome)}</b>
                <span style={{ color: ESP60, fontSize: 12 }}> · {m.papel === 'responsavel' ? 'Responsável' : 'Auxiliar'}</span>
              </span>
              <button onClick={() => void removerMec(m.id)} disabled={salvandoMec}
                style={{ minHeight: 40, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: BG, color: RED, fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>remover</button>
            </div>
          ))}
          {/* seletor de 1 toque: mecânicos CADASTRADOS (grava mecanico_id → enche a fila do check) */}
          {mecCad.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {mecCad.map((m) => (
                <button key={m.id} onClick={() => { setNovoMec(m.nome); setMecSelId(m.id) }}
                  style={{ minHeight: 44, padding: '0 14px', borderRadius: 999, cursor: 'pointer', fontSize: 14, fontWeight: 700,
                    border: `1px solid ${mecSelId === m.id ? ESP : LINE}`, background: mecSelId === m.id ? ESP : '#fff', color: mecSelId === m.id ? '#fff' : ESP }}>
                  {tituloCase(m.nome)}{m.papel === 'OFICINA_DONO' ? ' · dono' : ''}
                </button>
              ))}
            </div>
          )}
          <div>
            <AjudaCampo chave="oficina.patio.designar_mecanico" rota="/dashboard/oficina/patio" />
            <input list="exec-mec-cad" value={novoMec} onChange={(e) => { setNovoMec(e.target.value); setMecSelId(null) }}
              placeholder="Nome do mecânico" enterKeyHint="done" data-testid="exec-mec-nome" style={{ ...inp, marginTop: 4 }} />
            <datalist id="exec-mec-cad">{mecCad.map((m) => <option key={m.id} value={m.nome} />)}</datalist>
          </div>
          {novoMec.trim() && !mecSelId && (
            <div style={{ fontSize: 11, color: GOLD, marginTop: 4 }}>Nome livre — sem cadastro ligado. Prefira escolher acima para o check reconhecer.</div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button onClick={() => void designarMec('fn_os_designar_responsavel')} disabled={salvandoMec || !novoMec.trim()} data-testid="exec-mec-responsavel"
              style={{ flex: 1, minHeight: 48, borderRadius: 10, border: 'none', background: GOLD, color: '#1A1410', fontWeight: 800, fontSize: 14, cursor: salvandoMec || !novoMec.trim() ? 'not-allowed' : 'pointer', opacity: salvandoMec || !novoMec.trim() ? 0.6 : 1 }}>Responsável</button>
            <button onClick={() => void designarMec('fn_os_add_auxiliar')} disabled={salvandoMec || !novoMec.trim()} data-testid="exec-mec-auxiliar"
              style={{ flex: 1, minHeight: 48, borderRadius: 10, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontWeight: 800, fontSize: 14, cursor: salvandoMec || !novoMec.trim() ? 'not-allowed' : 'pointer', opacity: salvandoMec || !novoMec.trim() ? 0.6 : 1 }}>+ Auxiliar</button>
          </div>
          {mecErro && <div role="alert" style={{ marginTop: 8, fontSize: 13, color: '#791F1F' }}>{mecErro}</div>}
        </div>

        {/* DIAGNÓSTICO (leitura) */}
        <div style={secTit}><Wrench size={14} /> Diagnóstico (o que fazer)</div>
        {diag.texto && <div style={{ fontSize: 13, color: ESP, background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: '10px 12px', whiteSpace: 'pre-wrap' }}>{diag.texto}</div>}
        {diag.itens.length === 0 ? (
          <div style={{ fontSize: 13, color: ESP60, marginTop: 6 }}>Sem itens no laudo ainda.</div>
        ) : (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {diag.itens.map((it, i) => (
              <div key={i} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 14, color: ESP }}>{it.tipo === 'peca' ? '🔩 ' : '🛠️ '}{it.descricao}</div>
                  {it.observacao && <div style={{ fontSize: 12, color: ESP60 }}>{it.observacao}</div>}
                </div>
                <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: SEV_COR[it.severidade ?? ''] ?? ESP60 }}>{(it.severidade ?? '').toUpperCase()}</span>
                  {it.tempo_estimado_h != null && it.tempo_estimado_h !== '' && <div style={{ fontSize: 11, color: ESP60 }}>{fmtH(Number(it.tempo_estimado_h))}</div>}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* PEÇAS a trocar */}
        <div style={secTit}><Package size={14} /> Peças</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {pecas.length === 0 && <div style={{ fontSize: 13, color: ESP60 }}>Nenhuma peça solicitada.</div>}
          {pecas.map((pc) => {
            const st = STATUS_PECA[pc.status] ?? { l: pc.status, c: ESP60 }
            return (
              <div key={pc.id} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 14, color: ESP }}>{pc.descricao ?? '—'}{pc.quantidade ? ` · ${Number(pc.quantidade)}x` : ''}</div>
                  <span style={{ fontSize: 11, fontWeight: 700, color: st.c }}>{st.l}</span>
                </div>
                {pc.status !== 'trocada' && (
                  <button onClick={() => void marcarTrocada(pc)} disabled={busy === pc.id}
                    style={{ padding: '8px 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: BG, color: ESP, fontWeight: 700, fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                    {busy === pc.id ? '…' : '✓ Trocada'}
                  </button>
                )}
              </div>
            )
          })}
        </div>
        <button onClick={() => setSolicitarAberto(true)}
          style={{ marginTop: 8, width: '100%', padding: '10px', borderRadius: 10, border: `1px dashed ${GOLD}`, background: '#fff', color: ESP, fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Plus size={15} /> Solicitar nova peça
        </button>

        {/* APONTAR HORA */}
        <div style={secTit}><Play size={14} /> Apontar hora</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {apont.length === 0 && <div style={{ fontSize: 13, color: ESP60 }}>Sem serviços aprovados pra apontar.</div>}
          {apont.map((it) => {
            const emAndamento = it.apontamento && it.apontamento.status !== 'concluido'
            const concluido = it.apontamento && it.apontamento.status === 'concluido'
            return (
              <div key={it.item_id} style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: '9px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 14, color: ESP }}>{it.descricao}</div>
                  <div style={{ fontSize: 11, color: ESP60 }}>previsto {fmtH(it.tempo_estimado_h)}{concluido ? ` · real ${fmtH(it.apontamento?.tempo_real_h)}` : ''}</div>
                </div>
                {concluido ? (
                  <span style={{ fontSize: 12, fontWeight: 700, color: OK }}>✓ feito</span>
                ) : emAndamento ? (
                  <button onClick={() => void concluir(it)} disabled={busy === it.item_id}
                    style={{ padding: '8px 12px', borderRadius: 8, border: 'none', background: ESP, color: BG, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Square size={13} /> Concluir
                  </button>
                ) : (
                  <button onClick={() => void iniciar(it)} disabled={busy === it.item_id}
                    style={{ padding: '8px 12px', borderRadius: 8, border: 'none', background: GOLD, color: '#1A1410', fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Play size={13} /> Iniciar
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {/* REGISTRO FOTOGRÁFICO (foto + descrição) */}
        <div style={secTit}><ImageIcon size={14} /> Registro fotográfico</div>
        {/* #135 item 6 · várias fotos de uma vez, cada uma já ligada à OS; legenda opcional na miniatura */}
        <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12 }}>
          <FotosOS companyId={companyId} osId={osId} etapa="servico" criadoPorNome={mecanico || null} podeExcluir={false}
            chaveEnviar="oficina.patio.fotos_enviar" chaveLegenda="oficina.patio.foto_legenda" rotaAjuda="/dashboard/oficina/patio" testId="execucao-fotos" />
        </div>

        {msg && <div style={{ marginTop: 12, padding: '8px 12px', borderRadius: 8, background: msgErro ? '#FCEBEB' : '#EAF3DE', color: msgErro ? '#791F1F' : OK, fontSize: 13 }}>{msg}</div>}

        {/* Imprimir OS — mesma via da ficha (rota /dashboard/commerce/otc/imprimir/<id>, que usa fn_os_imprimir_dados;
            sem fotos por padrão, opção de fotos na própria página; permissão e mensagem de erro são as da rota). */}
        <button onClick={() => window.open(`/dashboard/commerce/otc/imprimir/${osId}`, '_blank', 'noopener,noreferrer')} data-testid="exec-imprimir-os"
          style={{ marginTop: 14, width: '100%', minHeight: 48, borderRadius: 10, border: `1px solid ${LINE}`, background: '#fff', color: ESP, cursor: 'pointer', fontSize: 14, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}><Printer size={16} /> Imprimir OS</button>
        <button onClick={onFechar} style={{ marginTop: 8, width: '100%', padding: '12px', borderRadius: 10, border: `1px solid ${LINE}`, background: '#fff', color: ESP, cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>Fechar</button>
      </div>

      <SolicitarPecaModal companyId={companyId} osId={osId} mecanicoNome={mecanico} aberto={solicitarAberto}
        onFechar={() => setSolicitarAberto(false)} onEnviada={() => { setSolicitarAberto(false); void carregar() }} />
    </div>
  )
}
