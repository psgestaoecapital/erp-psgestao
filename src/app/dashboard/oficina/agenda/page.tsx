'use client'

// A1 · Agenda da Oficina (entidade genérica erp_agendamento). Dia/Semana, +Agendar, status com semáforo.
// Oficina GENÉRICA: placa/veículo são opcionais e vão em `dados` (jsonb) — nunca obrigatórios. Tudo de
// fn_agenda_listar / fn_agendamento_criar / fn_agendamento_mudar_status por company_id (RD-38). 3 estados.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useCompanyIds } from '@/lib/useCompanyIds'
import { orFiltroClienteBusca } from '@/lib/clienteBusca'
import { diasParaImpressao, mecanicosDoPeriodo, nomeMecanico } from '@/lib/agenda/impressao'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { erroAmigavel, codigoAmigavel } from '@/lib/erroAmigavel'

const ESP = '#3D2314', BG = '#FAF7F2', GOLD = '#C8941A', LINE = '#E7DECF', MUT = 'rgba(61,35,20,0.55)', VERDE = '#16A34A', AMBAR = '#B45309', VERM = '#B91C1C'
const iso = (d: Date) => d.toISOString().slice(0, 10)
const somaDias = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
const inicioSemana = (d: Date) => somaDias(d, -((d.getDay() + 6) % 7)) // segunda
const fmtDiaCurto = (s: string) => new Date(s + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })
const HORAS = Array.from({ length: 13 }, (_, i) => 7 + i) // 07..19

type Ag = {
  id: string; company_id: string; origem_modulo: string; titulo: string | null; cliente_nome: string | null
  responsavel_nome: string | null; data: string; hora_inicio: string | null; hora_fim: string | null
  status: string; dados: { placa?: string; veiculo?: string; defeito?: string } | null; observacao: string | null
}
const ST: Record<string, { label: string; cor: string; bg: string }> = {
  agendado: { label: 'Agendado', cor: MUT, bg: '#F2ECE1' },
  confirmado: { label: 'Confirmado', cor: '#A57A15', bg: '#FBF4E4' },
  em_atendimento: { label: 'Em atendimento', cor: AMBAR, bg: '#FBF0DD' },
  concluido: { label: 'Concluído', cor: VERDE, bg: '#EAF5EE' },
  cancelado: { label: 'Cancelado', cor: VERM, bg: '#FBEAEA' },
  nao_compareceu: { label: 'Não compareceu', cor: VERM, bg: '#FBEAEA' },
}
const ACOES: Record<string, { s: string; l: string }[]> = {
  agendado: [{ s: 'confirmado', l: 'Confirmar' }, { s: 'cancelado', l: 'Cancelar' }, { s: 'nao_compareceu', l: 'Não veio' }],
  confirmado: [{ s: 'em_atendimento', l: 'Iniciar' }, { s: 'cancelado', l: 'Cancelar' }, { s: 'nao_compareceu', l: 'Não veio' }],
  em_atendimento: [{ s: 'concluido', l: 'Concluir' }],
  concluido: [], cancelado: [{ s: 'agendado', l: 'Reabrir' }], nao_compareceu: [{ s: 'agendado', l: 'Reabrir' }],
}

export default function OficinaAgendaPage() {
  const { companyIds, sel, selInfo } = useCompanyIds()
  const companyId = selInfo?.tipo === 'empresa' && sel ? sel : (companyIds?.[0] ?? null)
  const [modo, setModo] = useState<'dia' | 'semana'>('dia')
  const [ref, setRef] = useState(() => new Date())
  const [ags, setAgs] = useState<Ag[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [msg, setMsg] = useState('')
  const [novo, setNovo] = useState(false)
  // #2867 etapa 3 · vindo de uma OS-orçamento (?os=…): abre o Novo agendamento já preenchido.
  const [daOS, setDaOS] = useState<DaOS | null>(null)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const os = q.get('os')
    if (!os) return
    setDaOS({ osId: os, osNumero: q.get('osn') || '', cliente: q.get('cliente') || '', clienteId: q.get('clienteId') || null, placa: q.get('placa') || '' })
    setNovo(true)
  }, [])
  const [editAg, setEditAg] = useState<Ag | null>(null)
  // RD-106: cancelar / não-compareceu / excluir confirmam num modal do kit — nunca window.prompt/confirm do navegador.
  const [acao, setAcao] = useState<{ titulo: string; mensagem: string; pedeMotivo: boolean; confirmLabel: string; perigo?: boolean; run: (motivo: string) => void | Promise<void> } | null>(null)
  const [acaoTxt, setAcaoTxt] = useState('')
  // Triches #133 · impressão: período visível (dia/semana), de todos ou de um mecânico
  const [mecImp, setMecImp] = useState('')

  const range = useMemo(() => {
    if (modo === 'dia') return { de: iso(ref), ate: iso(ref) }
    const i = inicioSemana(ref); return { de: iso(i), ate: iso(somaDias(i, 6)) }
  }, [modo, ref])

  const carregar = useCallback(async () => {
    if (!companyIds?.length) { setLoading(false); return }
    setLoading(true); setErro('')
    const { data, error } = await supabase.rpc('fn_agenda_listar', { p_company_ids: companyIds, p_origem: 'oficina', p_de: range.de, p_ate: range.ate })
    setLoading(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar a agenda. Tente de novo.')); return }
    setAgs((data as Ag[]) ?? [])
  }, [companyIds, range])

  useEffect(() => { void carregar() }, [carregar]) // eslint-disable-line react-hooks/set-state-in-effect

  async function aplicarStatus(a: Ag, s: string, motivo: string | null) {
    setMsg('')
    const { error } = await supabase.rpc('fn_agendamento_mudar_status', { p_id: a.id, p_status: s, p_motivo: motivo })
    if (error) { setMsg(erroAmigavel(error, 'Não foi possível mudar o status. Tente de novo.')); return }
    const verbo = s === 'confirmado' ? 'CONFIRMOU' : s === 'concluido' ? 'CONCLUIU' : s === 'em_atendimento' ? 'INICIOU'
      : s === 'cancelado' ? 'CANCELOU' : s === 'nao_compareceu' ? 'marcou NÃO COMPARECEU em' : 'ATUALIZOU'
    setMsg(`${verbo} o agendamento${a.cliente_nome ? ` de ${a.cliente_nome}` : ''}.`)
    void carregar()
  }

  // Cancelar e "não compareceu" passam pelo modal do kit (RD-106); os demais status aplicam direto.
  function mudarStatus(a: Ag, s: string) {
    setMsg('')
    const nome = a.cliente_nome ? ` de ${a.cliente_nome}` : ''
    if (s === 'cancelado') {
      setAcaoTxt('')
      setAcao({ titulo: 'Cancelar agendamento', mensagem: `Cancelar o agendamento${nome}?`, pedeMotivo: true, confirmLabel: 'Cancelar agendamento', perigo: true, run: (motivo) => aplicarStatus(a, 'cancelado', motivo || null) })
    } else if (s === 'nao_compareceu') {
      setAcaoTxt('')
      setAcao({ titulo: 'Marcar como "Não compareceu"', mensagem: `Marcar como "Não compareceu"${a.cliente_nome ? ` — ${a.cliente_nome}` : ''}? Diferente de cancelar: o cliente não avisou.`, pedeMotivo: false, confirmLabel: 'Marcar não compareceu', perigo: true, run: () => aplicarStatus(a, 'nao_compareceu', null) })
    } else {
      void aplicarStatus(a, s, null)
    }
  }

  async function aplicarExcluir(a: Ag, motivo: string | null) {
    setMsg('')
    const { data, error } = await supabase.rpc('fn_agendamento_excluir', { p_id: a.id, p_motivo: motivo })
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || r?.ok === false) {
      setMsg(r?.erro === 'ja_virou_os' ? 'Este agendamento já virou OS — não dá para excluir pela agenda.' : erroAmigavel(error, codigoAmigavel(r?.erro, 'Não foi possível excluir. Tente de novo.')))
      return
    }
    setMsg(`EXCLUIU o agendamento${a.cliente_nome ? ` de ${a.cliente_nome}` : ''}.`)
    void carregar()
  }

  // #104 · EXCLUIR (erro de digitação), distinto de Cancelar. Soft-delete + autoria no servidor; recusa se já virou OS.
  function excluirAg(a: Ag) {
    setMsg('')
    const nome = a.cliente_nome ? ` de ${a.cliente_nome}` : ''
    setAcaoTxt('')
    setAcao({ titulo: 'Excluir agendamento', mensagem: `Excluir o agendamento${nome}? Use Excluir para lançamento lançado por engano — é diferente de Cancelar (cliente desmarcou).`, pedeMotivo: true, confirmLabel: 'Excluir agendamento', perigo: true, run: (motivo) => aplicarExcluir(a, motivo || null) })
  }

  const diasSemana = useMemo(() => { const i = inicioSemana(ref); return Array.from({ length: 7 }, (_, k) => iso(somaDias(i, k))) }, [ref])
  const porDiaHora = (dia: string, hora: number) => ags.filter((a) => a.data === dia && Number((a.hora_inicio ?? '').slice(0, 2)) === hora)
  const semHora = (dia: string) => ags.filter((a) => a.data === dia && !a.hora_inicio)

  return (
    <div style={{ background: BG, minHeight: '100vh', padding: '20px 16px' }}>
      <div style={{ maxWidth: 1120, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1, color: GOLD, fontWeight: 700 }}>Oficina</div>
            <h1 style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 26, fontWeight: 400, color: ESP, margin: '2px 0 0' }}>Agenda</h1>
          </div>
          <button onClick={() => setNovo(true)} disabled={!companyId} style={{ ...btnPrim, opacity: companyId ? 1 : 0.5 }}>+ Agendar</button>
          <AjudaCampo chave="oficina.agenda.novo" />
        </div>

        {/* controles */}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '12px 0' }}>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {(['dia', 'semana'] as const).map((m) => <button key={m} onClick={() => setModo(m)} style={{ ...tabBtn, ...(modo === m ? tabOn : {}) }}>{m === 'dia' ? 'Dia' : 'Semana'}</button>)}
            <AjudaCampo chave="oficina.agenda.visao" />
          </div>
          <button onClick={() => setRef((d) => somaDias(d, modo === 'dia' ? -1 : -7))} style={btnGhost}>←</button>
          <button onClick={() => setRef(new Date())} style={btnGhost}>Hoje</button>
          <button onClick={() => setRef((d) => somaDias(d, modo === 'dia' ? 1 : 7))} style={btnGhost}>→</button>
          <AjudaCampo chave="oficina.agenda.navegacao" />
          <span style={{ fontSize: 13, color: ESP, fontWeight: 600 }}>
            {modo === 'dia' ? new Date(range.de + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }) : `${fmtDiaCurto(range.de)} – ${fmtDiaCurto(range.ate)}`}
          </span>
          {/* Triches #133 · imprimir a agenda (semana ou dia · todos ou um mecânico) para deixar exposta na oficina */}
          <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center' }}>
            <select value={mecImp} onChange={(e) => setMecImp(e.target.value)} data-testid="agenda-imp-mecanico" style={{ ...btnGhost, padding: '6px 8px' }}>
              <option value="">Todos os mecânicos</option>
              {mecanicosDoPeriodo(ags).map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <AjudaCampo chave="oficina.agenda.mecanico_imprimir" />
            <button onClick={() => window.print()} disabled={loading || !!erro} data-testid="agenda-imprimir" style={btnGhost}>🖨 Imprimir {modo === 'dia' ? 'o dia' : 'a semana'}</button>
            <AjudaCampo chave="oficina.agenda.imprimir" />
          </span>
        </div>

        {msg && <div style={{ padding: '8px 12px', borderRadius: 8, fontSize: 12.5, marginBottom: 10, background: msg.startsWith('Erro') ? '#FBEAEA' : '#EAF5EE', color: msg.startsWith('Erro') ? VERM : VERDE, border: `0.5px solid ${LINE}` }}>{msg}</div>}

        {erro ? (
          <div style={{ background: '#FFF', border: `0.5px solid ${LINE}`, borderLeft: `4px solid ${VERM}`, borderRadius: 12, padding: 16, color: ESP }}><b>Não deu para carregar a agenda</b><div style={{ fontSize: 12.5, color: MUT, marginTop: 4 }}>{erro}</div></div>
        ) : loading ? (
          <div style={{ padding: 40, textAlign: 'center', color: MUT }}>Carregando…</div>
        ) : ags.length === 0 ? (
          <div style={{ background: '#FFF', border: `0.5px solid ${LINE}`, borderRadius: 12, padding: 28, textAlign: 'center' }}>
            <div style={{ fontSize: 34 }}>🗓️</div>
            <div style={{ fontSize: 15, fontWeight: 700, color: ESP, marginTop: 6 }}>Nenhum agendamento neste período</div>
            <div style={{ fontSize: 13, color: MUT, maxWidth: 420, margin: '8px auto 0', lineHeight: 1.5 }}>Toque em <b>+ Agendar</b> para programar um atendimento.</div>
          </div>
        ) : modo === 'dia' ? (
          <div style={{ background: '#FFF', border: `0.5px solid ${LINE}`, borderRadius: 12, overflow: 'hidden' }}>
            {semHora(range.de).length > 0 && (
              <div style={{ padding: '8px 12px', borderBottom: `0.5px solid ${BG}` }}>
                <div style={{ fontSize: 10.5, color: MUT, marginBottom: 4 }}>SEM HORÁRIO</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{semHora(range.de).map((a) => <Card key={a.id} a={a} onStatus={mudarStatus} onEditar={setEditAg} onExcluir={excluirAg} />)}</div>
              </div>
            )}
            {HORAS.map((h) => {
              const its = porDiaHora(range.de, h)
              return (
                <div key={h} style={{ display: 'grid', gridTemplateColumns: '54px 1fr', borderTop: `0.5px solid ${BG}`, minHeight: 40 }}>
                  <div style={{ fontSize: 11, color: MUT, padding: '8px 10px', borderRight: `0.5px solid ${BG}` }}>{String(h).padStart(2, '0')}:00</div>
                  <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>{its.map((a) => <Card key={a.id} a={a} onStatus={mudarStatus} onEditar={setEditAg} onExcluir={excluirAg} />)}</div>
                </div>
              )
            })}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7,minmax(130px,1fr))', gap: 8, overflowX: 'auto' }}>
            {diasSemana.map((dia) => {
              const its = ags.filter((a) => a.data === dia)
              return (
                <div key={dia} style={{ background: '#FFF', border: `0.5px solid ${LINE}`, borderRadius: 10, padding: 8, minHeight: 120 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: ESP, marginBottom: 6, textTransform: 'capitalize' }}>{fmtDiaCurto(dia)}</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>{its.length === 0 ? <span style={{ fontSize: 11, color: MUT }}>—</span> : its.map((a) => <Card key={a.id} a={a} onStatus={mudarStatus} onEditar={setEditAg} onExcluir={excluirAg} compact />)}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <FolhaAgenda dias={modo === 'dia' ? [range.de] : diasSemana} ags={ags} mecanico={mecImp} titulo={modo === 'dia' ? new Date(range.de + 'T00:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : `Semana ${fmtDiaCurto(range.de)} – ${fmtDiaCurto(range.ate)}`} />

      {novo && companyId && <ModalNovo daOS={daOS} companyId={companyId} dataDefault={modo === 'dia' ? range.de : iso(new Date())} onClose={() => setNovo(false)} onCriou={(m) => { setNovo(false); setMsg(m); void carregar() }} />}
      {editAg && companyId && <ModalEditar companyId={companyId} ag={editAg} onClose={() => setEditAg(null)} onSalvou={(m) => { setEditAg(null); setMsg(m); void carregar() }} />}

      {/* RD-106: confirmação de cancelar/não-compareceu/excluir em modal do kit (sem window.prompt/confirm) */}
      {acao && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#FFF', width: '100%', maxWidth: 440, borderRadius: 14, padding: 18, boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
            <div style={{ fontFamily: 'Fraunces, Georgia, serif', fontSize: 18, color: ESP, marginBottom: 8 }}>{acao.titulo}</div>
            <div style={{ fontSize: 13, color: MUT, marginBottom: acao.pedeMotivo ? 10 : 16 }}>{acao.mensagem}</div>
            {acao.pedeMotivo && (
              <label style={{ display: 'block', fontSize: 12, color: MUT, marginBottom: 14 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Motivo (opcional)<AjudaCampo chave="oficina.agenda.motivo" rota="/dashboard/oficina/agenda" /></span>
                <textarea value={acaoTxt} onChange={(e) => setAcaoTxt(e.target.value)} rows={3} autoFocus placeholder="Descreva o motivo (opcional)…"
                  style={{ display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 6, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical', minHeight: 70, color: ESP, background: '#FFF' }} />
              </label>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button onClick={() => { setAcao(null); setAcaoTxt('') }} style={btnGhost}>Voltar</button>
              <button onClick={() => { const cb = acao.run; const m = acaoTxt.trim(); setAcao(null); setAcaoTxt(''); void cb(m) }} style={{ ...btnPrim, background: acao.perigo ? VERM : ESP }}>{acao.confirmLabel}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// Triches #133 · folha de impressão: só aparece no papel (@media print); na tela fica oculta. Uma seção por dia,
// agendamentos por horário, com cliente, veículo/placa, serviço e mecânico — e espaço para anotar à mão.
function FolhaAgenda({ dias, ags, mecanico, titulo }: { dias: string[]; ags: Ag[]; mecanico: string; titulo: string }) {
  const secoes = diasParaImpressao(ags, dias, mecanico)
  const td: React.CSSProperties = { border: '1px solid #999', padding: '4px 6px', fontSize: 11, verticalAlign: 'top' }
  return (
    <div id="agenda-print" data-testid="agenda-folha">
      <style>{`
        #agenda-print { display: none; }
        @media print {
          body * { visibility: hidden !important; }
          #agenda-print, #agenda-print * { visibility: visible !important; }
          #agenda-print { display: block !important; position: absolute; left: 0; top: 0; width: 100%; color: #000; background: #fff; }
          @page { size: A4 landscape; margin: 10mm; }
        }
      `}</style>
      <div style={{ fontSize: 16, fontWeight: 700 }}>Agenda da oficina — {titulo}</div>
      <div style={{ fontSize: 12, marginBottom: 8 }}>{mecanico ? `Mecânico: ${mecanico}` : 'Todos os mecânicos'}</div>
      {secoes.map(({ dia, itens }) => (
        <div key={dia} style={{ marginBottom: 10, breakInside: 'avoid' }}>
          <div style={{ fontSize: 13, fontWeight: 700, textTransform: 'capitalize', borderBottom: '1px solid #000', marginBottom: 4 }}>{fmtDiaCurto(dia)}</div>
          {itens.length === 0 ? <div style={{ fontSize: 11 }}>Nenhum agendamento.</div> : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Horário', 'Cliente', 'Veículo / placa', 'Serviço', 'Mecânico', 'Anotações'].map((h) => <th key={h} style={{ ...td, textAlign: 'left', background: '#eee' }}>{h}</th>)}</tr></thead>
              <tbody>
                {itens.map((a) => (
                  <tr key={a.id}>
                    <td style={td}>{a.hora_inicio ? `${a.hora_inicio.slice(0, 5)}${a.hora_fim ? `–${a.hora_fim.slice(0, 5)}` : ''}` : 'sem horário'}</td>
                    <td style={td}>{a.cliente_nome ?? '—'}</td>
                    <td style={td}>{[a.dados?.veiculo, a.dados?.placa].filter(Boolean).join(' · ') || '—'}</td>
                    <td style={td}>{[a.titulo, a.dados?.defeito, a.observacao].filter(Boolean).join(' · ') || '—'}</td>
                    <td style={td}>{nomeMecanico(a)}</td>
                    <td style={{ ...td, width: '22%' }}>&nbsp;</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
    </div>
  )
}

function Card({ a, onStatus, onEditar, onExcluir, compact }: { a: Ag; onStatus: (a: Ag, s: string) => void; onEditar?: (a: Ag) => void; onExcluir?: (a: Ag) => void; compact?: boolean }) {
  const st = ST[a.status] ?? ST.agendado
  const veic = [a.dados?.placa, a.dados?.veiculo].filter(Boolean).join(' · ')
  const podeEditar = a.status === 'agendado' || a.status === 'confirmado'
  return (
    <div style={{ background: st.bg, border: `0.5px solid ${LINE}`, borderLeft: `3px solid ${st.cor}`, borderRadius: 8, padding: '6px 9px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'baseline' }}>
        <span style={{ fontSize: 12.5, fontWeight: 700, color: ESP }}>{a.hora_inicio ? a.hora_inicio.slice(0, 5) : '—'}{a.hora_fim ? `–${a.hora_fim.slice(0, 5)}` : ''}</span>
        <span style={{ fontSize: 9.5, fontWeight: 700, color: st.cor }}>{st.label}</span>
      </div>
      <div style={{ fontSize: 12.5, color: ESP, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.cliente_nome || a.titulo || 'Sem cliente'}</div>
      {veic && <div style={{ fontSize: 11, color: MUT }}>{veic}</div>}
      {!compact && a.responsavel_nome && <div style={{ fontSize: 10.5, color: MUT }}>👤 {a.responsavel_nome}</div>}
      {/* #104 · ações visíveis TAMBÉM na semana (compact): antes o !compact escondia o Editar na visão
          Semana — era o "não consigo editar depois de salvo". Excluir (erro de digitação) ao lado, distinto
          de Cancelar (fato do negócio); o servidor recusa se já virou OS. */}
      {((ACOES[a.status] ?? []).length > 0 || (podeEditar && (onEditar || onExcluir))) && (
        <div style={{ display: 'flex', gap: 5, marginTop: 6, flexWrap: 'wrap' }}>
          {podeEditar && onEditar && (
            <button onClick={() => onEditar(a)} style={{ fontSize: 10.5, fontWeight: 600, padding: '3px 9px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: '#FFF', color: ESP }}>Editar</button>
          )}
          {podeEditar && onExcluir && (
            <button onClick={() => onExcluir(a)} title="Excluir agendamento lançado por engano (diferente de Cancelar)" style={{ fontSize: 10.5, fontWeight: 600, padding: '3px 9px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: '#FFF', color: VERM }}>Excluir</button>
          )}
          {(ACOES[a.status] ?? []).map((ac) => (
            <button key={ac.s} onClick={() => onStatus(a, ac.s)} style={{ fontSize: 10.5, fontWeight: 600, padding: '3px 9px', borderRadius: 6, cursor: 'pointer', border: `1px solid ${LINE}`, background: '#FFF', color: ac.s === 'cancelado' || ac.s === 'nao_compareceu' ? VERM : ESP }}>{ac.l}</button>
          ))}
        </div>
      )}
    </div>
  )
}

// Autocomplete inline leve (RD-26: um só padrão p/ os 3 campos do modal). Busca debounced, teclado, e
// distingue TEXTO LIVRE (onText → limpa o id vinculado) de ESCOLHA do cadastro (onPick → grava id+nome).
// Sem cadastro casado, o valor digitado continua valendo (cliente novo, mecânico avulso) — id fica null.
function AutoBusca<T>({ value, onText, onPick, buscar, rotulo, sub, placeholder, upper }: {
  value: string
  onText: (v: string) => void
  onPick: (item: T) => void
  buscar: (termo: string) => Promise<T[]>
  rotulo: (item: T) => string
  sub?: (item: T) => string | null
  placeholder?: string
  upper?: boolean
}) {
  const [itens, setItens] = useState<T[]>([])
  const [aberto, setAberto] = useState(false)
  const [hi, setHi] = useState(-1)
  const skip = useRef(false) // suprime a busca disparada pela mudança de value logo após um pick
  const seq = useRef(0)

  const rodar = useCallback(async (termo: string) => {
    const meu = ++seq.current
    const r = await buscar(termo)
    if (meu !== seq.current) return // corrida: descarta resposta antiga
    setItens(r); setAberto(r.length > 0); setHi(-1)
  }, [buscar])

  useEffect(() => {
    if (skip.current) { skip.current = false; return }
    const id = setTimeout(() => { void rodar(value) }, 200)
    return () => clearTimeout(id)
  }, [value, rodar])

  const escolher = (item: T) => { skip.current = true; setAberto(false); setItens([]); onPick(item) }

  return (
    <div style={{ position: 'relative' }} data-ajuda="campo">
      <input
        value={value}
        onChange={(e) => onText(upper ? e.target.value.toUpperCase() : e.target.value)}
        onFocus={() => { void rodar(value) }}
        onBlur={() => setTimeout(() => setAberto(false), 150)}
        onKeyDown={(e) => {
          if (!aberto || itens.length === 0) return
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((i) => Math.min(i + 1, itens.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((i) => Math.max(i - 1, 0)) }
          else if (e.key === 'Enter' && hi >= 0) { e.preventDefault(); escolher(itens[hi]) }
          else if (e.key === 'Escape') { setAberto(false) }
        }}
        placeholder={placeholder} style={inp} autoComplete="off"
      />
      {aberto && itens.length > 0 && (
        <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 5, background: '#FFF', border: `1px solid ${LINE}`, borderRadius: 8, marginTop: 3, boxShadow: '0 6px 20px rgba(0,0,0,0.08)', maxHeight: 210, overflowY: 'auto' }}>
          {itens.map((it, i) => (
            <div
              key={i}
              onMouseDown={(e) => { e.preventDefault(); escolher(it) }}
              onMouseEnter={() => setHi(i)}
              style={{ padding: '7px 10px', cursor: 'pointer', background: i === hi ? '#FBF4E4' : '#FFF', borderBottom: i < itens.length - 1 ? `0.5px solid ${BG}` : 'none' }}
            >
              <div style={{ fontSize: 12.5, color: ESP, fontWeight: 600 }}>{rotulo(it)}</div>
              {sub && sub(it) && <div style={{ fontSize: 10.5, color: MUT }}>{sub(it)}</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type ItemCliente = { id: string; nome: string }
type ItemVeiculo = { placa: string; veiculo: string }
type ItemMecanico = { id: string; nome: string }

type DaOS = { osId: string; osNumero: string; cliente: string; clienteId: string | null; placa: string }

function ModalNovo({ daOS, companyId, dataDefault, onClose, onCriou }: { daOS?: DaOS | null; companyId: string; dataDefault: string; onClose: () => void; onCriou: (msg: string) => void }) {
  const [f, setF] = useState({ cliente: daOS?.cliente ?? '', placa: daOS?.placa ?? '', veiculo: '', responsavel: '', data: dataDefault, hi: '09:00', hf: '10:00', obs: daOS ? `Agendado a partir do orçamento (OS ${daOS.osNumero || daOS.osId}). Ordem gerada através de um orçamento: verifique o diagnóstico na chegada.` : '' })
  const [clienteId, setClienteId] = useState<string | null>(daOS?.clienteId ?? null)
  const [responsavelId, setResponsavelId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))

  // CLIENTE → erp_clientes (company, ativo). Nome exibido = nome_fantasia || razao_social (não há coluna `nome`).
  const buscarClientes = useCallback(async (termo: string): Promise<ItemCliente[]> => {
    const orf = orFiltroClienteBusca(termo, 'cpf_cnpj')
    if (!orf) return []
    const { data } = await supabase
      .from('erp_clientes').select('id, nome_fantasia, razao_social')
      .eq('company_id', companyId).eq('ativo', true).or(orf).limit(8)
    return (data ?? []).map((c) => ({ id: c.id as string, nome: (c.nome_fantasia || c.razao_social || '(sem nome)') as string }))
  }, [companyId])

  // PLACA/VEÍCULO → histórico de OS (erp_os). Não há coluna `veiculo`: veículo = marca + modelo. Se um
  // cliente foi escolhido, mostra os veículos dele já ao focar (termo vazio); senão exige ≥2 chars.
  const buscarVeiculos = useCallback(async (termo: string): Promise<ItemVeiculo[]> => {
    const t = termo.trim()
    if (t.length < 2 && !clienteId) return []
    let q = supabase.from('erp_os').select('placa, marca, modelo').eq('company_id', companyId).not('placa', 'is', null)
    if (clienteId) q = q.eq('cliente_id', clienteId)
    if (t.length >= 2) {
      const s = t.replace(/[,()"\\]/g, '')
      q = q.or(`placa.ilike.%${s}%,marca.ilike.%${s}%,modelo.ilike.%${s}%`)
    }
    const { data } = await q.limit(40)
    const seen = new Set<string>(); const out: ItemVeiculo[] = []
    for (const r of data ?? []) {
      const veiculo = [r.marca, r.modelo].filter(Boolean).join(' ').trim()
      const placa = (r.placa ?? '') as string
      const key = `${placa}|${veiculo}`
      if (seen.has(key)) continue
      seen.add(key); out.push({ placa, veiculo })
      if (out.length >= 8) break
    }
    return out
  }, [companyId, clienteId])

  // MECÂNICO → erp_os_mecanico (link table; não há cadastro-mestre). DISTINCT dos mecânicos com id e ativos.
  // Mecânico novo/avulso continua como texto livre (id null).
  const buscarMecanicos = useCallback(async (termo: string): Promise<ItemMecanico[]> => {
    const { data } = await supabase
      .from('erp_os_mecanico').select('mecanico_id, mecanico_nome')
      .eq('company_id', companyId).eq('ativo', true).not('mecanico_id', 'is', null).limit(80)
    const t = termo.trim().toLowerCase()
    const seen = new Set<string>(); const out: ItemMecanico[] = []
    for (const r of data ?? []) {
      const id = r.mecanico_id as string; const nome = (r.mecanico_nome ?? '') as string
      if (!id || seen.has(id)) continue
      if (t && !nome.toLowerCase().includes(t)) continue
      seen.add(id); out.push({ id, nome })
      if (out.length >= 8) break
    }
    return out
  }, [companyId])

  async function salvar() {
    if (!f.cliente.trim() && !f.placa.trim()) { setErr('Informe ao menos o cliente ou a placa.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('fn_agendamento_criar', {
      p_company_id: companyId, p_origem: 'oficina', p_titulo: null,
      p_cliente_id: clienteId, p_cliente_nome: f.cliente.trim() || null,
      p_responsavel_id: responsavelId, p_responsavel_nome: f.responsavel.trim() || null,
      p_data: f.data, p_hora_inicio: f.hi || null, p_hora_fim: f.hf || null,
      p_dados: { placa: f.placa.trim() || undefined, veiculo: f.veiculo.trim() || undefined, os_orcamento_id: daOS?.osId || undefined },
      p_observacao: f.obs.trim() || null, p_orcamento_id: null,
    })
    setBusy(false)
    if (error) { setErr(erroAmigavel(error, 'Não foi possível criar o agendamento. Tente de novo.')); return }
    onCriou(`CRIOU agendamento${f.cliente ? ` para ${f.cliente}` : ''}.`)
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#FFF', borderRadius: 14, padding: 20, width: '100%', maxWidth: 440, border: `0.5px solid ${LINE}`, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontWeight: 400, color: ESP, margin: '0 0 12px' }}>Novo agendamento</h3>
        {err && <div style={{ padding: '7px 10px', borderRadius: 8, background: '#FBEAEA', color: VERM, fontSize: 12, marginBottom: 10 }}>{err}</div>}
        <Campo l="Cliente" ajuda={<AjudaCampo chave="oficina.agenda.cliente" />}>
          <AutoBusca<ItemCliente>
            value={f.cliente}
            onText={(v) => { set('cliente', v); setClienteId(null) }}
            onPick={(it) => { set('cliente', it.nome); setClienteId(it.id) }}
            buscar={buscarClientes} rotulo={(it) => it.nome}
            placeholder="Nome do cliente (busca no cadastro)"
          />
        </Campo>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 8 }}>
          <Campo l="Placa (opcional)" ajuda={<AjudaCampo chave="oficina.agenda.placa" />}>
            <AutoBusca<ItemVeiculo>
              value={f.placa} upper
              onText={(v) => set('placa', v)}
              onPick={(it) => { set('placa', it.placa); if (it.veiculo) set('veiculo', it.veiculo) }}
              buscar={buscarVeiculos} rotulo={(it) => it.placa || '(sem placa)'} sub={(it) => it.veiculo || null}
              placeholder="ABC1D23"
            />
          </Campo>
          <Campo l="Veículo (opcional)" ajuda={<AjudaCampo chave="oficina.agenda.veiculo" />}>
            <AutoBusca<ItemVeiculo>
              value={f.veiculo}
              onText={(v) => set('veiculo', v)}
              onPick={(it) => { set('veiculo', it.veiculo); if (it.placa) set('placa', it.placa) }}
              buscar={buscarVeiculos} rotulo={(it) => it.veiculo || '(sem veículo)'} sub={(it) => it.placa || null}
              placeholder="Compass 2017"
            />
          </Campo>
        </div>
        <Campo l="Mecânico responsável (opcional)" ajuda={<AjudaCampo chave="oficina.agenda.mecanico" />}>
          <AutoBusca<ItemMecanico>
            value={f.responsavel}
            onText={(v) => { set('responsavel', v); setResponsavelId(null) }}
            onPick={(it) => { set('responsavel', it.nome); setResponsavelId(it.id) }}
            buscar={buscarMecanicos} rotulo={(it) => it.nome}
            placeholder="Nome do mecânico"
          />
        </Campo>
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 8 }}>
          <Campo l="Data" ajuda={<AjudaCampo chave="oficina.agenda.data" />}><input type="date" value={f.data} onChange={(e) => set('data', e.target.value)} style={inp} /></Campo>
          <Campo l="Início" ajuda={<AjudaCampo chave="oficina.agenda.hora_inicio" />}><input type="time" value={f.hi} onChange={(e) => set('hi', e.target.value)} style={inp} /></Campo>
          <Campo l="Fim" ajuda={<AjudaCampo chave="oficina.agenda.hora_fim" />}><input type="time" value={f.hf} onChange={(e) => set('hf', e.target.value)} style={inp} /></Campo>
        </div>
        <Campo l="Observação" ajuda={<AjudaCampo chave="oficina.agenda.observacao" />}><textarea value={f.obs} onChange={(e) => set('obs', e.target.value)} rows={2} style={{ ...inp, resize: 'vertical' }} /></Campo>
        {/* Aviso (nao bloqueio · decisao do CEO 09/09): sem placa E sem cliente do cadastro, a chegada
            nao casa sozinha com a OS (o auto-vinculo usa placa, e o fallback usa cliente_id). Placa
            NUNCA e obrigatoria (torneria/usinagem nao tem veiculo) — por isso e aviso, nao trava. */}
        {!f.placa.trim() && !clienteId && (
          <div style={{ marginTop: 4, padding: '8px 10px', borderRadius: 8, background: '#FBF1DE',
            border: `0.5px solid ${GOLD}`, color: ESP, fontSize: 12, lineHeight: 1.4 }}>
            ⚠️ Sem placa e sem cliente do cadastro, este agendamento <b>não vai casar sozinho</b> com a
            OS quando o veículo chegar — vai precisar ser vinculado na mão. Informe a placa ou escolha o
            cliente na lista para o vínculo automático. (Pode agendar assim mesmo.)
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button onClick={onClose} style={btnGhost}>Cancelar</button>
          <button onClick={salvar} disabled={busy} style={btnPrim}>{busy ? 'Salvando…' : 'Agendar'}</button>
        </div>
      </div>
    </div>
  )
}
// Editar agendamento (chamado 3) — mesmos campos do Novo, pré-preenchidos, via fn_agendamento_editar.
// cliente_id só muda se o operador escolher do cadastro (onPick); editar só o nome preserva o vínculo.
function ModalEditar({ companyId, ag, onClose, onSalvou }: { companyId: string; ag: Ag; onClose: () => void; onSalvou: (msg: string) => void }) {
  const [f, setF] = useState({
    cliente: ag.cliente_nome ?? '', placa: ag.dados?.placa ?? '', veiculo: ag.dados?.veiculo ?? '',
    data: ag.data, hi: ag.hora_inicio ? ag.hora_inicio.slice(0, 5) : '', hf: ag.hora_fim ? ag.hora_fim.slice(0, 5) : '',
    obs: ag.observacao ?? '',
  })
  const [clienteId, setClienteId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))

  const buscarClientes = useCallback(async (termo: string): Promise<ItemCliente[]> => {
    const orf = orFiltroClienteBusca(termo, 'cpf_cnpj')
    if (!orf) return []
    const { data } = await supabase.from('erp_clientes').select('id, nome_fantasia, razao_social')
      .eq('company_id', companyId).eq('ativo', true).or(orf).limit(8)
    return (data ?? []).map((c) => ({ id: c.id as string, nome: (c.nome_fantasia || c.razao_social || '(sem nome)') as string }))
  }, [companyId])

  async function salvar() {
    if (!f.cliente.trim() && !f.placa.trim()) { setErr('Informe ao menos o cliente ou a placa.'); return }
    setBusy(true); setErr('')
    const { data, error } = await supabase.rpc('fn_agendamento_editar', {
      p_id: ag.id, p_data: f.data || null, p_hora_inicio: f.hi || null, p_hora_fim: f.hf || null,
      p_cliente_id: clienteId, p_cliente_nome: f.cliente.trim() || null,
      p_placa: f.placa.trim() || null, p_veiculo: f.veiculo.trim() || null, p_observacao: f.obs,
    })
    setBusy(false)
    const r = data as { ok?: boolean; erro?: string } | null
    if (error || r?.ok === false) {
      setErr(r?.erro === 'ja_virou_os' ? 'Este agendamento já virou OS — não dá para editar pela agenda.'
        : erroAmigavel(error, codigoAmigavel(r?.erro, 'Não foi possível salvar. Tente de novo.'))); return
    }
    onSalvou(`ATUALIZOU o agendamento${f.cliente ? ` de ${f.cliente}` : ''}.`)
  }

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 16 }} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: '#FFF', borderRadius: 14, padding: 20, width: '100%', maxWidth: 440, border: `0.5px solid ${LINE}`, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ fontFamily: 'Fraunces, Georgia, serif', fontWeight: 400, color: ESP, margin: '0 0 12px' }}>Editar agendamento</h3>
        {err && <div style={{ padding: '7px 10px', borderRadius: 8, background: '#FBEAEA', color: VERM, fontSize: 12, marginBottom: 10 }}>{err}</div>}
        <Campo l="Cliente" ajuda={<AjudaCampo chave="oficina.agenda.cliente" />}>
          <AutoBusca<ItemCliente>
            value={f.cliente}
            onText={(v) => { set('cliente', v); setClienteId(null) }}
            onPick={(it) => { set('cliente', it.nome); setClienteId(it.id) }}
            buscar={buscarClientes} rotulo={(it) => it.nome}
            placeholder="Nome do cliente (busca no cadastro)"
          />
        </Campo>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 8 }}>
          <Campo l="Placa (opcional)" ajuda={<AjudaCampo chave="oficina.agenda.placa" />}><input value={f.placa} onChange={(e) => set('placa', e.target.value.toUpperCase())} placeholder="ABC1D23" style={inp} /></Campo>
          <Campo l="Veículo (opcional)" ajuda={<AjudaCampo chave="oficina.agenda.veiculo" />}><input value={f.veiculo} onChange={(e) => set('veiculo', e.target.value)} placeholder="Compass 2017" style={inp} /></Campo>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr 1fr', gap: 8 }}>
          <Campo l="Data" ajuda={<AjudaCampo chave="oficina.agenda.data" />}><input type="date" value={f.data} onChange={(e) => set('data', e.target.value)} style={inp} /></Campo>
          <Campo l="Início" ajuda={<AjudaCampo chave="oficina.agenda.hora_inicio" />}><input type="time" value={f.hi} onChange={(e) => set('hi', e.target.value)} style={inp} /></Campo>
          <Campo l="Fim" ajuda={<AjudaCampo chave="oficina.agenda.hora_fim" />}><input type="time" value={f.hf} onChange={(e) => set('hf', e.target.value)} style={inp} /></Campo>
        </div>
        <Campo l="Observação" ajuda={<AjudaCampo chave="oficina.agenda.observacao" />}><textarea value={f.obs} onChange={(e) => set('obs', e.target.value)} rows={2} style={{ ...inp, resize: 'vertical' }} /></Campo>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button onClick={onClose} style={btnGhost}>Cancelar</button>
          <button onClick={salvar} disabled={busy} style={btnPrim}>{busy ? 'Salvando…' : 'Salvar'}</button>
        </div>
      </div>
    </div>
  )
}
function Campo({ l, ajuda, children }: { l: string; ajuda?: React.ReactNode; children: React.ReactNode }) {
  return <label style={{ display: 'block', marginBottom: 8 }}><span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10.5, color: MUT, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 3 }}>{l}{ajuda}</span>{children}</label>
}
const inp: React.CSSProperties = { width: '100%', fontSize: 13, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, background: '#FFF', color: ESP, boxSizing: 'border-box' }
const btnPrim: React.CSSProperties = { fontSize: 13, fontWeight: 600, color: '#FFF', background: ESP, border: 'none', borderRadius: 9, padding: '9px 16px', cursor: 'pointer' }
const btnGhost: React.CSSProperties = { fontSize: 12.5, fontWeight: 600, color: ESP, background: '#FFF', border: `1px solid ${LINE}`, borderRadius: 8, padding: '7px 12px', cursor: 'pointer' }
const tabBtn: React.CSSProperties = { fontSize: 12, fontWeight: 600, padding: '6px 14px', border: `1px solid ${LINE}`, background: '#FFF', color: MUT, cursor: 'pointer', borderRadius: 8 }
const tabOn: React.CSSProperties = { border: `1px solid ${GOLD}`, background: '#FBF4E4', color: '#A57A15' }
