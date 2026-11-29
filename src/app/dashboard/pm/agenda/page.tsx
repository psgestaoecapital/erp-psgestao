'use client'

// Agenda Comercial (P&M) — fina casca sobre o componente compartilhado AgendaComercialView (RD-26).
// A mesma agenda é reaproveitada no Hub de Projetos em /dashboard/projetos/agenda.
import { AgendaComercialView } from '@/components/agenda/AgendaComercialView'

export default function AgendaComercialPage() {
  // c301e811: reuniões criadas na Agenda da P&M nascem e são listadas como origem_modulo='pm'
  // (namespace próprio da vertical). O Hub (/dashboard/projetos/agenda) segue no default 'comercial'.
  return <AgendaComercialView origemModulo="pm" />
}
