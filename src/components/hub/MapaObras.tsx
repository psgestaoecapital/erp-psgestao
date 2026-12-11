'use client'
// Mapa de obras do Hub (CEO 11/12/2026, Tryo): um marcador por empreendimento (oportunidade, orçamento ou obra), cor
// pela fase. Leaflet + OpenStreetMap carregados do CDN sob demanda (mesmo padrão do mapa da frota, custo zero, sem
// dependência nova no bundle). Cores só por token --ps-* (RD-106). Clique no marcador abre o cartão com o link.
import { useEffect, useRef, useState } from 'react'

const LEAFLET_JS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'
const LEAFLET_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css'

// aprox = posição pelo centro da cidade (sem GPS gravado): marcador vazado, para não parecer o ponto exato da obra
export type PontoMapa = { id: string; lat: number; lng: number; cor: string; titulo: string; detalhe: string; rota: string; aprox?: boolean }

let leafletPromise: Promise<unknown> | null = null
function carregarLeaflet(): Promise<unknown> {
  if (typeof window === 'undefined') return Promise.reject(new Error('sem window'))
  const w = window as unknown as { L?: unknown }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-leaflet]')) {
      const link = document.createElement('link')
      link.rel = 'stylesheet'; link.href = LEAFLET_CSS; link.setAttribute('data-leaflet', '1')
      document.head.appendChild(link)
    }
    const existente = document.querySelector<HTMLScriptElement>('script[data-leaflet]')
    if (existente) { existente.addEventListener('load', () => resolve(w.L)); existente.addEventListener('error', reject); return }
    const s = document.createElement('script')
    s.src = LEAFLET_JS; s.async = true; s.setAttribute('data-leaflet', '1')
    s.onload = () => resolve((window as unknown as { L?: unknown }).L)
    s.onerror = () => reject(new Error('falha ao carregar o mapa'))
    document.head.appendChild(s)
  })
  return leafletPromise
}

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function MapaObras({ pontos, altura = 460 }: { pontos: PontoMapa[]; altura?: number }) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const camada = useRef<any>(null)
  const [pronto, setPronto] = useState(false)
  const [erro, setErro] = useState(false)

  useEffect(() => {
    let vivo = true
    carregarLeaflet().then((L: any) => {
      if (!vivo || !boxRef.current || mapRef.current) return
      const map = L.map(boxRef.current, { zoomControl: true, attributionControl: true }).setView([-26.9, -53.5], 8)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map)
      camada.current = L.layerGroup().addTo(map)
      mapRef.current = map
      setPronto(true)
    }).catch(() => setErro(true))
    return () => { vivo = false; if (mapRef.current) { mapRef.current.remove(); mapRef.current = null } }
  }, [])

  useEffect(() => {
    const L = (window as unknown as { L?: any }).L
    if (!pronto || !L || !mapRef.current || !camada.current) return
    camada.current.clearLayers()
    for (const p of pontos) {
      const icon = L.divIcon({
        className: '', iconSize: [18, 18],
        html: p.aprox
          ? `<div style="transform:translate(-50%,-50%);width:16px;height:16px;border-radius:16px;background:var(--ps-superficie, white);border:3px solid ${p.cor};box-shadow:0 1px 4px color-mix(in srgb, var(--ps-texto) 35%, transparent);cursor:pointer"></div>`
          : `<div style="transform:translate(-50%,-50%);width:18px;height:18px;border-radius:18px;background:${p.cor};border:2px solid var(--ps-superficie, white);box-shadow:0 1px 4px color-mix(in srgb, var(--ps-texto) 45%, transparent);cursor:pointer"></div>`,
      })
      L.marker([p.lat, p.lng], { icon })
        .bindPopup(`<div style="font:13px/1.35 system-ui,sans-serif;min-width:180px"><div style="font-weight:700;margin-bottom:2px">${esc(p.titulo)}</div><div style="margin-bottom:6px">${esc(p.detalhe)}</div><a href="${esc(p.rota)}" style="font-weight:700">Abrir</a></div>`)
        .addTo(camada.current)
    }
    if (pontos.length) {
      try { mapRef.current.fitBounds(L.latLngBounds(pontos.map((p) => [p.lat, p.lng])).pad(0.2), { maxZoom: 14 }) } catch { /* vazio */ }
    }
  }, [pontos, pronto])

  if (erro) return <div style={{ fontSize: 13, color: 'var(--ps-texto-suave)', padding: 12 }}>Não foi possível carregar o mapa agora. Verifique a conexão e tente de novo.</div>
  return (
    <div style={{ position: 'relative' }}>
      <div ref={boxRef} data-testid="hub-mapa-obras" style={{ width: '100%', height: altura, borderRadius: 10, border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', zIndex: 0 }} />
      {!pronto && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13, color: 'var(--ps-texto-suave)' }}>Carregando o mapa…</div>}
    </div>
  )
}
