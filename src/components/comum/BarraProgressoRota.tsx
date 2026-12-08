'use client'

// BarraProgressoRota (UP-A2b · CEO 07/12) — barra fina de progresso no TOPO em toda troca de rota.
// Sem lib paga: detecta a troca por usePathname e anima uma barra que enche e desaparece.
// Cor por token do padrão PS (--ps-destaque, dourado) sobre trilho translúcido do mesmo token.
// Acessível: role="progressbar" com rótulo; prefers-reduced-motion → sem animação (aparece/some direto).
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'

export default function BarraProgressoRota() {
  const pathname = usePathname()
  const [progresso, setProgresso] = useState(0) // 0 = oculta; 1..100 = visível
  const primeiraRota = useRef(true)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])

  useEffect(() => {
    // Não anima na montagem inicial (primeira pintura da área), só nas TROCAS de rota.
    if (primeiraRota.current) {
      primeiraRota.current = false
      return
    }

    // limpa qualquer animação anterior em andamento
    timers.current.forEach(clearTimeout)
    timers.current = []

    // arranca rápido até ~80% (sensação de progresso), fecha em 100% e some.
    setProgresso(12)
    timers.current.push(setTimeout(() => setProgresso(80), 60))
    timers.current.push(setTimeout(() => setProgresso(100), 320))
    timers.current.push(setTimeout(() => setProgresso(0), 650))

    return () => {
      timers.current.forEach(clearTimeout)
      timers.current = []
    }
  }, [pathname])

  const visivel = progresso > 0

  return (
    <div
      role="progressbar"
      aria-label="Carregando a página"
      aria-hidden={!visivel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={visivel ? progresso : undefined}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        height: 3,
        zIndex: 2147483646, // acima do conteúdo, abaixo de nada visível do app
        pointerEvents: 'none',
        background: visivel ? 'color-mix(in srgb, var(--ps-destaque) 18%, transparent)' : 'transparent',
      }}
    >
      <div
        className="ps-barra-rota"
        style={{
          height: '100%',
          width: `${progresso}%`,
          background: 'var(--ps-destaque)',
          boxShadow: visivel ? '0 0 6px color-mix(in srgb, var(--ps-destaque) 60%, transparent)' : 'none',
          borderRadius: '0 2px 2px 0',
          transition: 'width 260ms ease, opacity 260ms ease',
          opacity: progresso === 0 ? 0 : 1,
        }}
      />
      <style>{`
        @media (prefers-reduced-motion: reduce) {
          .ps-barra-rota { transition: none !important; }
        }
      `}</style>
    </div>
  )
}
