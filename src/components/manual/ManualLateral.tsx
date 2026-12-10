'use client'
// Manual no painel lateral (mesmo padrão do leitor de contrato: FormularioLateral), só que mais largo para caber as tabelas.
import type { CSSProperties } from 'react'
import { FormularioLateral } from '@/components/comum/FormularioLateral'
import { MANUAIS, type SlugManual } from '@/lib/manual/catalogo'
import { ManualLeitura } from './ManualLeitura'

export function ManualLateral({ slug, aberto, aoFechar, ajudaChave }: { slug: SlugManual; aberto: boolean; aoFechar: () => void; ajudaChave: string }) {
  if (!aberto) return null
  return (
    // a largura do painel vem do token --ps-formulario-max; aqui ele fica largo (até 1040px) só para o manual
    <div style={{ '--ps-formulario-max': 'min(1040px, 100vw)' } as CSSProperties}>
      <FormularioLateral aberto aoFechar={aoFechar} titulo={MANUAIS[slug].titulo} subtitulo="Passo a passo de todas as telas" ajudaChave={ajudaChave}>
        <ManualLeitura slug={slug} />
      </FormularioLateral>
    </div>
  )
}
