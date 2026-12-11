// A rota /dashboard/revenda/veiculo está no catálogo (module_catalog/system_screens, RD-50), mas não tinha
// página própria: só existe /veiculo/[id] (a ficha de um veículo). Abrir /veiculo sem o id dava "Página não
// encontrada" (auditoria 11/12). A lista de veículos do estoque é o Pátio — esta rota resolve ao Pátio,
// sem duplicar a UI (mesmo padrão de /dashboard/dev/codes → /dashboard/dev).
import { redirect } from 'next/navigation'

export default function RevendaVeiculoIndex() {
  redirect('/dashboard/revenda/patio')
}
