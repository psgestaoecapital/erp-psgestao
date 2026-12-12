'use client'
// OFICINA · VEÍCULOS DO CLIENTE (pedido Jordana) — escolher o cliente e ver/incluir/editar/inativar as placas da
// frota dele (RD-98). O veículo nasce sozinho pela OS; aqui se completa/corrige. Fonte: fn_oficina_veiculos_*.
import React, { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, Car, Plus, Search, Download, X } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import Modal from '@/components/ui/Modal'

const ESP = '#3D2314'; const BG = '#FAF7F2'; const GOLD = '#C8941A'; const LINE = '#E7DECF'; const ESP60 = 'rgba(61,35,20,0.55)'; const OK = '#166534'; const RED = '#B91C1C'
const ROTA = '/dashboard/oficina/veiculos'

type Veiculo = {
  id: string; placa: string; marca: string | null; modelo: string | null; versao: string | null
  ano: number | null; ano_modelo: number | null; cor: string | null; combustivel: string | null; motor: string | null
  chassi: string | null; renavam: string | null; km_atual: number | null; observacoes: string | null
  fonte_dado: string; ativo: boolean; consulta_em: string | null
}
type Cliente = { id: string; nome: string; doc: string | null }
type OSHist = { id: string; numero: string | null; status: string | null; data_abertura: string | null; total: number | null; km: number | null }

function useCompanyId(): string | null {
  const [id, setId] = useState<string | null>(null)
  useEffect(() => {
    const read = () => { if (typeof window === 'undefined') return null; const v = localStorage.getItem('ps_empresa_sel'); if (!v || v === 'consolidado' || v.startsWith('group_')) return null; return v }
    setId(read()); const t = setInterval(() => { const v = read(); setId((p) => (p === v ? p : v)) }, 800); return () => clearInterval(t)
  }, [])
  return id
}
const FONTE_ROT: Record<string, string> = { os: 'criado pela OS', consulta: 'consulta de placa', manual: 'digitado' }
const vazio = (): Veiculo => ({ id: '', placa: '', marca: '', modelo: '', versao: '', ano: null, ano_modelo: null, cor: '', combustivel: '', motor: '', chassi: '', renavam: '', km_atual: null, observacoes: '', fonte_dado: 'manual', ativo: true, consulta_em: null })

export default function VeiculosPage() {
  const router = useRouter()
  const companyId = useCompanyId()
  const [buscaCli, setBuscaCli] = useState('')
  const [clientes, setClientes] = useState<Cliente[]>([])
  const [cliente, setCliente] = useState<Cliente | null>(null)
  const [veiculos, setVeiculos] = useState<Veiculo[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [edit, setEdit] = useState<Veiculo | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [hist, setHist] = useState<{ veicId: string; lista: OSHist[] } | null>(null)
  const [sugestoes, setSugestoes] = useState<Array<{ placa: string; marca: string | null; modelo: string | null; ano: number | null; km: number | null }> | null>(null)
  const [consultando, setConsultando] = useState(false)
  // RD-106: confirmação de inativar/reativar no modal do kit (nunca window.confirm do navegador).
  const [alvoInativar, setAlvoInativar] = useState<Veiculo | null>(null)
  const [inativando, setInativando] = useState(false)

  // busca de clientes (base erp_clientes)
  useEffect(() => {
    if (!companyId) return
    const t = window.setTimeout(async () => {
      const q = buscaCli.trim()
      let query = supabase.from('erp_clientes').select('id, nome_fantasia, razao_social, cpf_cnpj').eq('company_id', companyId).eq('ativo', true).order('nome_fantasia').limit(30)
      if (q) query = query.or(`nome_fantasia.ilike.%${q.replace(/[%,()]/g, '')}%,razao_social.ilike.%${q.replace(/[%,()]/g, '')}%`)
      const { data } = await query
      setClientes(((data ?? []) as Array<{ id: string; nome_fantasia: string | null; razao_social: string | null; cpf_cnpj: string | null }>).map((c) => ({ id: c.id, nome: c.nome_fantasia || c.razao_social || 'Sem nome', doc: c.cpf_cnpj })))
    }, 250)
    return () => window.clearTimeout(t)
  }, [buscaCli, companyId])

  const carregar = useCallback(async () => {
    if (!companyId || !cliente) { setVeiculos([]); return }
    setCarregando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_oficina_veiculos_cliente_listar', { p_company_id: companyId, p_cliente_id: cliente.id })
    setCarregando(false)
    if (error) { setErro(error.message); return }
    const r = data as { ok?: boolean; veiculos?: Veiculo[] } | null
    setVeiculos(r?.ok ? (r.veiculos ?? []) : [])
  }, [companyId, cliente])
  useEffect(() => { void carregar() }, [carregar])

  async function salvar() {
    if (!companyId || !cliente || !edit) return
    if (!edit.placa.trim()) { setErro('Informe a placa.'); return }
    setSalvando(true); setErro(null)
    const { data, error } = await supabase.rpc('fn_oficina_veiculo_salvar', {
      p_company_id: companyId, p_cliente_id: cliente.id,
      p_veiculo: { id: edit.id || null, placa: edit.placa, marca: edit.marca, modelo: edit.modelo, versao: edit.versao,
        ano: edit.ano, ano_modelo: edit.ano_modelo, cor: edit.cor, combustivel: edit.combustivel, motor: edit.motor,
        chassi: edit.chassi, renavam: edit.renavam, km_atual: edit.km_atual, observacoes: edit.observacoes, fonte_dado: edit.id ? edit.fonte_dado : 'manual' },
    })
    setSalvando(false)
    const r = data as { ok?: boolean; erro?: string; msg?: string } | null
    if (error || r?.ok === false) { setErro(r?.msg ?? error?.message ?? 'Não foi possível salvar.'); return }
    setEdit(null); setMsg('Veículo salvo ✓'); await carregar()
  }
  // RD-106: a confirmação é no modal do kit (setAlvoInativar abre; aqui confirma o alvo escolhido).
  async function confirmarInativar() {
    if (!companyId || !alvoInativar) return
    const v = alvoInativar
    setInativando(true)
    const { error } = await supabase.rpc('fn_oficina_veiculo_inativar', { p_company_id: companyId, p_unidade_id: v.id, p_ativo: !v.ativo })
    setInativando(false)
    setAlvoInativar(null)
    if (error) { setErro(error.message); return }
    await carregar()
  }
  async function verHistorico(v: Veiculo) {
    if (!companyId) return
    const { data } = await supabase.rpc('fn_oficina_veiculo_historico_os', { p_company_id: companyId, p_unidade_id: v.id })
    const r = data as { ok?: boolean; historico?: OSHist[] } | null
    setHist({ veicId: v.id, lista: r?.ok ? (r.historico ?? []) : [] })
  }
  async function abrirSugestoes() {
    if (!companyId || !cliente) return
    const { data } = await supabase.rpc('fn_oficina_veiculo_importar_sugestoes', { p_company_id: companyId, p_cliente_id: cliente.id })
    const r = data as { ok?: boolean; sugestoes?: typeof sugestoes } | null
    setSugestoes(r?.ok ? (r.sugestoes ?? []) : [])
  }
  async function importar(s: { placa: string; marca: string | null; modelo: string | null; ano: number | null }) {
    if (!companyId || !cliente) return
    await supabase.rpc('fn_oficina_veiculo_salvar', { p_company_id: companyId, p_cliente_id: cliente.id, p_veiculo: { placa: s.placa, marca: s.marca, modelo: s.modelo, ano: s.ano, fonte_dado: 'os' } })
    setSugestoes((p) => (p ?? []).filter((x) => x.placa !== s.placa)); await carregar()
  }
  // consulta de placa (edge) — nunca trava; preenche o que vier
  async function consultarPlaca() {
    if (!companyId || !edit?.placa.trim()) return
    setConsultando(true); setErro(null)
    try {
      const { data } = await supabase.functions.invoke('oficina-consulta-placa', { body: { company_id: companyId, placa: edit.placa } })
      const r = (data ?? {}) as { ok?: boolean; manual?: boolean; motivo?: string; dados?: Record<string, string | number | null> }
      if (r.ok && r.dados) {
        const d = r.dados
        setEdit((e) => e ? { ...e, marca: (d.marca as string) ?? e.marca, modelo: (d.modelo as string) ?? e.modelo, versao: (d.versao as string) ?? e.versao, cor: (d.cor as string) ?? e.cor, combustivel: (d.combustivel as string) ?? e.combustivel, ano: (d.ano as number) ?? e.ano, ano_modelo: (d.ano_modelo as number) ?? e.ano_modelo, chassi: (d.chassi as string) ?? e.chassi, fonte_dado: 'consulta' } : e)
        setMsg('Dados da placa preenchidos ✓ confira e complete.')
      } else {
        setMsg(r.motivo === 'desligada' ? 'Consulta de placa desligada nesta empresa — preencha à mão.'
          : r.motivo === 'sem_provedor' ? 'Consulta de placa ainda não configurada — preencha à mão.'
          : 'Não deu para consultar agora — preencha à mão.')
      }
    } catch { setMsg('Não deu para consultar agora — preencha à mão.') }
    finally { setConsultando(false) }
  }

  const inp: CSSProperties = { minHeight: 40, padding: '8px 10px', border: `1px solid ${LINE}`, borderRadius: 8, fontSize: 13, color: ESP, background: '#fff', width: '100%' }
  const lbl: CSSProperties = { display: 'flex', alignItems: 'center', fontSize: 11, color: ESP60, fontWeight: 600, marginBottom: 4 }
  // o input vive DENTRO da label (com o "?") — cobre a RD-95 (o gate confere AjudaCampo no ancestral do campo)
  const campo = (rot: string, chave: string, props: React.InputHTMLAttributes<HTMLInputElement>, multiline = false) => (
    <label style={{ display: 'block' }}>
      <span style={lbl}>{rot}<AjudaCampo chave={chave} rota={ROTA} /></span>
      {multiline
        ? <textarea {...(props as unknown as React.TextareaHTMLAttributes<HTMLTextAreaElement>)} style={{ ...inp, resize: 'vertical' }} />
        : <input {...props} style={inp} />}
    </label>
  )

  return (
    <div style={{ minHeight: '100dvh', background: BG, padding: 16, maxWidth: 1040, margin: '0 auto' }}>
      <button onClick={() => router.push('/dashboard/oficina')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: ESP60, cursor: 'pointer', fontSize: 13, marginBottom: 8 }}><ChevronLeft size={16} /> Oficina</button>
      <h1 style={{ fontSize: 20, fontWeight: 800, color: ESP, margin: '0 0 10px', display: 'flex', alignItems: 'center', gap: 8 }}><Car size={20} /> Veículos do cliente</h1>

      {!companyId ? (
        <div style={{ textAlign: 'center', padding: 40, color: ESP60, fontSize: 13, background: '#fff', borderRadius: 10, border: `1px solid ${LINE}` }}>Selecione uma empresa específica no menu superior.</div>
      ) : (
        <>
          {/* cliente */}
          <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12, marginBottom: 12 }}>
            <span style={lbl}>Cliente<AjudaCampo chave="oficina.veic.cliente" rota={ROTA} /></span>
            {cliente ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ color: ESP }}>{cliente.nome}</strong>{cliente.doc && <span style={{ fontSize: 11, color: ESP60 }}>{cliente.doc}</span>}
                <button onClick={() => { setCliente(null); setVeiculos([]); setSugestoes(null) }} style={{ ...inp, width: 'auto', minHeight: 32, cursor: 'pointer', color: GOLD, fontWeight: 600 }}>trocar</button>
              </div>
            ) : (
              <>
                <div style={{ position: 'relative' }} data-ajuda="oficina.veic.cliente">
                  <Search size={14} style={{ position: 'absolute', left: 10, top: 12, color: ESP60 }} />
                  <input value={buscaCli} onChange={(e) => setBuscaCli(e.target.value)} placeholder="Buscar cliente por nome" data-testid="veic-busca-cliente" style={{ ...inp, paddingLeft: 30 }} />
                </div>
                {buscaCli.trim() && clientes.length > 0 && (
                  <div style={{ border: `1px solid ${LINE}`, borderRadius: 8, marginTop: 6, maxHeight: 220, overflowY: 'auto' }}>
                    {clientes.map((c) => (
                      <button key={c.id} onClick={() => { setCliente(c); setBuscaCli('') }} data-testid={`veic-cliente-${c.id}`} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', border: 'none', borderBottom: `1px solid ${LINE}55`, background: 'none', cursor: 'pointer', fontSize: 12.5, color: ESP }}>
                        <strong>{c.nome}</strong>{c.doc && <span style={{ marginLeft: 8, fontSize: 10.5, color: ESP60 }}>{c.doc}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {msg && <div style={{ fontSize: 12.5, color: OK, background: '#ECFDF5', border: `1px solid ${LINE}`, borderRadius: 8, padding: 8, marginBottom: 10 }} onClick={() => setMsg(null)}>{msg}</div>}
          {erro && <div role="alert" style={{ fontSize: 13, color: RED, background: '#FEE2E2', borderRadius: 8, padding: 10, marginBottom: 10 }}>{erro}</div>}

          {!cliente && (
            <div style={{ background: '#fff', border: `1px dashed ${LINE}`, borderRadius: 10, padding: 28, textAlign: 'center', color: ESP60, fontSize: 13, lineHeight: 1.6 }}>
              <Car size={28} style={{ color: GOLD, marginBottom: 8 }} />
              <div style={{ fontWeight: 700, color: ESP, fontSize: 14, marginBottom: 4 }}>Comece escolhendo o cliente</div>
              <div>Busque o cliente no campo acima para ver, incluir ou editar os veículos (placas) dele. Depois você pode cadastrar um novo veículo ou importar as placas que já apareceram nas ordens de serviço.</div>
            </div>
          )}

          {cliente && (
            <>
              <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
                <button onClick={() => { setErro(null); setEdit(vazio()) }} data-testid="veic-novo" style={{ minHeight: 40, padding: '0 14px', borderRadius: 8, background: GOLD, color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Plus size={15} /> Incluir veículo</button>
                <button onClick={() => void abrirSugestoes()} data-testid="veic-importar" style={{ minHeight: 40, padding: '0 12px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontWeight: 600, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Download size={14} /> Importar do histórico<AjudaCampo chave="oficina.veic.importar" rota={ROTA} /></button>
              </div>

              {sugestoes && (
                <div style={{ background: '#FFF8E1', border: `1px solid ${GOLD}55`, borderRadius: 10, padding: 12, marginBottom: 12 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: ESP, marginBottom: 6, display: 'flex', justifyContent: 'space-between' }}>Placas usadas em OS deste cliente (confirme para cadastrar)<button onClick={() => setSugestoes(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ESP60 }}><X size={16} /></button></div>
                  {sugestoes.length === 0 ? <div style={{ fontSize: 12, color: ESP60 }}>Nada a importar — todas as placas das OS já estão cadastradas.</div> : sugestoes.map((s) => (
                    <div key={s.placa} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 0', borderTop: `1px solid ${LINE}55`, fontSize: 12.5 }}>
                      <strong style={{ fontFamily: 'monospace' }}>{s.placa}</strong><span style={{ color: ESP60 }}>{[s.marca, s.modelo, s.ano].filter(Boolean).join(' · ') || '—'}</span>
                      <button onClick={() => void importar(s)} data-testid={`veic-importar-${s.placa}`} style={{ marginLeft: 'auto', minHeight: 32, padding: '0 12px', borderRadius: 8, background: GOLD, color: '#fff', border: 'none', fontWeight: 600, cursor: 'pointer' }}>Cadastrar</button>
                    </div>
                  ))}
                </div>
              )}

              {carregando ? <div style={{ color: ESP60, fontSize: 13 }}>Carregando…</div> : veiculos.length === 0 ? (
                <div style={{ background: '#fff', border: `1px dashed ${LINE}`, borderRadius: 10, padding: 28, textAlign: 'center', color: ESP60, fontSize: 13 }}>Nenhum veículo cadastrado para este cliente. Inclua um, ou importe do histórico de OS.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {veiculos.map((v) => (
                    <div key={v.id} data-testid="veic-linha" style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 10, padding: 12, opacity: v.ativo ? 1 : 0.6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <strong style={{ fontFamily: 'monospace', fontSize: 15, color: ESP }}>{v.placa}</strong>
                        <span style={{ color: ESP }}>{[v.marca, v.modelo, v.versao].filter(Boolean).join(' ') || '—'}</span>
                        {v.ano && <span style={{ fontSize: 11, color: ESP60 }}>{v.ano}{v.ano_modelo ? `/${v.ano_modelo}` : ''}</span>}
                        {v.km_atual != null && <span style={{ fontSize: 11, color: ESP60 }}>{Number(v.km_atual).toLocaleString('pt-BR')} km</span>}
                        <span style={{ fontSize: 10.5, color: ESP60, background: '#F0ECE3', borderRadius: 999, padding: '2px 8px', display: 'inline-flex', alignItems: 'center' }}>{FONTE_ROT[v.fonte_dado] ?? v.fonte_dado}<AjudaCampo chave="oficina.veic.fonte" rota={ROTA} /></span>
                        {!v.ativo && <span style={{ fontSize: 10.5, color: RED }}>inativo</span>}
                        <span style={{ marginLeft: 'auto', display: 'inline-flex', gap: 6 }}>
                          <button onClick={() => void verHistorico(v)} style={{ minHeight: 32, padding: '0 10px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, fontSize: 11.5, cursor: 'pointer' }}>Histórico</button>
                          <button onClick={() => { setErro(null); setEdit({ ...v }) }} data-testid={`veic-editar-${v.id}`} style={{ minHeight: 32, padding: '0 10px', borderRadius: 8, border: `1px solid ${GOLD}`, background: '#fff', color: GOLD, fontSize: 11.5, fontWeight: 700, cursor: 'pointer' }}>Editar</button>
                          <button onClick={() => setAlvoInativar(v)} data-testid={`veic-inativar-${v.id}`} style={{ minHeight: 32, padding: '0 10px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP60, fontSize: 11.5, cursor: 'pointer' }}>{v.ativo ? 'Inativar' : 'Reativar'}</button>
                        </span>
                      </div>
                      {hist?.veicId === v.id && (
                        <div style={{ marginTop: 8, borderTop: `1px solid ${LINE}`, paddingTop: 8 }}>
                          <div style={{ fontSize: 11, fontWeight: 700, color: ESP60, marginBottom: 4 }}>Histórico de OS</div>
                          {hist.lista.length === 0 ? <div style={{ fontSize: 12, color: ESP60 }}>Sem OS para este veículo.</div> : hist.lista.map((o) => (
                            <div key={o.id} style={{ fontSize: 12, color: ESP, padding: '2px 0' }}>{o.numero} · {o.status} · {o.data_abertura ?? '—'}{o.km != null ? ` · ${o.km} km` : ''}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {/* form incluir/editar */}
          {edit && (
            <div style={{ position: 'fixed', inset: 0, background: 'rgba(61,35,20,0.4)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px 12px', zIndex: 60, overflowY: 'auto' }} onClick={() => setEdit(null)}>
              <div onClick={(e) => e.stopPropagation()} style={{ background: BG, borderRadius: 12, width: '100%', maxWidth: 680, padding: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <h2 style={{ fontSize: 16, fontWeight: 800, color: ESP, margin: 0 }}>{edit.id ? 'Editar veículo' : 'Incluir veículo'}</h2>
                  <button onClick={() => setEdit(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: ESP60 }}><X size={18} /></button>
                </div>
                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 10 }}>
                  <div style={{ flex: 1 }}>{campo('Placa', 'oficina.veic.placa', { value: edit.placa, onChange: (e) => setEdit({ ...edit, placa: (e.target as HTMLInputElement).value.toUpperCase() }), 'data-testid': 'veic-f-placa' } as React.InputHTMLAttributes<HTMLInputElement>)}</div>
                  <button onClick={() => void consultarPlaca()} disabled={consultando || !edit.placa.trim()} data-testid="veic-consultar" style={{ minHeight: 40, padding: '0 12px', borderRadius: 8, border: `1px solid ${GOLD}`, background: '#FDF7E8', color: GOLD, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Search size={14} />{consultando ? 'Buscando…' : 'Buscar placa'}<AjudaCampo chave="oficina.veic.consulta" rota={ROTA} /></button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
                  {campo('Marca', 'oficina.veic.marca', { value: edit.marca ?? '', onChange: (e) => setEdit({ ...edit, marca: (e.target as HTMLInputElement).value }) })}
                  {campo('Modelo', 'oficina.veic.modelo', { value: edit.modelo ?? '', onChange: (e) => setEdit({ ...edit, modelo: (e.target as HTMLInputElement).value }) })}
                  {campo('Versão/características', 'oficina.veic.versao', { value: edit.versao ?? '', onChange: (e) => setEdit({ ...edit, versao: (e.target as HTMLInputElement).value }) })}
                  {campo('Ano fabricação', 'oficina.veic.ano', { type: 'number', value: edit.ano ?? '', onChange: (e) => setEdit({ ...edit, ano: (e.target as HTMLInputElement).value ? Number((e.target as HTMLInputElement).value) : null }) })}
                  {campo('Ano modelo', 'oficina.veic.ano_modelo', { type: 'number', value: edit.ano_modelo ?? '', onChange: (e) => setEdit({ ...edit, ano_modelo: (e.target as HTMLInputElement).value ? Number((e.target as HTMLInputElement).value) : null }) })}
                  {campo('Cor', 'oficina.veic.cor', { value: edit.cor ?? '', onChange: (e) => setEdit({ ...edit, cor: (e.target as HTMLInputElement).value }) })}
                  {campo('Combustível', 'oficina.veic.combustivel', { value: edit.combustivel ?? '', onChange: (e) => setEdit({ ...edit, combustivel: (e.target as HTMLInputElement).value }) })}
                  {campo('Motor', 'oficina.veic.motor', { value: edit.motor ?? '', onChange: (e) => setEdit({ ...edit, motor: (e.target as HTMLInputElement).value }) })}
                  {campo('Chassi', 'oficina.veic.chassi', { value: edit.chassi ?? '', onChange: (e) => setEdit({ ...edit, chassi: (e.target as HTMLInputElement).value }) })}
                  {campo('Renavam', 'oficina.veic.renavam', { value: edit.renavam ?? '', onChange: (e) => setEdit({ ...edit, renavam: (e.target as HTMLInputElement).value }) })}
                  {campo('Km atual', 'oficina.veic.km', { type: 'number', value: edit.km_atual ?? '', onChange: (e) => setEdit({ ...edit, km_atual: (e.target as HTMLInputElement).value ? Number((e.target as HTMLInputElement).value) : null }) })}
                </div>
                <div style={{ marginTop: 10 }}>{campo('Observações', 'oficina.veic.obs', { value: edit.observacoes ?? '', onChange: (e) => setEdit({ ...edit, observacoes: (e.target as HTMLInputElement).value }), rows: 2 } as React.InputHTMLAttributes<HTMLInputElement>, true)}</div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                  <button onClick={() => setEdit(null)} style={{ minHeight: 40, padding: '0 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, cursor: 'pointer' }}>Cancelar</button>
                  <button onClick={() => void salvar()} disabled={salvando} data-testid="veic-salvar" style={{ minHeight: 40, padding: '0 18px', borderRadius: 8, background: GOLD, color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer' }}>{salvando ? 'Salvando…' : 'Salvar'}</button>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      <Modal
        open={!!alvoInativar}
        onClose={() => { if (!inativando) setAlvoInativar(null) }}
        title={alvoInativar?.ativo ? 'Inativar veículo' : 'Reativar veículo'}
        footer={alvoInativar && (
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button type="button" onClick={() => setAlvoInativar(null)} disabled={inativando} style={{ minHeight: 40, padding: '0 14px', borderRadius: 8, border: `1px solid ${LINE}`, background: '#fff', color: ESP, cursor: 'pointer' }}>Cancelar</button>
            <button type="button" data-testid="veic-inativar-confirmar" onClick={() => void confirmarInativar()} disabled={inativando} style={{ minHeight: 40, padding: '0 16px', borderRadius: 8, background: GOLD, color: '#fff', border: 'none', fontWeight: 700, cursor: 'pointer', opacity: inativando ? 0.6 : 1 }}>
              {inativando ? 'Processando…' : alvoInativar.ativo ? 'Inativar' : 'Reativar'}
            </button>
          </div>
        )}
      >
        {alvoInativar && (
          <div style={{ fontSize: 13, color: ESP }}>
            {alvoInativar.ativo
              ? <>Inativar o veículo <b>{alvoInativar.placa}</b>? Ele sai das listagens ativas, mas o histórico de OS fica guardado e pode ser reativado depois.</>
              : <>Reativar o veículo <b>{alvoInativar.placa}</b>? Ele volta a aparecer nas listagens ativas.</>}
          </div>
        )}
      </Modal>
    </div>
  )
}
