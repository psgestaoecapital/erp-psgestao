'use client'
// "Conferir e preencher": a leitura vira um formulário editável. Nada grava até o Confirmar (fn_permuta_aplicar_leitura,
// que repete as validações no banco). Divergência que o PRÓPRIO contrato tem → confirmar + justificativa.
import { useMemo, useState, type CSSProperties } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { INDICES, TIPOS_OBRIGACAO, TIPOS_PARCELA, PAPEIS_PARTE, brl, validarPayload, temBloqueio, pendencias, erros, type PayloadAplicar, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { T, cartao, rotulo, btnPrimario, btnSecundario, campo, selo, tom } from './tokens'
import { ROTA } from './PainelContrato'
import { Texto, Numero, Escolha, Marca, Grade, Recorrencia } from './Campos'
import { aplicarLeitura } from './api'

const ROT: Record<string, string> = {
  contratante: 'Contratante', contratada: 'Contratada', permutante: 'Permutante', vendedora: 'Vendedora', compradora: 'Compradora', interveniente: 'Interveniente',
  corretor: 'Corretor', testemunha: 'Testemunha', outro: 'Outro', entrada: 'Entrada', mensal: 'Mensal', reforco: 'Reforço', chaves: 'Chaves', final: 'Final',
  permuta: 'Permuta', pagamento: 'Pagamento', entrega_servico: 'Entrega de serviço', entrega_imovel: 'Entrega do imóvel', documento: 'Documento',
  medicao: 'Medição', nota_fiscal: 'Nota fiscal', producao_minima: 'Produção mínima', escritura: 'Escritura', garantia: 'Garantia',
}
const op = (l: readonly string[]) => l.map((v) => ({ v, l: ROT[v] ?? v }))
const btnMini: CSSProperties = { background: 'none', border: 'none', color: T.vermelho, cursor: 'pointer', fontSize: T.xs, padding: 0 }

function Bloco({ titulo, chave, children, acao }: { titulo: string; chave: string; children: React.ReactNode; acao?: React.ReactNode }) {
  return (
    <section style={{ ...cartao, marginBottom: T.s3 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: T.s2, marginBottom: T.s3 }}>
        <h3 style={{ ...rotulo, margin: 0 }}>{titulo}<AjudaCampo chave={chave} rota={ROTA} /></h3><span style={{ flex: 1 }} />{acao}
      </div>
      {children}
    </section>
  )
}

export function PreviaAplicar({ documentoId, leitura, payloadInicial, onVoltar, onAplicado }: {
  documentoId: string; leitura: PermutaLeituraV1; payloadInicial: PayloadAplicar
  onVoltar: () => void; onAplicado: (r: { permutaId: string; financeiroPendente: number; criados: Record<string, number> }) => void
}) {
  const [p, setP] = useState<PayloadAplicar>(payloadInicial)
  const [confirmar, setConfirmar] = useState(false)
  const [justificativa, setJustificativa] = useState('')
  const [gravando, setGravando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const problemas = useMemo(() => validarPayload(p), [p])
  const bloqueia = temBloqueio(problemas)
  const pend = useMemo(() => pendencias(problemas), [problemas])     // FALTA de dado: não trava, grava "Incompleta"
  const outros = useMemo(() => erros(problemas), [problemas])        // ERRO (bloqueio) + atenção
  const soPendencia = !bloqueia && pend.length > 0                   // só falta: botão vira "Salvar e completar depois"
  const pode = !gravando && (!bloqueia || (confirmar && justificativa.trim().length >= 10))
  const baixa = (c: { confianca: string; valor: unknown }) => c.valor != null && c.confianca === 'baixa'

  const setC = <K extends keyof PayloadAplicar['permuta']>(k: K, v: PayloadAplicar['permuta'][K]) => setP((x) => ({ ...x, permuta: { ...x.permuta, [k]: v } }))
  const setLinha = <L extends 'partes' | 'unidades' | 'parcelas' | 'obrigacoes'>(lista: L, i: number, patch: Partial<PayloadAplicar[L][number]>) =>
    setP((x) => ({ ...x, [lista]: (x[lista] as unknown[]).map((r, j) => (j === i ? { ...(r as object), ...patch } : r)) }))
  const tirar = (lista: 'partes' | 'unidades' | 'parcelas' | 'obrigacoes' | 'precos', i: number) => setP((x) => ({ ...x, [lista]: (x[lista] as unknown[]).filter((_, j) => j !== i) }))

  async function gravar() {
    setGravando(true); setErro(null)
    const r = await aplicarLeitura(documentoId, { ...p, confirmar_divergencias: bloqueia ? confirmar : false, justificativa: bloqueia ? justificativa.trim() : null })
    setGravando(false)
    if (!r.ok) { setErro(r.mensagem); return }
    onAplicado(r)
  }

  const c = p.permuta, L = leitura
  return (
    <div>
      <p style={{ fontSize: T.sm, color: T.suave, margin: `0 0 ${T.s3}`, display: 'flex', alignItems: 'center' }}>
        Confira e corrija o que precisar. Campo amarelo = leitura com confiança baixa.<AjudaCampo chave="ge.permutas.leitor.previa" rota={ROTA} />
      </p>

      <Bloco titulo="Contrato" chave="ge.permutas.leitor.conferir">
        <Grade>
          <Texto rot="Contratante" chave="hub.permutas.contratante" valor={c.contratante} onChange={(v) => setC('contratante', v)} />
          <Texto rot="Imóvel / ativo" chave="hub.permutas.ativo_descr" valor={c.ativo_descr} onChange={(v) => setC('ativo_descr', v)} />
          <Texto rot="Número" chave="ge.permutas.contrato.numero" valor={c.numero_contrato} onChange={(v) => setC('numero_contrato', v)} baixa={baixa(L.documento.numero)} />
          <Texto rot="Assinatura" chave="ge.permutas.contrato.data_assinatura" tipo="date" valor={c.data_assinatura} onChange={(v) => setC('data_assinatura', v)} baixa={baixa(L.documento.data_assinatura)} />
          <Escolha rot="Sentido" chave="ge.permutas.leitor.sentido" valor={c.sentido} onChange={(v) => setC('sentido', v)} opcoes={[{ v: 'recebemos_imovel', l: 'Recebemos imóvel' }, { v: 'compramos_imovel', l: 'Entregamos imóvel' }]} />
        </Grade>
      </Bloco>

      <Bloco titulo="Valores e correção" chave="ge.permutas.leitor.valores">
        <Grade>
          <Numero rot="Valor total" sufixo="R$" chave="ge.permutas.contrato.valor_total" valor={c.valor_total} onChange={(v) => setC('valor_total', v)} baixa={baixa(L.valores.total)} />
          <Numero rot="Em permuta" sufixo="R$" chave="ge.permutas.contrato.valor_permuta" valor={c.valor_permuta} onChange={(v) => setC('valor_permuta', v)} baixa={baixa(L.valores.parte_permuta.valor)} />
          <Numero rot="Em dinheiro" sufixo="R$" chave="ge.permutas.contrato.valor_dinheiro" valor={c.valor_dinheiro} onChange={(v) => setC('valor_dinheiro', v)} baixa={baixa(L.valores.parte_dinheiro.valor)} />
          <Numero rot="Valor em índice" chave="ge.permutas.contrato.valor_em_indice" valor={c.valor_total_em_indice} onChange={(v) => setC('valor_total_em_indice', v)} />
          <Escolha rot="Índice" chave="ge.permutas.contrato.indice" valor={c.indice_reajuste} onChange={(v) => setC('indice_reajuste', v)} opcoes={op(INDICES.filter((i) => i !== 'nenhum'))} />
          <Texto rot="Mês-base" tipo="month" chave="ge.permutas.contrato.indice_base_mes" valor={c.indice_base_mes} onChange={(v) => setC('indice_base_mes', v)} />
          <Numero rot="Índice no mês-base" chave="ge.permutas.contrato.indice_base_valor" valor={c.indice_base_valor} onChange={(v) => setC('indice_base_valor', v)} />
          <Numero rot="% permuta por nota" chave="ge.permutas.contrato.pct_por_nota" valor={c.pct_permuta_por_nota} onChange={(v) => setC('pct_permuta_por_nota', v)} />
          <Numero rot="% dinheiro por nota" chave="ge.permutas.contrato.pct_por_nota" valor={c.pct_dinheiro_por_nota} onChange={(v) => setC('pct_dinheiro_por_nota', v)} />
        </Grade>
        <div style={{ marginTop: T.s3 }}><Marca rot="Só variação positiva do índice" chave="ge.permutas.contrato.so_variacao_positiva" valor={c.so_variacao_positiva} onChange={(v) => setC('so_variacao_positiva', v)} /></div>
      </Bloco>

      <Bloco titulo="Prazos e penalidades" chave="ge.permutas.leitor.prazos">
        <Grade>
          <Texto rot="Início da execução" tipo="date" chave="ge.permutas.contrato.execucao" valor={c.prazo_execucao_inicio} onChange={(v) => setC('prazo_execucao_inicio', v)} />
          <Texto rot="Fim da execução" tipo="date" chave="ge.permutas.contrato.execucao" valor={c.prazo_execucao_fim} onChange={(v) => setC('prazo_execucao_fim', v)} />
          <Texto rot="Entrega do imóvel" tipo="date" chave="ge.permutas.contrato.entrega" valor={c.entrega_imovel_prevista} onChange={(v) => setC('entrega_imovel_prevista', v)} />
          <Numero rot="Tolerância" sufixo="dias" chave="ge.permutas.contrato.entrega" valor={c.tolerancia_entrega_dias} onChange={(v) => setC('tolerancia_entrega_dias', v)} />
          <Numero rot="Multa de mora" sufixo="%" chave="ge.permutas.contrato.multa_mora" valor={c.multa_mora_pct} onChange={(v) => setC('multa_mora_pct', v)} />
          <Numero rot="Juros de mora" sufixo="% a.m." chave="ge.permutas.contrato.multa_mora" valor={c.juros_mora_pct_am} onChange={(v) => setC('juros_mora_pct_am', v)} />
          <Numero rot="Honorários" sufixo="%" chave="ge.permutas.contrato.honorarios" valor={c.honorarios_pct} onChange={(v) => setC('honorarios_pct', v)} />
          <Numero rot="Multa de rescisão" sufixo="%" chave="ge.permutas.contrato.multa_rescisao" valor={c.multa_rescisao_pct} onChange={(v) => setC('multa_rescisao_pct', v)} />
          <Texto rot="Foro" chave="ge.permutas.contrato.foro" valor={c.foro} onChange={(v) => setC('foro', v)} />
        </Grade>
      </Bloco>

      <Bloco titulo={`Partes (${p.partes.length})`} chave="ge.permutas.leitor.partes">
        {p.partes.map((pt, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: T.s2, alignItems: 'end', paddingBottom: T.s3, marginBottom: T.s3, borderBottom: `1px solid ${T.borda}` }}>
            <Escolha rot="Papel" chave="ge.permutas.previa.parte_papel" valor={pt.papel} onChange={(v) => setLinha('partes', i, { papel: v ?? 'outro' })} opcoes={op([...PAPEIS_PARTE, 'outro'])} />
            <Texto rot="Nome" chave="ge.permutas.previa.parte_nome" valor={pt.nome} onChange={(v) => setLinha('partes', i, { nome: v ?? '' })} />
            <Texto rot="CNPJ" chave="ge.permutas.previa.parte_doc" valor={pt.cnpj_cpf} onChange={(v) => setLinha('partes', i, { cnpj_cpf: v })} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button type="button" onClick={() => tirar('partes', i)} style={btnMini}>Tirar</button><AjudaCampo chave="ge.permutas.previa.remover" rota={ROTA} /></span>
          </div>
        ))}
      </Bloco>

      <Bloco titulo={`Imóveis (${p.unidades.length})`} chave="ge.permutas.previa.unidade">
        {p.unidades.map((u, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: T.s2, alignItems: 'end', paddingBottom: T.s3, marginBottom: T.s3, borderBottom: `1px solid ${T.borda}` }}>
            <Texto rot="Edifício" chave="ge.permutas.previa.unidade" valor={u.edificio} onChange={(v) => setLinha('unidades', i, { edificio: v })} />
            <Texto rot="Unidade" chave="ge.permutas.previa.unidade" valor={u.unidade} onChange={(v) => setLinha('unidades', i, { unidade: v })} />
            <Texto rot="Vagas" chave="ge.permutas.previa.unidade" valor={u.vagas} onChange={(v) => setLinha('unidades', i, { vagas: v })} />
            <Numero rot="Valor" sufixo="R$" chave="ge.permutas.previa.unidade" valor={u.valor} onChange={(v) => setLinha('unidades', i, { valor: v })} />
            <Texto rot="Entrega" tipo="date" chave="ge.permutas.previa.unidade" valor={u.entrega_prevista} onChange={(v) => setLinha('unidades', i, { entrega_prevista: v })} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button type="button" onClick={() => tirar('unidades', i)} style={btnMini}>Tirar</button><AjudaCampo chave="ge.permutas.previa.remover" rota={ROTA} /></span>
          </div>
        ))}
      </Bloco>

      <Bloco titulo={`Parcelas (${p.parcelas.length}) · soma em dinheiro R$ ${brl(p.parcelas.reduce((s, x) => s + (x.valor_dinheiro ?? 0), 0))}`} chave="ge.permutas.previa.parcela">
        {p.parcelas.map((x, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: T.s2, alignItems: 'end', paddingBottom: T.s3, marginBottom: T.s3, borderBottom: `1px solid ${T.borda}` }}>
            <strong style={{ fontSize: T.sm, alignSelf: 'center' }}>Parcela {x.numero ?? i + 1}{x.total_parcelas ? `/${x.total_parcelas}` : ''}</strong>
            <Escolha rot="Tipo" chave="ge.permutas.previa.parcela" valor={x.tipo} onChange={(v) => setLinha('parcelas', i, { tipo: v ?? 'mensal' })} opcoes={op(TIPOS_PARCELA)} />
            <Texto rot="Vencimento" tipo="date" chave="ge.permutas.previa.parcela" valor={x.vencimento} onChange={(v) => setLinha('parcelas', i, { vencimento: v })} />
            <Numero rot="Dinheiro" sufixo="R$" chave="ge.permutas.previa.parcela" valor={x.valor_dinheiro} onChange={(v) => setLinha('parcelas', i, { valor_dinheiro: v })} />
            <Numero rot="Permuta" sufixo="R$" chave="ge.permutas.previa.parcela" valor={x.valor_permuta} onChange={(v) => setLinha('parcelas', i, { valor_permuta: v })} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button type="button" onClick={() => tirar('parcelas', i)} style={btnMini}>Tirar</button><AjudaCampo chave="ge.permutas.previa.remover" rota={ROTA} /></span>
          </div>
        ))}
      </Bloco>

      <Bloco titulo={`Obrigações (${p.obrigacoes.length})`} chave="ge.permutas.previa.obrigacao">
        {p.obrigacoes.map((o, i) => (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: T.s2, alignItems: 'end', paddingBottom: T.s3, marginBottom: T.s3, borderBottom: `1px solid ${T.borda}` }}>
            <Escolha rot="Lado" chave="ge.permutas.previa.obrigacao" valor={o.lado} onChange={(v) => setLinha('obrigacoes', i, { lado: (v as 'nossa' | 'deles') ?? 'nossa' })} opcoes={[{ v: 'nossa', l: 'Nós fazemos' }, { v: 'deles', l: 'Eles fazem' }]} />
            <Escolha rot="Tipo" chave="ge.permutas.previa.obrigacao" valor={o.tipo} onChange={(v) => setLinha('obrigacoes', i, { tipo: v ?? 'outro' })} opcoes={op(TIPOS_OBRIGACAO)} />
            <Texto rot="O quê" chave="ge.permutas.previa.obrigacao" valor={o.descricao} onChange={(v) => setLinha('obrigacoes', i, { descricao: v ?? '' })} />
            <Texto rot="Até" tipo="date" chave="ge.permutas.previa.obrigacao" valor={o.data_limite} onChange={(v) => setLinha('obrigacoes', i, { data_limite: v })} />
            <Recorrencia chave="ge.permutas.previa.repete" valor={o.recorrencia} onChange={(v) => setLinha('obrigacoes', i, { recorrencia: v })} />
            <span style={{ display: 'inline-flex', alignItems: 'center' }}><button type="button" onClick={() => tirar('obrigacoes', i)} style={btnMini}>Tirar</button><AjudaCampo chave="ge.permutas.previa.remover" rota={ROTA} /></span>
          </div>
        ))}
      </Bloco>

      <Bloco titulo="Validações" chave="ge.permutas.leitor.validacoes">
        {problemas.length === 0 && <div style={{ ...selo(T.verde), whiteSpace: 'normal' }}>Tudo confere: as contas fecham e as datas fazem sentido.</div>}
        {pend.length > 0 && (
          <div style={{ padding: `${T.s2} ${T.s3}`, marginBottom: T.s2, borderRadius: T.raioCampo, background: tom(T.amarelo, 12) }}>
            <span style={{ display: 'inline-flex', alignItems: 'center' }}>
              <span style={selo(T.amarelo)}>Faltam {pend.length} informaç{pend.length === 1 ? 'ão' : 'ões'}</span>
              <AjudaCampo chave="ge.permutas.leitor.pendencias" rota={ROTA} />
            </span>
            <div style={{ fontSize: T.sm, color: T.texto, marginTop: T.s1 }}>Você pode salvar assim e completar depois — isto não impede de gravar.</div>
            <ul style={{ margin: `${T.s1} 0 0`, paddingLeft: T.s3, fontSize: T.sm, color: T.texto }}>
              {pend.map((x, i) => <li key={i}>{x.porque} <span style={{ color: T.suave }}>{x.o_que_fazer}</span></li>)}
            </ul>
          </div>
        )}
        {outros.map((x, i) => (
          <div key={i} style={{ padding: `${T.s2} ${T.s3}`, marginBottom: T.s2, borderRadius: T.raioCampo, background: tom(x.severidade === 'bloqueio' ? T.vermelho : T.amarelo, 12) }}>
            <span style={selo(x.severidade === 'bloqueio' ? T.vermelho : T.amarelo)}>{x.severidade === 'bloqueio' ? 'Precisa resolver' : 'Atenção'}</span>
            <div style={{ fontSize: T.sm, color: T.texto, marginTop: T.s1 }}><strong>Por quê:</strong> {x.porque}</div>
            <div style={{ fontSize: T.sm, color: T.texto }}><strong>O que fazer:</strong> {x.o_que_fazer}</div>
          </div>
        ))}
        {bloqueia && (
          <div style={{ marginTop: T.s2, display: 'grid', gap: T.s2 }}>
            <Marca rot="O próprio contrato está assim: gravar mesmo com a divergência" chave="ge.permutas.leitor.confirmar_divergencia" valor={confirmar} onChange={setConfirmar} />
            {confirmar && (
              <label style={{ display: 'flex', flexDirection: 'column', gap: T.s1, fontSize: T.xs, color: T.suave }}>
                <span style={{ display: 'inline-flex', alignItems: 'center' }}>Por que o contrato está assim (mín. 10 letras)<AjudaCampo chave="ge.permutas.leitor.justificativa" rota={ROTA} /></span>
                <textarea value={justificativa} onChange={(e) => setJustificativa(e.target.value)} rows={2} style={{ ...campo, padding: T.s2 }} />
              </label>
            )}
          </div>
        )}
      </Bloco>

      {erro && <div role="alert" style={{ ...cartao, background: tom(T.vermelho, 12), color: T.texto, fontSize: T.sm, marginBottom: T.s3 }}>{erro}</div>}
      <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', position: 'sticky', bottom: 0, background: T.sup, padding: `${T.s3} 0` }}>
        <button type="button" onClick={onVoltar} style={btnSecundario}>Voltar ao resumo</button>
        <span style={{ flex: 1 }} />
        <span style={{ display: 'inline-flex', alignItems: 'center' }}>
          <button type="button" disabled={!pode} onClick={gravar} style={{ ...btnPrimario, opacity: pode ? 1 : 0.5, cursor: pode ? 'pointer' : 'not-allowed' }}>{gravando ? 'Gravando…' : soPendencia ? 'Salvar e completar depois' : 'Confirmar e criar a permuta'}</button>
          <AjudaCampo chave={soPendencia ? 'ge.permutas.leitor.salvar_incompleto' : 'ge.permutas.leitor.confirmar'} rota={ROTA} />
        </span>
      </div>
    </div>
  )
}
