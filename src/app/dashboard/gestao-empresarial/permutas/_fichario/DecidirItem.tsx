'use client'
// Permutas 2.0 — confirmação da decisão do financeiro sobre UM item (ou um lote, na fila): enviar ao financeiro,
// não vincular (motivo obrigatório) ou desfazer (estorno, motivo obrigatório). Nada vai ao financeiro sem este clique.
// Chama só fn_permuta_vinculo_decidir, uma vez por item; erro volta com o porquê e o que fazer.
import { useState } from 'react'
import { supabase } from '@/lib/supabase'
import { erroAmigavel } from '@/lib/erroAmigavel'
import { FormularioLateral, CampoFormulario } from '@/components/comum/FormularioLateral'
import { T, botao, brl, dataBr, efeitoEnvio, textoErro, type Decisao, type ItemTipo } from './comum'

export type ItemDecisao = {
  vinculoId: string; itemTipo: ItemTipo; descricao: string; unidade?: string; valor: number | null; data: string | null
  /** chaves sem lado definido: a tela pergunta "a receber" ou "a pagar" */
  pedeLado?: boolean
}

export type Acao = Exclude<Decisao, 'pendente'> | 'desfazer'

const TITULO: Record<Acao, string> = {
  vinculado: 'Enviar ao financeiro',
  nao_vincular: 'Não levar ao financeiro',
  desfazer: 'Desfazer a decisão',
}

type Resultado = { id: string; ok: boolean; texto: string }

export function DecidirItem({ itens, acao, aoFechar, aoConcluir }: {
  itens: ItemDecisao[]; acao: Acao; aoFechar: () => void; aoConcluir: (r: Resultado[]) => void
}) {
  const [motivo, setMotivo] = useState('')
  const [lado, setLado] = useState<'' | 'receber' | 'pagar'>('')
  const [enviando, setEnviando] = useState(false)
  const [erroCampo, setErroCampo] = useState<string | null>(null)
  const [resultados, setResultados] = useState<Resultado[]>([])

  const precisaMotivo = acao !== 'vinculado'
  const precisaLado = acao === 'vinculado' && itens.some(i => i.pedeLado)
  const total = itens.reduce((s, i) => s + (i.valor ?? 0), 0)

  const confirmar = async () => {
    if (precisaMotivo && !motivo.trim()) { setErroCampo('Escreva o motivo: ele fica no histórico do item.'); return }
    if (precisaLado && !lado) { setErroCampo('Escolha se o saldo das chaves é a receber ou a pagar.'); return }
    setErroCampo(null); setEnviando(true)
    const out: Resultado[] = []
    for (const i of itens) {   // um item por vez: cada um é uma autorização própria, com o próprio rastro
      const { data, error } = await supabase.rpc('fn_permuta_vinculo_decidir', {
        p_id: i.vinculoId,
        p_decisao: acao === 'desfazer' ? 'pendente' : acao,
        p_motivo: motivo.trim() || null,
        p_titulo_tipo: i.pedeLado && lado ? lado : null,
      })
      const d = data as { ok: boolean; erro?: string; porque?: string; o_que_fazer?: string } | null
      if (error) out.push({ id: i.vinculoId, ok: false, texto: `${i.descricao}: ${erroAmigavel(error)}` })
      else if (!d?.ok) out.push({ id: i.vinculoId, ok: false, texto: `${i.descricao}: ${textoErro(d, 'não foi possível concluir.')}` })
      else out.push({ id: i.vinculoId, ok: true, texto: i.descricao })
    }
    setEnviando(false); setResultados(out)
    if (out.every(r => r.ok)) aoConcluir(out)
  }

  const falhas = resultados.filter(r => !r.ok)
  return (
    <FormularioLateral
      aberto
      aoFechar={() => { if (resultados.some(r => r.ok)) aoConcluir(resultados); else aoFechar() }}
      titulo={TITULO[acao]}
      subtitulo={itens.length === 1 ? itens[0].descricao : `${itens.length} itens · ${brl(total)}`}
      ajudaChave={acao === 'vinculado' ? 'ge.permutas.fin.enviar' : acao === 'nao_vincular' ? 'ge.permutas.fin.nao_vincular' : 'ge.permutas.fin.desfazer'}
      rodape={
        <div style={{ display: 'flex', gap: T.s2, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" onClick={aoFechar} style={botao()} disabled={enviando}>Cancelar</button>
          <button type="button" onClick={() => void confirmar()} disabled={enviando} data-testid="permutas-decidir-confirmar"
            style={{ ...botao(acao === 'desfazer' ? 'perigo' : 'principal'), opacity: enviando ? 0.6 : 1 }}>
            {enviando ? 'Gravando…' : acao === 'vinculado' ? (itens.length > 1 ? `Enviar ${itens.length} itens` : 'Enviar ao financeiro') : acao === 'nao_vincular' ? 'Confirmar' : 'Desfazer'}
          </button>
        </div>
      }
    >
      <div style={{ fontSize: T.fsSm, color: T.texto, lineHeight: 1.5 }}>
        {acao === 'vinculado' && <p style={{ margin: 0 }}>
          {itens.length === 1 ? efeitoEnvio[itens[0].itemTipo] : 'Cada item vira o seu próprio lançamento no financeiro: parcela vira título com o próprio vencimento; pagamento vira baixa por permuta na nota, sem banco.'}
        </p>}
        {acao === 'nao_vincular' && <p style={{ margin: 0 }}>O item fica fora do financeiro, com o motivo registrado. Dá para desfazer depois.</p>}
        {acao === 'desfazer' && <p style={{ margin: 0 }}>Se o item já foi ao financeiro, o lançamento é <strong>estornado</strong> (cancelado, nunca apagado) e o item volta a aguardar. Se já houver recebimento no título, estorne primeiro no financeiro.</p>}
      </div>

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: T.s2 }}>
        {itens.map(i => (
          <li key={i.vinculoId} style={{ display: 'flex', justifyContent: 'space-between', gap: T.s3, fontSize: T.fsSm, borderBottom: `1px solid ${T.borda}`, paddingBottom: T.s2 }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ color: T.texto, fontWeight: 600 }}>{i.descricao}</span>
              <span style={{ display: 'block', fontSize: T.fsXs, color: T.suave }}>{[i.unidade, i.data ? dataBr(i.data) : null].filter(Boolean).join(' · ')}</span>
            </span>
            <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: T.texto }}>{brl(i.valor)}</span>
          </li>
        ))}
      </ul>

      {precisaLado && (
        <div data-ajuda="ge.permutas.fin.lado">
          <CampoFormulario rotulo="O saldo das chaves é" ajudaChave="ge.permutas.fin.lado" obrigatorio>
            <select value={lado} onChange={e => setLado(e.target.value as '' | 'receber' | 'pagar')} style={campo} data-testid="permutas-decidir-lado">
              <option value="">Escolha…</option>
              <option value="receber">A receber (o permutante paga)</option>
              <option value="pagar">A pagar (a empresa paga)</option>
            </select>
          </CampoFormulario>
        </div>
      )}

      <div data-ajuda={acao === 'desfazer' ? 'ge.permutas.fin.desfazer' : 'ge.permutas.fin.nao_vincular'}>
        <CampoFormulario rotulo={precisaMotivo ? 'Motivo' : 'Observação (opcional)'} obrigatorio={precisaMotivo}
          ajudaChave={acao === 'desfazer' ? 'ge.permutas.fin.desfazer' : 'ge.permutas.fin.nao_vincular'} erro={erroCampo ?? undefined}>
          <textarea value={motivo} onChange={e => setMotivo(e.target.value)} rows={3} style={{ ...campo, minHeight: 80, paddingBlock: T.s2 }}
            data-testid="permutas-decidir-motivo"
            placeholder={acao === 'nao_vincular' ? 'Ex.: já lançado à mão no financeiro' : acao === 'desfazer' ? 'Ex.: valor errado na nota' : ''} />
        </CampoFormulario>
      </div>

      {falhas.length > 0 && (
        <div role="alert" style={{ border: `1px solid ${T.vermelho}`, borderRadius: T.raioCartao, padding: T.s3, fontSize: T.fsSm, color: T.texto }}>
          <strong style={{ color: T.vermelho }}>{falhas.length === itens.length ? 'Nada foi gravado.' : `${itens.length - falhas.length} de ${itens.length} gravados; ${falhas.length} com problema:`}</strong>
          <ul style={{ margin: `${T.s2} 0 0`, paddingLeft: T.s4 }}>{falhas.map(f => <li key={f.id}>{f.texto}</li>)}</ul>
        </div>
      )}
    </FormularioLateral>
  )
}

const campo = {
  width: '100%', minHeight: T.campo, borderRadius: T.raioBotao, border: `1px solid ${T.borda}`,
  background: T.superficie, color: T.texto, fontSize: T.fsSm, paddingInline: T.s3, fontFamily: 'inherit',
} as const
