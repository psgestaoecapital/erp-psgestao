'use client'
// Mapa de operação da frota — Leaflet + OpenStreetMap (RD-42 custo zero), carregado do CDN sob demanda (sem dependência
// nova no bundle). Um marcador por veículo, cor pelo status e a placa; clicar ↔ selecionar. Com um veículo escolhido,
// desenha o RASTRO do dia, as PARADAS numeradas e as CERCAS, e segue o veículo. Atualiza a posição a cada leitura nova
// (a página recarrega o painel e passa `veiculos` de novo). Mobile-first: altura flexível.
import { useEffect, useRef, useState } from 'react'

const LEAFLET_JS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js'
const LEAFLET_CSS = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css'

export type MapaVeiculo = { imei: string; rotulo: string; placa: string | null; latitude: number | null; longitude: number | null; cor: string; situacao: string }
export type Trilha = {
  pontos: { lat: number; lng: number; em: string; v: number | null }[]
  paradas: { ordem: number; lat: number; lng: number; inicio: string; fim: string | null; min: number | null; cerca: string | null }[]
  cercas: { nome: string | null; tipo: string | null; lat: number; lng: number; raio: number | null }[]
}

// carrega o Leaflet uma vez (idempotente)
let leafletPromise: Promise<unknown> | null = null
function carregarLeaflet(): Promise<unknown> {
  if (typeof window === 'undefined') return Promise.reject(new Error('sem window'))
  const w = window as unknown as { L?: unknown }
  if (w.L) return Promise.resolve(w.L)
  if (leafletPromise) return leafletPromise
  leafletPromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[data-leaflet]`)) {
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

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function FrotaMapa({ veiculos, sel, trilha, onSelect, altura = 420 }: {
  veiculos: MapaVeiculo[]; sel: string | null; trilha: Trilha | null; onSelect: (imei: string) => void; altura?: number
}) {
  const boxRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<any>(null)
  const camadaVeic = useRef<any>(null)
  const camadaTrilha = useRef<any>(null)
  const [pronto, setPronto] = useState(false)
  const [erro, setErro] = useState(false)
  const onSelectRef = useRef(onSelect)
  useEffect(() => { onSelectRef.current = onSelect }, [onSelect])

  // init do mapa (uma vez)
  useEffect(() => {
    let vivo = true
    carregarLeaflet().then((L: any) => {
      if (!vivo || !boxRef.current || mapRef.current) return
      const map = L.map(boxRef.current, { zoomControl: true, attributionControl: true }).setView([-26.9, -53.5], 9)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map)
      camadaVeic.current = L.layerGroup().addTo(map)
      camadaTrilha.current = L.layerGroup().addTo(map)
      mapRef.current = map
      setPronto(true)
    }).catch(() => setErro(true))
    return () => { vivo = false; if (mapRef.current) { mapRef.current.remove(); mapRef.current = null } }
  }, [])

  // reajusta o mapa quando a altura muda (ex.: entrar/sair do modo Apresentar)
  useEffect(() => { if (mapRef.current) window.setTimeout(() => { try { mapRef.current?.invalidateSize() } catch { /* mapa removido */ } }, 60) }, [altura])

  // marcadores dos veículos (redesenha quando posições mudam)
  useEffect(() => {
    const w = window as unknown as { L?: any }
    const L = w.L
    if (!pronto || !L || !mapRef.current || !camadaVeic.current) return
    camadaVeic.current.clearLayers()
    const comPos = veiculos.filter((v) => v.latitude != null && v.longitude != null)
    for (const v of comPos) {
      const ativo = v.imei === sel
      const icon = L.divIcon({
        className: '', iconSize: [1, 1],
        html: `<div style="transform:translate(-50%,-100%);white-space:nowrap;display:flex;flex-direction:column;align-items:center;cursor:pointer">
          <div style="background:${v.cor};color:#fff;font:600 11px/1 system-ui;padding:3px 6px;border-radius:6px;border:2px solid ${ativo ? '#fff' : 'transparent'};box-shadow:0 1px 4px rgba(0,0,0,.4)">${(v.placa || v.rotulo).replace(/</g, '')}</div>
          <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:7px solid ${v.cor}"></div></div>`,
      })
      const mk = L.marker([v.latitude, v.longitude], { icon, zIndexOffset: ativo ? 1000 : 0 })
      mk.on('click', () => onSelectRef.current(v.imei))
      mk.addTo(camadaVeic.current)
    }
    // enquadra a frota quando NÃO há trilha selecionada
    if (!sel && comPos.length) {
      const b = L.latLngBounds(comPos.map((v) => [v.latitude, v.longitude]))
      try { mapRef.current.fitBounds(b.pad(0.2), { maxZoom: 13 }) } catch { /* bounds vazio */ }
    }
  }, [veiculos, sel, pronto])

  // rastro + paradas + cercas do veículo selecionado
  useEffect(() => {
    const w = window as unknown as { L?: any }
    const L = w.L
    if (!pronto || !L || !mapRef.current || !camadaTrilha.current) return
    camadaTrilha.current.clearLayers()
    if (!sel || !trilha) return
    for (const c of trilha.cercas) {
      if (c.raio) L.circle([c.lat, c.lng], { radius: c.raio, color: '#2F5AA8', weight: 1, fillOpacity: 0.06 })
        .bindTooltip(c.nome || 'cerca').addTo(camadaTrilha.current)
    }
    const pts = trilha.pontos.map((p) => [p.lat, p.lng]) as [number, number][]
    if (pts.length >= 2) L.polyline(pts, { color: '#2F5AA8', weight: 3, opacity: 0.85 }).addTo(camadaTrilha.current)
    for (const p of trilha.paradas) {
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', iconSize: [22, 22], html: `<div style="transform:translate(-50%,-50%);width:22px;height:22px;border-radius:22px;background:#B42318;color:#fff;font:700 11px/22px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.4)">${p.ordem}</div>` }) })
        .bindTooltip(`Parada ${p.ordem}${p.min != null ? ` · ${Math.round(p.min)} min` : ''}${p.cerca ? ` · ${p.cerca}` : ''}`).addTo(camadaTrilha.current)
    }
    // segue o veículo: enquadra no rastro (ou centraliza na última posição)
    if (pts.length >= 2) { try { mapRef.current.fitBounds(L.latLngBounds(pts).pad(0.15)) } catch { /* vazio */ } }
    else { const v = veiculos.find((x) => x.imei === sel); if (v?.latitude != null) mapRef.current.setView([v.latitude, v.longitude], 14) }
  }, [sel, trilha, pronto, veiculos])

  if (erro) return <div style={{ fontSize: 13, color: 'var(--ps-texto-suave)', padding: 12 }}>Não foi possível carregar o mapa agora. Verifique a conexão e tente de novo.</div>
  return (
    <div style={{ position: 'relative' }}>
      <div ref={boxRef} data-testid="frota-mapa" style={{ width: '100%', height: altura, borderRadius: 10, border: '1px solid var(--ps-borda)', background: 'var(--ps-fundo)', zIndex: 0 }} />
      {!pronto && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 13, color: 'var(--ps-texto-suave)' }}>Carregando o mapa…</div>}
    </div>
  )
}
