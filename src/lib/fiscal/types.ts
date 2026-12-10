export type FiscalAmbiente = 'homologacao' | 'producao'

// Resolve a opção do Simples Nacional (1=Não optante · 2=MEI · 3=ME/EPP) SEM adivinhar:
// - opção cadastrada (1/2/3) → usa-a;
// - opção NULA → deriva do regime tributário da empresa (Simples → optante; regimes normais → não optante);
// - regime desconhecido/ausente → null: o chamador BLOQUEIA a emissão (adivinhar regime é pior que parar).
export function resolverOpcaoSimplesNacional(
  opcao: number | null | undefined,
  regimeTributario: string | null | undefined,
): number | null {
  if (opcao === 1 || opcao === 2 || opcao === 3) return opcao
  switch ((regimeTributario ?? '').toLowerCase().trim()) {
    case 'mei':
      return 2
    case 'simples':
    case 'simples_nacional':
    case 'simples_nacional_excesso':
      return 3
    case 'regime_normal':
    case 'lucro_presumido':
    case 'lucro_real':
      return 1
    default:
      return null
  }
}
export type RegimeTributario =
  | 'simples_nacional'
  | 'simples_nacional_excesso'
  | 'regime_normal'
  | 'mei'

export interface EnderecoFiscal {
  logradouro: string
  numero?: string
  complemento?: string
  bairro: string
  cidade: string
  uf: string
  cep: string
  codigoMunicipio?: string
}

export interface NFSeRequest {
  numero?: string
  serie: string
  dataEmissao?: string
  cnaeServico: string
  codigoServico: string
  descricaoServico: string
  valorServicos: number
  valorIss?: number
  aliquotaIss?: number
  retemIss?: boolean
  prestador: {
    cnpj: string
    razaoSocial: string
    inscricaoMunicipal?: string
    codigoMunicipio?: string
    // #9726 · false quando o município emissor (erp_gov_nfse_municipios.informa_im) NÃO deve receber a IM do
    // prestador na DPS (ex.: Guarujá do Sul 4206603 → E0120). Ausente/true = manda a IM (comportamento atual).
    informaInscricaoMunicipal?: boolean
  }
  tomador: {
    cnpj?: string
    cpf?: string
    razaoSocial: string
    email?: string
    endereco?: EnderecoFiscal
  }
  observacoes?: string
  // NFSe Nacional (municípios aderidos) — emissão via Focus no endpoint /v2/nfsen.
  // Quando padraoNacional=true, o provider Focus monta o layout nacional
  // (codigo_tributacao_nacional_iss, codigo_municipio_emissora, data_competencia, opção/regime SN).
  padraoNacional?: boolean
  codigoNbs?: string              // código NBS do serviço (obrigatório no layout nacional)
  opcaoSimplesNacional?: number   // 1=Não optante · 2=MEI · 3=ME/EPP (já RESOLVIDO — ver resolverOpcaoSimplesNacional)
  regimeTributario?: string | null // regime tributário da empresa (fonte para derivar a opção quando nula)
  regimeApuracaoSN?: number       // regime_tributario_simples_nacional (1/2/3)
  percentualTribSN?: number       // percentual_total_tributos_simples_nacional (totTrib p/ ME/EPP)
  // E0713 (Focus #243166, 25/09): NÃO optante (opSimpNac=1) PRECISA do grupo de tributos aproximados.
  // Percentuais da tabela IBPT (LC116 × UF do prestador) — pTotTribFed / pTotTribEst / pTotTribMun.
  tributosAproxPct?: { federal: number; estadual: number; municipal: number; fonte?: string }
  // #90 paridade OMIE · alíquota efetiva do Simples do MÊS (pAliq / percentual_aliquota_relativa_municipio).
  // Só no regime SN com regApTribSN=1; vem da config por competência (nunca chutada). Regime 2 usa a municipal.
  aliquotaISSSN?: number | null
  // #90 · retenção do ISS escolhida no modal: 1=Não retido · 2=Retido pelo tomador · 3=Retido pelo intermediário.
  // Default 1. Substitui o boolean retemIss quando informado (mantido p/ compat).
  tipoRetencaoISS?: number
  // #18 · E0370: grupo de OBRA (serviço de construção civil). Endereço da obra OU CNO/CIB — o layout
  // nacional exige um dos dois quando o código de tributação está na lista E0370 (fn_fiscal_exige_obra).
  obra?: {
    cno?: string                  // Cadastro Nacional de Obras (CNO/CEI)
    inscricaoImobiliaria?: string // CIB (Cadastro Imobiliário Brasileiro)
    logradouro?: string; numero?: string; complemento?: string; bairro?: string
    codigoMunicipio?: string; uf?: string; cep?: string
  }
  // #90 / Focus #242149 · campos da Reforma Tributária (IBS/CBS) do layout NFS-e Nacional. OPCIONAIS
  // e DESLIGADOS por padrão: só vão ao JSON quando a empresa preenche na Configuração Fiscal (nenhum
  // valor default no código). Confirmar obrigatoriedade/valores com a Focus antes de exigir.
  reforma?: {
    finalidadeEmissao?: number | null       // finNFSe (0 = NFS-e regular)
    consumidorFinal?: number | null          // indFinal (0 = não · 1 = sim)
    indicadorDestinatario?: number | null    // indDest (0 = tomador é o destinatário · 1 = outro)
    ibsCbsCst?: string | null                // ibs_cbs_situacao_tributaria (CST · String[3])
    ibsCbsClassifTrib?: string | null        // ibs_cbs_classificacao_tributaria (cClassTrib · String[6])
    codigoIndicadorOperacao?: string | null  // codigo_indicador_operacao (cIndOp · 6 díg., Anexo C — E0901)
  }
  // #286 · retenções federais e apuração própria de PIS/COFINS (calcularRetencoesFederais — a mesma conta da tela).
  retencoesFederais?: {
    valorCp: number                // valor_cp (vRetCP) — INSS retido
    valorIrrf: number              // valor_irrf (vRetIRRF)
    valorRetCsllAgrupado: number   // valor_csll (vRetCSLL) — PIS+COFINS+CSLL retidos
    tipoRetencaoPisCofins: number  // tipo_retencao_pis_cofins (tpRetPisCofins 0..9)
  }
  apuracaoPisCofins?: { cst: string; base: number; aliqPis: number; aliqCofins: number; valorPis: number; valorCofins: number }
}

export interface NFSeResponse {
  ok: boolean
  numero?: string
  codigoVerificacao?: string
  protocolo?: string
  xmlUrl?: string
  pdfUrl?: string
  status: 'autorizada' | 'cancelada' | 'rejeitada' | 'processando'
  motivoRejeicao?: string
  providerReference: string
  providerRaw?: unknown
  // #90/#64: corpo (JSON) efetivamente enviado ao provider — sem cert/token (que vão no header).
  // Persistido em erp_nfse_emitidas.payload_enviado para depurar rejeições sem emitir no escuro.
  payloadEnviado?: unknown
}

export interface NFeProdutoItem {
  codigo: string
  descricao: string
  ncm: string
  cfop: string
  // CEO 30/09: o produto não tem o CFOP de venda do escopo desta nota (dentro/fora do estado) — o validator trava
  cfopFaltando?: 'dentro' | 'fora'
  unidade: string
  quantidade: number
  valorUnitario: number
  valorTotal: number
  cest?: string
  origem?: string
  exTipi?: string // EX da TIPI (IBPT Lei 12.741) — entra na chave da tabela IBPT (NCM,EX,UF,versão)
  // cst carrega CST (regime normal) OU CSOSN (Simples). base/modBc/valor sao usados na devolucao
  // (espelho da entrada): CSOSN 900 + icms_base_calculo/icms_aliquota/icms_valor devolvem o credito.
  icms?: { cst?: string; aliquota?: number; base?: number; valor?: number; modBc?: string
    // CST 60 / CST 500 · ICMS cobrado anteriormente por ST. vBCSTRet/vICMSSubstituto/vICMSSTRet são
    // VALORES (já multiplicados pela quantidade no builder); pst é ALÍQUOTA (não multiplica). NT 2018.005.
    stRet?: { vBcstRet?: number; pst?: number; vIcmsSubstituto?: number; vIcmsStRet?: number }
    // #2876 · CSOSN 101: crédito de ICMS do Simples (pCredSN = aliquota, vCredICMSSN = valor do item).
    creditoSN?: { aliquota: number; valor: number }
    // #5684 · CST 20 (redução de base: pRedBC em %) e benefício fiscal (cBenef). Opcionais — ausentes = comportamento atual.
    reducaoBase?: number; cBenef?: string }
  // #5684 · IBS/CBS por item (reforma tributária). Opcional; ausente = a nota sai como antes.
  ibsCbs?: { cst: string; cClassTrib: string; baseCalculo: number
    cbsAliquota: number; cbsValor: number; ibsUfAliquota: number; ibsUfValor: number
    ibsMunAliquota: number; ibsMunValor: number; ibsValorTotal: number }
  // #5684 · bloco do veículo (veicProd). Opcional; só a venda de veículo preenche. Nomes Focus em providers/focusnfe.ts.
  veiculo?: { tipoOperacao?: string; chassi: string; descricaoCor?: string; potenciaMotor?: string; cm3?: string
    tipoCombustivel?: string; anoModelo?: number; anoFabricacao?: number; condicao?: string; lotacao?: number }
  ipi?: { cst?: string; aliquota?: number; valor?: number }
  pis?: { cst?: string; aliquota?: number; valor?: number }
  cofins?: { cst?: string; aliquota?: number; valor?: number }
  // Grupo comb (NT 2016/002) · combustível/lubrificante (NCM 2710...). cProdANP e descANP vêm do
  // cadastro do produto (tabela SIMP da ANP); ufCons é a UF do destinatário na emissão ("EX" p/ exterior).
  // Disparado no builder quando o NCM começa com 2710.
  comb?: { cProdANP?: number; descANP?: string; ufCons?: string }
  // RD-107 · NT 2026.008 (PL_010i v1.02) · vUnComLiq: valor unitário SEM tributos, já informado pela
  // origem (texto decimal, até 10 casas). Opcional; ausente = a nota sai sem vUnComLiq/vProdLiq, como hoje.
  // Nunca preencher com zero de enfeite. Montado por src/lib/fiscal/rtcValorLiquido.ts.
  valorLiquidoUnitario?: string | null
  // RD-107 · NT 2026.005 (I17d cAtivSN): código de atividade do Simples do item ('01','02','03','04','90'), do
  // cadastro do produto. Só presente quando o emitente é do Simples e o produto tem o código. Ausente = não vai.
  codigoAtividadeSimples?: string | null
}

export interface NFeRequest {
  serie: string
  naturezaOperacao: string
  finalidade: 'normal' | 'complementar' | 'ajuste' | 'devolucao'
  // #9787 · tpNF: 1 = saída (padrão: venda) · 0 = entrada (nota própria de entrada da revenda — compra PF/PJ, troca).
  // Ausente = 1 (comportamento atual). Mapeado para `tipo_documento` no payload Focus.
  tipoOperacao?: 0 | 1
  // RD-107 · NT 2026.005 (C21a tpRegimeIBSCBS, 1..4): declarado pela empresa; ausente = a tag não vai.
  // Montado por src/lib/fiscal/rtcTpRegimeIbsCbs.ts.
  regimeApuracaoIbsCbs?: 1 | 2 | 3 | 4
  // RD-107 · NT 2025.002 v1.60 grupo VD (VD01/VD03): chaves das NF-e de antecipação de pagamento abatidas por esta nota.
  // O provedor só aceita hoje na raiz (grupo do cabeçalho, aceito até BC01-10 em 26/04/2027). Ausente = não vai.
  chavesAntecipacao?: string[]
  emitente: {
    cnpj: string
    razaoSocial: string
    inscricaoEstadual: string
    // Emitente do Simples Nacional (companies.regime_tributario contém 'simples' — mesmo teste do builder).
    // O validador usa para barrar item em CST de regime normal (Simples usa CSOSN · OS-0179).
    simplesNacional?: boolean
  }
  destinatario: {
    cnpj?: string
    cpf?: string
    razaoSocial: string
    // Inscricao Estadual do destinatario. Obrigatoria quando ele e contribuinte de ICMS
    // (ex.: devolucao de compra a um fornecedor/distribuidor) — sem ela a SEFAZ rejeita
    // "IE do destinatario nao informada". Ausente/vazia => tratado como nao contribuinte.
    inscricaoEstadual?: string
    // indIEDest declarado no cadastro: 1=contribuinte (manda a IE) · 2=isento de inscricao
    // (declarado, SEM numero de IE) · 9=nao contribuinte. "isento" != "sem IE": um e escolha,
    // o outro e ausencia de dado. Quando ausente, o provider deriva de ter IE (1) ou nao (9).
    indicadorIE?: 1 | 2 | 9
    email?: string
    endereco?: EnderecoFiscal
  }
  itens: NFeProdutoItem[]
  pagamento?: {
    formaPagamento: string
    valor: number
  }
  // indFinal (indicador de operação com consumidor final). Escolhido na venda; default derivado do
  // indIEDest no builder. Usado no gate da Lei 12.741 (só a consumidor final) e no XML (consumidor_final).
  consumidorFinal?: boolean
  observacoes?: string
  // #5684 · totais IBS/CBS da nota (opcional; só quando algum item traz ibsCbs)
  ibsCbsTotais?: { baseCalculo: number; cbsValor: number; ibsUfValor: number; ibsMunValor: number; ibsValor: number }
  // fiscal-devolucao-compra-v1: chave 44 digitos da NF-e original
  // (usado em finalidade='devolucao'/'ajuste' · grupo NFref/refNFe)
  chaveReferenciada?: string
  // RD-107 · NT 2025.002 v1.60 B25d (cIndOp) + F01 (retirada). Escolha MANUAL na emissão (só 010104/010105, só NF-e 55,
  // local de retirada obrigatório). Ausente = nota como antes. Ver src/lib/fiscal/rtcIndOp.ts.
  operacaoFornecimento?: import('./rtcIndOp').OperacaoFornecimento
  // Totais que compõem o valor da nota ALÉM dos produtos. Lei Kandir: o FRETE entra na base do ICMS,
  // então a devolução precisa declará-los para o total (vNF) bater com a base do ICMS. Ex.: produtos
  // 370 + frete 55 = total 425 = base ICMS. total = produtos + frete + seguro + outras − desconto.
  totais?: {
    frete?: number
    seguro?: number
    outrasDespesas?: number
    desconto?: number
    modalidadeFrete?: number   // 0 CIF · 1 FOB · 2 por conta de terceiros · 3/4 próprio · 9 sem frete
  }
  // #5722 · grupo de transporte (opcional). modalidadeFrete fica em totais (modFrete). Aqui o transportador,
  // o veículo e os volumes — só vão à NF-e quando informados (sem preencher = comportamento atual).
  transporte?: {
    transportador?: { nome?: string; cnpj?: string; cpf?: string; inscricaoEstadual?: string; endereco?: string; municipio?: string; uf?: string }
    veiculo?: { placa?: string; uf?: string; rntc?: string }
    volumes?: Array<{ quantidade?: number; especie?: string; pesoLiquido?: number; pesoBruto?: number; marca?: string; numero?: string }>
  }
}

export interface NFeResponse {
  ok: boolean
  numero?: string
  chave?: string
  protocolo?: string
  xmlUrl?: string
  danfeUrl?: string
  status: 'autorizada' | 'cancelada' | 'rejeitada' | 'processando' | 'denegada'
  motivoRejeicao?: string
  providerReference: string
  providerRaw?: unknown
  // Espelho do #90/#64 (que já persiste o payload da NFS-e): corpo (JSON) efetivamente enviado ao
  // provider na emissão — sem cert/token (que vão no header). Persistido em
  // erp_nfe_emitidas.payload_enviado para depurar rejeições (ex.: SEFAZ 938 do ST retido) sem
  // reconstruir o payload no escuro. Preenchido só nas emissões (NF-e/NFC-e), não nas consultas.
  payloadEnviado?: unknown
}

export interface MDeListaRequest {
  cnpj: string
  ultimoNsu?: string
}

export interface MDeNotaRecebida {
  chave: string
  cnpjEmitente: string
  razaoEmitente: string
  valorTotal: number
  dataEmissao: string
  situacao: string
  nsu: string
  xmlDisponivel: boolean
}

export interface MDeListaResponse {
  ok: boolean
  notas: MDeNotaRecebida[]
  ultimoNsu?: string
  temMais: boolean
  providerRaw?: unknown
}

export type MDeAcao = 'ciencia' | 'confirmacao' | 'desconhecimento' | 'nao_realizada'

export interface MDeManifestarRequest {
  chave: string
  acao: MDeAcao
  justificativa?: string
}

export interface MDeManifestarResponse {
  ok: boolean
  protocolo?: string
  motivoRejeicao?: string
  providerRaw?: unknown
}

export interface TestarConexaoResponse {
  ok: boolean
  ambiente: FiscalAmbiente
  apiAlcancavel: boolean
  certificadoOk: boolean
  diasParaExpirarCert?: number
  mensagem: string
  detalhes?: Record<string, unknown>
}

export interface FiscalProvider {
  readonly name: string

  testarConexao(): Promise<TestarConexaoResponse>

  emitirNFSe(req: NFSeRequest): Promise<NFSeResponse>
  consultarNFSe(referenceOrNumero: string): Promise<NFSeResponse>
  cancelarNFSe(referenceOrNumero: string, justificativa: string): Promise<NFSeResponse>

  emitirNFe(req: NFeRequest): Promise<NFeResponse>
  emitirNFCe(req: NFeRequest): Promise<NFeResponse>
  consultarNFe(referenceOrChave: string): Promise<NFeResponse>
  baixarXmlNota(referenceOrChave: string): Promise<{ xml: string; chave?: string }>
  cancelarNFe(chave: string, justificativa: string): Promise<NFeResponse>
  cartaCorrecaoNFe(chave: string, correcao: string): Promise<{
    status: 'registrado' | 'rejeitado' | 'processando'
    protocolo?: string
    motivoRejeicao?: string
    providerRaw: unknown
  }>

  mdeListar(req: MDeListaRequest): Promise<MDeListaResponse>
  mdeManifestar(req: MDeManifestarRequest): Promise<MDeManifestarResponse>
  mdeBaixarXml(chave: string): Promise<string>

  // FEAT-NFE-DIAGNOSTICO-FOCUS-v1 · zero emissao · sanitiza
  diagnosticoEmpresas(): Promise<{
    status: number
    autenticou: boolean
    empresas: Array<{
      cnpj: string; nome: string;
      habilita_nfe: boolean; habilita_nfce: boolean;
      habilita_nfse: boolean; habilita_cte: boolean; habilita_mdfe: boolean;
    }>
  }>
}
