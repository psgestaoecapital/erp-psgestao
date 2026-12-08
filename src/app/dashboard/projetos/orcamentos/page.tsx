// Hub · orçamento DENTRO do Hub (blueprint hub_projetos · tela 30 · HB0).
// Nenhuma rota/link do Hub pode "sair" para /dashboard/orcamentos: este alias mantém o orçamento sob
// /dashboard/projetos para o usuário permanecer no Hub. O editor é EXATAMENTE o mesmo (RD-52: mesma fonte
// erp_orcamentos, sem 2º editor nem 2ª lista) — só reexportado aqui. Os query params (?id=, ?cliente=,
// ?novo=, ?servico=) são lidos por window.location.search no editor, então funcionam igual neste caminho.
export { default } from '@/app/dashboard/orcamentos/page'
