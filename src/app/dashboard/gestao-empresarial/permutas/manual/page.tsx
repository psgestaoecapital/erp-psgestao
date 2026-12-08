'use client'
// Manual de Permutas em página inteira (CEO 03/12). Herda a permissão da tela de Permutas pelo prefixo da rota
// (RouteAccessGuard → fn_pode_acessar_rota). O texto vem só de src/content/manuais/permutas.md.
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { ManualLeitura } from '@/components/manual/ManualLeitura'

export default function ManualPermutasPage() {
  return (
    <PaginaPremium
      titulo="Manual de Permutas"
      subtitulo="Passo a passo de todas as telas"
      ajudaChave="ge.permutas.manual"
      acaoPrincipal={
        <Link href="/dashboard/gestao-empresarial/permutas" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 'var(--ps-campo-altura, 40px)', paddingInline: 'var(--ps-space-4, 16px)', borderRadius: 'var(--ps-raio-botao, 8px)', border: '1px solid var(--ps-borda, #ECE7E1)', color: 'var(--ps-texto, #2A1E16)', fontSize: 'var(--ps-fs-sm, 14px)', fontWeight: 600, textDecoration: 'none' }}>
          <ArrowLeft size={16} aria-hidden />Voltar para Permutas
        </Link>
      }
    >
      <div style={{ maxWidth: 960 }}>
        <ManualLeitura slug="permutas" paginaInteira />
      </div>
    </PaginaPremium>
  )
}
