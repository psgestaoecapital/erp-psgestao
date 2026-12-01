'use client'

import { Building2 } from 'lucide-react'
import { useCompanyIds } from '@/lib/useCompanyIds'
import ListagemPagarReceberView from '@/components/financeiro/ListagemPagarReceberView'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

export default function Page() {
  const { companyIds } = useCompanyIds()
  const empresaUnica = companyIds.length === 1 ? companyIds[0] : null

  if (!empresaUnica) {
    return <SelecioneEmpresa titulo="Receitas a receber" />
  }

  return <ListagemPagarReceberView companyId={empresaUnica} tipo="receber" />
}

function SelecioneEmpresa({ titulo }: { titulo: string }) {
  return (
    <PaginaPremium titulo={titulo}>
      <EstadoVazio
        titulo="Selecione uma empresa"
        descricao="Escolha uma empresa no topo para ver a listagem. Esta tela não tem modo consolidado nem de grupo."
        icone={<Building2 size={28} strokeWidth={1.75} />}
      />
    </PaginaPremium>
  )
}
