// Hub · pedidos DENTRO do Hub (orçamento confirmado → "Gerar pedido"). Mesmo padrão do alias de orçamentos (RD-52):
// a tela de pedidos é EXATAMENTE a mesma (/dashboard/pedidos, fonte erp_pedidos, sem 2ª tela nem 2ª lista) — só
// reexportada sob /dashboard/projetos para o usuário não sair do Hub. ?id=<pedido> abre direto no pedido.
// Título <h1>: renderizado pela própria tela reexportada ("Pedidos de Venda").
export { default } from '@/app/dashboard/pedidos/page'
