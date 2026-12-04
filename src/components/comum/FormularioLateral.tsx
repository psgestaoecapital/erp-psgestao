'use client'
// RD-106 (CEO 28/11) — Kit premium PS: formulário em painel lateral (drawer da direita). Consome SÓ os tokens --ps-*.
//  • painel que entra pela direita, largura de formulário (--ps-formulario-max), fundo branco, com overlay;
//  • cabeçalho com título + "?" (AjudaCampo, RD-95) + fechar; corpo rolável; rodapé com UM botão principal + cancelar;
//  • CampoFormulario: rótulo ACIMA do campo (RD-106 campos.rotulo='acima') com "?" ao lado do rótulo, erro amigável.
// Fecha no Esc e no clique fora. Aditivo, sem consumidor ainda (o retrofit tela a tela adota). Não muda documentos
// cliente-facing.
import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'

export type FormularioLateralProps = {
  aberto: boolean
  aoFechar: () => void
  titulo: string
  subtitulo?: string
  /** chave do "?" (RD-95) do cabeçalho — precisa existir em erp_ajuda_campo */
  ajudaChave?: string
  /** rodapé com os botões (ex.: Salvar + Cancelar). Fica fixo no pé do painel. */
  rodape?: ReactNode
  children: ReactNode
}

export function FormularioLateral({ aberto, aoFechar, titulo, subtitulo, ajudaChave, rodape, children }: FormularioLateralProps) {
  useEffect(() => {
    if (!aberto) return
    const onEsc = (e: KeyboardEvent) => { if (e.key === 'Escape') aoFechar() }
    document.addEventListener('keydown', onEsc)
    return () => document.removeEventListener('keydown', onEsc)
  }, [aberto, aoFechar])

  if (!aberto) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titulo}
      style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}
    >
      <div
        onClick={aoFechar}
        aria-hidden
        style={{ position: 'absolute', inset: 0, background: 'color-mix(in srgb, var(--ps-texto, #2A1E16) 35%, transparent)' }}
      />
      <aside
        style={{
          position: 'relative',
          height: '100%',
          width: '100%',
          maxWidth: 'var(--ps-formulario-max, 720px)',
          background: 'var(--ps-superficie, #FFFFFF)',
          color: 'var(--ps-texto, #2A1E16)',
          boxShadow: '-8px 0 24px color-mix(in srgb, var(--ps-texto, #2A1E16) 12%, transparent)',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif',
        }}
      >
        <header
          className="flex items-start justify-between gap-3"
          style={{ padding: 'var(--ps-space-5, 24px)', borderBottom: '1px solid var(--ps-borda, #ECE7E1)' }}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <h2
                className="truncate"
                style={{
                  fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
                  fontSize: 'var(--ps-fs-lg, 20px)',
                  fontWeight: 600,
                  margin: 0,
                  color: 'var(--ps-texto, #2A1E16)',
                }}
              >
                {titulo}
              </h2>
              {ajudaChave ? <AjudaCampo chave={ajudaChave} /> : null}
            </div>
            {subtitulo ? (
              <p className="truncate" style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', marginTop: 'var(--ps-space-1, 4px)' }}>
                {subtitulo}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={aoFechar}
            style={{
              height: 'var(--ps-campo-altura, 40px)',
              width: 'var(--ps-campo-altura, 40px)',
              borderRadius: 'var(--ps-raio-botao, 8px)',
              border: '1px solid var(--ps-borda, #ECE7E1)',
              background: 'var(--ps-superficie, #FFFFFF)',
              color: 'var(--ps-texto, #2A1E16)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </header>
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 'var(--ps-space-5, 24px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--ps-space-4, 16px)',
          }}
        >
          {children}
        </div>
        {rodape ? (
          <footer
            className="flex items-center justify-end"
            style={{ gap: 'var(--ps-space-2, 8px)', padding: 'var(--ps-space-4, 16px) var(--ps-space-5, 24px)', borderTop: '1px solid var(--ps-borda, #ECE7E1)' }}
          >
            {rodape}
          </footer>
        ) : null}
      </aside>
    </div>
  )
}

export type CampoFormularioProps = {
  rotulo: string
  /** chave do "?" (RD-95) — fica ao lado do rótulo */
  ajudaChave?: string
  obrigatorio?: boolean
  /** erro em linguagem do usuário (nunca o erro cru do banco) */
  erro?: string
  /** o input/select/textarea do campo */
  children: ReactNode
}

export function CampoFormulario({ rotulo, ajudaChave, obrigatorio, erro, children }: CampoFormularioProps) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ps-space-1, 4px)' }}>
      <span className="flex items-center gap-1" style={{ fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, color: 'var(--ps-texto, #2A1E16)' }}>
        {rotulo}
        {obrigatorio ? <span style={{ color: 'var(--ps-vermelho, #F87171)' }} aria-hidden>*</span> : null}
        {ajudaChave ? <AjudaCampo chave={ajudaChave} /> : null}
      </span>
      {children}
      {erro ? <span style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-vermelho, #F87171)' }}>{erro}</span> : null}
    </label>
  )
}

export default FormularioLateral
