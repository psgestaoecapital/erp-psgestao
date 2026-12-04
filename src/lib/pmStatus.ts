// P&M · tela 101 · req 4b99c6da — VOCABULÁRIO ÚNICO DE SITUAÇÕES para toda a P&M.
// Atrito de mercado que estamos evitando: "situações duplicadas e nomes diferentes" — cada tela
// escrevia o próprio status cru (em_producao, enviada, nao_iniciada, publicado, virou_job…), com
// rótulos e ordem diferentes. Este módulo é a FONTE ÚNICA no front: espelha, 1 para 1, a função
// canônica do banco `fn_pm_status_canonico(text)`, para que front e back falem o mesmo vocabulário.
//
// Uso típico numa tela/lista/kanban:
//   import { statusPm } from '@/lib/pmStatus'
//   const s = statusPm(job.status)   // { canonico, rotulo, ordem, tom }
//   <Badge tom={s.tom}>{s.rotulo}</Badge>   // o rótulo e a cor saem SEMPRE daqui
//
// Não decide cor em hex (RD-106): devolve um TOM semântico; o componente de badge mapeia o tom
// para o token de cor (var(--ps-…)). Assim nenhuma cor fica cravada aqui.

/** As 9 situações canônicas da P&M — o único conjunto que as telas devem exibir/filtrar. */
export type StatusCanonicoPm =
  | 'rascunho'
  | 'novo'
  | 'em_andamento'
  | 'aguardando_aprovacao'
  | 'aprovado'
  | 'recusado'
  | 'concluido'
  | 'cancelado'
  | 'desconhecido'

/** Tom semântico (o componente de badge o converte em token de cor var(--ps-…)). */
export type TomStatus = 'neutro' | 'info' | 'atencao' | 'sucesso' | 'erro'

export type StatusPm = {
  canonico: StatusCanonicoPm
  /** Rótulo pt-BR na língua do cliente — o MESMO em toda a P&M. */
  rotulo: string
  /** Ordem natural da jornada (para ordenar listas e colunas de kanban). */
  ordem: number
  tom: TomStatus
}

// Normalização idêntica à do banco (fn_pm_status_canonico): minúsculo, sem espaços nas pontas,
// sem acento, espaço/hífen/aspas → '_'.
const DE = 'áàâãäéèêëíìîïóòôõöúùûüç \'-'
const PARA = 'aaaaaeeeeiiiiooooouuuuc___'
function normalizar(bruto: string): string {
  const base = (bruto ?? '').trim().toLowerCase()
  let out = ''
  for (const ch of base) {
    const i = DE.indexOf(ch)
    out += i >= 0 ? PARA[i] : ch
  }
  return out
}

// Sinônimos → canônico (MESMO mapa do fn_pm_status_canonico do banco; mantenha os dois em sincronia).
const SINONIMOS: Record<string, StatusCanonicoPm> = {
  rascunho: 'rascunho',

  novo: 'novo', nova: 'novo', nao_iniciada: 'novo', nao_iniciado: 'novo',
  a_fazer: 'novo', pendente: 'novo', aberto: 'novo', aberta: 'novo',
  recebido: 'novo', recebida: 'novo',

  em_analise: 'em_andamento', em_producao: 'em_andamento', em_andamento: 'em_andamento',
  em_execucao: 'em_andamento', producao: 'em_andamento', analise: 'em_andamento',
  executando: 'em_andamento', em_edicao: 'em_andamento',

  em_aprovacao: 'aguardando_aprovacao', enviada: 'aguardando_aprovacao', enviado: 'aguardando_aprovacao',
  aguardando: 'aguardando_aprovacao', aguardando_aprovacao: 'aguardando_aprovacao',
  em_revisao: 'aguardando_aprovacao', revisao: 'aguardando_aprovacao', em_validacao: 'aguardando_aprovacao',

  aprovado: 'aprovado', aprovada: 'aprovado', ativo: 'aprovado', ativa: 'aprovado',
  aceito: 'aprovado', aceita: 'aprovado', validado: 'aprovado', validada: 'aprovado',

  recusada: 'recusado', recusado: 'recusado', reprovado: 'recusado', reprovada: 'recusado',
  rejeitado: 'recusado', rejeitada: 'recusado', negado: 'recusado', negada: 'recusado',

  concluida: 'concluido', concluido: 'concluido', publicado: 'concluido', publicada: 'concluido',
  entregue: 'concluido', entregues: 'concluido', virou_job: 'concluido',
  finalizado: 'concluido', finalizada: 'concluido', fechado: 'concluido', fechada: 'concluido',

  cancelado: 'cancelado', cancelada: 'cancelado', arquivado: 'cancelado', arquivada: 'cancelado',
}

const META: Record<StatusCanonicoPm, Omit<StatusPm, 'canonico'>> = {
  rascunho:             { rotulo: 'Rascunho',              ordem: 0,  tom: 'neutro' },
  novo:                 { rotulo: 'Novo',                  ordem: 1,  tom: 'info' },
  em_andamento:         { rotulo: 'Em andamento',          ordem: 2,  tom: 'info' },
  aguardando_aprovacao: { rotulo: 'Aguardando aprovação',  ordem: 3,  tom: 'atencao' },
  aprovado:             { rotulo: 'Aprovado',              ordem: 4,  tom: 'sucesso' },
  concluido:            { rotulo: 'Concluído',             ordem: 5,  tom: 'sucesso' },
  recusado:             { rotulo: 'Recusado',              ordem: 6,  tom: 'erro' },
  cancelado:            { rotulo: 'Cancelado',             ordem: 7,  tom: 'neutro' },
  desconhecido:         { rotulo: 'Sem situação',          ordem: 99, tom: 'neutro' },
}

/** Canoniza um status cru (mesma regra do banco). Sempre devolve uma das 9 chaves. */
export function statusCanonicoPm(bruto: string | null | undefined): StatusCanonicoPm {
  return SINONIMOS[normalizar(bruto ?? '')] ?? 'desconhecido'
}

/** Resolve um status cru no vocabulário único: canônico + rótulo + ordem + tom. */
export function statusPm(bruto: string | null | undefined): StatusPm {
  const canonico = statusCanonicoPm(bruto)
  return { canonico, ...META[canonico] }
}

/** Todas as situações canônicas, na ordem da jornada (para filtros e colunas de kanban). */
export function statusPmTodos(): StatusPm[] {
  return (Object.keys(META) as StatusCanonicoPm[])
    .map((canonico) => ({ canonico, ...META[canonico] }))
    .sort((a, b) => a.ordem - b.ordem)
}
