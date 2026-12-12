'use client'
// RD-106 (CEO 28/11): tela honesta "em breve" pelo kit PS (EmBreveTela) — tokens --ps-*, ícone lucide, sem emoji/hex.
// CEO 29/11: link para página inexistente é PROIBIDO. A rota do menu (Agricultura › Aplicação de Defensivos) dava 404.
import { Sprout } from 'lucide-react'
import EmBreveTela from '@/components/comum/EmBreveTela'

export default function Page() {
  return (
    <EmBreveTela
      titulo="Aplicação de Defensivos"
      subtitulo="Agricultura"
      icone={Sprout}
      resumo="Aqui você vai registrar cada aplicação de defensivo — produto, dose, talhão e responsável — com o histórico que a fiscalização exige. A tela ainda está em construção."
      previsao="Próxima onda do Agro — Agricultura"
      vaiExistir={[
        'Registro da aplicação por talhão: produto, dose e data',
        'Responsável técnico e receita agronômica ligada',
        'Prazo de carência antes da colheita, com aviso',
        'Baixa automática do insumo no estoque',
      ]}
      hoje={[
        { rotulo: 'Áreas da propriedade', descricao: 'Áreas e uso da terra hoje', href: '/dashboard/agro/areas' },
        { rotulo: 'Visão geral do agro', descricao: 'Indicadores da fazenda', href: '/dashboard/agro/dashboard' },
      ]}
    />
  )
}
