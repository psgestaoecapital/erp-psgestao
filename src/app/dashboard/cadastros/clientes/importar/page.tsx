'use client'

import { useCompanyIds } from '@/lib/useCompanyIds'
import ImportarCadastrosView from '@/components/cadastros/ImportarCadastrosView'
import { PaginaPremium } from '@/components/comum/PaginaPremium'
import { EstadoVazio } from '@/components/comum/EstadosTela'
import { Building2 } from 'lucide-react'

export const dynamic = 'force-dynamic'

export default function Page() {
  const { companyIds, selInfo } = useCompanyIds()
  const empresaUnica = selInfo.tipo === 'empresa' && companyIds.length === 1 ? companyIds[0] : null
  // Sem empresa específica: não deixa a tela em branco (auditor/RD-106 item 6) — diz o que a tela faz
  // e como chegar nela (escolher UMA empresa no seletor do topo). Kit premium PS, só tokens --ps-*.
  if (!empresaUnica) {
    return (
      <PaginaPremium
        titulo="Importar clientes por planilha"
        subtitulo="Traga sua carteira de clientes de uma vez, pela planilha padrão PS."
      >
        <EstadoVazio
          icone={<Building2 size={28} strokeWidth={1.75} />}
          titulo="Escolha uma empresa para importar"
          descricao="A importação grava os clientes em uma empresa específica. Selecione uma empresa no seletor do topo (o modo consolidado e os grupos não valem) e a planilha de importação aparece aqui."
        />
      </PaginaPremium>
    )
  }
  return <ImportarCadastrosView companyId={empresaUnica} tipo="cliente" />
}
