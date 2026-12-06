'use client'
// PR-2 · Contagem regressiva dos prazos legais do radar (críticos e altos com data). Dado: fn_dev_tv_graficos.prazos.
import { Scale } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { COR, corTom, textoPrazo, tomPrazo, type Prazo } from '@/lib/dev/centralTv'

const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

export function PrazosLegais({ prazos }: { prazos: Prazo[] }) {
  return (
    <section data-testid="tv-prazos" style={{ background: COR.superficie, border: `1px solid ${COR.borda}`, borderRadius: 'var(--ps-raio-cartao)', padding: 'var(--ps-space-4)', boxShadow: 'var(--ps-sombra)', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--ps-space-3)' }}>
        <Scale size={18} aria-hidden style={{ color: COR.suave }} />
        <span style={{ fontFamily: 'var(--ps-font-title), system-ui, sans-serif', fontSize: 'var(--ps-fs-lg)', fontWeight: 600 }}>Prazos legais</span>
        <AjudaCampo chave="dev.tv.prazos" rota="/dashboard/dev" />
      </div>
      {prazos.length === 0 ? (
        <EstadoVazio titulo="Nenhum prazo legal crítico com data" descricao="Quando o radar legislativo marcar uma norma crítica ou alta com data, a contagem aparece aqui." />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* RD-107: norma cujo responsável é o CEO ("AÇÃO SUA") sobe ao topo; o resto mantém data/prioridade */}
          {[...prazos].sort((a, b) => Number(b.responsavel === 'CEO') - Number(a.responsavel === 'CEO')).map((p) => {
            const tom = tomPrazo(p.dias)
            const critico = p.prioridade === 'critica' && p.dias <= 15
            const acaoCeo = p.responsavel === 'CEO'
            return (
              <li key={`${p.titulo}-${p.data}`} className={critico ? 'tv-pulso-leve' : undefined} data-testid="tv-prazo"
                style={{ display: 'grid', gridTemplateColumns: '92px minmax(0, 1fr)', gap: 10, alignItems: 'center', padding: '6px 8px', borderRadius: 'var(--ps-raio-campo)', borderLeft: `4px solid ${acaoCeo ? COR.vermelho : corTom(tom)}` }}>
                <div style={{ textAlign: 'center' }}>
                  <div style={{ fontSize: 'var(--ps-fs-xl)', fontWeight: 800, color: corTom(tom), lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{p.dias < 0 ? `+${-p.dias}` : p.dias}</div>
                  <div style={{ fontSize: 11, color: COR.suave }}>{p.dias < 0 ? 'dias vencido' : p.dias === 1 ? 'dia' : 'dias'}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {acaoCeo && <span style={{ fontSize: 11, fontWeight: 700, color: COR.vermelho, border: `1px solid ${COR.vermelho}`, borderRadius: 'var(--ps-raio-campo)', padding: '0 6px', whiteSpace: 'nowrap' }}>AÇÃO SUA</span>}
                    <div style={{ fontSize: 'var(--ps-fs-sm)', color: COR.texto, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{p.titulo}</div>
                  </div>
                  <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave }}>{dataCurta(p.data)} · {textoPrazo(p.dias)} · prioridade {p.prioridade === 'critica' ? 'crítica' : p.prioridade}</div>
                  {p.proxima_acao && (
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.texto, marginTop: 2 }}>
                      <span style={{ color: COR.suave }}>Próxima ação: </span>{p.proxima_acao}
                      {p.responsavel && <span style={{ color: COR.suave }}> · com {p.responsavel}</span>}
                    </div>
                  )}
                  {!p.proxima_acao && p.responsavel && (
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.suave, marginTop: 2 }}>Responsável: {p.responsavel}</div>
                  )}
                  {p.bloqueio && (
                    <div style={{ fontSize: 'var(--ps-fs-xs)', color: COR.vermelho, marginTop: 2 }}>Bloqueio: {p.bloqueio}</div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
