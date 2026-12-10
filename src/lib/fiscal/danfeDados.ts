// Chamado #11234 — monta os DADOS do DANFE (src/lib/fiscal/danfePdf.ts) a partir do que o emissor já tem:
//  · a nota MONTADA (NFeRequest) — espelho de conferência, sem chave nem protocolo;
//  · a nota JÁ EMITIDA (erp_nfe_emitidas) — DANFE da nota autorizada, com chave e protocolo.
// Só reorganiza dados para o leiaute: não calcula imposto nem mexe no XML. Os totais que a nota traz (frete, seguro, desconto,
// outras despesas) vão como estão; ICMS/IPI/PIS/COFINS totais são a SOMA do que cada item já traz. Puro (sem rede/banco).

import type { NFeRequest, NFeProdutoItem, EnderecoFiscal } from './types'
import type { DanfeDados, DanfeItem } from './danfePdf'
import { isoBrasilia } from './dataBrasil'

type Emitente = DanfeDados['emitente']

const soma = (itens: NFeProdutoItem[], f: (i: NFeProdutoItem) => number | undefined | null) => itens.reduce((a, i) => a + (Number(f(i)) || 0), 0)
const num = (v: unknown): number | null => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v))

/** Itens da nota (NFeProdutoItem — o mesmo formato do emissor e do que fica gravado em erp_nfe_emitidas.itens). */
export function itensDanfe(itens: NFeProdutoItem[]): DanfeItem[] {
  return (itens ?? []).map((it) => ({
    codigo: it.codigo ?? null,
    descricao: it.descricao,
    ncm: it.ncm ?? null,
    origem: it.origem ?? null,
    cst: it.icms?.cst ?? null,
    cfop: it.cfop ?? null,
    un: it.unidade ?? null,
    quantidade: num(it.quantidade),
    valorUnitario: num(it.valorUnitario),
    valorTotal: Number(it.valorTotal) || 0,
    baseIcms: num(it.icms?.base),
    valorIcms: num(it.icms?.valor),
    valorIpi: num(it.ipi?.valor),
    aliqIcms: num(it.icms?.aliquota),
    aliqIpi: num(it.ipi?.aliquota),
    chassi: it.veiculo?.chassi ?? null,
    // NT 2026.010 v1.00 (item 4) · classificação tributária IBS/CBS do item, impressa abaixo da descrição.
    // Só existe quando o item traz o grupo ibsCbs (#5684); ausente = DANFE sai como antes.
    cClassTrib: it.ibsCbs?.cClassTrib ?? null,
  }))
}

function linhaEndereco(e?: Partial<EnderecoFiscal> | null): string {
  if (!e) return ''
  return [e.logradouro, e.numero, e.complemento].filter(Boolean).join(', ')
}

/**
 * Total do IBS/CBS (NT 2026.010 v1.00) para o bloco do DANFE. Usa os totais declarados na nota quando existem;
 * senão, soma o grupo ibsCbs de cada item (#5684). Nenhum item com ibsCbs → undefined → o bloco não aparece.
 * IS/monofásico ficam de fora até haver campo no XML (a confirmar no PDF oficial).
 */
function ibsCbsDoTotal(itens: NFeProdutoItem[], declarado?: NFeRequest['ibsCbsTotais']): DanfeDados['totais']['ibsCbs'] {
  if (declarado) return { base: declarado.baseCalculo, cbs: declarado.cbsValor, ibsUf: declarado.ibsUfValor, ibsMun: declarado.ibsMunValor, ibs: declarado.ibsValor }
  const comIbs = (itens ?? []).filter((i) => i.ibsCbs)
  if (comIbs.length === 0) return undefined
  const s = (f: (x: NonNullable<NFeProdutoItem['ibsCbs']>) => number | undefined | null) => comIbs.reduce((a, i) => a + (Number(f(i.ibsCbs!)) || 0), 0)
  return { base: s((x) => x.baseCalculo), cbs: s((x) => x.cbsValor), ibsUf: s((x) => x.ibsUfValor), ibsMun: s((x) => x.ibsMunValor), ibs: s((x) => x.ibsValorTotal) }
}

/** Totais a partir dos itens (soma do que cada item traz) + os totais declarados na nota. */
function totaisDosItens(itens: NFeProdutoItem[], t?: NFeRequest['totais']) {
  return {
    baseIcms: soma(itens, (i) => i.icms?.base),
    valorIcms: soma(itens, (i) => i.icms?.valor),
    valorPis: soma(itens, (i) => i.pis?.valor),
    valorCofins: soma(itens, (i) => i.cofins?.valor),
    valorIpi: soma(itens, (i) => i.ipi?.valor),
    valorProdutos: soma(itens, (i) => i.valorTotal),
    frete: t?.frete ?? 0, seguro: t?.seguro ?? 0, desconto: t?.desconto ?? 0, outrasDespesas: t?.outrasDespesas ?? 0,
  }
}

/** ESPELHO: a nota montada pelo emissor (apenasPrevia). Sem chave nem protocolo → o PDF sai com a marca de conferência. */
export function danfeDeNFeRequest(req: NFeRequest, emitente: Partial<Emitente> | null, agora: Date = new Date()): DanfeDados {
  const d = req.destinatario
  const e = d.endereco
  const t = totaisDosItens(req.itens, req.totais)
  const iso = isoBrasilia(agora).slice(0, 16)
  return {
    emitente: {
      razaoSocial: emitente?.razaoSocial || req.emitente.razaoSocial,
      cnpj: emitente?.cnpj || req.emitente.cnpj || null,
      ie: emitente?.ie || req.emitente.inscricaoEstadual || null,
      ieSt: emitente?.ieSt ?? null,
      endereco: emitente?.endereco ?? null, bairro: emitente?.bairro ?? null, cep: emitente?.cep ?? null,
      municipio: emitente?.municipio ?? null, uf: emitente?.uf ?? null, fone: emitente?.fone ?? null, logo: emitente?.logo ?? null,
    },
    numero: null,
    serie: req.serie,
    // #11234 · espelho: o indicador 0-ENTRADA/1-SAÍDA segue o tpNF da nota montada (req.tipoOperacao); ausente = saída.
    tipoOperacao: req.tipoOperacao ?? 1,
    naturezaOperacao: req.naturezaOperacao,
    dataEmissaoISO: iso,
    dataSaidaISO: iso,
    horaSaida: iso.slice(11, 16),
    destinatario: {
      nome: d.razaoSocial,
      documento: d.cnpj || d.cpf || null,
      ie: d.inscricaoEstadual ?? null,
      endereco: linhaEndereco(e), bairro: e?.bairro ?? null, cep: e?.cep ?? null, municipio: e?.cidade ?? null, uf: e?.uf ?? null,
    },
    totais: { ...t, valorNota: t.valorProdutos + t.frete + t.seguro + t.outrasDespesas - t.desconto + t.valorIpi, ibsCbs: ibsCbsDoTotal(req.itens, req.ibsCbsTotais) },
    // #5722 · transportador/veículo/volumes no DANFE quando a nota os traz (sem isso, só a modalidade, como antes).
    transporte: (() => {
      const tp = req.transporte
      const tr = tp?.transportador; const v = tp?.veiculo; const vol = tp?.volumes?.[0]
      return {
        modalidade: req.totais?.modalidadeFrete ?? 9,
        ...(tr ? { nome: tr.nome ?? null, documento: tr.cnpj ?? tr.cpf ?? null, ie: tr.inscricaoEstadual ?? null,
          endereco: tr.endereco ?? null, municipio: tr.municipio ?? null, uf: tr.uf ?? null } : {}),
        ...(v ? { placa: v.placa ?? null, ufPlaca: v.uf ?? null } : {}),
        ...(vol ? { quantidade: vol.quantidade != null ? String(vol.quantidade) : null, especie: vol.especie ?? null,
          marca: vol.marca ?? null, numeracao: vol.numero ?? null,
          pesoBruto: vol.pesoBruto != null ? String(vol.pesoBruto) : null, pesoLiquido: vol.pesoLiquido != null ? String(vol.pesoLiquido) : null } : {}),
      }
    })(),
    itens: itensDanfe(req.itens),
    informacoesComplementares: req.observacoes ?? '',
    simples: !!req.emitente.simplesNacional,
  }
}

/** Linha de erp_nfe_emitidas (colunas usadas pelo DANFE da nota autorizada). */
export type NotaEmitidaRow = {
  numero: string | null; serie: string | null; chave: string | null; protocolo: string | null
  data_emissao: string | null; natureza_operacao: string | null; status: string | null
  valor_total: number | null; valor_produtos: number | null; valor_frete: number | null; valor_desconto: number | null
  valor_icms: number | null; valor_ipi: number | null; valor_pis: number | null; valor_cofins: number | null
  emitente_cnpj: string | null; emitente_razao_social: string | null; emitente_inscricao_estadual: string | null
  destinatario_cnpj: string | null; destinatario_cpf: string | null; destinatario_razao_social: string | null
  destinatario_endereco: Partial<EnderecoFiscal> | null
  itens: NFeProdutoItem[] | null
  payload_enviado: Record<string, unknown> | null
}

/** Linha de erp_nfe_recebidas (colunas usadas pelo DANFE da nota RECEBIDA do fornecedor). */
export type NotaRecebidaRow = {
  numero: string | null; serie: string | null; chave_acesso: string | null; modelo: string | null
  natureza_operacao: string | null; data_emissao: string | null; status: string | null
  emitente_cnpj: string | null; emitente_razao: string | null; emitente_ie: string | null; emitente_uf: string | null
  valor_total: number | null; valor_produtos: number | null; valor_frete: number | null; valor_seguro: number | null
  valor_outras: number | null; valor_desconto: number | null; valor_bc_icms: number | null; valor_icms: number | null
  valor_bc_st: number | null; valor_st: number | null; valor_ipi: number | null; valor_pis: number | null; valor_cofins: number | null
  observacoes: string | null
}

/** Linha de erp_nfe_recebidas_itens (colunas usadas pelo DANFE). */
export type NotaRecebidaItemRow = {
  codigo_produto: string | null; descricao: string | null; ncm: string | null; cfop: string | null
  unidade: string | null; quantidade: number | null; valor_unitario: number | null; valor_total: number | null
}

// ───────────────────────────────────────────────────────────────────────────────────────────────
// XML da NF-e como FONTE DE VERDADE da DANFE recebida (SPEC rodrigo-manual). As colunas parseadas de
// erp_nfe_recebidas* não guardam CST/CSOSN, COD.ANP, infAdProd nem infCpl; esses campos vêm do xml_raw,
// que está salvo inteiro. Parser null-safe por regex (mesmo estilo da rota), sem dependência de lib XML.
// ───────────────────────────────────────────────────────────────────────────────────────────────

/** Decodifica entidades XML/HTML, inclusive o DUPLO-ESCAPE do provedor (`&amp;amp;` → `&amp;` → `&`). */
export function decodeXmlEntidades(s: string): string {
  let out = s
  for (let i = 0; i < 4 && /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/i.test(out); i++) {
    out = out
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'").replace(/&#39;/g, "'")
      .replace(/&#(\d+);/g, (_m, d) => { try { return String.fromCodePoint(Number(d)) } catch { return _m } })
      .replace(/&#x([0-9a-fA-F]+);/gi, (_m, h) => { try { return String.fromCodePoint(parseInt(h, 16)) } catch { return _m } })
      .replace(/&amp;/gi, '&')
  }
  return out
}

/** Texto da PRIMEIRA ocorrência de <nome>…</nome> no trecho, já decodificado (ou null). */
function tagXml(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<${nome}>([\\s\\S]*?)</${nome}>`))
  return m ? (decodeXmlEntidades(m[1].trim()) || null) : null
}
const bloco = (xml: string, nome: string): string => xml.match(new RegExp(`<${nome}\\b[^>]*>[\\s\\S]*?</${nome}>`))?.[0] ?? ''
const endLinha = (e: string) => [tagXml(e, 'xLgr'), tagXml(e, 'nro'), tagXml(e, 'xCpl')].filter(Boolean).join(', ') || null

/** Emitente (fornecedor) a partir do <emit> do XML — nome decodificado e endereço completo. */
function emitenteDeXml(xml: string): (Partial<Emitente> & { razaoSocial: string }) | null {
  const emit = bloco(xml, 'emit'); if (!emit) return null
  const end = bloco(emit, 'enderEmit')
  return {
    razaoSocial: tagXml(emit, 'xNome') ?? '',
    cnpj: tagXml(emit, 'CNPJ') ?? tagXml(emit, 'CPF') ?? null,
    ie: tagXml(emit, 'IE'),
    endereco: endLinha(end), bairro: tagXml(end, 'xBairro'), cep: tagXml(end, 'CEP'),
    municipio: tagXml(end, 'xMun'), uf: tagXml(end, 'UF'), fone: tagXml(end, 'fone'),
  }
}

/** Destinatário COMO ESTÁ NO XML (<dest>/<enderDest>) — não o do cadastro. */
function destDeXml(xml: string): DanfeDados['destinatario'] | null {
  const dest = bloco(xml, 'dest'); if (!dest) return null
  const end = bloco(dest, 'enderDest')
  // Inscrição Estadual do destinatário: a DANFE oficial imprime "ISENTO" quando o destinatário é
  // não-contribuinte (indIEDest=9) ou quando não há IE no XML; com IE informada, mostra o número.
  const ieRaw = tagXml(dest, 'IE')
  const indIEDest = tagXml(dest, 'indIEDest')
  const ie = (indIEDest === '9' || !ieRaw) ? 'ISENTO' : ieRaw
  return {
    nome: tagXml(dest, 'xNome') ?? '',
    documento: tagXml(dest, 'CNPJ') ?? tagXml(dest, 'CPF') ?? null,
    ie,
    endereco: endLinha(end), bairro: tagXml(end, 'xBairro'), cep: tagXml(end, 'CEP'),
    municipio: tagXml(end, 'xMun'), uf: tagXml(end, 'UF'), fone: tagXml(end, 'fone'),
  }
}

/** Itens a partir dos <det> do XML, com O/CST, COD.ANP, info adicional e valor aprox. de tributos por item. */
function itensDeXml(xml: string): DanfeItem[] {
  const dets = xml.match(/<det\b[^>]*>[\s\S]*?<\/det>/g) ?? []
  return dets.map((det) => {
    const prod = bloco(det, 'prod')
    const imp = bloco(det, 'imposto')
    const icms = bloco(imp, 'ICMS')          // escopa só o grupo ICMS: PIS/COFINS/IBSCBS também têm <CST>
    const comb = bloco(prod, 'comb')
    const infAd = tagXml(det, 'infAdProd')
    const codAnp = comb ? tagXml(comb, 'cProdANP') : null
    const vTotTrib = imp ? tagXml(imp, 'vTotTrib') : null
    const info = [
      codAnp ? `COD.ANP ${codAnp}` : '',
      infAd ?? '',
      vTotTrib ? `Vl. aprox. tributos R$ ${vTotTrib}` : '',
    ].filter(Boolean).join(' · ') || null
    return {
      codigo: tagXml(prod, 'cProd'),
      descricao: tagXml(prod, 'xProd') ?? '',
      ncm: tagXml(prod, 'NCM'),
      origem: tagXml(icms, 'orig'),
      cst: tagXml(icms, 'CST') ?? tagXml(icms, 'CSOSN'),
      cfop: tagXml(prod, 'CFOP'),
      un: tagXml(prod, 'uCom'),
      quantidade: num(tagXml(prod, 'qCom')),
      valorUnitario: num(tagXml(prod, 'vUnCom')),
      valorTotal: Number(tagXml(prod, 'vProd')) || 0,
      baseIcms: null, valorIcms: null, valorIpi: null, aliqIcms: null, aliqIpi: null,
      infoAdicional: info,
    }
  })
}

/** Protocolo de autorização (<protNFe>) do XML. */
function protocoloDeXml(xml: string): { protocolo: string | null; protocoloDataISO: string | null } {
  const prot = xml.match(/<protNFe[\s\S]*?<\/protNFe>/)?.[0] ?? ''
  return { protocolo: tagXml(prot, 'nProt'), protocoloDataISO: tagXml(prot, 'dhRecbto') }
}

/** Contexto completo extraído do xml_raw da nota recebida (puro, testável). null quando não é um XML de NF-e. */
export function contextoDanfeDeXmlRecebida(xml: string | null | undefined) {
  if (typeof xml !== 'string' || !xml.includes('<infNFe')) return null
  return {
    emitente: emitenteDeXml(xml),
    destinatario: destDeXml(xml),
    itens: itensDeXml(xml),
    infCpl: tagXml(xml, 'infCpl'),
    simples: tagXml(bloco(xml, 'emit'), 'CRT') === '1',
    ...protocoloDeXml(xml),
  }
}

/**
 * DANFE da nota RECEBIDA do fornecedor — reusa o MESMO gerador (gerarDanfePdf) do DANFE emitido.
 * Fonte dos dados: o que já foi parseado do XML para o banco (cabeçalho + itens + totais de erp_nfe_recebidas*),
 * que é o XML em forma estruturada. O EMITENTE do DANFE é o FORNECEDOR (emitente_* da nota); o DESTINATÁRIO é a
 * MINHA empresa (carregada com carregarEmitenteDanfe e passada em `destinatario`). O endereço do fornecedor e o
 * protocolo de autorização, que não têm coluna, chegam em `extra` (extraídos best-effort do xml_raw na rota); sem
 * eles o DANFE ainda sai (endereço parcial; sem protocolo → marca d'água de conferência). Puro (sem rede/banco).
 */
export function danfeDeNotaRecebida(
  n: NotaRecebidaRow,
  itens: NotaRecebidaItemRow[],
  destinatario: (Partial<Emitente> & { nome?: string; documento?: string | null }) | null,
  extra: { emitenteEndereco?: Partial<Emitente> | null; protocolo?: string | null; protocoloDataISO?: string | null; xmlRaw?: string | null } = {},
): DanfeDados {
  const emissao = n.data_emissao ? isoBrasilia(new Date(n.data_emissao)).slice(0, 16) : null
  // FONTE DE VERDADE: quando a nota tem o XML completo salvo, os campos que as colunas não guardam (CST/CSOSN,
  // COD.ANP, infAdProd, infCpl, destinatário como está na nota) vêm do xml_raw. Sem XML (nota só resumo/sem F2),
  // cai no comportamento anterior, com as colunas e o que a rota extraiu em `extra`.
  const ctx = contextoDanfeDeXmlRecebida(extra.xmlRaw)
  const endCol = extra.emitenteEndereco ?? null
  const emitXml = ctx?.emitente ?? null
  const dest = destinatario ?? null
  const valorProdutos = n.valor_produtos ?? (itens ?? []).reduce((a, i) => a + (Number(i.valor_total) || 0), 0)
  // Destinatário: o do XML (como o fornecedor registrou) tem prioridade; sem XML, o cadastro da minha empresa.
  const destinatarioDanfe: DanfeDados['destinatario'] = ctx?.destinatario ?? {
    nome: dest?.nome ?? dest?.razaoSocial ?? '',
    documento: dest?.documento ?? dest?.cnpj ?? null,
    ie: dest?.ie ?? null,
    endereco: dest?.endereco ?? null, bairro: dest?.bairro ?? null, cep: dest?.cep ?? null,
    municipio: dest?.municipio ?? null, uf: dest?.uf ?? null,
  }
  return {
    emitente: {
      razaoSocial: emitXml?.razaoSocial || decodeXmlEntidades(n.emitente_razao ?? ''),
      cnpj: emitXml?.cnpj ?? n.emitente_cnpj ?? null,
      ie: emitXml?.ie ?? n.emitente_ie ?? null,
      ieSt: null,
      endereco: emitXml?.endereco ?? endCol?.endereco ?? null,
      bairro: emitXml?.bairro ?? endCol?.bairro ?? null,
      cep: emitXml?.cep ?? endCol?.cep ?? null,
      municipio: emitXml?.municipio ?? endCol?.municipio ?? null,
      uf: emitXml?.uf ?? endCol?.uf ?? n.emitente_uf ?? null,
      fone: emitXml?.fone ?? endCol?.fone ?? null,
      logo: null,
    },
    numero: n.numero, serie: n.serie,
    // Nota de compra: o fornecedor emitiu uma SAÍDA (tpNF=1). O indicador do DANFE é a visão do EMITENTE.
    tipoOperacao: 1,
    chave: n.chave_acesso,
    protocolo: ctx?.protocolo ?? extra.protocolo ?? null,
    protocoloDataISO: ctx?.protocoloDataISO ?? extra.protocoloDataISO ?? null,
    naturezaOperacao: n.natureza_operacao ?? '',
    dataEmissaoISO: emissao, dataSaidaISO: emissao, horaSaida: emissao ? emissao.slice(11, 16) : null,
    destinatario: destinatarioDanfe,
    totais: {
      baseIcms: n.valor_bc_icms ?? null, valorIcms: n.valor_icms ?? null,
      baseSt: n.valor_bc_st ?? null, valorSt: n.valor_st ?? null,
      valorPis: n.valor_pis ?? null, valorCofins: n.valor_cofins ?? null, valorIpi: n.valor_ipi ?? null,
      valorProdutos, frete: n.valor_frete ?? 0, seguro: n.valor_seguro ?? 0,
      desconto: n.valor_desconto ?? 0, outrasDespesas: n.valor_outras ?? 0,
      valorNota: n.valor_total ?? undefined,
    },
    transporte: { modalidade: 9 },
    // Itens do XML (O/CST, COD.ANP, infAdProd, tributos por item); sem XML, os itens das colunas.
    itens: ctx?.itens ?? (itens ?? []).map((it) => ({
      codigo: it.codigo_produto ?? null,
      descricao: it.descricao ?? '',
      ncm: it.ncm ?? null,
      origem: null, cst: null,
      cfop: it.cfop ?? null,
      un: it.unidade ?? null,
      quantidade: num(it.quantidade),
      valorUnitario: num(it.valor_unitario),
      valorTotal: Number(it.valor_total) || 0,
      baseIcms: null, valorIcms: null, valorIpi: null, aliqIcms: null, aliqIpi: null,
    })),
    // DADOS ADICIONAIS / Informações Complementares: o infCpl inteiro do XML (tributação monofásica, tributos
    // aproximados, leituras de bomba). Sem XML, as observações já gravadas.
    informacoesComplementares: ctx?.infCpl ?? n.observacoes ?? '',
    simples: ctx?.simples,
  }
}

/** DANFE da nota AUTORIZADA: o que ficou gravado na emissão (itens, valores, chave, protocolo). */
export function danfeDeNotaEmitida(n: NotaEmitidaRow, emitente: Partial<Emitente> | null, opt: { simples?: boolean } = {}): DanfeDados {
  const itens = Array.isArray(n.itens) ? n.itens : []
  const e = n.destinatario_endereco
  const t = totaisDosItens(itens)
  const p = n.payload_enviado ?? {}
  const info = typeof p.informacoes_adicionais_contribuinte === 'string' ? p.informacoes_adicionais_contribuinte : ''
  const modFrete = num(p.modalidade_frete)
  // #11234 · indicador 0-ENTRADA/1-SAÍDA (tpNF): lê o REAL gravado na emissão (payload_enviado.tipo_documento, mapeado
  // de req.tipoOperacao em providers/focusnfe). NUNCA hardcode: devolução/compra/troca/consignação-entrada são tpNF=0.
  // Só o 0 explícito é entrada; ausente ou qualquer outro valor = saída (1), o padrão histórico das notas de venda.
  const tpNF: 0 | 1 = Number(p.tipo_documento) === 0 ? 0 : 1
  const emissao = n.data_emissao ? isoBrasilia(new Date(n.data_emissao)).slice(0, 16) : null
  const valorProdutos = n.valor_produtos ?? t.valorProdutos
  return {
    emitente: {
      razaoSocial: emitente?.razaoSocial || n.emitente_razao_social || '',
      cnpj: emitente?.cnpj || n.emitente_cnpj, ie: emitente?.ie || n.emitente_inscricao_estadual, ieSt: emitente?.ieSt ?? null,
      endereco: emitente?.endereco ?? null, bairro: emitente?.bairro ?? null, cep: emitente?.cep ?? null,
      municipio: emitente?.municipio ?? null, uf: emitente?.uf ?? null, fone: emitente?.fone ?? null, logo: emitente?.logo ?? null,
    },
    numero: n.numero, serie: n.serie, tipoOperacao: tpNF,
    chave: n.chave, protocolo: n.protocolo,
    protocoloDataISO: null,
    naturezaOperacao: n.natureza_operacao ?? '',
    dataEmissaoISO: emissao, dataSaidaISO: emissao, horaSaida: emissao ? emissao.slice(11, 16) : null,
    destinatario: {
      nome: n.destinatario_razao_social ?? '',
      documento: n.destinatario_cnpj || n.destinatario_cpf || null,
      endereco: linhaEndereco(e), bairro: e?.bairro ?? null, cep: e?.cep ?? null, municipio: e?.cidade ?? null, uf: e?.uf ?? null,
    },
    // totais gravados na emissão têm prioridade; o que não foi gravado é a soma dos itens
    totais: {
      baseIcms: t.baseIcms, valorIcms: n.valor_icms ?? t.valorIcms, valorPis: n.valor_pis ?? t.valorPis, valorCofins: n.valor_cofins ?? t.valorCofins,
      valorIpi: n.valor_ipi ?? t.valorIpi, valorProdutos, frete: n.valor_frete ?? 0, desconto: n.valor_desconto ?? 0,
      valorNota: n.valor_total ?? undefined,
      ibsCbs: ibsCbsDoTotal(itens),
    },
    // #5722 · transportador/veículo/volumes lidos do que foi enviado (payload_enviado), nomes oficiais da Focus.
    transporte: (() => {
      const str = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : (typeof x === 'number' ? String(x) : null))
      const vols = Array.isArray((p as Record<string, unknown>).volumes) ? ((p as Record<string, unknown>).volumes as Array<Record<string, unknown>>) : []
      const vol = vols[0]
      return {
        modalidade: modFrete ?? 9,
        nome: str(p.nome_transportador),
        documento: str(p.cnpj_transportador) ?? str(p.cpf_transportador),
        ie: str(p.inscricao_estadual_transportador),
        endereco: str(p.endereco_transportador),
        municipio: str(p.municipio_transportador),
        uf: str(p.uf_transportador),
        placa: str(p.veiculo_placa),
        ufPlaca: str(p.veiculo_uf),
        ...(vol ? { quantidade: str(vol.quantidade), especie: str(vol.especie), marca: str(vol.marca),
          numeracao: str(vol.numero), pesoBruto: str(vol.peso_bruto), pesoLiquido: str(vol.peso_liquido) } : {}),
      }
    })(),
    itens: itensDanfe(itens),
    informacoesComplementares: info,
    simples: opt.simples,
  }
}
