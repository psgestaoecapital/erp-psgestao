import { supabaseAdmin } from '@/lib/supabaseAdmin'
import { situacaoCertificado } from './certificadoValidade'
import { FocusNFeProvider } from './providers/focusnfe'
import { decryptApiKey } from './decrypt'
import { FiscalError } from './errors'
import type { ModeloInutilizacao, PedidoInutilizacao } from './inutilizacao'
import type {
  FiscalProvider,
  NFSeRequest,
  NFSeResponse,
  NFeRequest,
  NFeResponse,
  MDeListaRequest,
  MDeListaResponse,
  MDeManifestarRequest,
  MDeManifestarResponse,
  TestarConexaoResponse,
  FiscalAmbiente,
} from './types'

export interface FiscalService {
  readonly providerName: string
  readonly ambiente: FiscalAmbiente

  testarConexao(): Promise<TestarConexaoResponse>
  // FEAT-NFE-DIAGNOSTICO-FOCUS-v1
  diagnosticoEmpresas(): Promise<{
    status: number
    autenticou: boolean
    empresas: Array<{
      cnpj: string; nome: string;
      habilita_nfe: boolean; habilita_nfce: boolean;
      habilita_nfse: boolean; habilita_cte: boolean; habilita_mdfe: boolean;
    }>
  }>
  // Conferência Focus × local: objeto bruto da empresa no Focus (por CNPJ) ou null.
  obterEmpresaFocus(cnpj: string): Promise<Record<string, unknown> | null>
  emitirNFSe(req: NFSeRequest): Promise<NFSeResponse>
  consultarNFSe(ref: string): Promise<NFSeResponse>
  cancelarNFSe(ref: string, justificativa: string): Promise<NFSeResponse>
  emitirNFe(req: NFeRequest): Promise<NFeResponse>
  emitirNFCe(req: NFeRequest): Promise<NFeResponse>
  consultarNFe(chave: string): Promise<NFeResponse>
  baixarXmlNota(referenceOrChave: string): Promise<{ xml: string; chave?: string }>
  cancelarNFe(chave: string, justificativa: string): Promise<NFeResponse>
  cartaCorrecaoNFe(chave: string, correcao: string): Promise<{
    status: 'registrado' | 'rejeitado' | 'processando'
    protocolo?: string
    motivoRejeicao?: string
    providerRaw: unknown
  }>
  // RD-107 · dossiê SC-PR item 1 · inutilização de faixa (JSON bruto do emissor; interpretado em src/lib/fiscal/inutilizacao.ts)
  inutilizarNumeracao(modelo: ModeloInutilizacao, pedido: PedidoInutilizacao): Promise<Record<string, unknown>>
  consultarInutilizacoes(modelo: ModeloInutilizacao, filtro?: { numeroInicial?: number; numeroFinal?: number; dataRecebimentoInicial?: string; dataRecebimentoFinal?: string }): Promise<unknown>
  mdeListar(req: MDeListaRequest): Promise<MDeListaResponse>
  mdeManifestar(req: MDeManifestarRequest): Promise<MDeManifestarResponse>
  mdeBaixarXml(chave: string): Promise<string>
}

interface CreateFiscalServiceOpts {
  // FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1 · override SO desce pra homologacao
  // body NUNCA consegue subir pra producao a partir desta opcao
  ambienteOverride?: 'homologacao' | 'producao'
  // #5666 · tipo do documento: 'nfe' usa erp_fiscal_provider_config.ambiente_nfe (se preenchido);
  // NFS-e/NFC-e e qualquer chamada sem tipo seguem o `ambiente` da empresa (comportamento anterior).
  tipo?: 'nfe' | 'nfse' | 'nfce'
}

export async function createFiscalService(
  companyId: string,
  opts: CreateFiscalServiceOpts = {},
): Promise<FiscalService> {
  const { data, error } = await supabaseAdmin.rpc('fn_buscar_provider_config_ativa', {
    p_company_id: companyId,
    p_provider: 'focusnfe',
  })

  if (error) {
    throw new FiscalError('CONFIG_NAO_ENCONTRADA', error.message, { rpc_error: error })
  }

  const payload = (data ?? {}) as {
    encontrou?: boolean
    tem_certificado?: boolean
    certificado?: { validade_fim?: string }
  }

  if (!payload.encontrou) {
    throw new FiscalError(
      'CONFIG_NAO_ENCONTRADA',
      'Configuracao Focus NFe nao encontrada · cadastre em /dashboard/configuracoes/fiscal'
    )
  }
  if (!payload.tem_certificado) {
    throw new FiscalError(
      'CERTIFICADO_AUSENTE',
      'Certificado A1 nao encontrado · cadastre em /dashboard/configuracoes/fiscal'
    )
  }

  const { data: configRow, error: cfgErr } = await supabaseAdmin
    .from('erp_fiscal_provider_config')
    .select('api_key_encrypted, ambiente')
    .eq('company_id', companyId)
    .eq('provider', 'focusnfe')
    .eq('ativo', true)
    .maybeSingle()

  if (cfgErr || !configRow) {
    throw new FiscalError('API_KEY_INVALIDA', 'api_key Focus NFe nao encontrada')
  }

  // FEAT-NFE-PRODUTO-2-CARD-PEDIDO-v1
  // ambiente da config + override anti-engano: SO desce pra homologacao;
  // body NUNCA consegue subir pra producao
  let configAmbiente = (configRow.ambiente ?? 'homologacao') as FiscalAmbiente
  if (opts.tipo === 'nfe') {
    // coluna separada: erro (ex.: migration ainda nao aplicada) cai no ambiente da empresa
    const { data: amb } = await supabaseAdmin
      .from('erp_fiscal_provider_config')
      .select('ambiente_nfe')
      .eq('company_id', companyId)
      .eq('provider', 'focusnfe')
      .eq('ativo', true)
      .maybeSingle()
    const ambNfe = (amb as { ambiente_nfe?: string | null } | null)?.ambiente_nfe
    if (ambNfe === 'homologacao' || ambNfe === 'producao') configAmbiente = ambNfe
  }
  const ambiente: FiscalAmbiente =
    opts.ambienteOverride === 'homologacao' ? 'homologacao' : configAmbiente

  // FIX-FOCUS-TOKEN-VAULT (RD-52): o "Atualizar" (fn_fiscal_salvar_token) grava o token
  // no Vault (focus_token_vault_id), NAO em api_key_encrypted. A emissao lia so a coluna
  // legada (vazia) -> "api_key nao encontrada" mesmo com o token salvo. Agora: usa a
  // coluna legada se houver; senao obtem o token do Vault via fn_fiscal_obter_token.
  // #1944 · o COFRE manda: usa o token do Vault; a coluna legada (base64) só se o cofre estiver vazio.
  let apiKey: string
  // Token do ambiente EM USO (o efetivo: o da NF-e, ou homologação se o override desceu) — cada ambiente tem o seu segredo
  // no cofre (fn_fiscal_obter_token resolve por ambiente), então homologação nunca usa o token de produção.
  const { data: tok } = await supabaseAdmin.rpc('fn_fiscal_obter_token', {
    p_company_id: companyId,
    p_ambiente: ambiente,
  })
  const tokStr = typeof tok === 'string' ? tok.trim() : ''
  if (tokStr.length >= 8) {
    apiKey = tokStr
  } else if (configRow.api_key_encrypted) {
    apiKey = decryptApiKey(configRow.api_key_encrypted)
  } else {
    throw new FiscalError('API_KEY_INVALIDA', 'api_key Focus NFe nao encontrada')
  }

  const { data: company, error: companyErr } = await supabaseAdmin
    .from('companies')
    .select('cnpj')
    .eq('id', companyId)
    .maybeSingle()

  if (companyErr || !company?.cnpj) {
    throw new FiscalError('CONFIG_NAO_ENCONTRADA', 'CNPJ da empresa nao encontrado em companies.cnpj')
  }

  const cnpjEmpresa = String(company.cnpj).replace(/\D/g, '')

  const validadeFim = payload.certificado?.validade_fim
    ? new Date(payload.certificado.validade_fim)
    : null
  const diasParaExpirar = validadeFim
    ? Math.floor((validadeFim.getTime() - Date.now()) / 86_400_000)
    : undefined

  // #5661: certificado vencido bloqueia a emissão com mensagem clara (em vez de falhar no emissor).
  const sitCert = situacaoCertificado(payload.certificado?.validade_fim)
  if (sitCert.estado === 'vencido') {
    throw new FiscalError('CERTIFICADO_EXPIRADO', sitCert.mensagem ?? 'Certificado A1 vencido · envie um novo em /dashboard/configuracoes/fiscal')
  }

  const provider: FiscalProvider = new FocusNFeProvider({
    apiKey,
    ambiente,
    cnpjEmpresa,
    diasParaExpirarCert: diasParaExpirar,
  })

  return {
    providerName: provider.name,
    ambiente,
    testarConexao: () => provider.testarConexao(),
    diagnosticoEmpresas: () => provider.diagnosticoEmpresas(),
    obterEmpresaFocus: (cnpj) => (provider as FocusNFeProvider).obterEmpresa(cnpj),
    emitirNFSe: (req) => provider.emitirNFSe(req),
    consultarNFSe: (ref) => provider.consultarNFSe(ref),
    cancelarNFSe: (ref, j) => provider.cancelarNFSe(ref, j),
    emitirNFe: (req) => provider.emitirNFe(req),
    emitirNFCe: (req) => provider.emitirNFCe(req),
    consultarNFe: (c) => provider.consultarNFe(c),
    baixarXmlNota: (c) => provider.baixarXmlNota(c),
    cancelarNFe: (c, j) => provider.cancelarNFe(c, j),
    cartaCorrecaoNFe: (c, x) => provider.cartaCorrecaoNFe(c, x),
    inutilizarNumeracao: (m, p) => (provider as FocusNFeProvider).inutilizarNumeracao(m, p),
    consultarInutilizacoes: (m, f) => (provider as FocusNFeProvider).consultarInutilizacoes(m, f),
    mdeListar: (req) => provider.mdeListar(req),
    mdeManifestar: (req) => provider.mdeManifestar(req),
    mdeBaixarXml: (c) => provider.mdeBaixarXml(c),
  }
}
