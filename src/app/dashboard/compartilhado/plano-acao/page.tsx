// Plano de Ação 5W2H — rota pública canônica da tela COMPARTILHADA.
// Correção do 404 do menu (auditoria do Eng. Chefe 10/12): a tela canônica morava em
// /dashboard/_compartilhado/plano-acao, mas no App Router do Next uma pasta com "_" é PRIVADA
// e nunca vira rota — o item de menu (module_catalog plano_acao_5w2h) caía em 404.
// Esta rota pública re-exporta a MESMA página (nada mudou na tela nem no motor; RD-30: nada
// apagado — a pasta privada continua lá e o gate check-plano-acao-5w2h segue lendo-a).
// O caminho antigo /dashboard/_compartilhado/plano-acao passa a redirecionar 308 para cá
// (next.config.ts), então menu, sidebar e os links "Abrir o plano de ação" do Planejamento
// chegam todos aqui.
export { default } from '../../_compartilhado/plano-acao/page'
