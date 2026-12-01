'use client'
// IND 02 (CEO 30/11) — Kit BI PS: cabeçalho do painel. Extraído da barra-título do BI Comercial
// (/dashboard/comercial/meu-painel), mas RD-106: só tokens --ps-*, sem hex solto, sem emoji, fonte do kit.
// Dá, de graça:
//  • título do BI + "?" (AjudaCampo, RD-95) opcional;
//  • frase-resumo do período (texto montado pela função do BI — ex.: "Faturou R$ 13,9 mi para 412 clientes");
//  • "Dados de DD/MM HH:MM" a partir do último refresh da fonte;
//  • botão Atualizar (ícone lucide, nunca emoji), desabilitado enquanto carrega.
// Componente aditivo e só de apresentação (não busca dado). NÃO muda documentos cliente-facing.
import { type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type CabecalhoBIProps = {
  titulo: string
  /** chave do "?" (RD-95) no título — precisa existir em erp_ajuda_campo */
  ajudaChave?: string
  /** rota para resolver o "?" quando fora do pathname atual */
  ajudaRota?: string
  /** frase-resumo do período, montada pela função do BI (ReactNode p/ permitir <b>) */
  resumoPeriodo?: ReactNode
  /** ISO do último refresh da fonte (MV/consulta); vira "Dados de DD/MM HH:MM" */
  atualizadoEm?: string | null
  /** chamado ao clicar em Atualizar */
  onAtualizar?: () => void
  /** enquanto true: botão desabilitado e com dica "Carregando…" */
  carregando?: boolean
}

function dataHora(iso: string): string | null {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const dia = d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  return `Dados de ${dia} ${hora}`
}

export function CabecalhoBI({
  titulo,
  ajudaChave,
  ajudaRota,
  resumoPeriodo,
  atualizadoEm,
  onAtualizar,
  carregando,
}: CabecalhoBIProps) {
  const carimbo = atualizadoEm ? dataHora(atualizadoEm) : null
  return (
    <div
      className="flex flex-wrap items-start justify-between"
      style={{ gap: 'var(--ps-space-3, 12px)', marginBottom: 'var(--ps-space-4, 16px)', minWidth: 0 }}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1" style={{ minWidth: 0 }}>
          <h1
            style={{
              fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
              fontSize: 'var(--ps-fs-xl, 28px)',
              fontWeight: 700,
              color: 'var(--ps-texto, #2A1E16)',
              margin: 0,
              lineHeight: 1.15,
            }}
          >
            {titulo}
          </h1>
          {ajudaChave ? <AjudaCampo chave={ajudaChave} rota={ajudaRota} /> : null}
        </div>
        {resumoPeriodo ? (
          <p
            style={{
              fontSize: 'var(--ps-fs-md, 16px)',
              color: 'var(--ps-texto-suave, #6B5D50)',
              margin: 'var(--ps-space-1, 4px) 0 0',
              lineHeight: 1.5,
            }}
          >
            {resumoPeriodo}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center" style={{ gap: 'var(--ps-space-2, 8px)' }}>
        {carimbo ? (
          <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', whiteSpace: 'nowrap' }}>
            {carregando ? 'Carregando…' : carimbo}
          </span>
        ) : null}
        {onAtualizar ? (
          <button
            type="button"
            onClick={onAtualizar}
            disabled={carregando}
            aria-label="Atualizar os dados"
            className="inline-flex items-center"
            style={{
              gap: 'var(--ps-space-1, 4px)',
              padding: '6px 12px',
              minHeight: 34,
              borderRadius: 'var(--ps-raio-campo, 8px)',
              border: '1px solid var(--ps-borda, #ECE7E1)',
              background: 'var(--ps-superficie, #FFFFFF)',
              color: 'var(--ps-texto, #2A1E16)',
              fontSize: 'var(--ps-fs-sm, 14px)',
              fontWeight: 600,
              cursor: carregando ? 'not-allowed' : 'pointer',
              opacity: carregando ? 0.6 : 1,
              whiteSpace: 'nowrap',
            }}
          >
            <RefreshCw size={14} strokeWidth={2} aria-hidden className={carregando ? 'animate-spin' : undefined} />
            Atualizar
          </button>
        ) : null}
      </div>
    </div>
  )
}

export default CabecalhoBI
