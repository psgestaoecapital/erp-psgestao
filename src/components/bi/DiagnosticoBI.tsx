'use client'
// IND 02 (CEO 30/11) — Kit BI PS: diagnóstico do período (3 colunas Alerta, Oportunidade, Ação).
// Extraído do painel de diagnóstico do BI Comercial, RD-106: só tokens --ps-* (semáforo), ícones lucide
// (nunca emoji), fonte do kit. Recebe o resultado do motorDiagnostico (lib/bi/motorDiagnostico).
// Cada coluna tem estado vazio honesto ("Nada fora do normal neste período."). Aditivo, só apresentação.
import { AlertTriangle, CheckCircle2, Lightbulb } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { type ResultadoDiagnostico } from '@/lib/bi/motorDiagnostico'

export type DiagnosticoBIProps = {
  resultado: ResultadoDiagnostico
  /** título do bloco (padrão: "Diagnóstico do período") */
  titulo?: string
  /** chave do "?" (RD-95) no título */
  ajudaChave?: string
  ajudaRota?: string
  /** mensagem de coluna sem itens */
  mensagemVazia?: string
}

const COLUNAS = [
  { chave: 'alertas' as const, rotulo: 'Alertas', Icone: AlertTriangle, cor: 'var(--ps-vermelho, #F87171)' },
  { chave: 'oportunidades' as const, rotulo: 'Oportunidades', Icone: Lightbulb, cor: 'var(--ps-destaque, #C8941A)' },
  { chave: 'acoes' as const, rotulo: 'Ações', Icone: CheckCircle2, cor: 'var(--ps-verde, #34D399)' },
]

export function DiagnosticoBI({
  resultado,
  titulo = 'Diagnóstico do período',
  ajudaChave,
  ajudaRota,
  mensagemVazia = 'Nada fora do normal neste período.',
}: DiagnosticoBIProps) {
  return (
    <div
      style={{
        background: 'var(--ps-superficie, #FFFFFF)',
        border: '1px solid var(--ps-borda, #ECE7E1)',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-4, 16px)',
        boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
        marginBottom: 'var(--ps-space-4, 16px)',
      }}
    >
      <div className="flex items-center gap-1" style={{ marginBottom: 'var(--ps-space-3, 12px)' }}>
        <span
          style={{
            fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
            fontSize: 'var(--ps-fs-lg, 20px)',
            fontWeight: 600,
            color: 'var(--ps-texto, #2A1E16)',
          }}
        >
          {titulo}
        </span>
        {ajudaChave ? <AjudaCampo chave={ajudaChave} rota={ajudaRota} /> : null}
      </div>
      <div className="grid" style={{ gap: 'var(--ps-space-4, 16px)', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
        {COLUNAS.map(({ chave, rotulo, Icone, cor }) => {
          const itens = resultado[chave]
          return (
            <div key={chave} style={{ minWidth: 0 }}>
              <div className="flex items-center" style={{ gap: 'var(--ps-space-1, 4px)', marginBottom: 'var(--ps-space-2, 8px)' }}>
                <Icone size={16} strokeWidth={2} aria-hidden style={{ color: cor }} />
                <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 700, color: 'var(--ps-texto, #2A1E16)' }}>{rotulo}</span>
              </div>
              {itens.length ? (
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
                  {itens.map((t, i) => (
                    <li key={i} style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto, #2A1E16)', lineHeight: 1.5 }}>{t}</li>
                  ))}
                </ul>
              ) : (
                <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', margin: 0 }}>{mensagemVazia}</p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default DiagnosticoBI
