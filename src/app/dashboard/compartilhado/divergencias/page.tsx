'use client'

// Fila de Divergências (RD-49) — rota pública canônica da tela COMPARTILHADA.
// Correção do 404 do menu (auditoria do Eng. Chefe 10/12): a tela morava em
// /dashboard/_compartilhado/divergencias, mas no App Router do Next uma pasta com "_" é PRIVADA
// e nunca vira rota — o item de menu (module_catalog "Divergências", erp_core) caía em 404.
// Mesma tela de sempre, pelo componente compartilhado CentralDivergencias (RD-30: nada apagado).
// O caminho antigo /dashboard/_compartilhado/divergencias redireciona 308 para cá (next.config.ts).
import CentralDivergencias from '@/components/divergencias/CentralDivergencias'

export default function DivergenciasCompartilhadoPage() {
  return <CentralDivergencias />
}
