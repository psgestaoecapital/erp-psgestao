// 404 global em PT-BR com a identidade PS Gestão. Substitui a página padrão do Next (inglês, sem marca).
// Aditivo: só melhora o caso de rota inexistente. Botão "Voltar ao início" → /dashboard.
// RD-106: fundo e cores pelos tokens do padrão de tela (--ps-*), com fallback neutro (branco),
// sem bege cravado nem hex solto. Fora da subárvore do dashboard os tokens caem no fallback.
import Link from 'next/link'
import type { CSSProperties } from 'react'

export default function NotFound() {
  return (
    <div style={wrap}>
      <div style={card}>
        <div style={selo}>PS GESTÃO</div>
        <div style={code404}>404</div>
        <h1 style={titulo}>Página não encontrada</h1>
        <p style={texto}>
          O endereço que você tentou abrir não existe ou foi movido. Nada de errado com o seu acesso —
          é só esta rota que não está disponível.
        </p>
        <Link href="/dashboard" style={botao}>Voltar ao início</Link>
      </div>
    </div>
  )
}

const wrap: CSSProperties = {
  minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'var(--ps-fundo, #FFFFFF)', color: 'var(--ps-texto, #2A1E16)',
  padding: 'var(--ps-space-6, 24px)',
  fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, -apple-system, sans-serif',
}
const card: CSSProperties = {
  background: 'var(--ps-superficie, #FFFFFF)', border: '1px solid var(--ps-borda, #ECE7E1)',
  borderRadius: 'var(--ps-raio-cartao, 18px)', padding: '36px 28px',
  maxWidth: 440, width: '100%', textAlign: 'center', boxShadow: 'var(--ps-sombra, 0 10px 30px rgba(0,0,0,0.06))',
}
const selo: CSSProperties = {
  fontSize: 'var(--ps-fs-xs, 12px)', letterSpacing: 3, fontWeight: 800,
  color: 'var(--ps-destaque, #C8941A)', marginBottom: 8,
}
const code404: CSSProperties = {
  // número decorativo do 404 (fora da escala tipográfica do kit): tamanho display literal.
  fontSize: 72, fontWeight: 800, lineHeight: 1,
  color: 'var(--ps-texto, #2A1E16)', letterSpacing: -2,
}
const titulo: CSSProperties = {
  fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
  fontSize: 'var(--ps-fs-xl, 22px)', fontWeight: 700, margin: '10px 0 8px',
  color: 'var(--ps-texto, #2A1E16)',
}
const texto: CSSProperties = {
  fontSize: 'var(--ps-fs-sm, 14px)', lineHeight: 1.5,
  color: 'var(--ps-texto-suave, #6B5D50)', margin: '0 0 22px',
}
const botao: CSSProperties = {
  display: 'inline-block', background: 'var(--ps-destaque, #C8941A)', color: 'var(--ps-superficie, #FFFFFF)',
  textDecoration: 'none', fontWeight: 700, fontSize: 'var(--ps-fs-sm, 15px)',
  padding: '12px 22px', borderRadius: 'var(--ps-raio-botao, 10px)',
}
