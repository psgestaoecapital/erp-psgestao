import Link from 'next/link'
import { Compass } from 'lucide-react'

// Blindagem: 404 amigável no dashboard. Evita a tela crua "This page could not be found",
// que faz o usuário achar que a funcionalidade não existe (na maioria das vezes é rota
// movida, cache velho, ou permissão). Mensagem clara + caminho de volta.
// RD-106: fundo e cores pelos tokens do padrão de tela (--ps-*), sem hex cravado nem emoji.
export default function DashboardNotFound() {
  return (
    <div
      style={{
        background: 'var(--ps-fundo, #FFFFFF)',
        color: 'var(--ps-texto, #2A1E16)',
        fontFamily: 'var(--ps-font-body, "Plus Jakarta Sans"), system-ui, sans-serif',
        minHeight: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        paddingInline: 'var(--ps-margem-lateral, 32px)',
        paddingBlock: 'var(--ps-space-6, 32px)',
      }}
    >
      <div
        className="flex flex-col items-center text-center"
        style={{
          maxWidth: 560,
          background: 'var(--ps-superficie, #FFFFFF)',
          border: '1px solid var(--ps-borda, #ECE7E1)',
          borderRadius: 'var(--ps-raio-cartao, 12px)',
          padding: 'var(--ps-space-6, 32px)',
          gap: 'var(--ps-space-3, 12px)',
          boxShadow: 'var(--ps-sombra, none)',
        }}
      >
        <span style={{ color: 'var(--ps-icone, #C8941A)' }} aria-hidden>
          <Compass size={32} strokeWidth={1.75} />
        </span>
        <h1
          style={{
            fontFamily: 'var(--ps-font-title, "Plus Jakarta Sans"), system-ui, sans-serif',
            fontSize: 'var(--ps-fs-xl, 24px)',
            fontWeight: 700,
            color: 'var(--ps-texto, #2A1E16)',
          }}
        >
          Página não encontrada
        </h1>
        <p style={{ fontSize: 'var(--ps-fs-sm, 14px)', color: 'var(--ps-texto-suave, #6B5D50)', lineHeight: 1.5 }}>
          Esta tela não existe, foi movida, ou você ainda não tem acesso a ela.
        </p>
        <p style={{ fontSize: 'var(--ps-fs-xs, 12px)', color: 'var(--ps-texto-suave, #6B5D50)', lineHeight: 1.5 }}>
          Se você chegou aqui por um link do próprio sistema, tente atualizar a página (Ctrl/Cmd + Shift + R).
          Se persistir, fale com o administrador da sua empresa ou com a PS Gestão.
        </p>
        <Link
          href="/dashboard"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            height: 'var(--ps-campo-altura, 40px)',
            paddingInline: 'var(--ps-space-4, 16px)',
            marginTop: 'var(--ps-space-2, 8px)',
            background: 'var(--ps-destaque, #C8941A)',
            color: 'var(--ps-superficie, #FFFFFF)',
            borderRadius: 'var(--ps-raio-botao, 8px)',
            fontSize: 'var(--ps-fs-sm, 14px)',
            fontWeight: 700,
            textDecoration: 'none',
          }}
        >
          Voltar ao início
        </Link>
      </div>
    </div>
  )
}
