'use client'
// "O que o contrato diz" — resumo lateral da leitura (permuta_leitura_v1). Só mostra; quem grava é a prévia (Confirmar).
// Cada valor traz o selo de confiança e o "ver no contrato" (trecho ≤ 25 palavras + cláusula).
import { useState, type ReactNode } from 'react'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { brl, leituraParaPayload, validarPayload, type Campo, type PermutaLeituraV1 } from '@/lib/permutas/leituraContrato'
import { T, cartao, rotulo, selo, tom } from './tokens'

export const ROTA = '/dashboard/gestao-empresarial/permutas'
const dataBR = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso ?? '—')
const mesBR = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}/.test(iso) ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso ?? '—')
const pct = (v: number | null | undefined) => (v == null ? '—' : `${String(v).replace('.', ',')}%`)
const moeda = (v: number | null | undefined) => (v == null ? '—' : `R$ ${brl(v)}`)
const LADO: Record<string, string> = { nossa: 'Nós fazemos', deles: 'Eles fazem' }
const TIPO_OBR: Record<string, string> = { pagamento: 'Pagamento', entrega_servico: 'Entrega de serviço', entrega_imovel: 'Entrega do imóvel', documento: 'Documento', medicao: 'Medição', nota_fiscal: 'Nota fiscal', producao_minima: 'Produção mínima', escritura: 'Escritura', garantia: 'Garantia', outro: 'Outro' }
const SEV: Record<string, { cor: string; l: string }> = { critico: { cor: T.vermelho, l: 'Crítico' }, atencao: { cor: T.amarelo, l: 'Atenção' }, info: { cor: T.suave, l: 'Info' } }

export function SeloConfianca({ c }: { c: 'alta' | 'media' | 'baixa' }) {
  const cor = c === 'alta' ? T.verde : c === 'media' ? T.amarelo : T.vermelho
  return <span style={selo(cor)} title="Confiança da leitura neste campo">{c === 'alta' ? 'Alta' : c === 'media' ? 'Média' : 'Baixa'}</span>
}

/** uma linha "rótulo · valor" com o selo de confiança e o "ver no contrato" */
export function LinhaCampo<V>({ rot, c, fmt }: { rot: string; c: Campo<V>; fmt?: (v: V) => string }) {
  const [ver, setVer] = useState(false)
  const temValor = c.valor != null && c.valor !== ''
  return (
    <div style={{ padding: `${T.s2} 0`, borderTop: `1px solid ${T.borda}` }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: T.s2, flexWrap: 'wrap' }}>
        <span style={{ fontSize: T.xs, color: T.suave, minWidth: 130 }}>{rot}</span>
        <strong style={{ fontSize: T.sm, color: temValor ? T.texto : T.suave, flex: 1, fontVariantNumeric: 'tabular-nums' }}>
          {temValor ? (fmt ? fmt(c.valor as V) : String(c.valor)) : 'não consta'}
        </strong>
        {temValor && <SeloConfianca c={c.confianca} />}
        {(c.trecho || c.clausula) && (
          <button type="button" onClick={() => setVer((x) => !x)} style={{ background: 'none', border: 'none', color: T.destaque, fontSize: T.xs, cursor: 'pointer', padding: 0 }}>
            {ver ? 'fechar' : 'ver no contrato'}
          </button>
        )}
      </div>
      {ver && (
        <blockquote style={{ margin: `${T.s1} 0 0`, padding: `${T.s2} ${T.s3}`, background: tom(T.destaque, 8), borderLeft: `3px solid ${T.destaque}`, borderRadius: T.raioCampo, fontSize: T.xs, color: T.texto }}>
          {c.trecho ? `“${c.trecho}”` : 'Sem trecho copiado.'}{c.clausula && <span style={{ color: T.suave }}> · cláusula {c.clausula}</span>}
        </blockquote>
      )}
    </div>
  )
}

function Secao({ titulo, chave, children }: { titulo: string; chave: string; children: ReactNode }) {
  return (
    <section style={{ ...cartao, marginBottom: T.s3 }}>
      <h3 style={{ ...rotulo, margin: `0 0 ${T.s2}` }}>{titulo}<AjudaCampo chave={chave} rota={ROTA} /></h3>
      {children}
    </section>
  )
}

export function PainelContrato({ l, demo }: { l: PermutaLeituraV1; demo?: boolean }) {
  const payload = leituraParaPayload(l)
  const problemas = validarPayload(payload)
  const somaOk = !problemas.some((p) => p.codigo === 'soma_partes' || p.codigo === 'soma_parcelas_dinheiro')
  const sentido = l.sentido.valor === 'recebemos_imovel' ? 'Recebemos imóvel' : l.sentido.valor === 'compramos_imovel' ? 'Entregamos imóvel' : 'Sentido não identificado'
  const nossas = l.obrigacoes.filter((o) => o.lado === 'nossa'), deles = l.obrigacoes.filter((o) => o.lado === 'deles')
  const somaParc = payload.parcelas.reduce((s, p) => s + (p.valor_dinheiro ?? 0), 0)

  return (
    <div>
      {demo && <div style={{ ...selo(T.destaque), marginBottom: T.s3, whiteSpace: 'normal' }}>Leitura de demonstração (contrato de exemplo da DEMO)</div>}

      {/* alertas primeiro: é o que pede ação */}
      {l.alertas.length > 0 && (
        <Secao titulo="Alertas do contrato" chave="ge.permutas.leitor.alertas">
          {l.alertas.map((a, i) => (
            <div key={i} style={{ display: 'flex', gap: T.s2, padding: `${T.s2} ${T.s3}`, marginTop: T.s1, borderRadius: T.raioCampo, background: tom(SEV[a.severidade]?.cor ?? T.suave, 12) }}>
              <span style={selo(SEV[a.severidade]?.cor ?? T.suave)}>{SEV[a.severidade]?.l ?? a.severidade}</span>
              <span style={{ fontSize: T.sm, color: T.texto }}>{a.descricao}{a.clausula && <span style={{ color: T.suave }}> · cláusula {a.clausula}</span>}</span>
            </div>
          ))}
        </Secao>
      )}

      <Secao titulo="Resumo" chave="ge.permutas.leitor.resumo">
        <div style={{ display: 'flex', gap: T.s2, flexWrap: 'wrap', marginBottom: T.s2 }}>
          <span style={selo(T.destaque)}>{sentido}<AjudaCampo chave="ge.permutas.leitor.sentido" rota={ROTA} /></span>
          {l.documento.numero.valor && <span style={selo(T.suave)}>Contrato {l.documento.numero.valor}</span>}
        </div>
        <p style={{ fontSize: T.sm, color: T.texto, lineHeight: 1.55, margin: 0 }}>{l.resumo_executivo || 'A leitura não trouxe resumo.'}</p>
      </Secao>

      <Secao titulo="Partes" chave="ge.permutas.leitor.partes">
        {l.partes.length === 0 && <p style={{ fontSize: T.sm, color: T.suave, margin: 0 }}>Nenhuma parte identificada. Inclua na prévia.</p>}
        {l.partes.map((p, i) => (
          <div key={i} style={{ padding: `${T.s2} 0`, borderTop: i ? `1px solid ${T.borda}` : undefined }}>
            <div style={{ display: 'flex', gap: T.s2, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={selo(T.estrutura)}>{p.papel}</span><strong style={{ fontSize: T.sm }}>{p.nome.valor}</strong><SeloConfianca c={p.nome.confianca} />
            </div>
            <div style={{ fontSize: T.xs, color: T.suave, marginTop: 2 }}>{[p.cnpj_cpf.valor, p.representante.valor && `rep. ${p.representante.valor}`, p.email.valor, p.telefone.valor].filter(Boolean).join(' · ') || 'sem documento'}</div>
          </div>
        ))}
      </Secao>

      <Secao titulo="Objeto" chave="ge.permutas.leitor.objeto">
        <LinhaCampo rot="O que se faz" c={l.objeto.descricao} />
        <LinhaCampo rot="Obra" c={l.objeto.obra} />
        <LinhaCampo rot="Endereço" c={l.objeto.endereco} />
      </Secao>

      <Secao titulo="Imóveis" chave="ge.permutas.leitor.imoveis">
        {l.unidades.length === 0 && <p style={{ fontSize: T.sm, color: T.suave, margin: 0 }}>Nenhum imóvel no contrato.</p>}
        {l.unidades.map((u, i) => (
          <div key={i} style={{ marginTop: i ? T.s2 : 0 }}>
            <strong style={{ fontSize: T.sm }}>{[u.unidade.valor, u.edificio.valor].filter(Boolean).join(' · ') || `Imóvel ${i + 1}`}</strong>
            <LinhaCampo rot="Vagas" c={u.vagas} />
            <LinhaCampo rot="Área privativa" c={u.area_privativa_m2} fmt={(v) => `${String(v).replace('.', ',')} m²`} />
            <LinhaCampo rot="Valor" c={u.valor} fmt={moeda} />
            <LinhaCampo rot="Entrega" c={u.entrega_prevista} fmt={dataBR} />
          </div>
        ))}
      </Secao>

      <Secao titulo="Valores" chave="ge.permutas.leitor.valores">
        <LinhaCampo rot="Valor total" c={l.valores.total} fmt={moeda} />
        <LinhaCampo rot="Em permuta" c={l.valores.parte_permuta.valor} fmt={moeda} />
        <LinhaCampo rot="Em dinheiro" c={l.valores.parte_dinheiro.valor} fmt={moeda} />
        <LinhaCampo rot="Valor em índice" c={l.valores.total_em_indice} fmt={(v) => String(v).replace('.', ',')} />
        <div style={{ ...selo(somaOk ? T.verde : T.vermelho), marginTop: T.s2, whiteSpace: 'normal' }}>
          {somaOk ? `Conta conferida: ${moeda(payload.permuta.valor_permuta)} + ${moeda(payload.permuta.valor_dinheiro)} = ${moeda(payload.permuta.valor_total)}` : 'A conta não fecha: veja na prévia'}
        </div>
      </Secao>

      <Secao titulo="Correção" chave="ge.permutas.leitor.correcao">
        <LinhaCampo rot="Índice" c={l.correcao.indice} />
        <LinhaCampo rot="Mês-base" c={l.correcao.base_mes} fmt={mesBR} />
        <LinhaCampo rot="Índice no mês-base" c={l.correcao.base_valor} fmt={(v) => String(v).replace('.', ',')} />
        <LinhaCampo rot="Só variação positiva" c={l.correcao.so_variacao_positiva} fmt={(v) => (v ? 'Sim' : 'Não')} />
        <LinhaCampo rot="Depois das chaves" c={l.correcao.indice_pos_chaves} />
        <LinhaCampo rot="Juros pós-chaves" c={l.correcao.juros_pos_chaves_pct_am} fmt={(v) => `${pct(v as number)} a.m.`} />
      </Secao>

      <Secao titulo={`Parcelas (${l.parcelas.length})`} chave="ge.permutas.leitor.parcelas">
        {l.parcelas.length === 0 ? <p style={{ fontSize: T.sm, color: T.suave, margin: 0 }}>O contrato não lista parcelas.</p> : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: T.xs }}>
              <thead><tr style={{ color: T.suave, textAlign: 'left' }}><th>Nº</th><th>Tipo</th><th>Vencimento</th><th style={{ textAlign: 'right' }}>Dinheiro</th><th style={{ textAlign: 'right' }}>Permuta</th></tr></thead>
              <tbody>{l.parcelas.map((p, i) => (
                <tr key={i} style={{ borderTop: `1px solid ${T.borda}` }}>
                  <td>{p.numero ?? i + 1}{p.total_parcelas ? `/${p.total_parcelas}` : ''}</td><td>{p.tipo}</td><td>{dataBR(p.vencimento)}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{moeda(p.valor_dinheiro)}</td>
                  <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{moeda(p.valor_permuta)}</td>
                </tr>))}
                <tr style={{ borderTop: `2px solid ${T.borda}`, fontWeight: 700 }}><td colSpan={3}>Soma</td><td style={{ textAlign: 'right' }}>{moeda(somaParc)}</td><td /></tr>
              </tbody>
            </table>
          </div>
        )}
      </Secao>

      {l.tabela_precos.length > 0 && (
        <Secao titulo="Tabela de preços" chave="ge.permutas.leitor.tabela_precos">
          {l.tabela_precos.map((t, i) => (
            <div key={i} style={{ display: 'flex', gap: T.s2, fontSize: T.xs, padding: `${T.s1} 0`, borderTop: i ? `1px solid ${T.borda}` : undefined }}>
              <span style={{ flex: 1 }}>{t.descricao}</span><span>{t.quantidade ?? ''} {t.unidade ?? ''}</span><strong>{moeda(t.preco_unitario)}</strong>{t.congelada && <span style={selo(T.suave)}>congelada</span>}
            </div>))}
        </Secao>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: T.s3 }}>
        {([['nossa', nossas, 'ge.permutas.leitor.obrig_nossas'], ['deles', deles, 'ge.permutas.leitor.obrig_deles']] as const).map(([lado, lista, chave]) => (
          <Secao key={lado} titulo={LADO[lado]} chave={chave}>
            {lista.length === 0 && <p style={{ fontSize: T.sm, color: T.suave, margin: 0 }}>Nada listado.</p>}
            {lista.map((o, i) => (
              <div key={i} style={{ padding: `${T.s2} 0`, borderTop: i ? `1px solid ${T.borda}` : undefined }}>
                <div style={{ fontSize: T.sm, color: T.texto }}><span style={selo(T.estrutura)}>{TIPO_OBR[o.tipo] ?? o.tipo}</span> {o.descricao}</div>
                <div style={{ fontSize: T.xs, color: T.suave, marginTop: 2 }}>{[o.quando, o.data_limite && `até ${dataBR(o.data_limite)}`, o.clausula && `cláusula ${o.clausula}`].filter(Boolean).join(' · ')}</div>
              </div>))}
          </Secao>
        ))}
      </div>

      <Secao titulo="Prazos" chave="ge.permutas.leitor.prazos">
        <LinhaCampo rot="Início da execução" c={l.prazos.execucao_inicio} fmt={dataBR} />
        <LinhaCampo rot="Fim da execução" c={l.prazos.execucao_fim} fmt={dataBR} />
        <LinhaCampo rot="Entrega do imóvel" c={l.prazos.entrega_imovel} fmt={dataBR} />
        <LinhaCampo rot="Tolerância" c={l.prazos.tolerancia_dias} fmt={(v) => `${v} dias`} />
        <LinhaCampo rot="Escritura" c={l.prazos.escritura_dias_apos} fmt={(v) => `${v} dias após as chaves`} />
      </Secao>

      <Secao titulo="Penalidades" chave="ge.permutas.leitor.penalidades">
        <LinhaCampo rot="Multa de mora" c={l.penalidades.multa_mora_pct} fmt={(v) => pct(v as number)} />
        <LinhaCampo rot="Juros de mora" c={l.penalidades.juros_mora_pct_am} fmt={(v) => `${pct(v as number)} a.m.`} />
        <LinhaCampo rot="Honorários" c={l.penalidades.honorarios_pct} fmt={(v) => pct(v as number)} />
        <LinhaCampo rot="Multa de rescisão" c={l.penalidades.multa_rescisao_pct} fmt={(v) => pct(v as number)} />
        <LinhaCampo rot="Multa por dia de atraso" c={l.penalidades.multa_atraso_dia_pct} fmt={(v) => pct(v as number)} />
      </Secao>

      <Secao titulo="Retenções" chave="ge.permutas.leitor.retencoes">
        <LinhaCampo rot="INSS" c={l.retencoes.inss} /><LinhaCampo rot="ISS" c={l.retencoes.iss} />
      </Secao>
      <Secao titulo="Cessão" chave="ge.permutas.leitor.cessao">
        <LinhaCampo rot="Pode ceder" c={l.cessao.permitida} fmt={(v) => (v ? 'Sim' : 'Não')} /><LinhaCampo rot="Condição" c={l.cessao.condicao} />
      </Secao>
      <Secao titulo="Garantia" chave="ge.permutas.leitor.garantia">
        <LinhaCampo rot="Prazo" c={l.garantia.prazo} /><LinhaCampo rot="Base" c={l.garantia.descricao} />
      </Secao>
      <Secao titulo="Foro" chave="ge.permutas.leitor.foro"><LinhaCampo rot="Foro" c={l.foro} /></Secao>
    </div>
  )
}
