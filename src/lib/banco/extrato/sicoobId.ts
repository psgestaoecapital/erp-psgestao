// id_externo do extrato Sicoob quando a API não devolve id da transação (P0 duplicidade zero, follow-up 09/12).
//
// Antes: hash(data|valor|natureza|descricao|documento|ORDEM NO DIA), onde a ordem era a posição da linha entre TODAS as
// linhas do dia. Quando o banco devolvia o dia em outra ordem (ou chegava um lançamento novo no meio), o id de linhas
// que já estavam gravadas mudava — o id deixava de reconhecer a mesma transação.
// Agora: a ordem é contada só entre linhas de CONTEÚDO IDÊNTICO no dia (como já faz o adaptador do BB). Reordenar o dia
// ou incluir um lançamento novo não muda o id dos outros; dois lançamentos idênticos continuam com ids distintos (1, 2).
// Compatível com os ids já gravados: a fórmula do hash é a mesma; para o lançamento de conteúdo único no dia que era
// o 1º do dia, o id é idêntico ao antigo. Nos demais casos o id novo difere do antigo, e quem reconhece a repetição é a
// regra única do banco (conteúdo idêntico, com multiplicidade): nada duplica (provado na PR).
import { createHash } from 'node:crypto'

export interface CamposSicoob {
  data: string
  valor: number
  natureza: 'credito' | 'debito'
  descricao: string
  documento: string | null
  idFornecido?: string | null
}

export function hashIdExterno(inputs: string[]): string {
  return createHash('sha1').update(inputs.join('|')).digest('hex').slice(0, 32)
}

function chaveConteudo(c: CamposSicoob): string {
  return [c.data, c.valor.toFixed(2), c.natureza, c.descricao, c.documento ?? ''].join('|')
}

// Atribui o id_externo de cada linha (na ordem recebida). A ordem só conta entre linhas idênticas do mesmo dia.
export function atribuirIdsSicoob(contaConta: string, linhas: CamposSicoob[]): string[] {
  const vistos = new Map<string, number>()
  return linhas.map((c) => {
    if (c.idFornecido && String(c.idFornecido).length > 0) return `sicoob:${contaConta}:${c.idFornecido}`
    const chave = chaveConteudo(c)
    const ordem = (vistos.get(chave) ?? 0) + 1
    vistos.set(chave, ordem)
    return `sicoob:${contaConta}:${hashIdExterno([c.data, c.valor.toFixed(2), c.natureza, c.descricao, c.documento ?? '', String(ordem)])}`
  })
}
