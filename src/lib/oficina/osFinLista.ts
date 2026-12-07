// #financeiro-por-fora (pedido Jordana): etiquetas e filtro do FINANCEIRO de cada OS na lista, no mesmo padrão das
// etiquetas de nota fiscal (osNotaLista) — lê o mesmo item de fn_os_nf_situacao, campo `financeiro`.
//   verde  = "Financeiro gerado ✓" (titulos_gerados/lancamento_id; mostra nº/valor do título quando houver)
//   azul   = "Financeiro por fora ✓" (marcado em erp_os_fin_fora; tooltip com a observação)
//   âmbar  = "Financeiro pendente" (sem título nem marcação) — só dentro da janela/corte do controle de NF, com valor
import { anteriorAoControle, STATUS_CONTROLE_NF, type SituacaoNFItem, type EtiquetaNF, type CorEtiquetaNF } from './osNotaLista'

export const FILTROS_FIN = ['todas', 'pendente', 'gerado', 'fora'] as const
export type FiltroFinLista = typeof FILTROS_FIN[number]

/** Financeiro ainda pendente: OS pronta/entregue, com valor, sem título e sem marcação por fora, depois do corte. */
export function finPendente(status: string, item: SituacaoNFItem | undefined, corte: string | null): boolean {
  if (!STATUS_CONTROLE_NF.includes(status) || !item) return false
  if ((item.financeiro ?? 'pendente') !== 'pendente') return false
  if (!item.tem_valor) return false
  return !anteriorAoControle(item, corte)
}

export function passaFiltroFin(filtro: FiltroFinLista, status: string, item: SituacaoNFItem | undefined, corte: string | null): boolean {
  if (filtro === 'todas') return true
  if (filtro === 'pendente') return finPendente(status, item, corte)
  if (filtro === 'gerado') return (item?.financeiro ?? null) === 'gerado'
  return (item?.financeiro ?? null) === 'por_fora'
}

const fmtBRL = (n: number | null | undefined) =>
  n != null && Number.isFinite(Number(n)) ? Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : null

/** Etiqueta de financeiro da OS (0 ou 1). Reusa o componente OSNotaEtiquetas (mesma forma EtiquetaNF). */
export function etiquetasFin(status: string, item: SituacaoNFItem | undefined, corte: string | null): EtiquetaNF[] {
  if (!item) return []
  const fin = item.financeiro ?? 'pendente'
  if (fin === 'gerado') {
    const g = item.fin_gerado
    const val = fmtBRL(g?.valor)
    const extra = [g?.numero ? `nº ${g.numero}` : null, val].filter(Boolean).join(' · ')
    return [{ chave: 'fin-gerado', cor: 'verde' as CorEtiquetaNF, texto: `Financeiro gerado${extra ? ` · ${extra}` : ''} ✓`,
      titulo: 'Título já gerado em Contas a Receber desta OS.' }]
  }
  if (fin === 'por_fora') {
    const f = item.fin_fora
    const val = fmtBRL(f?.valor)
    return [{ chave: 'fin-fora', cor: 'azul' as CorEtiquetaNF, texto: `Financeiro por fora${val ? ` · ${val}` : ''} ✓`,
      titulo: f?.observacao ? `Por fora da OS: ${f.observacao}` : 'Financeiro lançado por fora da OS.' }]
  }
  // pendente: só quando dentro do controle (com valor, depois do corte)
  if (!finPendente(status, item, corte)) return []
  return [{ chave: 'fin-pendente', cor: 'amarelo' as CorEtiquetaNF, texto: 'Financeiro pendente',
    titulo: 'Sem título gerado e sem marcação "por fora".' }]
}
