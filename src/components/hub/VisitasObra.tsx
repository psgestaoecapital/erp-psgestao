'use client'
// Hub · tela 321 (Diário de Obra) · Visitas técnicas — card dentro do Diário (RDO).
// Registro das visitas de acompanhamento/inspeção da obra (quem foi, quando, objetivo, o que foi
// observado, próximos passos e fotos). É DISTINTA da visita comercial de oportunidade (funil).
// Backend já na main: fn_obra_visita_listar / fn_obra_visita_salvar / fn_obra_visita_excluir
// (RLS por empresa; empresa vem da obra; exclusão lógica). Fotos no bucket privado com URL assinada.
// Cronômetro da visita (iniciar/pausar/encerrar → duração) e localização SÓ com consentimento do
// titular (LGPD): a RPC calcula a duração no servidor e só grava geo com geo_consentimento=true.
import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { comPrazo, MSG_CARREGAMENTO_FALHOU } from '@/lib/comPrazo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

// Mesma rota do Diário (RDO): o card vive nessa tela e reaproveita a chamada de ajuda.
const ROTA = '/dashboard/projetos/obras/[id]/rdo'
const ESP = '#3D2314', GOLD = '#C8941A', LINE = '#E7DED3', MUT = 'rgba(61,35,20,0.55)', VERM = '#B91C1C'
const BUCKET = 'projetos-plantas'

const hoje = () => new Date().toISOString().slice(0, 10)
const dataBR = (d: string | null) => (d ? d.split('-').reverse().join('/') : '')

type Pausa = { inicio: string; fim?: string | null }
type Cron = { inicio_em: string | null; fim_em: string | null; pausas: Pausa[] }
type Geo = { consentimento: boolean; lat: number | null; lng: number | null; precisao: number | null }

type Visita = {
  id: string; data: string; responsavel: string; participantes: string | null; objetivo: string | null
  observacoes: string | null; proximos_passos: string | null; fotos: string[]
  inicio_em?: string | null; fim_em?: string | null; pausas?: Pausa[] | null; duracao_minutos?: number | null
  geo_lat?: number | null; geo_lng?: number | null; geo_consentimento_em?: string | null
}
const VAZIO = { data: '', responsavel: '', participantes: '', objetivo: '', observacoes: '', proximos_passos: '', fotos: [] as string[] }
const CRON_VAZIO: Cron = { inicio_em: null, fim_em: null, pausas: [] }
const GEO_VAZIO: Geo = { consentimento: false, lat: null, lng: null, precisao: null }

// Duração efetiva em minutos: (fim|agora − início) menos o tempo pausado. null se ainda não iniciou.
function calcMinutos(c: Cron, agora: number): number | null {
  if (!c.inicio_em) return null
  const ini = new Date(c.inicio_em).getTime()
  const fim = c.fim_em ? new Date(c.fim_em).getTime() : agora
  let ms = fim - ini
  for (const p of c.pausas) {
    const pIni = new Date(p.inicio).getTime()
    const pFim = p.fim ? new Date(p.fim).getTime() : (c.fim_em ? fim : agora)
    ms -= Math.max(0, pFim - pIni)
  }
  return Math.max(0, Math.round(ms / 60000))
}
function fmtDur(min: number | null): string {
  if (min == null) return '—'
  const h = Math.floor(min / 60), m = min % 60
  return h > 0 ? `${h}h ${m}min` : `${m}min`
}

export function VisitasObra({ obraId, companyId }: { obraId: string; companyId: string }) {
  const [visitas, setVisitas] = useState<Visita[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [editando, setEditando] = useState<string | null>(null) // id em edição, 'novo', ou null
  const [fr, setFr] = useState({ ...VAZIO })
  const [novasFotos, setNovasFotos] = useState<File[]>([])
  const [ocupado, setOcupado] = useState(false)
  const [excluindo, setExcluindo] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<string | null>(null) // id aguardando confirmação de exclusão
  // Cronômetro + localização (LGPD)
  const [cron, setCron] = useState<Cron>({ ...CRON_VAZIO })
  const [geo, setGeo] = useState<Geo>({ ...GEO_VAZIO })
  const [geoMsg, setGeoMsg] = useState<string | null>(null)
  const [geoPedindo, setGeoPedindo] = useState(false)
  const [agora, setAgora] = useState<number>(() => Date.now())

  const rodando = !!cron.inicio_em && !cron.fim_em
  const pausado = rodando && cron.pausas.length > 0 && !cron.pausas[cron.pausas.length - 1].fim
  // Relógio vivo: só enquanto a visita está em andamento e não pausada.
  const intervalo = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (rodando && !pausado) {
      setAgora(Date.now())
      intervalo.current = setInterval(() => setAgora(Date.now()), 1000)
      return () => { if (intervalo.current) clearInterval(intervalo.current) }
    }
    if (intervalo.current) clearInterval(intervalo.current)
  }, [rodando, pausado])

  const carregar = useCallback(async () => {
    setLoading(true); setErro(null)
    try {
      const { data, error } = await comPrazo(
        async () => await supabase.rpc('fn_obra_visita_listar', { p_obra_id: obraId }),
        { ms: 9000, tentativas: 1, label: 'obra-visita' })
      if (error) { setErro(erroAmigavel(error, 'Não foi possível carregar as visitas.')); setLoading(false); return }
      setVisitas(((data ?? []) as Visita[]))
      setLoading(false)
    } catch { setErro(MSG_CARREGAMENTO_FALHOU); setLoading(false) }
  }, [obraId])
  useEffect(() => { void carregar() }, [carregar]) // eslint-disable-line react-hooks/set-state-in-effect

  const resetExtras = () => { setCron({ ...CRON_VAZIO }); setGeo({ ...GEO_VAZIO }); setGeoMsg(null); setGeoPedindo(false) }
  const abrirNovo = () => { setErro(null); setNovasFotos([]); setFr({ ...VAZIO, data: hoje() }); resetExtras(); setEditando('novo') }
  const abrirEdicao = (v: Visita) => {
    setErro(null); setNovasFotos([])
    setFr({ data: v.data, responsavel: v.responsavel, participantes: v.participantes ?? '', objetivo: v.objetivo ?? '',
      observacoes: v.observacoes ?? '', proximos_passos: v.proximos_passos ?? '', fotos: v.fotos })
    setCron({ inicio_em: v.inicio_em ?? null, fim_em: v.fim_em ?? null, pausas: (v.pausas ?? []) as Pausa[] })
    setGeo(v.geo_consentimento_em
      ? { consentimento: true, lat: v.geo_lat ?? null, lng: v.geo_lng ?? null, precisao: null }
      : { ...GEO_VAZIO })
    setGeoMsg(v.geo_consentimento_em ? 'Localização registrada nesta visita.' : null); setGeoPedindo(false)
    setEditando(v.id)
  }
  const fechar = () => { setEditando(null); setFr({ ...VAZIO }); setNovasFotos([]); resetExtras() }

  // Cronômetro
  const iniciarCron = () => setCron({ inicio_em: new Date().toISOString(), fim_em: null, pausas: [] })
  const pausarCron = () => setCron((c: Cron) => ({ ...c, pausas: [...c.pausas, { inicio: new Date().toISOString() }] }))
  const retomarCron = () => setCron((c: Cron) => {
    const ps = [...c.pausas]; const u = ps[ps.length - 1]
    if (u && !u.fim) ps[ps.length - 1] = { ...u, fim: new Date().toISOString() }
    return { ...c, pausas: ps }
  })
  const encerrarCron = () => setCron((c: Cron) => {
    const agoraISO = new Date().toISOString()
    const ps = c.pausas.map((p: Pausa) => (p.fim ? p : { ...p, fim: agoraISO })) // fecha pausa aberta
    return { ...c, pausas: ps, fim_em: agoraISO }
  })
  const reabrirCron = () => setCron((c: Cron) => ({ ...c, fim_em: null }))

  // Localização — SÓ com consentimento do próprio titular (LGPD). Só pede ao clicar.
  const pedirLocalizacao = () => {
    setGeoMsg(null)
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMsg('Este aparelho não permite registrar a localização.'); return
    }
    setGeoPedindo(true)
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({ consentimento: true, lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)), precisao: pos.coords.accuracy ?? null })
        setGeoMsg('Localização registrada com o seu consentimento.'); setGeoPedindo(false)
      },
      () => { setGeoMsg('Não foi possível obter a localização (permissão negada ou indisponível).'); setGeoPedindo(false) },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    )
  }
  const limparLocalizacao = () => { setGeo({ ...GEO_VAZIO }); setGeoMsg(null) }

  const verFoto = async (path: string) => {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600)
    if (error || !data) { setErro('Não foi possível abrir a foto.'); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault(); setErro(null)
    if (!fr.responsavel.trim()) { setErro('Informe quem fez a visita (responsável).'); return }
    if (!fr.data) { setErro('Informe a data da visita.'); return }
    if (fr.data > hoje()) { setErro('A visita é de um dia que já aconteceu — a data não pode ser futura.'); return }
    if (!fr.objetivo.trim() && !fr.observacoes.trim()) { setErro('Conte o objetivo ou o que foi observado na visita.'); return }
    if (fr.fotos.length + novasFotos.length > 10) { setErro('No máximo 10 fotos por visita.'); return }
    setOcupado(true)
    const enviadas: string[] = []
    for (const file of novasFotos) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
      const path = `${companyId}/visita/${obraId}/${crypto.randomUUID()}.${ext}`
      const up = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || 'image/jpeg' })
      if (up.error) { setOcupado(false); setErro('Não foi possível enviar uma das fotos. Confira a conexão e tente de novo.'); return }
      enviadas.push(path)
    }
    const dados: Record<string, unknown> = {
      data: fr.data, responsavel: fr.responsavel, participantes: fr.participantes, objetivo: fr.objetivo,
      observacoes: fr.observacoes, proximos_passos: fr.proximos_passos, fotos: [...fr.fotos, ...enviadas],
      // Cronômetro: a duração é calculada no servidor a partir de início/fim/pausas.
      inicio_em: cron.inicio_em, fim_em: cron.fim_em, pausas: cron.pausas,
      // Localização só vai quando o titular consentiu (LGPD).
      geo_consentimento: geo.consentimento,
      geo_lat: geo.consentimento ? geo.lat : null,
      geo_lng: geo.consentimento ? geo.lng : null,
      geo_precisao_m: geo.consentimento ? geo.precisao : null,
    }
    if (editando && editando !== 'novo') dados.id = editando
    const { error } = await supabase.rpc('fn_obra_visita_salvar', { p_obra_id: obraId, p_dados: dados })
    setOcupado(false)
    if (error) { setErro(erroAmigavel(error, 'Não foi possível salvar a visita.')); return }
    fechar(); void carregar()
  }

  const excluir = async (id: string) => {
    if (excluindo) return
    setExcluindo(id); setErro(null); setConfirmar(null)
    const { data, error } = await supabase.rpc('fn_obra_visita_excluir', { p_id: id })
    setExcluindo(null)
    const j = data as { ok?: boolean; erro?: string } | null
    if (error || (j && j.ok === false)) { setErro(erroAmigavel(error, j?.erro ?? 'Não foi possível excluir a visita.')); return }
    void carregar()
  }

  const inp: React.CSSProperties = { padding: '10px 12px', border: `1px solid ${LINE}`, borderRadius: 10, background: '#fff', fontSize: 15, width: '100%', boxSizing: 'border-box', color: ESP }
  const lab: React.CSSProperties = { display: 'grid', gap: 6, fontSize: 13, color: MUT, fontWeight: 600 }
  const rot: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4 }
  const btn = (fundo: string, cor: string): React.CSSProperties => ({ padding: '9px 14px', minHeight: 40, background: fundo, color: cor, border: fundo === '#fff' ? `1px solid ${LINE}` : 0, borderRadius: 10, fontWeight: 600, fontSize: 14, cursor: 'pointer' })
  const card: React.CSSProperties = { border: `1px solid ${LINE}`, borderRadius: 12, background: '#fff', padding: 14 }

  const minutos = calcMinutos(cron, agora)

  return (
    <section data-testid="obra-visitas" style={{ marginTop: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 4 }}>
          Visitas técnicas <AjudaCampo chave="projetos.obra_visita.historico" rota={ROTA} /> <span style={{ color: MUT, fontWeight: 400 }}>({visitas.length})</span>
        </h2>
        <span style={rot}>
          <button type="button" onClick={() => (editando === 'novo' ? fechar() : abrirNovo())} style={btn(ESP, '#fff')} data-testid="obra-visita-novo">
            {editando === 'novo' ? 'Fechar' : '+ Nova visita'}
          </button>
          <AjudaCampo chave="projetos.obra_visita.novo" rota={ROTA} />
        </span>
      </div>

      {erro && <div style={{ ...card, borderColor: VERM, color: VERM, marginBottom: 12 }} role="alert">{erro}</div>}

      {(editando === 'novo' || editando) && (
        <form onSubmit={salvar} data-testid="obra-visita-form" style={{ ...card, display: 'grid', gap: 10, gridTemplateColumns: '1fr 1fr', marginBottom: 16 }}>
          <label style={lab}>
            <span style={rot}>Dia da visita <AjudaCampo chave="projetos.obra_visita.data" rota={ROTA} /></span>
            <input type="date" value={fr.data} max={hoje()} onChange={(e) => setFr({ ...fr, data: e.target.value })} style={inp} data-testid="obra-visita-data" />
          </label>
          <label style={lab}>
            <span style={rot}>Quem fez a visita <AjudaCampo chave="projetos.obra_visita.responsavel" rota={ROTA} /></span>
            <input value={fr.responsavel} onChange={(e) => setFr({ ...fr, responsavel: e.target.value })} placeholder="Ex.: engenheiro responsável" style={inp} data-testid="obra-visita-responsavel" />
          </label>

          {/* Cronômetro da visita + localização (LGPD) */}
          <div style={{ ...card, gridColumn: '1 / -1', borderColor: GOLD, display: 'grid', gap: 10 }} data-testid="obra-visita-cronometro">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ ...rot, fontSize: 13, color: MUT, fontWeight: 600 }}>
                Cronômetro da visita <AjudaCampo chave="projetos.obra_visita.cronometro" rota={ROTA} />
              </span>
              <span style={rot}>
                <strong style={{ fontSize: 20, color: rodando && !pausado ? GOLD : ESP, fontVariantNumeric: 'tabular-nums' }} data-testid="obra-visita-cron-tempo">
                  {fmtDur(minutos)}{pausado ? ' (pausado)' : cron.fim_em ? ' (encerrada)' : rodando ? ' (em andamento)' : ''}
                </strong>
                <AjudaCampo chave="projetos.obra_visita.duracao" rota={ROTA} />
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!cron.inicio_em && (
                <button type="button" onClick={iniciarCron} style={btn(ESP, '#fff')} data-testid="obra-visita-cron-iniciar">Iniciar visita</button>
              )}
              {rodando && !pausado && (
                <button type="button" onClick={pausarCron} style={btn('#fff', ESP)} data-testid="obra-visita-cron-pausar">Pausar</button>
              )}
              {rodando && pausado && (
                <button type="button" onClick={retomarCron} style={btn(GOLD, '#fff')} data-testid="obra-visita-cron-retomar">Retomar</button>
              )}
              {rodando && (
                <button type="button" onClick={encerrarCron} style={btn('#fff', VERM)} data-testid="obra-visita-cron-encerrar">Encerrar visita</button>
              )}
              {cron.fim_em && (
                <button type="button" onClick={reabrirCron} style={btn('#fff', ESP)} data-testid="obra-visita-cron-reabrir">Reabrir</button>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ ...rot, fontSize: 13, color: MUT, fontWeight: 600 }}>
                Localização <AjudaCampo chave="projetos.obra_visita.localizacao" rota={ROTA} />
              </span>
              {geo.consentimento && geo.lat != null && geo.lng != null
                ? <>
                    <span style={{ fontSize: 13, color: ESP, fontVariantNumeric: 'tabular-nums' }} data-testid="obra-visita-geo-valor">{geo.lat}, {geo.lng}</span>
                    <button type="button" onClick={limparLocalizacao} style={{ ...btn('#fff', ESP), fontSize: 12 }}>Remover</button>
                  </>
                : <button type="button" onClick={pedirLocalizacao} disabled={geoPedindo} style={{ ...btn('#fff', ESP), fontSize: 13 }} data-testid="obra-visita-geo">
                    {geoPedindo ? 'Pedindo permissão…' : 'Registrar a minha localização'}
                  </button>}
            </div>
            {geoMsg && <p style={{ margin: 0, fontSize: 12, color: MUT }} data-testid="obra-visita-geo-msg">{geoMsg}</p>}
            <p style={{ margin: 0, fontSize: 12, color: MUT }}>A localização só é registrada quando você mesmo autoriza, no aparelho (LGPD).</p>
          </div>

          <label style={{ ...lab, gridColumn: '1 / -1' }}>
            <span style={rot}>Quem mais participou <AjudaCampo chave="projetos.obra_visita.participantes" rota={ROTA} /></span>
            <input value={fr.participantes} onChange={(e) => setFr({ ...fr, participantes: e.target.value })} placeholder="Ex.: cliente e mestre de obras" style={inp} data-testid="obra-visita-participantes" />
          </label>
          <label style={{ ...lab, gridColumn: '1 / -1' }}>
            <span style={rot}>Objetivo da visita <AjudaCampo chave="projetos.obra_visita.objetivo" rota={ROTA} /></span>
            <input value={fr.objetivo} onChange={(e) => setFr({ ...fr, objetivo: e.target.value })} placeholder="Ex.: inspeção do forro das salas 201 e 202" style={inp} data-testid="obra-visita-objetivo" />
          </label>
          <label style={{ ...lab, gridColumn: '1 / -1' }}>
            <span style={rot}>O que foi observado <AjudaCampo chave="projetos.obra_visita.observacoes" rota={ROTA} /></span>
            <textarea value={fr.observacoes} onChange={(e) => setFr({ ...fr, observacoes: e.target.value })} rows={2} placeholder="Ex.: forro concluído nas salas 201 e 202; falta acabamento na 203" style={{ ...inp, resize: 'vertical' }} data-testid="obra-visita-observacoes" />
          </label>
          <label style={{ ...lab, gridColumn: '1 / -1' }}>
            <span style={rot}>Próximos passos <AjudaCampo chave="projetos.obra_visita.proximos_passos" rota={ROTA} /></span>
            <textarea value={fr.proximos_passos} onChange={(e) => setFr({ ...fr, proximos_passos: e.target.value })} rows={2} placeholder="Ex.: agendar vistoria final para 08/12" style={{ ...inp, resize: 'vertical' }} data-testid="obra-visita-proximos" />
          </label>
          <label style={{ ...lab, gridColumn: '1 / -1' }}>
            <span style={rot}>Fotos ({fr.fotos.length + novasFotos.length}/10) <AjudaCampo chave="projetos.obra_visita.fotos" rota={ROTA} /></span>
            <input type="file" accept="image/*" capture="environment" multiple onChange={(e) => setNovasFotos(Array.from(e.target.files ?? []))} style={{ ...inp, padding: 8 }} data-testid="obra-visita-fotos" />
          </label>
          {fr.fotos.length > 0 && (
            <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {fr.fotos.map((p) => <button key={p} type="button" onClick={() => verFoto(p)} style={{ ...btn('#fff', ESP), fontSize: 12 }}>Ver foto</button>)}
            </div>
          )}
          <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center' }}>
            <button type="submit" disabled={ocupado} style={btn(ESP, '#fff')} data-testid="obra-visita-salvar">{ocupado ? 'Salvando…' : editando === 'novo' ? 'Salvar visita' : 'Atualizar visita'}</button>
            <AjudaCampo chave="projetos.obra_visita.salvar" rota={ROTA} />
            <button type="button" onClick={fechar} style={btn('#fff', ESP)}>Cancelar</button>
          </div>
        </form>
      )}

      {loading
        ? <p style={{ color: MUT, fontSize: 14 }}>Carregando…</p>
        : visitas.length === 0
          ? <p style={{ color: MUT, fontSize: 14 }}>Nenhuma visita técnica registrada ainda. Use <strong>+ Nova visita</strong> para registrar a primeira.</p>
          : <div style={{ display: 'grid', gap: 10 }}>
              {visitas.map((v) => (
                <div key={v.id} style={card} data-testid="obra-visita-item">
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
                    <strong style={{ fontSize: 15 }}>{dataBR(v.data)}</strong>
                    <span style={{ fontSize: 12, color: MUT }}>{v.responsavel}</span>
                  </div>
                  {v.duracao_minutos != null && <p style={{ margin: '4px 0', fontSize: 13, color: MUT }}>Duração: {fmtDur(v.duracao_minutos)}</p>}
                  {v.participantes && <p style={{ margin: '4px 0', fontSize: 13, color: MUT }}>Com: {v.participantes}</p>}
                  {v.objetivo && <p style={{ margin: '4px 0', fontSize: 14 }}><span style={{ color: MUT }}>Objetivo: </span>{v.objetivo}</p>}
                  {v.observacoes && <p style={{ margin: '4px 0', fontSize: 14 }}><span style={{ color: MUT }}>Observado: </span>{v.observacoes}</p>}
                  {v.proximos_passos && <p style={{ margin: '4px 0', fontSize: 14 }}><span style={{ color: MUT }}>Próximos passos: </span>{v.proximos_passos}</p>}
                  {v.fotos.length > 0 && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '6px 0' }}>
                      {v.fotos.map((p) => <button key={p} type="button" onClick={() => verFoto(p)} style={{ ...btn('#fff', ESP), fontSize: 12 }}>Ver foto</button>)}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    <span style={rot}><button type="button" onClick={() => abrirEdicao(v)} style={btn('#fff', ESP)} data-testid="obra-visita-editar">Editar</button></span>
                    {confirmar === v.id
                      ? <>
                          <span style={{ fontSize: 13, color: VERM }}>Excluir esta visita?</span>
                          <button type="button" onClick={() => excluir(v.id)} disabled={excluindo === v.id} style={btn(VERM, '#fff')} data-testid="obra-visita-excluir-confirmar">{excluindo === v.id ? 'Excluindo…' : 'Confirmar'}</button>
                          <button type="button" onClick={() => setConfirmar(null)} style={btn('#fff', ESP)}>Cancelar</button>
                        </>
                      : <span style={rot}>
                          <button type="button" onClick={() => setConfirmar(v.id)} style={btn('#fff', VERM)} data-testid="obra-visita-excluir">Excluir</button>
                          <AjudaCampo chave="projetos.obra_visita.excluir" rota={ROTA} />
                        </span>}
                  </div>
                </div>
              ))}
            </div>}
    </section>
  )
}
