'use client'
// PR-3 · Área técnica do modo TV, RECOLHIDA por padrão: robôs e saúde da esteira, próximas publicações, mapa da infra e
// históricos antigos. Reaproveita os blocos que já existem; só carrega (e só consulta o banco) depois de aberta.
import { useState } from 'react'
import { Wrench } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { BlocoSeguro } from '@/components/dev/BlocoSeguro'
import SaudeEsteira from '@/components/dev/SaudeEsteira'
import DiagnosticoEsteira from '@/components/dev/DiagnosticoEsteira'
import ProximasPublicacoes from '@/components/dev/ProximasPublicacoes'
import InfraMapa from '@/components/dev/InfraMapa'
import GraficosHistoricoCodes from '@/components/dev/GraficosHistoricoCodes'
import { COR } from '@/lib/dev/centralTv'

function Sub({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontWeight: 700, fontSize: 'var(--ps-fs-sm)', color: COR.suave, textTransform: 'uppercase', letterSpacing: 0.4, margin: '4px 0 8px' }}>{titulo}</div>
      {children}
    </div>
  )
}

export function AreaTecnica() {
  const [aberta, setAberta] = useState(false)
  return (
    <details data-testid="tv-area-tecnica" onToggle={(e) => setAberta((e.currentTarget as HTMLDetailsElement).open)}
      style={{ background: COR.superficie, border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-3) var(--ps-space-4)' }}>
      <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, color: COR.texto }}>
        <Wrench size={16} aria-hidden style={{ color: COR.suave }} />
        Área técnica
        <span style={{ fontWeight: 400, fontSize: 'var(--ps-fs-sm)', color: COR.suave }}>robôs, próximas publicações, mapa da infra e históricos</span>
        <AjudaCampo chave="dev.tv.area_tecnica" rota="/dashboard/dev" />
      </summary>
      {aberta && (
        <div data-testid="tv-area-tecnica-conteudo" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-4)', marginTop: 'var(--ps-space-4)' }}>
          <Sub titulo="Robôs e saúde da esteira">
            <BlocoSeguro nome="Saúde da esteira"><SaudeEsteira compacto /></BlocoSeguro>
            <BlocoSeguro nome="Diagnóstico da esteira"><DiagnosticoEsteira /></BlocoSeguro>
          </Sub>
          <Sub titulo="Próximas publicações">
            <div style={{ maxHeight: 420, overflowY: 'auto' }}><BlocoSeguro nome="Próximas publicações"><ProximasPublicacoes /></BlocoSeguro></div>
          </Sub>
          <Sub titulo="Mapa da infra"><BlocoSeguro nome="Mapa da infra"><InfraMapa /></BlocoSeguro></Sub>
          <Sub titulo="Históricos antigos (30 dias)"><BlocoSeguro nome="Históricos"><GraficosHistoricoCodes periodo="30d" /></BlocoSeguro></Sub>
        </div>
      )}
    </details>
  )
}
