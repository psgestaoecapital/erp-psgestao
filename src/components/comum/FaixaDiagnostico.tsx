'use client'
// RD-106 (CEO 28/11) — Kit premium PS: faixa de diagnóstico (a "faixa espresso"). Três colunas lidas DOS DADOS:
// Riscos · Oportunidades · Ações. Fundo estrutura (espresso --ps-estrutura) com texto claro; os pontos de cada coluna
// vêm da leitura da tela (ex.: "margem abaixo de 20% em 3 jobs"), nunca texto decorativo. Consome só os tokens --ps-*.
// Semáforo (verde/amarelo/vermelho) só sinaliza o tom de cada coluna; a paleta de marca NÃO vira alerta.
// Aditivo, sem consumidor ainda (o retrofit tela a tela adota). Não muda documentos cliente-facing.
import { type ReactNode } from 'react'
import { AlertTriangle, Lightbulb, ListChecks } from 'lucide-react'

export type PontoDiagnostico = ReactNode

type ColunaCfg = {
  titulo: string
  icone: ReactNode
  cor: string
  itens: PontoDiagnostico[]
}

export type FaixaDiagnosticoProps = {
  riscos?: PontoDiagnostico[]
  oportunidades?: PontoDiagnostico[]
  acoes?: PontoDiagnostico[]
  /** mensagem quando as três colunas estão vazias (tudo sob controle) */
  mensagemTudoOk?: string
}

function Coluna({ titulo, icone, cor, itens }: ColunaCfg) {
  return (
    <div className="min-w-0" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-2, 8px)' }}>
      <div className="flex items-center gap-2">
        <span style={{ color: cor }} aria-hidden>
          {icone}
        </span>
        <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: '#FFFFFF' }}>{titulo}</span>
      </div>
      {itens.length ? (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
          {itens.map((it, i) => (
            <li
              key={i}
              className="flex items-start gap-2"
              style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'rgba(255,255,255,0.82)', lineHeight: 1.35 }}
            >
              <span aria-hidden style={{ color: cor, marginTop: 2 }}>
                •
              </span>
              <span className="min-w-0">{it}</span>
            </li>
          ))}
        </ul>
      ) : (
        <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'rgba(255,255,255,0.55)' }}>Nada agora.</span>
      )}
    </div>
  )
}

export function FaixaDiagnostico({ riscos = [], oportunidades = [], acoes = [], mensagemTudoOk }: FaixaDiagnosticoProps) {
  const vazio = riscos.length === 0 && oportunidades.length === 0 && acoes.length === 0
  if (vazio && !mensagemTudoOk) return null
  return (
    <div
      style={{
        background: 'var(--ps-estrutura, #3D2314)',
        borderRadius: 'var(--ps-raio-cartao, 12px)',
        padding: 'var(--ps-space-5, 24px)',
        marginBottom: 'var(--ps-space-5, 24px)',
        boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
      }}
    >
      {vazio ? (
        <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'rgba(255,255,255,0.82)' }}>{mensagemTudoOk}</span>
      ) : (
        <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <Coluna titulo="Riscos" icone={<AlertTriangle size={18} strokeWidth={1.75} />} cor="var(--ps-vermelho, #F87171)" itens={riscos} />
          <Coluna titulo="Oportunidades" icone={<Lightbulb size={18} strokeWidth={1.75} />} cor="var(--ps-verde, #34D399)" itens={oportunidades} />
          <Coluna titulo="Ações" icone={<ListChecks size={18} strokeWidth={1.75} />} cor="var(--ps-destaque, #C8941A)" itens={acoes} />
        </div>
      )}
    </div>
  )
}

export default FaixaDiagnostico
