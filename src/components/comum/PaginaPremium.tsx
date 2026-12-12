'use client'
// RD-106 (CEO 28/11) — Kit premium PS: o casco único de toda tela. Usa SÓ os tokens do padrão de tela (variáveis
// CSS --ps-*, publicadas pelo ThemeApplier a partir de fn_ui_padrao_vigente + cores do usuário). Dá, de graça:
//  • uma só largura de página (--ps-pagina-max) e margem lateral (desktop/celular);
//  • fundo branco e tipografia/tamanhos do padrão;
//  • cabeçalho com título + "?" (AjudaCampo) + UM botão principal por área + ações secundárias no menu "⋯".
// O gate check-padrao-tela (PR seguinte) passa a exigir este casco e proíbe hex/max-w-[…]/font-size soltos e emoji.
// NÃO muda semáforo nem documentos cliente-facing (seguem a marca PS).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type AcaoSecundaria = {
  rotulo: string
  onClick: () => void
  icone?: ReactNode
  destrutiva?: boolean
}

export type PaginaPremiumProps = {
  titulo: string
  subtitulo?: string
  /** chave do "?" (RD-95) do cabeçalho da tela; precisa existir em erp_ajuda_campo */
  ajudaChave?: string
  /** UM botão principal por área (RD-106). Fica à direita do cabeçalho. */
  acaoPrincipal?: ReactNode
  /** ações secundárias — entram no menu "⋯", nunca soltas no cabeçalho */
  acoesSecundarias?: AcaoSecundaria[]
  /** largura estreita (formulário) em vez da largura de página */
  estreito?: boolean
  children: ReactNode
}

export function PaginaPremium({
  titulo,
  subtitulo,
  ajudaChave,
  acaoPrincipal,
  acoesSecundarias,
  estreito,
  children,
}: PaginaPremiumProps) {
  // UP-C1 (RD-106): fallback fluido com teto de 2400px (antes 1440px) — espelha o seed v3 / UI_PADRAO_DEFAULT.
  const maxVar = estreito ? 'var(--ps-formulario-max, 720px)' : 'var(--ps-pagina-max, 2400px)'
  return (
    <div
      style={{
        background: 'var(--ps-fundo, #FFFFFF)',
        color: 'var(--ps-texto, #2A1E16)',
        fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif',
        minHeight: '100%',
      }}
    >
      <div
        style={{
          maxWidth: maxVar,
          marginInline: 'auto',
          paddingInline: 'var(--ps-margem-lateral, 32px)',
          paddingBlock: 'var(--ps-space-5, 24px)',
        }}
        className="ps-pagina"
      >
        <header className="flex items-start justify-between gap-4" style={{ marginBottom: 'var(--ps-space-5, 24px)' }}>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1
                style={{
                  fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
                  fontSize: 'var(--ps-fs-xl, 28px)',
                  fontWeight: 600,
                  color: 'var(--ps-texto, #2A1E16)',
                  margin: 0,
                }}
                className="truncate"
              >
                {titulo}
              </h1>
              {ajudaChave ? <AjudaCampo chave={ajudaChave} /> : null}
            </div>
            {subtitulo ? (
              <p
                style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 'var(--ps-space-1, 4px)' }}
                className="truncate"
              >
                {subtitulo}
              </p>
            ) : null}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {acaoPrincipal}
            {acoesSecundarias && acoesSecundarias.length > 0 ? <MenuSecundario acoes={acoesSecundarias} /> : null}
          </div>
        </header>
        {children}
      </div>
    </div>
  )
}

function MenuSecundario({ acoes }: { acoes: AcaoSecundaria[] }) {
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!aberto) return
    const fora = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false)
    }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [aberto])
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Mais ações"
        aria-haspopup="menu"
        aria-expanded={aberto}
        onClick={() => setAberto((v) => !v)}
        style={{
          height: 'var(--ps-campo-altura, 40px)',
          width: 'var(--ps-campo-altura, 40px)',
          borderRadius: 'var(--ps-raio-botao, 8px)',
          border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
          background: 'var(--ps-superficie, #FFFFFF)',
          color: 'var(--ps-texto, #2A1E16)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <MoreHorizontal size={18} strokeWidth={1.75} />
      </button>
      {aberto ? (
        <div
          role="menu"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(var(--ps-campo-altura, 40px) + var(--ps-space-1, 4px))',
            minWidth: 200,
            background: 'var(--ps-superficie, #FFFFFF)',
            border: '1px solid var(--ps-moldura, var(--ps-borda, #ECE7E1))',
            borderRadius: 'var(--ps-raio-cartao, 12px)',
            boxShadow: 'var(--ps-sombra, 0 1px 3px rgba(42,30,22,0.08))',
            padding: 'var(--ps-space-1, 4px)',
            zIndex: 50,
          }}
        >
          {acoes.map((a, i) => (
            <button
              key={i}
              type="button"
              role="menuitem"
              onClick={() => {
                setAberto(false)
                a.onClick()
              }}
              style={{
                width: '100%',
                textAlign: 'left',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--ps-space-2, 8px)',
                padding: 'var(--ps-space-2, 8px) var(--ps-space-3, 12px)',
                borderRadius: 'var(--ps-raio-campo, 8px)',
                fontSize: 'var(--ps-fs-sm, 14px)',
                color: a.destrutiva ? 'var(--ps-vermelho, #F87171)' : 'var(--ps-texto, #2A1E16)',
                background: 'transparent',
              }}
            >
              {a.icone}
              {a.rotulo}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

export default PaginaPremium
