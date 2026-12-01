'use client'
// IND 02 (CEO 30/11) — Kit BI PS: filtro de escopo do painel. Extraído da barra de filtros do BI Comercial,
// RD-106 (só tokens --ps-*, sem hex solto, sem emoji, fonte do kit).
// Dá, de graça:
//  • período (7 dias, 30 dias, este mês, mês passado, 90 dias, 12 meses, intervalo de–até);
//  • filtros extras DECLARADOS pelo BI (ex.: vendedor, produto, produtor, linha) como selects;
//  • a escolha salva por usuário (localStorage, como o ModalAnalise de hoje) e valendo para todas as abas:
//    o componente persiste sozinho a cada mudança; o pai semeia o estado inicial com lerEscopoSalvo.
// Controlado: o pai mantém o estado e recalcula as abas; aqui só desenha e persiste.
// Componente aditivo. NÃO muda documentos cliente-facing.
import { type CSSProperties } from 'react'
import { PERIODOS_BI, salvarEscopo, type EscopoEscolha, type PeriodoBI } from '@/lib/bi/escopo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

/** Filtro extra declarado pelo BI (um select com "Todos" implícito). */
export type FiltroExtraBI = {
  /** chave estável do filtro (vira data-ajuda e chave do estado) */
  chave: string
  rotulo: string
  opcoes: { valor: string; rotulo: string }[]
  /** chave do "?" (RD-95) — precisa existir em erp_ajuda_campo */
  ajudaChave?: string
  /** rótulo da opção "todos" (padrão: "Todos") */
  rotuloTodos?: string
}

export type FiltroEscopoBIProps = {
  /** chave de persistência deste BI (ex.: "industria.abate") */
  biId: string
  escopo: EscopoEscolha
  onEscopo: (e: EscopoEscolha) => void
  /** filtros extras declarados pelo BI */
  filtros?: FiltroExtraBI[]
  /** rota para resolver o "?" (RD-95) */
  ajudaRota?: string
  /** chave do "?" do período (padrão: bi.escopo.periodo) */
  periodoAjudaChave?: string
}

const campoEstilo: CSSProperties = {
  padding: '5px 8px',
  borderRadius: 'var(--ps-raio-campo, 8px)',
  border: '1px solid var(--ps-borda, #ECE7E1)',
  background: 'var(--ps-superficie, #FFFFFF)',
  color: 'var(--ps-texto, #2A1E16)',
  fontSize: 'var(--ps-fs-sm, 14px)',
  minHeight: 32,
  maxWidth: 200,
}
const rotuloEstilo: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)',
  color: 'var(--ps-texto-suave, #6B5D50)',
  whiteSpace: 'nowrap',
}

export function FiltroEscopoBI({ biId, escopo, onEscopo, filtros = [], ajudaRota, periodoAjudaChave = 'bi.escopo.periodo' }: FiltroEscopoBIProps) {
  // persiste + avisa o pai
  const aplicar = (parcial: Partial<EscopoEscolha>) => {
    const next: EscopoEscolha = { ...escopo, ...parcial, filtros: { ...escopo.filtros, ...parcial.filtros } }
    salvarEscopo(biId, next)
    onEscopo(next)
  }
  const setFiltro = (chave: string, valor: string) => aplicar({ filtros: { [chave]: valor } })

  return (
    <div className="flex flex-wrap items-center" style={{ gap: 'var(--ps-space-2, 8px)', marginBottom: 'var(--ps-space-3, 12px)' }}>
      <span className="inline-flex items-center" style={{ gap: 'var(--ps-space-1, 4px)' }} data-ajuda={periodoAjudaChave}>
        <AjudaCampo chave={periodoAjudaChave} rota={ajudaRota} />
        <select
          aria-label="Período"
          value={escopo.periodo}
          onChange={(e) => aplicar({ periodo: e.target.value as PeriodoBI })}
          style={campoEstilo}
        >
          {PERIODOS_BI.map((p) => <option key={p.k} value={p.k}>{p.rot}</option>)}
        </select>
      </span>

      {escopo.periodo === 'intervalo' ? (
        <span className="inline-flex items-center" style={{ gap: 'var(--ps-space-1, 4px)' }} data-ajuda="bi.escopo.intervalo">
          <input type="date" aria-label="De" value={escopo.de ?? ''} onChange={(e) => aplicar({ de: e.target.value })} style={campoEstilo} />
          <span style={rotuloEstilo}>até</span>
          <input type="date" aria-label="Até" value={escopo.ate ?? ''} onChange={(e) => aplicar({ ate: e.target.value })} style={campoEstilo} />
          <AjudaCampo chave="bi.escopo.intervalo" rota={ajudaRota} />
        </span>
      ) : null}

      {filtros.map((f) => (
        <span key={f.chave} className="inline-flex items-center" style={{ gap: 'var(--ps-space-1, 4px)' }} data-ajuda={f.ajudaChave ?? f.chave}>
          <span style={rotuloEstilo}>{f.rotulo}:</span>
          <select
            aria-label={f.rotulo}
            value={escopo.filtros?.[f.chave] ?? ''}
            onChange={(e) => setFiltro(f.chave, e.target.value)}
            style={campoEstilo}
          >
            <option value="">{f.rotuloTodos ?? 'Todos'}</option>
            {f.opcoes.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
          </select>
          {f.ajudaChave ? <AjudaCampo chave={f.ajudaChave} rota={ajudaRota} /> : null}
        </span>
      ))}
    </div>
  )
}

export default FiltroEscopoBI
