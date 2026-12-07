// #5684 · NF-e da venda de VEÍCULO (Revenda). Caminho A (decisão do Rodrigo, 30/10): sai pelo MESMO emissor do GE
// (/api/fiscal/nfe/emitir → buildNFeRequest), ligada ao título que a venda já criou em erp_receber (fn_veic__receber)
// e gravando veic_venda.nfe_id. NÃO cria pedido, NÃO roda fn_faturar (duplicaria título e baixaria estoque).
// Este arquivo tem: (1) o carregador dos dados da venda (service role, depois da guarda de empresa da rota);
// (2) o cálculo PURO do item (ICMS CST 20 com redução de base, cBenef, IBS/CBS, bloco do veículo) — conferido por gate.
// Os nomes dos campos Focus estão em providers/focusnfe.ts (levantados na doc pública pelo Rodrigo, 04/11).
import { supabaseAdmin } from '../supabaseAdmin'
import { FiscalError } from './errors'
import { enderecoPorCep } from './cepUf'
import type { NFeProdutoItem } from './types'

// Valores usados quando o perfil fiscal aprovado não traz o número (mensagem do Rodrigo 30/10 e 04/11).
export const ALIQUOTA_ICMS_VENDA_VEICULO_PADRAO = 12
export const PIS_PADRAO_PRESUMIDO = 0.65
export const COFINS_PADRAO_PRESUMIDO = 3
// Reforma tributária 2026: alíquotas de TESTE (CBS 0,9% · IBS UF 0,1%), sem recolhimento (doc Focus, 04/11).
export const CBS_ALIQUOTA_TESTE_2026 = 0.9
export const IBS_UF_ALIQUOTA_TESTE_2026 = 0.1
export const IBS_MUN_ALIQUOTA_TESTE_2026 = 0
export const NATUREZA_PADRAO_VENDA_VEICULO = 'Venda de veículo usado'

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export interface PerfilVendaVeiculo {
  veicprodObrigatorioUsado: boolean
  ncmPadrao: string | null
  pisPct: number | null
  cofinsPct: number | null
  icmsSaidaPct: number | null
  operacao: {
    cfopDentroUf: string; cfopForaUf: string
    cstOuCsosn: string; cbenef: string | null
    reducaoBasePct: number | null
    ibsCbsCst: string | null; ibsCbsCClassTrib: string | null
    naturezaOperacao: string | null; infComplementar: string | null
    // #9787 · emissão autorizada da ENTRADA (opcionais; só a entrada os carrega — a venda não os usa).
    // emiteNfeAutorizada = gate do perfil (default false): libera transmitir à SEFAZ (senão, só prévia).
    // PIS/COFINS da entrada vêm do perfil por operação (sem hardcode).
    emiteNfeAutorizada?: boolean
    pisCst?: string | null; cofinsCst?: string | null
    pisAliquota?: number | null; cofinsAliquota?: number | null
  }
}

export interface DadosVendaVeiculo {
  vendaId: string
  nfeIdAtual: string | null
  nfeStatusAtual: string | null
  valorVenda: number
  numeroVenda: string | null
  clienteId: string
  receberId: string | null
  // #9787 · operação escolhida pela ORIGEM do veículo: consignado → 'consignacao_venda' (CFOP 5949/6949) · senão 'venda' (5102/6102).
  operacaoNome?: string
  veiculo: {
    id: string; chassi: string; placa: string | null; renavam: string | null
    marca: string | null; modelo: string | null; versao: string | null
    anoFabricacao: number | null; anoModelo: number | null; cor: string | null
    combustivel: string | null; potenciaCv: number | null; cilindradas: number | null
    lugares: number | null; kmAtual: number | null; ncm: string | null
  }
  perfil: PerfilVendaVeiculo
}

export interface ItemVeiculoMontado {
  item: NFeProdutoItem
  observacoes: string
  naturezaOperacao: string
  ibsCbsTotais: { baseCalculo: number; cbsValor: number; ibsUfValor: number; ibsMunValor: number; ibsValor: number }
  /** O que não deu para validar aqui — a rota devolve para a tela mostrar (nunca silencioso). */
  avisos: string[]
}

/** CST do perfil pode vir com 3 dígitos ("020"); a Focus quer os 2 do regime normal ("20"). */
export function cstRegimeNormal(cst: string): string {
  const d = String(cst ?? '').replace(/\D/g, '')
  return d.length === 3 && d.startsWith('0') ? d.slice(1) : d
}

/** Combustível do cadastro → código da tabela da NF-e (tpComb). Sem correspondência exata → não envia (null). */
export function codigoCombustivel(txt: string | null | undefined): string | null {
  const t = String(txt ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
  if (!t) return null
  if (/flex|alcool\/gasolina|etanol\/gasolina|gasolina\/etanol|gasolina\/alcool/.test(t)) return '16'
  if (/diesel/.test(t)) return '03'
  if (/gasolina/.test(t)) return '02'
  if (/etanol|alcool/.test(t)) return '01'
  return null
}

/** Frase pedida pela contabilidade (Alliance, #7641): só quando há redução de base (CST 20 e % > 0); % vem do perfil. */
export function fraseReducaoBaseIcms(cst: string, reducaoBasePct: number | null | undefined): string | null {
  const r = Number(reducaoBasePct ?? 0)
  if (cst !== '20' || !(r > 0)) return null
  return `Redução da base de cálculo do ICMS de ${String(Number(r.toFixed(2))).replace('.', ',')}%, Cfe art. 8º, II, Anexo 2, do RICMS-SC/01`
}

// #bug consignação (CST 41) · CSTs do ICMS próprio NÃO tributadas: 40 (isenta), 41 (não tributada), 50 (suspensão),
// 60 (ICMS cobrado antes por ST). Nelas o grupo ICMS do XML leva SÓ o CST — NUNCA pRedBC (redução) nem cBenef de CST
// tributada. cBenef/redução são o pacote do CST 20; saírem numa CST não tributada → rejeição SEFAZ ("cBenef
// incompatível com CST e UF"). Contador (Adriana) confirmou: CST 41 não leva cBenef nem redução.
export const CST_ICMS_NAO_TRIBUTADA = new Set(['40', '41', '50', '60'])
export function cstIcmsNaoTributada(cst: string): boolean {
  return CST_ICMS_NAO_TRIBUTADA.has(String(cst ?? '').trim())
}

// Grupo ICMS do item do veículo montado ESTRITAMENTE pelo CST (robustez: "com ou sem config, a nota sai válida").
// CST 20 → base reduzida + aliquota + valor + modBc 3 + reducaoBase + cBenef (quando houver). Qualquer outra CST
// (41/40/50/60 e demais não tributadas) → só { cst }, mesmo que o perfil traga redução/cBenef sobrando.
export function icmsVeiculoPorCst(
  cst: string, valor: number, aliquota: number,
  reducaoBasePct: number | null | undefined, cbenef: string | null | undefined,
): NonNullable<NFeProdutoItem['icms']> {
  const c = String(cst ?? '').trim()
  if (c === '20') {
    const reducao = reducaoBasePct ?? 0
    const base = round2(valor * (1 - reducao / 100))
    return { cst: c, aliquota, base, valor: round2(base * aliquota / 100), modBc: '3', reducaoBase: reducao, ...(cbenef ? { cBenef: cbenef } : {}) }
  }
  return { cst: c }
}

export function infComplementarVeiculo(v: DadosVendaVeiculo['veiculo'], textoPerfil?: string | null, reducaoFrase?: string | null): string {
  const partes = [
    `Veículo: ${[v.marca, v.modelo, v.versao].filter(Boolean).join(' ')}`.trim(),
    `Chassi: ${v.chassi}`,
    v.placa ? `Placa: ${v.placa}` : null,
    v.renavam ? `RENAVAM: ${v.renavam}` : null,
    v.cor ? `Cor: ${v.cor}` : null,
    v.anoFabricacao || v.anoModelo ? `Ano fab./mod.: ${v.anoFabricacao ?? '—'}/${v.anoModelo ?? '—'}` : null,
    v.combustivel ? `Combustível: ${v.combustivel}` : null,
    v.kmAtual != null ? `Km: ${v.kmAtual}` : null,
  ].filter(Boolean) as string[]
  const base = partes.join(' | ')
  const extra = (textoPerfil ?? '').trim()
  const frase = reducaoFrase && !extra.toLowerCase().includes(reducaoFrase.toLowerCase()) ? reducaoFrase : null
  return [base, frase, extra || null].filter(Boolean).join(' | ')
}

/**
 * Item único da NF-e do veículo. ICMS = valor × (1 − redução) × alíquota (R$ 100.000, 95%, 12% → base 5.000, ICMS 600).
 * CFOP: 5102 dentro da UF do emitente, 6102 fora (do perfil aprovado). Sem NCM → recusa (nunca inventa).
 */
// #9787 (ajuste) · PIS/COFINS do item do veículo lidos do PERFIL por operação (sem hardcode). MESMO motor para a VENDA
// e para a ENTRADA/DEVOLUÇÃO: CST do perfil quando configurado, senão o padrão tributável '01' (como a venda sempre fez);
// alíquota do perfil, senão o fallback por regime (venda) ou o padrão presumido. A entrada NÃO tem pis_pct/cofins_pct
// no perfil (só por operação), por isso os fallbacks por regime são opcionais. Nunca OMITE os grupos: item de veículo
// sem PIS/COFINS caía na régua de "produto sem tributação" do nfe-validator (Edição fiscal em massa), que não se aplica
// a veículo — a tributação do veículo é do perfil fiscal, não do cadastro de produto.
export function pisCofinsDoPerfil(op: PerfilVendaVeiculo['operacao'], perfilPisPct?: number | null, perfilCofinsPct?: number | null) {
  return {
    pis: { cst: op.pisCst?.trim() || '01', aliquota: op.pisAliquota ?? perfilPisPct ?? PIS_PADRAO_PRESUMIDO },
    cofins: { cst: op.cofinsCst?.trim() || '01', aliquota: op.cofinsAliquota ?? perfilCofinsPct ?? COFINS_PADRAO_PRESUMIDO },
  }
}

export function montarItemVeiculo(d: DadosVendaVeiculo, ufEmitente: string | undefined, ufDestino: string | undefined, ehSimples: boolean): ItemVeiculoMontado {
  const op = d.perfil.operacao
  const avisos: string[] = []
  const valor = round2(d.valorVenda)
  if (!(valor > 0)) throw new FiscalError('PAYLOAD_INVALIDO', 'Venda sem valor — informe o valor da venda antes de emitir a NF-e')
  if (ehSimples) throw new FiscalError('PAYLOAD_INVALIDO', 'Emissão da venda de veículo prevista para empresa de regime normal (Lucro Presumido) — confira o regime da empresa')

  const ncm = String(d.veiculo.ncm ?? d.perfil.ncmPadrao ?? '').replace(/\D/g, '')
  if (ncm.length !== 8) throw new FiscalError('PAYLOAD_INVALIDO', 'NCM do veículo não informado (nem NCM padrão no perfil fiscal aprovado) — preencha no cadastro do veículo')

  const interestadual = !!ufEmitente && !!ufDestino && ufEmitente !== ufDestino.toUpperCase()
  const cfop = (interestadual ? op.cfopForaUf : op.cfopDentroUf).trim()

  const cst = cstRegimeNormal(op.cstOuCsosn)
  const aliq = d.perfil.icmsSaidaPct ?? ALIQUOTA_ICMS_VENDA_VEICULO_PADRAO
  // #bug consignação · grupo ICMS estritamente pelo CST: redução/cBenef só na CST 20; CST não tributada (ex.:
  // consignacao_venda CST 41) sai só com o CST, mesmo com SC820019/redução sobrando no perfil.
  const icms = icmsVeiculoPorCst(cst, valor, aliq, op.reducaoBasePct, op.cbenef)
  // FASE 2d (contadora Adriana 03/12): a SAÍDA de consignado é INTERMEDIAÇÃO (PF) — na saída (CFOP 5949, CST 41 não
  // tributada) a SEFAZ EXIGE o cBenef (cStat 930 sem ele); o valor é SC999999 (genérico "não-tributada"), NUNCA o
  // SC820019 (específico, que dá "cBenef incompatível com CST e UF"). Só a VENDA de consignado (operacaoNome
  // consignacao_venda) anexa o cBenef do perfil aqui; venda normal (CST 20) usa o cBenef pelo ramo do CST 20; entrada
  // segue sem cBenef (autoriza assim). O perfil guarda SC999999 (migration 20261205121330).
  if (cst !== '20' && d.operacaoNome === 'consignacao_venda' && op.cbenef && !icms.cBenef) icms.cBenef = op.cbenef
  if (cst !== '20') avisos.push(`CST ${cst || '(vazio)'} do perfil não é o 20 (redução de base) — ICMS não calculado aqui; confira com o contador.`)

  const cbsValor = round2(valor * CBS_ALIQUOTA_TESTE_2026 / 100)
  const ibsUfValor = round2(valor * IBS_UF_ALIQUOTA_TESTE_2026 / 100)
  const ibsMunValor = round2(valor * IBS_MUN_ALIQUOTA_TESTE_2026 / 100)
  const ibsValor = round2(ibsUfValor + ibsMunValor)
  const temIbsCbs = !!op.ibsCbsCst && !!op.ibsCbsCClassTrib
  if (!temIbsCbs) avisos.push('Perfil sem IBS/CBS (CST + cClassTrib) — a nota sai sem o grupo da reforma.')

  const nomeVeic = [d.veiculo.marca, d.veiculo.modelo, d.veiculo.versao].filter(Boolean).join(' ')
  const veiculo: NonNullable<NFeProdutoItem['veiculo']> = {
    tipoOperacao: '0', // 0 = outros (venda de usado, fora de concessionária); confirmar com a contabilidade
    chassi: d.veiculo.chassi,
    descricaoCor: d.veiculo.cor ?? undefined,
    potenciaMotor: d.veiculo.potenciaCv != null ? String(d.veiculo.potenciaCv) : undefined,
    cm3: d.veiculo.cilindradas != null ? String(d.veiculo.cilindradas) : undefined,
    tipoCombustivel: codigoCombustivel(d.veiculo.combustivel) ?? undefined,
    anoModelo: d.veiculo.anoModelo ?? undefined,
    anoFabricacao: d.veiculo.anoFabricacao ?? undefined,
    condicao: '1', // 1 = acabado
    lotacao: d.veiculo.lugares ?? undefined,
  }
  if (d.perfil.veicprodObrigatorioUsado) {
    avisos.push('Perfil exige o grupo veicProd para usado: enviado só com o que o cadastro tem (cor DENATRAN, tipo, espécie, marca/modelo, nº do motor e pesos NÃO existem no cadastro) — a Focus/SEFAZ pode rejeitar.')
  }

  const item: NFeProdutoItem = {
    codigo: d.veiculo.placa || d.veiculo.chassi,
    descricao: nomeVeic || 'Veículo',
    ncm, cfop, unidade: 'UN', quantidade: 1, valorUnitario: valor, valorTotal: valor,
    origem: '0',
    icms,
    // #9787 · PIS/COFINS da SAÍDA vêm do perfil por operação quando configurados (sem hardcode); senão, o padrão atual.
    ...pisCofinsDoPerfil(op, d.perfil.pisPct, d.perfil.cofinsPct),
    ...(temIbsCbs ? {
      ibsCbs: {
        cst: op.ibsCbsCst as string, cClassTrib: op.ibsCbsCClassTrib as string, baseCalculo: valor,
        cbsAliquota: CBS_ALIQUOTA_TESTE_2026, cbsValor,
        ibsUfAliquota: IBS_UF_ALIQUOTA_TESTE_2026, ibsUfValor,
        ibsMunAliquota: IBS_MUN_ALIQUOTA_TESTE_2026, ibsMunValor, ibsValorTotal: ibsValor,
      },
    } : {}),
    // Sem o grupo quando o perfil não exige (usado): RENAVAM/placa/chassi/cor seguem nas Informações Complementares.
    ...(d.perfil.veicprodObrigatorioUsado ? { veiculo } : {}),
  }

  return {
    item,
    observacoes: infComplementarVeiculo(d.veiculo, op.infComplementar, fraseReducaoBaseIcms(cst, op.reducaoBasePct)),
    naturezaOperacao: (op.naturezaOperacao ?? '').trim() || NATUREZA_PADRAO_VENDA_VEICULO,
    ibsCbsTotais: { baseCalculo: temIbsCbs ? valor : 0, cbsValor: temIbsCbs ? cbsValor : 0, ibsUfValor: temIbsCbs ? ibsUfValor : 0, ibsMunValor: temIbsCbs ? ibsMunValor : 0, ibsValor: temIbsCbs ? ibsValor : 0 },
    avisos,
  }
}

const num = (x: unknown): number | null => (x == null || x === '' ? null : Number(x))

/** Carrega venda + veículo + perfil aprovado (operação 'venda') + título do contas a receber. Service role: a rota já checou a empresa. */
export async function carregarVendaVeiculo(companyId: string, vendaId: string): Promise<DadosVendaVeiculo> {
  const { data: v } = await supabaseAdmin
    .from('veic_venda')
    .select('id, company_id, veiculo_id, numero, cliente_id, valor_venda, situacao, nfe_id, deleted_at')
    .eq('id', vendaId).eq('company_id', companyId).is('deleted_at', null).maybeSingle()
  if (!v) throw new FiscalError('PAYLOAD_INVALIDO', 'Venda não encontrada nesta empresa')
  if (v.situacao === 'cancelada' || v.situacao === 'devolvida') throw new FiscalError('PAYLOAD_INVALIDO', `Venda ${v.situacao} — não emite NF-e`)
  if (!v.cliente_id) throw new FiscalError('PAYLOAD_INVALIDO', 'Venda sem cliente cadastrado — vincule o cliente (cadastro de clientes do GE) antes de emitir a NF-e')

  const { data: ve } = await supabaseAdmin
    .from('veic_veiculo')
    .select('id, chassi, placa, renavam, marca, modelo, versao, ano_fabricacao, ano_modelo, cor, combustivel, potencia_cv, cilindradas, lugares, km_atual, ncm, origem')
    .eq('id', v.veiculo_id).eq('company_id', companyId).maybeSingle()
  if (!ve) throw new FiscalError('PAYLOAD_INVALIDO', 'Veículo da venda não encontrado')

  // #9787 · a operação (e o CFOP) saem da ORIGEM do veículo: consignado usa 'consignacao_venda' (CFOP 5949/6949),
  // o resto usa 'venda' (5102/6102). Antes ficava fixo em 'venda' → consignado saía com 5102 (errado).
  const operacaoNome = ve.origem === 'consignacao' ? 'consignacao_venda' : 'venda'

  const { data: perfil } = await supabaseAdmin
    .from('veic_perfil_fiscal')
    .select('id, veicprod_obrigatorio_usado, ncm_padrao, pis_pct, cofins_pct, icms_saida_pct')
    .eq('company_id', companyId).eq('status', 'aprovado').lte('vigente_desde', new Date().toISOString().slice(0, 10))
    .order('vigente_desde', { ascending: false }).order('versao', { ascending: false }).limit(1).maybeSingle()
  if (!perfil) throw new FiscalError('PAYLOAD_INVALIDO', 'Perfil fiscal da revenda não está aprovado — aprove o perfil fiscal antes de emitir a NF-e')
  const { data: op } = await supabaseAdmin
    .from('veic_perfil_fiscal_operacao')
    .select('cfop_dentro_uf, cfop_fora_uf, cst_ou_csosn, cbenef, reducao_base_icms_pct, ibs_cbs_cst, ibs_cbs_cclasstrib, natureza_operacao, inf_complementar_texto, emite_nfe_autorizada, pis_cst, cofins_cst, pis_aliquota, cofins_aliquota')
    .eq('perfil_id', perfil.id).eq('operacao', operacaoNome).maybeSingle()
  if (!op) throw new FiscalError('PAYLOAD_INVALIDO', `A operação '${operacaoNome}' não está configurada no perfil fiscal aprovado — complete o perfil com o contador`)

  // Título que a venda JÁ criou no contas a receber do GE (fn_veic__receber → veic_venda_recebimento.receber_id).
  const { data: recs } = await supabaseAdmin
    .from('veic_venda_recebimento').select('tipo, receber_id, valor').eq('venda_id', vendaId).not('receber_id', 'is', null)
  const lista = (recs ?? []) as { tipo: string; receber_id: string; valor: number }[]
  const receberId = (lista.find((r) => r.tipo === 'cliente') ?? lista[0])?.receber_id ?? null

  let nfeStatusAtual: string | null = null
  if (v.nfe_id) {
    const { data: n } = await supabaseAdmin.from('erp_nfe_emitidas').select('status').eq('id', v.nfe_id).maybeSingle()
    nfeStatusAtual = (n as { status?: string } | null)?.status ?? null
  }

  return {
    vendaId, nfeIdAtual: v.nfe_id ?? null, nfeStatusAtual,
    valorVenda: Number(v.valor_venda ?? 0), numeroVenda: v.numero ?? null,
    clienteId: v.cliente_id, receberId, operacaoNome,
    veiculo: {
      id: ve.id, chassi: ve.chassi, placa: ve.placa, renavam: ve.renavam, marca: ve.marca, modelo: ve.modelo, versao: ve.versao,
      anoFabricacao: ve.ano_fabricacao, anoModelo: ve.ano_modelo, cor: ve.cor, combustivel: ve.combustivel,
      potenciaCv: num(ve.potencia_cv), cilindradas: num(ve.cilindradas), lugares: ve.lugares, kmAtual: num(ve.km_atual), ncm: ve.ncm,
    },
    perfil: {
      veicprodObrigatorioUsado: perfil.veicprod_obrigatorio_usado === true,
      ncmPadrao: perfil.ncm_padrao ?? null, pisPct: num(perfil.pis_pct), cofinsPct: num(perfil.cofins_pct), icmsSaidaPct: num(perfil.icms_saida_pct),
      operacao: {
        cfopDentroUf: op.cfop_dentro_uf, cfopForaUf: op.cfop_fora_uf, cstOuCsosn: op.cst_ou_csosn, cbenef: op.cbenef ?? null,
        reducaoBasePct: num(op.reducao_base_icms_pct), ibsCbsCst: op.ibs_cbs_cst ?? null, ibsCbsCClassTrib: op.ibs_cbs_cclasstrib ?? null,
        naturezaOperacao: op.natureza_operacao ?? null, infComplementar: op.inf_complementar_texto ?? null,
        // #9787 · gate + PIS/COFINS da SAÍDA (do perfil, por operação) — mesma leitura da entrada.
        emiteNfeAutorizada: (op as { emite_nfe_autorizada?: boolean }).emite_nfe_autorizada === true,
        pisCst: op.pis_cst ?? null, cofinsCst: op.cofins_cst ?? null,
        pisAliquota: num(op.pis_aliquota), cofinsAliquota: num(op.cofins_aliquota),
      },
    },
  }
}

// ── #9787 marco 2 · ENTRADA do veículo (compra PF/PJ, troca-entrada) em PRÉVIA ───────────────────────────
// Motor ÚNICO: mesma montagem de item (CFOP/CST/natureza/veicProd) da venda, mas lendo a OPERAÇÃO de entrada
// do PERFIL fiscal aprovado (sem hardcode). Usado SÓ em prévia (apenasPrevia) — não transmite nada.
// O que NÃO entra aqui e fica para a emissão REAL (homologação supervisionada): PIS/COFINS CST da entrada,
// tpNF=0 no payload Focus, e a validação da estrutura destinatário/remetente da nota própria de entrada.
export const OPERACOES_ENTRADA_PREVIA = ['compra_pf', 'compra_pj', 'troca_entrada'] as const
export type OperacaoEntrada = (typeof OPERACOES_ENTRADA_PREVIA)[number]

export interface RemetenteEntrada {
  tipo: 'pf' | 'pj'
  nome: string | null
  documento: string | null   // CPF (pf) ou CNPJ (pj), só dígitos
  endereco: { logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; cep: string | null } | null
}

export interface DadosEntradaVeiculo {
  veiculoId: string
  // #9787 · 'compra_pf'|'compra_pj'|'troca_entrada' (entrada, tpNF=0) ou 'consignacao_retorno' (saída, tpNF=1).
  // FASE 2 · 'consignacao_entrada' (entrada, tpNF=0 — remessa de consignação recebida do consignante).
  // devolução de venda · 'devolucao_venda' (entrada, tpNF=0 — a revenda recebe o veículo de volta; refNFe da venda).
  operacao: OperacaoEntrada | 'consignacao_retorno' | 'consignacao_entrada' | 'devolucao_venda'
  // Chave da NF-e referenciada (NFref/refNFe) — só na devolução de venda: a chave da nota de venda original.
  chaveReferenciada?: string | null
  valor: number
  veiculo: DadosVendaVeiculo['veiculo']
  remetente: RemetenteEntrada
  perfil: { veicprodObrigatorioUsado: boolean; ncmPadrao: string | null; operacao: PerfilVendaVeiculo['operacao'] }
  avisos: string[]
}

export interface ItemVeiculoEntradaMontado {
  item: NFeProdutoItem
  observacoes: string
  naturezaOperacao: string
  // #6890 · totais da reforma (IBS/CBS) da entrada, para o build agregar no total da NF-e (igual à venda).
  ibsCbsTotais?: { baseCalculo: number; cbsValor: number; ibsUfValor: number; ibsMunValor: number; ibsValor: number }
  avisos: string[]
}

/** Item da NF-e de ENTRADA (prévia). CFOP/CST/natureza vêm do perfil; CST≠20 (ex.: compra PF 41) → sem ICMS calculado. */
export function montarItemVeiculoEntrada(d: DadosEntradaVeiculo, ufEmitente: string | undefined, ufDestino: string | undefined): ItemVeiculoEntradaMontado {
  const op = d.perfil.operacao
  const avisos: string[] = [...d.avisos]
  const valor = round2(d.valor)
  if (!(valor > 0)) throw new FiscalError('PAYLOAD_INVALIDO', 'Entrada sem valor de aquisição — informe o valor antes de gerar a prévia')

  const ncm = String(d.veiculo.ncm ?? d.perfil.ncmPadrao ?? '').replace(/\D/g, '')
  if (ncm.length !== 8) throw new FiscalError('PAYLOAD_INVALIDO', 'NCM do veículo não informado (nem NCM padrão no perfil fiscal aprovado) — preencha no cadastro do veículo')

  const interestadual = !!ufEmitente && !!ufDestino && ufEmitente !== ufDestino.toUpperCase()
  const cfop = (interestadual ? op.cfopForaUf : op.cfopDentroUf ?? '').trim()
  if (!/^\d{4}$/.test(cfop)) throw new FiscalError('PAYLOAD_INVALIDO', `CFOP da operação '${d.operacao}' não configurado no perfil fiscal aprovado`)

  const natureza = (op.naturezaOperacao ?? '').trim()
  if (!natureza) throw new FiscalError('PAYLOAD_INVALIDO', `Natureza da operação '${d.operacao}' não configurada no perfil fiscal aprovado`)

  const cst = cstRegimeNormal(op.cstOuCsosn)
  // #bug consignação · grupo ICMS estritamente pelo CST: a ENTRADA (compra PF/PJ, troca, consignacao_entrada) sai só
  // com o CST, sem cBenef nem redução — autoriza assim (nº 511). FASE 2d (contadora 03/12): só a SAÍDA de consignado
  // via este montador (consignacao_retorno, CFOP 5949) anexa o cBenef do perfil (SC999999 genérico — a SEFAZ exige na
  // saída, cStat 930 sem ele; NUNCA SC820019, que dá "incompatível com CST e UF"). Perfil em SC999999 (migration).
  const icms = icmsVeiculoPorCst(cst, valor, ALIQUOTA_ICMS_VENDA_VEICULO_PADRAO, op.reducaoBasePct, op.cbenef)
  // SAÍDA de consignado (consignacao_retorno) e DEVOLUÇÃO de venda (devolucao_venda): CST 41 não-tributada COM
  // benefício no perfil (SC999999) — a SEFAZ exige o cBenef. Anexa o cBenef do perfil (as entradas puras seguem sem).
  if ((d.operacao === 'consignacao_retorno' || d.operacao === 'devolucao_venda') && op.cbenef && !icms.cBenef) icms.cBenef = op.cbenef
  if (cst !== '20') avisos.push(`ICMS pelo CST ${cst || '(vazio)'} do perfil (entrada) — sem cálculo de base/valor; confira com o contador.`)

  const veiculo: NonNullable<NFeProdutoItem['veiculo']> = {
    tipoOperacao: '0', chassi: d.veiculo.chassi,
    descricaoCor: d.veiculo.cor ?? undefined,
    potenciaMotor: d.veiculo.potenciaCv != null ? String(d.veiculo.potenciaCv) : undefined,
    cm3: d.veiculo.cilindradas != null ? String(d.veiculo.cilindradas) : undefined,
    tipoCombustivel: codigoCombustivel(d.veiculo.combustivel) ?? undefined,
    anoModelo: d.veiculo.anoModelo ?? undefined, anoFabricacao: d.veiculo.anoFabricacao ?? undefined,
    condicao: '1', lotacao: d.veiculo.lugares ?? undefined,
  }
  const nomeVeic = [d.veiculo.marca, d.veiculo.modelo, d.veiculo.versao].filter(Boolean).join(' ')

  // #9787 (ajuste) · PIS/COFINS da ENTRADA vêm do PERFIL por operação, pelo MESMO motor da venda (CST do perfil, senão
  // '01'; alíquota do perfil, senão o padrão presumido). Antes a entrada OMITIA pis/cofins quando o perfil não trazia o
  // CST → o nfe-validator barrava com a mensagem de "produto sem tributação" (Edição fiscal em massa), que não faz
  // sentido para veículo (a tributação é do perfil, não do cadastro de produto). Agora a nota sai; se o perfil não
  // especificou o CST, avisa o contador para confirmar.
  if (!op.pisCst?.trim() || !op.cofinsCst?.trim()) {
    avisos.push('PIS/COFINS da entrada não configurados no perfil fiscal (CST) — a nota usa o padrão tributável (01); confirme a tributação da entrada com o contador.')
  }

  // #6890 · grupo IBS/CBS (reforma) da ENTRADA — ESPELHA a venda: valores de teste 2026 pela base, CST + cClassTrib da
  // operação do perfil. GRUPO COMPLETO OU NADA: sem os dois (CST e cClassTrib) a nota sai sem reforma + aviso (nunca
  // classificação sem CST). Sem isto a SEFAZ rejeita a entrada com "IBS/CBS não informado".
  const cbsValor = round2(valor * CBS_ALIQUOTA_TESTE_2026 / 100)
  const ibsUfValor = round2(valor * IBS_UF_ALIQUOTA_TESTE_2026 / 100)
  const ibsMunValor = round2(valor * IBS_MUN_ALIQUOTA_TESTE_2026 / 100)
  const ibsValor = round2(ibsUfValor + ibsMunValor)
  const temIbsCbs = !!op.ibsCbsCst && !!op.ibsCbsCClassTrib
  if (!temIbsCbs) avisos.push('Perfil sem IBS/CBS (CST + cClassTrib) na operação de entrada — a nota sai sem o grupo da reforma.')

  const item: NFeProdutoItem = {
    codigo: d.veiculo.placa || d.veiculo.chassi,
    descricao: nomeVeic || 'Veículo',
    ncm, cfop, unidade: 'UN', quantidade: 1, valorUnitario: valor, valorTotal: valor,
    origem: '0', icms,
    ...pisCofinsDoPerfil(op),
    ...(temIbsCbs ? {
      ibsCbs: {
        cst: op.ibsCbsCst as string, cClassTrib: op.ibsCbsCClassTrib as string, baseCalculo: valor,
        cbsAliquota: CBS_ALIQUOTA_TESTE_2026, cbsValor,
        ibsUfAliquota: IBS_UF_ALIQUOTA_TESTE_2026, ibsUfValor,
        ibsMunAliquota: IBS_MUN_ALIQUOTA_TESTE_2026, ibsMunValor, ibsValorTotal: ibsValor,
      },
    } : {}),
    ...(d.perfil.veicprodObrigatorioUsado ? { veiculo } : {}),
  }

  return {
    item,
    observacoes: infComplementarVeiculo(d.veiculo, op.infComplementar, fraseReducaoBaseIcms(cst, op.reducaoBasePct)),
    naturezaOperacao: natureza,
    ibsCbsTotais: { baseCalculo: temIbsCbs ? valor : 0, cbsValor: temIbsCbs ? cbsValor : 0, ibsUfValor: temIbsCbs ? ibsUfValor : 0, ibsMunValor: temIbsCbs ? ibsMunValor : 0, ibsValor: temIbsCbs ? ibsValor : 0 },
    avisos,
  }
}

// #9787 (ajuste) · A nota de ENTRADA exige a contraparte (vendedor PF na compra PF / fornecedor PJ) COMPLETA: nome,
// documento (CPF/CNPJ) e endereço com município e UF. Diz QUAL campo falta — em vez da mensagem genérica
// "Endereço completo do destinatário obrigatório" do validador, que não aponta onde preencher.
export function camposFaltandoRemetenteEntrada(r: RemetenteEntrada): string[] {
  const falta: string[] = []
  if (!(r.nome ?? '').trim()) falta.push('nome')
  const doc = (r.documento ?? '').replace(/\D/g, '')
  if (!(doc.length === 11 || doc.length === 14)) falta.push(r.tipo === 'pf' ? 'CPF' : 'CNPJ')
  const e = r.endereco
  const endFalta: string[] = []
  if (!(e?.logradouro ?? '').trim()) endFalta.push('logradouro')
  if (!(e?.numero ?? '').trim()) endFalta.push('número')
  if (!(e?.bairro ?? '').trim()) endFalta.push('bairro')
  if (!(e?.cidade ?? '').trim()) endFalta.push('município')
  if (!(e?.uf ?? '').trim()) endFalta.push('UF')
  if (!(e?.cep ?? '').replace(/\D/g, '')) endFalta.push('CEP')
  if (endFalta.length) falta.push(`endereço completo (${endFalta.join(', ')})`)
  return falta
}

export function mensagemRemetenteEntradaIncompleto(operacao: string, tipo: 'pf' | 'pj', campos: string[]): string {
  const quem = tipo === 'pf' ? 'o vendedor (pessoa física)' : 'o fornecedor'
  const lista = campos.length <= 1 ? campos.join('') : `${campos.slice(0, -1).join(', ')} e ${campos[campos.length - 1]}`
  return `Nota de entrada (${operacao}): ${quem} está incompleto — falta ${lista}. `
    + 'Preencha os dados do vendedor no cadastro do veículo antes de emitir.'
}

/** Carrega veículo + perfil aprovado (operação de entrada) + remetente (vendedor PF na compra PF). Service role: a rota já checou a empresa. */
export async function carregarEntradaVeiculo(companyId: string, veiculoId: string, operacao: OperacaoEntrada): Promise<DadosEntradaVeiculo> {
  if (!OPERACOES_ENTRADA_PREVIA.includes(operacao)) {
    throw new FiscalError('PAYLOAD_INVALIDO', `Operação de entrada inválida para a prévia: ${operacao} (consignação/devolução ficam para o marco seguinte)`)
  }
  const avisos: string[] = []
  const { data: ve } = await supabaseAdmin
    .from('veic_veiculo')
    .select('id, chassi, placa, renavam, marca, modelo, versao, ano_fabricacao, ano_modelo, cor, combustivel, potencia_cv, cilindradas, lugares, km_atual, ncm, valor_aquisicao, origem, fornecedor_nome, vendedor_pf')
    .eq('id', veiculoId).eq('company_id', companyId).is('deleted_at', null).maybeSingle()
  if (!ve) throw new FiscalError('PAYLOAD_INVALIDO', 'Veículo não encontrado nesta empresa')

  const { data: perfil } = await supabaseAdmin
    .from('veic_perfil_fiscal')
    .select('id, veicprod_obrigatorio_usado, ncm_padrao')
    .eq('company_id', companyId).eq('status', 'aprovado').lte('vigente_desde', new Date().toISOString().slice(0, 10))
    .order('vigente_desde', { ascending: false }).order('versao', { ascending: false }).limit(1).maybeSingle()
  if (!perfil) throw new FiscalError('PAYLOAD_INVALIDO', 'Perfil fiscal da revenda não está aprovado — aprove o perfil fiscal antes de gerar a prévia')
  const { data: op } = await supabaseAdmin
    .from('veic_perfil_fiscal_operacao')
    .select('cfop_dentro_uf, cfop_fora_uf, cst_ou_csosn, cbenef, reducao_base_icms_pct, ibs_cbs_cst, ibs_cbs_cclasstrib, natureza_operacao, inf_complementar_texto, emite_nfe_autorizada, pis_cst, cofins_cst, pis_aliquota, cofins_aliquota')
    .eq('perfil_id', perfil.id).eq('operacao', operacao).maybeSingle()
  if (!op) throw new FiscalError('PAYLOAD_INVALIDO', `A operação '${operacao}' não está configurada no perfil fiscal aprovado — complete o perfil com o contador`)

  // Remetente (contraparte da nota de entrada) · MESMA estrutura jsonb veic_veiculo.vendedor_pf nas 3 origens
  // (#5479 compra PF; Fase 3 compra PJ e troca): { nome, cpf (CPF OU CNPJ, só dígitos), cep, logradouro, numero,
  // bairro, municipio, uf }. O tipo PF/PJ é derivado pelo tamanho do documento (14 = CNPJ → PJ). A compra PF segue
  // igual; PJ/troca passam a ler o remetente capturado (antes só tinham fornecedor_nome, sem documento/endereço →
  // nota de entrada não emitia). Nome cai para fornecedor_nome quando o jsonb não traz.
  const vpf = (ve.vendedor_pf ?? null) as { nome?: string; cpf?: string; documento?: string; cep?: string; logradouro?: string; numero?: string; bairro?: string; municipio?: string; uf?: string } | null
  const docRem = ((vpf?.documento ?? vpf?.cpf) ?? '').replace(/\D/g, '')
  const nomeRem = (vpf?.nome ?? ve.fornecedor_nome ?? null)
  const tipoRem: 'pf' | 'pj' = operacao === 'compra_pf' ? 'pf' : (docRem.length === 14 ? 'pj' : 'pf')
  if (!vpf || !(nomeRem || docRem)) {
    const quem = operacao === 'compra_pf' ? 'o vendedor PF' : operacao === 'compra_pj' ? 'o fornecedor (PJ)' : 'quem entregou o veículo na troca'
    avisos.push(`Entrada (${operacao}) sem os dados de ${quem} (nome/documento/endereço) — preencha o remetente na ficha do veículo (seção Remetente da entrada) para a nota ficar completa.`)
  }
  // #entrada-uf · UF nula mas com CEP → deriva do CEP (ViaCEP, mesmo provedor do /api/cep-lookup) ANTES de montar,
  // para a entrada não travar por "falta UF" sem reeditar o dado. Município também cai de volta no CEP se vazio.
  let ufVpf = (vpf?.uf ?? null)
  let cidadeVpf = (vpf?.municipio ?? null)
  const cepVpf = (vpf?.cep ?? '').replace(/\D/g, '')
  if (vpf && cepVpf.length === 8 && (!(ufVpf ?? '').trim() || !(cidadeVpf ?? '').trim())) {
    const resolvido = await enderecoPorCep(cepVpf)
    if (resolvido) {
      if (!(ufVpf ?? '').trim() && resolvido.uf) ufVpf = resolvido.uf
      if (!(cidadeVpf ?? '').trim() && resolvido.cidade) cidadeVpf = resolvido.cidade
    }
  }
  const remetente: RemetenteEntrada = {
    tipo: tipoRem, nome: nomeRem, documento: docRem || null,
    endereco: vpf ? { logradouro: vpf.logradouro ?? null, numero: vpf.numero ?? null, bairro: vpf.bairro ?? null, cidade: cidadeVpf, uf: ufVpf, cep: cepVpf || null } : null,
  }

  return {
    veiculoId, operacao, valor: Number(ve.valor_aquisicao ?? 0),
    veiculo: {
      id: ve.id, chassi: ve.chassi, placa: ve.placa, renavam: ve.renavam, marca: ve.marca, modelo: ve.modelo, versao: ve.versao,
      anoFabricacao: ve.ano_fabricacao, anoModelo: ve.ano_modelo, cor: ve.cor, combustivel: ve.combustivel,
      potenciaCv: num(ve.potencia_cv), cilindradas: num(ve.cilindradas), lugares: ve.lugares, kmAtual: num(ve.km_atual), ncm: ve.ncm,
    },
    remetente,
    perfil: {
      veicprodObrigatorioUsado: perfil.veicprod_obrigatorio_usado === true,
      ncmPadrao: perfil.ncm_padrao ?? null,
      operacao: {
        cfopDentroUf: op.cfop_dentro_uf, cfopForaUf: op.cfop_fora_uf, cstOuCsosn: op.cst_ou_csosn, cbenef: op.cbenef ?? null,
        reducaoBasePct: num(op.reducao_base_icms_pct), ibsCbsCst: op.ibs_cbs_cst ?? null, ibsCbsCClassTrib: op.ibs_cbs_cclasstrib ?? null,
        naturezaOperacao: op.natureza_operacao ?? null, infComplementar: op.inf_complementar_texto ?? null,
        // #9787 · gate da emissão autorizada + PIS/COFINS da entrada (do perfil, por operação).
        emiteNfeAutorizada: (op as { emite_nfe_autorizada?: boolean }).emite_nfe_autorizada === true,
        pisCst: op.pis_cst ?? null, cofinsCst: op.cofins_cst ?? null,
        pisAliquota: num(op.pis_aliquota), cofinsAliquota: num(op.cofins_aliquota),
      },
    },
    avisos,
  }
}

/** FASE 2 · consignação (ENTRADA + RETORNO) — motor comum. Destinatário = consignante (cadastro do veículo,
 *  com endereço). CFOP/CST/natureza/PIS/COFINS/IBS-CBS vêm do perfil (operação 'consignacao_entrada' ou
 *  'consignacao_retorno'). VALOR: entrada usa o combinado com o dono (consignante_valor_combinado) e cai para o
 *  valor de aquisição; o retorno espelha a ENTRADA (valor de aquisição) e cai para o combinado (consignado não
 *  tem custo de aquisição, #115). O item sai pelo montarItemVeiculoEntrada (CST 410 → IBS/CBS só CST+cClassTrib,
 *  fix #7374). Entrada é tpNF=0 (remessa recebida) e retorno tpNF=1 (saída) — o builder decide pela operação. */
async function carregarConsignacaoVeiculo(
  companyId: string, veiculoId: string, operacao: 'consignacao_entrada' | 'consignacao_retorno',
): Promise<DadosEntradaVeiculo> {
  const avisos: string[] = []
  const { data: ve } = await supabaseAdmin
    .from('veic_veiculo')
    .select('id, chassi, placa, renavam, marca, modelo, versao, ano_fabricacao, ano_modelo, cor, combustivel, potencia_cv, cilindradas, lugares, km_atual, ncm, valor_aquisicao, origem, consignante_nome, consignante_documento, consignante_valor_combinado, consignante_endereco')
    .eq('id', veiculoId).eq('company_id', companyId).is('deleted_at', null).maybeSingle()
  if (!ve) throw new FiscalError('PAYLOAD_INVALIDO', 'Veículo não encontrado nesta empresa')
  if (ve.origem !== 'consignacao') throw new FiscalError('PAYLOAD_INVALIDO', 'Nota de consignação só vale para veículo consignado (origem = consignação)')

  const combinado = Number(ve.consignante_valor_combinado ?? 0)
  const aquisicao = Number(ve.valor_aquisicao ?? 0)
  // entrada: o combinado é o valor da remessa recebida; retorno: espelha a entrada (aquisição). Cai no outro quando vazio.
  const valor = operacao === 'consignacao_entrada' ? (combinado > 0 ? combinado : aquisicao) : (aquisicao > 0 ? aquisicao : combinado)
  if (!(valor > 0)) throw new FiscalError('PAYLOAD_INVALIDO', 'Informe o valor combinado com o consignante (ou o valor de aquisição) antes de emitir a nota de consignação')

  const { data: perfil } = await supabaseAdmin
    .from('veic_perfil_fiscal')
    .select('id, veicprod_obrigatorio_usado, ncm_padrao')
    .eq('company_id', companyId).eq('status', 'aprovado').lte('vigente_desde', new Date().toISOString().slice(0, 10))
    .order('vigente_desde', { ascending: false }).order('versao', { ascending: false }).limit(1).maybeSingle()
  if (!perfil) throw new FiscalError('PAYLOAD_INVALIDO', 'Perfil fiscal da revenda não está aprovado — aprove o perfil fiscal antes de emitir')
  const { data: op } = await supabaseAdmin
    .from('veic_perfil_fiscal_operacao')
    .select('cfop_dentro_uf, cfop_fora_uf, cst_ou_csosn, cbenef, reducao_base_icms_pct, ibs_cbs_cst, ibs_cbs_cclasstrib, natureza_operacao, inf_complementar_texto, emite_nfe_autorizada, pis_cst, cofins_cst, pis_aliquota, cofins_aliquota')
    .eq('perfil_id', perfil.id).eq('operacao', operacao).maybeSingle()
  if (!op) throw new FiscalError('PAYLOAD_INVALIDO', `A operação '${operacao}' não está configurada no perfil fiscal aprovado — complete o perfil com o contador`)

  const doc = (ve.consignante_documento ?? '').replace(/\D/g, '')
  if (!ve.consignante_nome && !doc) avisos.push('Veículo sem consignante (nome/CPF-CNPJ) no cadastro — preencha a consignação antes de emitir.')
  const e = (ve.consignante_endereco ?? null) as { logradouro?: string; numero?: string; bairro?: string; cidade?: string; uf?: string; cep?: string } | null
  const endereco = e && (e.logradouro || e.cidade || e.uf)
    ? { logradouro: e.logradouro ?? null, numero: e.numero ?? null, bairro: e.bairro ?? null, cidade: e.cidade ?? null, uf: e.uf ?? null, cep: (e.cep ?? '').replace(/\D/g, '') || null }
    : null
  if (!endereco) avisos.push('Consignante sem endereço no cadastro — a NF-e de consignação não autoriza sem o endereço do destinatário. Preencha na seção Consignação.')
  const remetente: RemetenteEntrada = {
    tipo: doc.length === 14 ? 'pj' : 'pf',
    nome: ve.consignante_nome ?? null, documento: doc || null, endereco,
  }

  return {
    veiculoId, operacao, valor,
    veiculo: {
      id: ve.id, chassi: ve.chassi, placa: ve.placa, renavam: ve.renavam, marca: ve.marca, modelo: ve.modelo, versao: ve.versao,
      anoFabricacao: ve.ano_fabricacao, anoModelo: ve.ano_modelo, cor: ve.cor, combustivel: ve.combustivel,
      potenciaCv: num(ve.potencia_cv), cilindradas: num(ve.cilindradas), lugares: ve.lugares, kmAtual: num(ve.km_atual), ncm: ve.ncm,
    },
    remetente,
    perfil: {
      veicprodObrigatorioUsado: perfil.veicprod_obrigatorio_usado === true,
      ncmPadrao: perfil.ncm_padrao ?? null,
      operacao: {
        cfopDentroUf: op.cfop_dentro_uf, cfopForaUf: op.cfop_fora_uf, cstOuCsosn: op.cst_ou_csosn, cbenef: op.cbenef ?? null,
        reducaoBasePct: num(op.reducao_base_icms_pct), ibsCbsCst: op.ibs_cbs_cst ?? null, ibsCbsCClassTrib: op.ibs_cbs_cclasstrib ?? null,
        naturezaOperacao: op.natureza_operacao ?? null, infComplementar: op.inf_complementar_texto ?? null,
        emiteNfeAutorizada: (op as { emite_nfe_autorizada?: boolean }).emite_nfe_autorizada === true,
        pisCst: op.pis_cst ?? null, cofinsCst: op.cofins_cst ?? null,
        pisAliquota: num(op.pis_aliquota), cofinsAliquota: num(op.cofins_aliquota),
      },
    },
    avisos,
  }
}

/** #9787 · DEVOLUÇÃO ao consignante (consignacao_retorno) — SAÍDA (tpNF=1). Destinatário = consignante. */
export async function carregarConsignacaoRetorno(companyId: string, veiculoId: string): Promise<DadosEntradaVeiculo> {
  return carregarConsignacaoVeiculo(companyId, veiculoId, 'consignacao_retorno')
}

/** FASE 2 · ENTRADA em consignação (consignacao_entrada) — ENTRADA (tpNF=0). Destinatário = consignante (dono). */
export async function carregarConsignacaoEntrada(companyId: string, veiculoId: string): Promise<DadosEntradaVeiculo> {
  return carregarConsignacaoVeiculo(companyId, veiculoId, 'consignacao_entrada')
}

/** Devolução de VENDA (devolucao_venda) — nota de ENTRADA (tpNF=0): a revenda recebe o veículo de volta,
 *  REFERENCIANDO a NF-e de venda original (refNFe). Destinatário = o cliente da venda. CFOP/CST/cBenef/IBS-CBS/
 *  natureza vêm do perfil aprovado (operação 'devolucao_venda'). Reusa o montador da entrada. Só emite se a venda
 *  está 'devolvida', a NF-e de venda está 'autorizada' e ainda não há devolução emitida. Service role: a rota já
 *  checou a empresa. */
export async function carregarDevolucaoVenda(companyId: string, vendaId: string): Promise<DadosEntradaVeiculo> {
  const avisos: string[] = []
  const { data: v } = await supabaseAdmin
    .from('veic_venda')
    .select('id, company_id, veiculo_id, cliente_id, valor_venda, situacao, nfe_id, devolucao_nfe_id, deleted_at')
    .eq('id', vendaId).eq('company_id', companyId).is('deleted_at', null).maybeSingle()
  if (!v) throw new FiscalError('PAYLOAD_INVALIDO', 'Venda não encontrada nesta empresa')
  if (v.situacao !== 'devolvida') throw new FiscalError('PAYLOAD_INVALIDO', 'A NF-e de devolução só é emitida para uma venda com situação "devolvida" — registre a devolução primeiro.')
  if ((v as { devolucao_nfe_id?: string | null }).devolucao_nfe_id) throw new FiscalError('PAYLOAD_INVALIDO', 'Esta devolução já tem NF-e emitida — não emita de novo.')
  if (!v.nfe_id) throw new FiscalError('PAYLOAD_INVALIDO', 'A venda não tem NF-e — a devolução precisa referenciar a nota de venda.')
  const { data: nfeVenda } = await supabaseAdmin.from('erp_nfe_emitidas').select('status, chave').eq('id', v.nfe_id).maybeSingle()
  if ((nfeVenda as { status?: string } | null)?.status !== 'autorizada') throw new FiscalError('PAYLOAD_INVALIDO', 'A NF-e de venda não está autorizada — a devolução só refere uma venda autorizada.')
  const chaveVenda = ((nfeVenda as { chave?: string } | null)?.chave ?? '').replace(/\D/g, '')
  if (chaveVenda.length !== 44) avisos.push('NF-e de venda sem chave de 44 dígitos — a devolução sai sem a referência (refNFe); confira a nota de venda.')
  const valor = Number(v.valor_venda ?? 0)
  if (!(valor > 0)) throw new FiscalError('PAYLOAD_INVALIDO', 'Venda sem valor — informe o valor da venda antes de emitir a devolução')

  const { data: ve } = await supabaseAdmin
    .from('veic_veiculo')
    .select('id, chassi, placa, renavam, marca, modelo, versao, ano_fabricacao, ano_modelo, cor, combustivel, potencia_cv, cilindradas, lugares, km_atual, ncm')
    .eq('id', v.veiculo_id).eq('company_id', companyId).maybeSingle()
  if (!ve) throw new FiscalError('PAYLOAD_INVALIDO', 'Veículo da venda não encontrado')

  const { data: perfil } = await supabaseAdmin
    .from('veic_perfil_fiscal')
    .select('id, veicprod_obrigatorio_usado, ncm_padrao')
    .eq('company_id', companyId).eq('status', 'aprovado').lte('vigente_desde', new Date().toISOString().slice(0, 10))
    .order('vigente_desde', { ascending: false }).order('versao', { ascending: false }).limit(1).maybeSingle()
  if (!perfil) throw new FiscalError('PAYLOAD_INVALIDO', 'Perfil fiscal da revenda não está aprovado — aprove o perfil fiscal antes de emitir')
  const { data: op } = await supabaseAdmin
    .from('veic_perfil_fiscal_operacao')
    .select('cfop_dentro_uf, cfop_fora_uf, cst_ou_csosn, cbenef, reducao_base_icms_pct, ibs_cbs_cst, ibs_cbs_cclasstrib, natureza_operacao, inf_complementar_texto, emite_nfe_autorizada, pis_cst, cofins_cst, pis_aliquota, cofins_aliquota')
    .eq('perfil_id', perfil.id).eq('operacao', 'devolucao_venda').maybeSingle()
  if (!op) throw new FiscalError('PAYLOAD_INVALIDO', "A operação 'devolucao_venda' não está configurada no perfil fiscal aprovado — complete o perfil com o contador")

  // Destinatário = cliente da venda (cadastro de clientes do GE).
  let remetente: RemetenteEntrada = { tipo: 'pf', nome: null, documento: null, endereco: null }
  if (v.cliente_id) {
    const { data: cli } = await supabaseAdmin
      .from('erp_clientes')
      .select('razao_social, nome_fantasia, cnpj_cpf, logradouro, numero, bairro, cidade, uf, cep')
      .eq('id', v.cliente_id).eq('company_id', companyId).maybeSingle()
    if (cli) {
      const doc = (cli.cnpj_cpf ?? '').replace(/\D/g, '')
      remetente = {
        tipo: doc.length === 14 ? 'pj' : 'pf',
        nome: cli.razao_social ?? cli.nome_fantasia ?? null,
        documento: doc || null,
        endereco: { logradouro: cli.logradouro ?? null, numero: cli.numero ?? null, bairro: cli.bairro ?? null, cidade: cli.cidade ?? null, uf: cli.uf ?? null, cep: (cli.cep ?? '').replace(/\D/g, '') || null },
      }
    }
  }
  if (!remetente.nome && !remetente.documento) avisos.push('Venda sem cliente completo (nome/documento) — o destinatário da devolução fica incompleto; complete o cadastro do cliente.')

  return {
    veiculoId: ve.id, operacao: 'devolucao_venda', chaveReferenciada: chaveVenda.length === 44 ? chaveVenda : null, valor,
    veiculo: {
      id: ve.id, chassi: ve.chassi, placa: ve.placa, renavam: ve.renavam, marca: ve.marca, modelo: ve.modelo, versao: ve.versao,
      anoFabricacao: ve.ano_fabricacao, anoModelo: ve.ano_modelo, cor: ve.cor, combustivel: ve.combustivel,
      potenciaCv: num(ve.potencia_cv), cilindradas: num(ve.cilindradas), lugares: ve.lugares, kmAtual: num(ve.km_atual), ncm: ve.ncm,
    },
    remetente,
    perfil: {
      veicprodObrigatorioUsado: perfil.veicprod_obrigatorio_usado === true,
      ncmPadrao: perfil.ncm_padrao ?? null,
      operacao: {
        cfopDentroUf: op.cfop_dentro_uf, cfopForaUf: op.cfop_fora_uf, cstOuCsosn: op.cst_ou_csosn, cbenef: op.cbenef ?? null,
        reducaoBasePct: num(op.reducao_base_icms_pct), ibsCbsCst: op.ibs_cbs_cst ?? null, ibsCbsCClassTrib: op.ibs_cbs_cclasstrib ?? null,
        naturezaOperacao: op.natureza_operacao ?? null, infComplementar: op.inf_complementar_texto ?? null,
        emiteNfeAutorizada: (op as { emite_nfe_autorizada?: boolean }).emite_nfe_autorizada === true,
        pisCst: op.pis_cst ?? null, cofinsCst: op.cofins_cst ?? null,
        pisAliquota: num(op.pis_aliquota), cofinsAliquota: num(op.cofins_aliquota),
      },
    },
    avisos,
  }
}
