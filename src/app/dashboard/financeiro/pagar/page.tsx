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
      <PaginaPremium titulo="Despesas a pagar">
        <EstadoVazio
          titulo="Selecione uma empresa"
          descricao="Escolha uma empresa para ver a listagem de despesas a pagar (sem modo consolidado/grupo)."
        />
      </PaginaPremium>
    )
  }

  return <ListagemPagarReceberView companyId={empresaUnica} tipo="pagar" />
}
