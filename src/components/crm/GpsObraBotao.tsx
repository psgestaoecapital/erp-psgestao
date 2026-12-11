'use client'
// GPS da obra (CEO 11/12/2026, Tryo): grava a posição da obra pelo celular já na NOVA OPORTUNIDADE (e na edição).
// Componente controlado: quem usa guarda o valor e decide quando gravar no banco. Mensagens em linguagem do usuário;
// o navegador pede a permissão de localização. Sem emoji-ícone, só tokens/var de cor (RD-106).
import { useState } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type PosicaoGps = { lat: number; lng: number; prec: number | null }

type Props = {
  valor: PosicaoGps | null
  aoMudar: (v: PosicaoGps | null) => void
  ajudaChave: string
  rota?: string
}

export default function GpsObraBotao({ valor, aoMudar, ajudaChave, rota }: Props) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const gravar = () => {
    setErr(null); setMsg(null)
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErr('Este aparelho ou navegador não informa a localização. Use o celular com o GPS ligado.')
      return
    }
    setBusy(true); setMsg('Buscando o sinal do GPS…')
    navigator.geolocation.getCurrentPosition((p) => {
      const prec = Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null
      aoMudar({ lat: Number(p.coords.latitude.toFixed(6)), lng: Number(p.coords.longitude.toFixed(6)), prec })
      setBusy(false)
      setMsg(prec != null && prec > 100
        ? `Localização capturada, mas com precisão baixa (${prec} m). Se puder, vá para um lugar aberto e capture de novo.`
        : 'Localização da obra capturada. Ela é gravada ao salvar.')
    }, (e) => {
      setBusy(false); setMsg(null)
      setErr(e.code === 1
        ? 'A permissão de localização foi negada. Libere a localização para este site nas configurações do navegador e tente de novo.'
        : e.code === 3 ? 'O GPS demorou para responder. Vá para um lugar aberto e tente de novo.'
        : 'Não foi possível obter a localização. Confira se o GPS do celular está ligado.')
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 })
  }

  const btn = { padding: '8px 14px', borderRadius: 8, border: '1px solid var(--ps-borda, var(--ps-border))', background: 'var(--ps-superficie, transparent)', color: 'var(--ps-texto, inherit)', fontSize: 13, fontWeight: 600, cursor: busy ? 'default' : 'pointer', minHeight: 40 } as const

  return (
    <div data-testid="gps-obra" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, fontWeight: 600 }}>
        Localização da obra (GPS) <AjudaCampo chave={ajudaChave} rota={rota} />
      </span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button type="button" onClick={gravar} disabled={busy} style={btn} data-testid="gps-obra-capturar">
          {busy ? 'Aguarde…' : valor ? 'Capturar de novo' : 'Capturar localização da obra'}
        </button>
        {valor ? (
          <>
            <span style={{ fontSize: 12, color: 'var(--ps-texto-suave, inherit)' }}>
              {valor.lat.toFixed(6)}, {valor.lng.toFixed(6)}{valor.prec != null ? ` · precisão ${valor.prec} m` : ''}
            </span>
            <a href={`https://www.google.com/maps/search/?api=1&query=${valor.lat},${valor.lng}`} target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 12, fontWeight: 700, color: 'var(--ps-destaque, var(--ps-gold))' }} data-testid="gps-obra-mapa">Abrir no mapa</a>
            <button type="button" onClick={() => { aoMudar(null); setMsg('Localização removida. Salve para confirmar.') }} disabled={busy} style={btn} data-testid="gps-obra-limpar">Limpar</button>
          </>
        ) : null}
      </div>
      {msg ? <span role="status" style={{ fontSize: 12 }}>{msg}</span> : null}
      {err ? <span role="alert" style={{ fontSize: 12, color: 'var(--ps-vermelho, var(--ps-texto))' }}>{err}</span> : null}
    </div>
  )
}
