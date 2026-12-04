'use client'

// Agenda Comercial (P&M) — fina casca sobre o componente compartilhado AgendaComercialView (RD-26).
// A mesma agenda é reaproveitada no Hub de Projetos em /dashboard/projetos/agenda.
import { AgendaComercialView } from '@/components/agenda/AgendaComercialView'

export default function AgendaComercialPage() {
  // P&M lê o fluxo lead→tarefa ('comercial') e as reuniões criadas aqui ('pm') juntos; reunião nova grava 'pm'
  // (requisito c301e811). O Hub de Projetos segue só 'comercial' (default do componente). Não mexe em linhas existentes.
  return <AgendaComercialView origens={['comercial', 'pm']} origemCriar="pm" />
}
