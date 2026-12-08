// CarregandoPS (UP-A2 · CEO 07/12) — marca de carregamento PS.
// Monograma "PS" em SVG (não emoji, não texto solto) dentro de um anel que gira, com pulso suave (0,8–1,2 s).
// Cores por token do padrão PS (--ps-estrutura / --ps-destaque / --ps-estrutura-texto quando sobre a lateral).
// Acessível: role="status" + rótulo. prefers-reduced-motion → estático (sem animação).
// Sem hex cravado, sem dependência externa. Usável no loading.tsx da rota e inline nos casco (tamanho pequeno).

type Props = {
  tamanho?: number
  rotulo?: string
  mostrarRotulo?: boolean
}

export default function CarregandoPS({ tamanho = 64, rotulo = 'Carregando', mostrarRotulo = false }: Props) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={rotulo}
      style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--ps-space-2, 8px)' }}
    >
      <svg width={tamanho} height={tamanho} viewBox="0 0 48 48" fill="none" aria-hidden="true">
        {/* trilho do anel (fraco) */}
        <circle cx="24" cy="24" r="20" stroke="var(--ps-estrutura)" strokeOpacity="0.15" strokeWidth="4" fill="none" />
        {/* anel animado */}
        <circle className="ps-anel" cx="24" cy="24" r="20" stroke="var(--ps-destaque)" strokeWidth="4" strokeLinecap="round" strokeDasharray="78 128" fill="none" />
        {/* monograma PS (marca, não texto de conteúdo) */}
        <text className="ps-sigla" x="24" y="24" textAnchor="middle" dominantBaseline="central" fontFamily="var(--ps-font-title, sans-serif)" fontWeight={800} fontSize="15" letterSpacing="0.5" fill="var(--ps-estrutura)">PS</text>
      </svg>
      {mostrarRotulo && (
        <span style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave)', fontFamily: 'var(--ps-font-body, sans-serif)' }}>{rotulo}…</span>
      )}
      <style>{`
        @keyframes psGira { to { transform: rotate(360deg); } }
        @keyframes psPulsa { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
        .ps-anel { transform-origin: 24px 24px; animation: psGira 1s linear infinite; }
        .ps-sigla { animation: psPulsa 1.1s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) {
          .ps-anel, .ps-sigla { animation: none; }
        }
      `}</style>
    </div>
  )
}
