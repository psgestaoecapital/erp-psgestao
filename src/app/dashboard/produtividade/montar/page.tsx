// Produção · Montar produto (CEO 07/12, P1 do épico de Produção). 1ª tela do menu Produção: o usuário vê só PRODUTO
// e PASSOS; raia, etapas, postos e estrutura são criados por trás (fn_prod_montar_*). Ver MontarProdutoView.
'use client'
import { MontarProdutoView } from '@/components/producao/MontarProdutoView'

export default function MontarProdutoPage() {
  return <MontarProdutoView />
}
