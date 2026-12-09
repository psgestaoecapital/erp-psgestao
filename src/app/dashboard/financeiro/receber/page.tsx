'use client'

import { Building2 } from 'lucide-react'
import { useCompanyIds } from '@/lib/useCompanyIds'
import ListagemPagarReceberView from '@/components/financeiro/ListagemPagarReceberView'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { RodapeMutuo } from '@/components/financeiro/RodapeMutuo'

export default function Page() {
  const { companyIds } = useCompanyIds()
  const empresaUnica = companyIds.length === 1 ? companyIds[0] : null

  if (!empresaUnica) {
    return (
      <div
        style={{
          background: 'var(--ps-fundo, #FAF7F2)',
          minHeight: '100vh',
          padding: 'var(--ps-space-6, 32px)',
        }}
      >
        <EstadoVazio
          icone={<Building2 size={28} strokeWidth={1.75} />}
          titulo="Receitas a receber"
          descricao="Selecione uma empresa para ver as receitas a receber. Esta tela não tem modo consolidado ou de grupo."
        />
      </div>
    )
  }

  return (
    <>
      <ListagemPagarReceberView companyId={empresaUnica} tipo="receber" />
      <div className="mx-auto max-w-6xl px-4"><RodapeMutuo /></div>
    </>
  )
}
