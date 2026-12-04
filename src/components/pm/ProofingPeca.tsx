'use client'
// P&M · tela 11 (Aprovação do cliente) · PROOFING (front) — req 7d2ff506 / ce752535 [doc V32 · PM-N · I3]
// "Proofing: anotação no PONTO da arte, comparação v1 × v2 lado a lado e TRAVA após aprovar."
//
// Esta é a 1ª fatia de TELA do proofing (a fatia de banco é a #7293): foca a ARTE (imagem).
//   • clicar na peça fixa um PONTO (fração x,y, independente do tamanho da tela) e abre a anotação daquele ponto;
//   • v1 × v2 LADO A LADO: compara duas versões, cada uma com seus pontos;
//   • TRAVA APÓS APROVAR: job aprovado pelo cliente vira só leitura (o banco também recusa pela RPC).
// Vídeo: o player aparece para ver a peça; a anotação no QUADRO do vídeo chega na próxima fatia.
// Lê/grava só pelas RPCs SECURITY DEFINER da #7293 (validam empresa + job): fn_agency_peca_anotacao_listar / _add /
// _resolver. Peças (versões) vêm de agency_job_peca_final (RLS por company_id). RD-106 (tokens --ps-*, ícones lucide,
// modal role=dialog, sem window.*), RD-95 ("?").
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type RefObject } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import AjudaCampo from '@/components/ajuda/AjudaCampo'
import { X, MapPin, Columns2, Square, Check, Undo2, MessageSquarePlus, Lock, Clapperboard, Cloud } from 'lucide-react'

// Tempo do vídeo em m:ss (quadro anotado). Ex.: 72.4 → "1:12".
const fmtTempo = (s: number | null | undefined) => {
  const t = Math.max(0, Math.floor(s ?? 0))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

const ROTA = '/dashboard/pm/aprovacao'
const TEXTO = 'var(--ps-texto)'
const TEXTM = 'var(--ps-texto-suave)'
const BORDA = 'var(--ps-borda)'
const SUPERF = 'var(--ps-superficie)'
const FUNDO = 'var(--ps-fundo)'
const DESTAQUE = 'var(--ps-destaque)'
const VERDE = 'var(--ps-verde)'

type Peca = { id: string; versao: number; arquivo_nome: string | null; link_nuvem: string | null }
type Anota = {
  id: string; rodada: number; tipo: 'arte' | 'video'; pos_x: number | null; pos_y: number | null
  tempo_segundos: number | null; texto: string; autor_tipo: string; autor_nome: string; resolvida: boolean; criado_em: string
}

const ehVideo = (nome: string | null) => /\.(mp4|mov|webm|m4v|avi)$/i.test(nome ?? '')

export default function ProofingPeca({
  jobId, jobTitulo, aprovadoCliente, onClose, onToast,
}: { jobId: string; jobTitulo: string; aprovadoCliente: boolean; onClose: () => void; onToast: (m: string) => void }) {
  const [pecas, setPecas] = useState<Peca[]>([])
  const [anotacoes, setAnotacoes] = useState<Anota[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [comparar, setComparar] = useState(false)
  const [verSel, setVerSel] = useState<number | null>(null)
  const [verA, setVerA] = useState<number | null>(null)
  const [verB, setVerB] = useState<number | null>(null)
  // ponto pendente (fração 0..1) marcado por clique na arte, aguardando o texto da anotação
  const [ponto, setPonto] = useState<{ x: number; y: number } | null>(null)
  // quadro pendente (tempo em segundos) marcado no player de vídeo, aguardando o texto da anotação
  const [quadro, setQuadro] = useState<number | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [texto, setTexto] = useState('')

  const travado = aprovadoCliente

  const carregar = useCallback(async () => {
    setLoading(true)
    const p = await supabase.from('agency_job_peca_final')
      .select('id, versao, arquivo_nome, link_nuvem').eq('job_id', jobId).order('versao')
    const pecasData = (p.data ?? []) as Peca[]
    const r = await supabase.rpc('fn_agency_peca_anotacao_listar', { p_job_id: jobId })
    const lista = (r.data && (r.data as { ok?: boolean; anotacoes?: Anota[] }).ok ? (r.data as { anotacoes?: Anota[] }).anotacoes ?? [] : []) as Anota[]
    setPecas(pecasData)
    setAnotacoes(lista)
    // seleção padrão: versão mais alta no modo único; v1 × última no comparar
    const versoes = pecasData.map((x) => x.versao)
    const ultima = versoes.length ? Math.max(...versoes) : null
    const primeira = versoes.length ? Math.min(...versoes) : null
    setVerSel((v) => (v != null && versoes.includes(v) ? v : ultima))
    setVerA((v) => (v != null && versoes.includes(v) ? v : primeira))
    setVerB((v) => (v != null && versoes.includes(v) ? v : ultima))
    setLoading(false)
  }, [jobId])

  useEffect(() => { void carregar() }, [carregar])

  const pecaDe = (versao: number | null) => pecas.find((x) => x.versao === versao) ?? null
  const pinsDe = (versao: number | null) => anotacoes.filter((a) => a.rodada === versao && a.tipo === 'arte')
  // Anotações do VÍDEO da versão, em ordem de tempo (cada uma presa a um quadro).
  const notasVideoDe = (versao: number | null) => anotacoes
    .filter((a) => a.rodada === versao && a.tipo === 'video')
    .sort((x, y) => (x.tempo_segundos ?? 0) - (y.tempo_segundos ?? 0))
  const selEhVideo = ehVideo(pecaDe(verSel)?.arquivo_nome ?? null)

  // marca o quadro atual do player (tempo em segundos) para anotar
  const marcarQuadro = () => {
    if (travado) return
    const v = videoRef.current
    if (!v) return
    v.pause()
    setQuadro(Math.max(0, v.currentTime || 0))
  }
  // leva o player ao tempo de uma anotação (clicar na nota = pular para o quadro)
  const irParaQuadro = (seg: number | null) => {
    const v = videoRef.current
    if (!v || seg == null) return
    v.currentTime = Math.max(0, seg)
    void v.play().catch(() => { /* autoplay pode ser bloqueado; o seek já vale */ })
  }

  const marcarPonto = (e: MouseEvent<HTMLDivElement>) => {
    if (travado) return
    const r = e.currentTarget.getBoundingClientRect()
    if (!r.width || !r.height) return
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    setPonto({ x, y })
  }

  const salvar = async () => {
    if (travado || verSel == null) return
    // Valida antes de salvar e diz o motivo (CEO 01/12): o que falta é marcar o ponto (arte) ou o quadro (vídeo).
    if (selEhVideo) {
      if (quadro == null) { onToast('Marque o quadro do vídeo ("Anotar neste quadro") antes de salvar.'); return }
    } else if (!ponto) { onToast('Clique sobre a peça para marcar o ponto antes de salvar.'); return }
    if (!texto.trim()) { onToast(selEhVideo ? 'Escreva a anotação antes de fixar o quadro.' : 'Escreva a anotação antes de fixar o ponto.'); return }
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('fn_agency_peca_anotacao_add', {
        p_job_id: jobId, p_rodada: verSel,
        p_tipo: selEhVideo ? 'video' : 'arte',
        p_pos_x: selEhVideo ? null : ponto!.x,
        p_pos_y: selEhVideo ? null : ponto!.y,
        p_tempo_segundos: selEhVideo ? quadro : null,
        p_texto: texto.trim(),
      })
      const res = data as { ok?: boolean; erro?: string } | null
      if (error) { onToast(erroAmigavel(error)); return }
      if (!res?.ok) { onToast(res?.erro ?? 'Não foi possível salvar a anotação.'); return }
      setPonto(null); setQuadro(null); setTexto('')
      onToast(selEhVideo ? 'Anotação fixada no quadro.' : 'Anotação fixada no ponto.')
      await carregar()
    } finally { setBusy(false) }
  }

  const alternarResolvida = async (a: Anota) => {
    if (travado) return
    setBusy(true)
    try {
      const { data, error } = await supabase.rpc('fn_agency_peca_anotacao_resolver', { p_id: a.id, p_resolvida: !a.resolvida })
      const res = data as { ok?: boolean; erro?: string } | null
      if (error) { onToast(erroAmigavel(error)); return }
      if (!res?.ok) { onToast(res?.erro ?? 'Não foi possível atualizar a anotação.'); return }
      await carregar()
    } finally { setBusy(false) }
  }

  const versoes = useMemo(() => pecas.map((x) => x.versao), [pecas])

  return (
    <div role="dialog" aria-modal="true" aria-label={`Proofing · ${jobTitulo}`} style={overlay} onClick={onClose}>
      <div style={painel} onClick={(e) => e.stopPropagation()}>
        {/* cabeçalho */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ps-space-3)', marginBottom: 'var(--ps-space-3)', flexWrap: 'wrap' }}>
          <h3 style={{ fontSize: 'var(--ps-fs-lg)', fontWeight: 700, margin: 0, color: TEXTO, flex: 1, minWidth: 160 }}>
            Revisar peça · {jobTitulo}
          </h3>
          {pecas.length > 1 && (
            <button onClick={() => { setComparar((c) => !c); setPonto(null) }} style={comparar ? btnAtivo : btnNeutro} data-testid="proofing-comparar">
              {comparar ? <Square size={15} strokeWidth={2} aria-hidden /> : <Columns2 size={15} strokeWidth={2} aria-hidden />}
              {comparar ? 'Ver uma versão' : 'Comparar v1 × v2'}
            </button>
          )}
          <button onClick={onClose} style={btnNeutro} aria-label="Fechar" data-testid="proofing-fechar"><X size={15} strokeWidth={2} aria-hidden /> Fechar</button>
        </div>

        {travado && (
          <div style={faixaTrava} data-testid="proofing-travado">
            <Lock size={15} strokeWidth={2} aria-hidden /> Este job já foi aprovado pelo cliente — o proofing está travado (só leitura).
          </div>
        )}

        {loading ? (
          <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>Carregando…</div>
        ) : pecas.length === 0 ? (
          <div style={{ padding: 'var(--ps-space-6)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }}>
            Este job ainda não tem peça anexada para revisar. Anexe a arte (ou o vídeo) na produção do job e volte aqui.
          </div>
        ) : comparar ? (
          /* ── v1 × v2 lado a lado (leitura) ─────────────────────────────────────── */
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--ps-space-3)' }} data-testid="proofing-lado-a-lado">
            {[{ ver: verA, set: setVerA, lado: 'a' }, { ver: verB, set: setVerB, lado: 'b' }].map(({ ver, set, lado }) => (
              <div key={lado} style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <select value={ver ?? ''} onChange={(e) => set(Number(e.target.value))} style={selVer} data-testid={`proofing-versao-${lado}`}>
                    {versoes.map((v) => <option key={v} value={v}>Versão v{v}</option>)}
                  </select>
                  <AjudaCampo chave="pm.proofing.rodada" rota={ROTA} testid={`proofing-ajuda-rodada-${lado}`} />
                  <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginLeft: 'auto' }}>{pinsDe(ver).length} ponto(s)</span>
                </div>
                <Palco peca={pecaDe(ver)} pins={pinsDe(ver)} />
              </div>
            ))}
          </div>
        ) : (
          /* ── versão única: marcar ponto + anotar ───────────────────────────────── */
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.6fr) minmax(220px, 1fr)', gap: 'var(--ps-space-3)' }}>
            <div style={{ display: 'grid', gap: 'var(--ps-space-2)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <select value={verSel ?? ''} onChange={(e) => { setVerSel(Number(e.target.value)); setPonto(null); setQuadro(null) }} style={selVer} data-testid="proofing-versao">
                  {versoes.map((v) => <option key={v} value={v}>Versão v{v}</option>)}
                </select>
                <AjudaCampo chave="pm.proofing.rodada" rota={ROTA} />
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 'var(--ps-fs-xs)', color: TEXTM }} data-ajuda="pm.proofing.ponto">
                  {selEhVideo ? <Clapperboard size={13} strokeWidth={2} aria-hidden /> : <MapPin size={13} strokeWidth={2} aria-hidden />}
                  {travado ? 'Revisão travada' : selEhVideo ? 'Pause no quadro e clique em "Anotar neste quadro"' : 'Clique na peça para marcar um ponto'}
                  <AjudaCampo chave="pm.proofing.ponto" rota={ROTA} />
                </span>
              </div>
              <Palco peca={pecaDe(verSel)} pins={pinsDe(verSel)} ponto={ponto} onMarcar={marcarPonto} marcavel={!travado}
                videoRef={videoRef} quadro={quadro} onMarcarQuadro={marcarQuadro} />
              {/* Camera-to-cloud (req 6f894391 · tela 11): o feedback no QUADRO exato do vídeo já funciona acima. A
                  INGESTÃO automática da câmera para a nuvem usa a conta de armazenamento/câmera do PRÓPRIO cliente
                  (RD-42 · sem custo fixo da PS). Enquanto não conectada, o estado é honesto (anexe o vídeo pela produção)
                  e o botão leva à tela de Integrações — nunca um botão que não funciona. Fora de escopo nesta versão. */}
              {selEhVideo && (
                <div style={notaNuvem} data-testid="proofing-camera-nuvem">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: TEXTO, fontSize: 'var(--ps-fs-sm)' }}>
                    <Cloud size={15} strokeWidth={2} aria-hidden /> Ingestão da câmera para a nuvem (camera-to-cloud)
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 'var(--ps-fs-xs)', color: TEXTM, lineHeight: 1.5 }}>
                    O feedback no quadro exato do vídeo já está disponível acima. A ingestão automática da câmera direto para
                    a nuvem usa a conta de armazenamento do próprio cliente (sem custo fixo da PS). Enquanto a conta não
                    estiver conectada, anexe o vídeo pela produção do job e revise aqui.
                  </p>
                  <a href="/dashboard/pm/integracoes" style={{ ...btnNeutro, marginTop: 'var(--ps-space-2)', textDecoration: 'none' }} data-testid="proofing-camera-nuvem-conectar">
                    <Cloud size={15} strokeWidth={2} aria-hidden /> Conectar a conta de nuvem do cliente
                  </a>
                </div>
              )}
            </div>

            {/* coluna da direita: nova anotação + lista de pontos */}
            <div style={{ display: 'grid', gap: 'var(--ps-space-3)', alignContent: 'start' }}>
              {!travado && (
                <div style={{ display: 'grid', gap: 6 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 700 }}>
                    {selEhVideo ? 'Anotação no quadro' : 'Anotação no ponto'}
                    {selEhVideo && quadro != null && <span style={chipQuadro} data-testid="proofing-quadro-sel">{fmtTempo(quadro)}</span>}
                    <AjudaCampo chave="pm.proofing.anotacao_texto" rota={ROTA} />
                  </label>
                  <div>
                    <textarea
                      value={texto} onChange={(e) => setTexto(e.target.value)} rows={3}
                      placeholder={selEhVideo
                        ? (quadro != null ? `O que mudar no quadro em ${fmtTempo(quadro)}?` : 'Pause no quadro, clique em "Anotar neste quadro" e descreva o ajuste.')
                        : (ponto ? 'O que mudar exatamente nesse ponto?' : 'Clique na peça para marcar o ponto e descreva o ajuste.')}
                      style={area} data-testid="proofing-texto"
                    />
                    <AjudaCampo chave="pm.proofing.anotacao_texto" rota={ROTA} testid="proofing-ajuda-texto" />
                  </div>
                  <button disabled={busy || (selEhVideo ? quadro == null : !ponto) || !texto.trim()} onClick={() => void salvar()} style={btnSalvar} data-testid="proofing-salvar">
                    <MessageSquarePlus size={15} strokeWidth={2} aria-hidden /> {selEhVideo ? 'Fixar anotação no quadro' : 'Fixar anotação'}
                  </button>
                </div>
              )}

              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--ps-fs-sm)', color: TEXTO, fontWeight: 700 }}>
                  {selEhVideo ? 'Quadros anotados' : 'Pontos'} da versão v{verSel ?? '—'}
                  <AjudaCampo chave="pm.proofing.resolvida" rota={ROTA} />
                </div>
                {(selEhVideo ? notasVideoDe(verSel) : pinsDe(verSel)).length === 0 ? (
                  <div style={{ fontSize: 'var(--ps-fs-sm)', color: TEXTM }}>Sem anotações nesta versão ainda.</div>
                ) : (
                  <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6 }} data-testid="proofing-lista">
                    {(selEhVideo ? notasVideoDe(verSel) : pinsDe(verSel)).map((a, i) => (
                      <li key={a.id} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px' }}>
                        {selEhVideo
                          ? <button onClick={() => irParaQuadro(a.tempo_segundos)} style={chipQuadroBtn} title="Ir para este quadro" data-testid={`proofing-ir-quadro-${a.id}`}>{fmtTempo(a.tempo_segundos)}</button>
                          : <span style={pino}>{i + 1}</span>}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 'var(--ps-fs-sm)', color: a.resolvida ? TEXTM : TEXTO, textDecoration: a.resolvida ? 'line-through' : 'none' }}>{a.texto}</div>
                          <div style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM, marginTop: 2 }}>
                            {a.autor_tipo === 'cliente' ? `cliente${a.autor_nome ? ` · ${a.autor_nome}` : ''}` : 'equipe'}
                          </div>
                        </div>
                        <button
                          disabled={busy || travado} onClick={() => void alternarResolvida(a)}
                          style={a.resolvida ? btnMiniAtivo : btnMini} title={a.resolvida ? 'Reabrir' : 'Marcar como resolvida'}
                          data-testid={`proofing-resolver-${a.id}`}
                        >
                          {a.resolvida ? <Undo2 size={13} strokeWidth={2} aria-hidden /> : <Check size={13} strokeWidth={2} aria-hidden />}
                          {a.resolvida ? 'Reabrir' : 'Resolvida'}
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

// Palco: a peça (imagem clicável ou player de vídeo) com os pontos sobrepostos.
function Palco({ peca, pins, ponto, onMarcar, marcavel, videoRef, quadro, onMarcarQuadro }: {
  peca: Peca | null; pins: Anota[]; ponto?: { x: number; y: number } | null
  onMarcar?: (e: MouseEvent<HTMLDivElement>) => void; marcavel?: boolean
  videoRef?: RefObject<HTMLVideoElement | null>; quadro?: number | null; onMarcarQuadro?: () => void
}) {
  const [erroImg, setErroImg] = useState(false)
  if (!peca) return <div style={palcoVazio}>Versão sem arquivo anexado.</div>
  const video = ehVideo(peca.arquivo_nome)
  if (video) {
    return (
      <div style={{ display: 'grid', gap: 6 }}>
        <video ref={videoRef} src={peca.link_nuvem ?? undefined} controls preload="metadata" data-testid="proofing-video" style={{ width: '100%', borderRadius: 'var(--ps-raio-campo)', background: 'var(--ps-estrutura)' }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button disabled={!marcavel} onClick={() => onMarcarQuadro?.()} style={marcavel ? btnAtivo : btnNeutro} data-testid="proofing-marcar-quadro">
            <Clapperboard size={15} strokeWidth={2} aria-hidden /> Anotar neste quadro
          </button>
          {quadro != null && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Quadro marcado em {fmtTempo(quadro)} — descreva o ajuste ao lado.</span>}
          {marcavel && quadro == null && <span style={{ fontSize: 'var(--ps-fs-xs)', color: TEXTM }}>Pause no quadro a corrigir e clique em “Anotar neste quadro”.</span>}
        </div>
      </div>
    )
  }
  return (
    <div
      onClick={marcavel ? onMarcar : undefined}
      style={{ ...palco, cursor: marcavel ? 'crosshair' : 'default' }}
      data-testid="proofing-palco"
    >
      {peca.link_nuvem && !erroImg
        ? <img src={peca.link_nuvem} alt={peca.arquivo_nome ?? 'peça'} onError={() => setErroImg(true)} style={{ display: 'block', width: '100%', borderRadius: 'var(--ps-raio-campo)' }} />
        : <div style={palcoPlaceholder}>{peca.arquivo_nome ?? 'peça'}</div>}
      {pins.map((a, i) => (
        a.pos_x != null && a.pos_y != null ? (
          <span key={a.id} style={{ ...pinoNaArte, left: `${a.pos_x * 100}%`, top: `${a.pos_y * 100}%`, opacity: a.resolvida ? 0.45 : 1 }} title={a.texto}>{i + 1}</span>
        ) : null
      ))}
      {ponto && <span style={{ ...pinoPendente, left: `${ponto.x * 100}%`, top: `${ponto.y * 100}%` }} aria-hidden />}
    </div>
  )
}

const overlay: CSSProperties = { position: 'fixed', inset: 0, background: 'color-mix(in srgb, var(--ps-estrutura) 45%, transparent)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--ps-space-4)', zIndex: 75 }
const painel: CSSProperties = { background: SUPERF, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-5)', width: '100%', maxWidth: 980, maxHeight: '90vh', overflowY: 'auto', boxShadow: 'var(--ps-sombra)' }
const palco: CSSProperties = { position: 'relative', background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', overflow: 'hidden', minHeight: 220 }
const palcoVazio: CSSProperties = { background: FUNDO, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: 'var(--ps-space-5)', textAlign: 'center', color: TEXTM, fontSize: 'var(--ps-fs-sm)' }
const palcoPlaceholder: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 220, color: TEXTM, fontSize: 'var(--ps-fs-sm)', padding: 'var(--ps-space-4)', textAlign: 'center' }
const botaoBase: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, background: SUPERF, borderRadius: 'var(--ps-raio-botao)', padding: '8px 14px', fontSize: 'var(--ps-fs-sm)', cursor: 'pointer', fontWeight: 700, minHeight: 42 }
const btnNeutro: CSSProperties = { ...botaoBase, border: `1px solid ${BORDA}`, color: TEXTO, fontWeight: 600 }
const btnAtivo: CSSProperties = { ...botaoBase, border: `1px solid ${DESTAQUE}`, color: DESTAQUE }
const btnSalvar: CSSProperties = { ...botaoBase, border: `1px solid ${DESTAQUE}`, color: DESTAQUE, justifyContent: 'center' }
const btnMini: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, background: SUPERF, border: `1px solid ${BORDA}`, color: TEXTM, borderRadius: 'var(--ps-raio-botao)', padding: '4px 8px', fontSize: 'var(--ps-fs-xs)', cursor: 'pointer', fontWeight: 600, minHeight: 30 }
const btnMiniAtivo: CSSProperties = { ...btnMini, border: `1px solid ${VERDE}`, color: VERDE }
const selVer: CSSProperties = { border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '6px 10px', fontSize: 'var(--ps-fs-sm)', color: TEXTO, background: SUPERF, minHeight: 38 }
const area: CSSProperties = { width: '100%', border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 10px', fontSize: 'var(--ps-fs-sm)', color: TEXTO, background: SUPERF, fontFamily: 'inherit', resize: 'vertical' }
const faixaTrava: CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, background: FUNDO, border: `1px solid ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: '8px 12px', fontSize: 'var(--ps-fs-sm)', color: TEXTO, marginBottom: 'var(--ps-space-3)' }
const notaNuvem: CSSProperties = { background: FUNDO, border: `1px dashed ${BORDA}`, borderRadius: 'var(--ps-raio-campo)', padding: 'var(--ps-space-3)' }
const pino: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, flexShrink: 0, borderRadius: 999, background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }
const pinoNaArte: CSSProperties = { position: 'absolute', transform: 'translate(-50%, -50%)', width: 24, height: 24, borderRadius: 999, background: DESTAQUE, color: 'var(--ps-contraste, var(--ps-fundo))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, border: '2px solid var(--ps-superficie)', boxShadow: 'var(--ps-sombra)' }
const pinoPendente: CSSProperties = { position: 'absolute', transform: 'translate(-50%, -50%)', width: 24, height: 24, borderRadius: 999, background: 'transparent', border: `2px dashed ${DESTAQUE}` }
const chipQuadro: CSSProperties = { display: 'inline-flex', alignItems: 'center', background: 'color-mix(in srgb, var(--ps-destaque) 14%, var(--ps-superficie))', color: DESTAQUE, borderRadius: 999, padding: '2px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700 }
const chipQuadroBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 46, flexShrink: 0, background: SUPERF, border: `1px solid ${DESTAQUE}`, color: DESTAQUE, borderRadius: 999, padding: '3px 8px', fontSize: 'var(--ps-fs-xs)', fontWeight: 700, cursor: 'pointer', minHeight: 24 }
