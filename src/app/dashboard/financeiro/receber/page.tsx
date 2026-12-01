'use client'

import { useCompanyIds } from '@/lib/useCompanyIds'
import ListagemPagarReceberView from '@/components/financeiro/ListagemPagarReceberView'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'

export default function Page() {
  const { companyIds } = useCompanyIds()
  const empresaUnica = companyIds.length === 1 ? companyIds[0] : null

  if (!empresaUnica) {
    return (
      <PaginaPremium titulo="Receitas a receber">
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa para ver a listagem de receitas a receber (sem modo consolidado/grupo)."
        />
      </PaginaPremium>
    )
  }

  return <ListagemPagarReceberView companyId={empresaUnica} tipo="receber" />
}
