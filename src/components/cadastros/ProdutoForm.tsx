'use client'

import { useEffect, useState } from 'react'
import { authFetch } from '@/lib/authFetch'
import { X, Save, Loader2, Copy } from 'lucide-react'
import MarkupProdutoCampo from '@/components/precificacao/MarkupProdutoCampo'
import { AjudaCampo } from '@/components/ajuda/AjudaCampo'
import { CODIGOS_ATIVIDADE_SIMPLES } from '@/lib/fiscal/rtcAtividadeSimples'

// RD-107 · NT 2026.005 (cAtivSN): as opções vêm do domínio do XSD oficial (PL_010i v1.02).
const OPCOES_ATIVIDADE_SIMPLES: Array<[string, string]> = Object.entries(CODIGOS_ATIVIDADE_SIMPLES).map(
  ([c, t]) => [c, `${c} · ${t}`],
)
import { supabase } from '@/lib/supabase'
import { sugerirProximoCodigo, validarProdutoNovo } from '@/lib/produtos/proximoCodigo'

export interface Produto {
  id: string
  codigo: string
  nome: string
  descricao?: string | null
  unidade?: string | null
  preco_venda?: number | null
  preco_custo?: number | null
  ncm?: string | null
  cest?: string | null
  cfop_venda?: string | null
  cfop_venda_interestadual?: string | null
  origem?: string | null
  cst_icms?: string | null
  iat?: string | null
  ippt?: string | null
  aliquota_icms?: number | null
  aliquota_ipi?: number | null
  cst_pis?: string | null
  aliquota_pis?: number | null
  cst_cofins?: string | null
  aliquota_cofins?: number | null
  // CST 60/500 · ST retido (NT 2018.005), por unidade
  vbcst_ret?: number | null
  pst?: number | null
  vicms_substituto?: number | null
  vicms_st_ret?: number | null
  // Grupo comb (NT 2016/002) · combustível/lubrificante (NCM 2710...). Da tabela SIMP da ANP.
  combustivel_codigo_anp?: number | null
  combustivel_descricao_anp?: string | null
  // RD-107 · NT 2026.005 (cAtivSN): código de atividade do Simples Nacional do item ('01','02','03','04','90').
  codigo_atividade_simples?: string | null
  ativo?: boolean | null
  // Local de armazenagem (sai na etiqueta A4) e código de barras (EAN) do produto
  localizacao?: string | null
  codigo_barras?: string | null
  // Estoque e reposição (#3255): mínimo/máximo, compra e controle de lote/validade
  estoque_minimo?: number | null
  estoque_maximo?: number | null
  prazo_entrega_dias?: number | null
  fornecedor_padrao_nome?: string | null
  unidade_compra?: string | null
  fator_conversao?: number | null
  // Tipo de uso (tela 143 · releitura 21/11): é vendido / é comprado / é produzido internamente.
  uso_venda?: boolean | null
  uso_compra?: boolean | null
  uso_producao?: boolean | null
  controla_lote?: boolean | null
  controla_validade?: boolean | null
  // Classificação do produto para o BOM da Hub (material/equipamento/ferramenta/epi). Filtra as abas do
  // "Adicionar item ao BOM" (P0 FC Pisos · CEO 01/12). Coluna aditiva com default 'material'.
  classificacao_bom?: string | null
  // marca da edição fiscal em massa (ex.: "regra provisória 30/09 — confirmar com o contador")
  fiscal_observacao?: string | null
}

interface Props {
  companyId: string
  produto: Produto | null
  // Clonar (duplicar): abre em modo NOVO pré-preenchido com os dados deste produto (sem id/código). Só vale quando
  // `produto` é null; o save segue o caminho de insert (POST), nunca de update (PATCH).
  clonarDe?: Produto | null
  onClose: () => void
  // novoId: id do produto salvo — usado pelo "Salvar no catálogo" do orçamento p/ ligar a linha ao cadastro.
  onSalvo: (cadastrarOutro?: boolean, novoId?: string) => void
  // Botão "Clonar" na ficha (modo edição): devolve o produto aberto pra a página reabrir em modo clone.
  onClonar?: (produto: Produto) => void
}

type Aba = 'basico' | 'fiscal' | 'precos'

// '' → NULL (não informado); 0 é valor válido
const numOuNulo = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')) || 0)

// Sufixo "(cópia)" no nome clonado, pra lembrar de editar antes de salvar.
const comCopia = (s: string | null | undefined) => `${(s ?? '').trim()} (cópia)`.trim()

export default function ProdutoForm({ companyId, produto, clonarDe = null, onClose, onSalvo, onClonar }: Props) {
  const [aba, setAba] = useState<Aba>('basico')
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)

  // Clone = abre como NOVO (produto null) porém pré-preenchido a partir de `clonarDe`. `base` é a fonte dos valores
  // iniciais; `produto` continua sendo a única fonte do "é edição?" (id, PATCH, defesa anti-apagar campo fiscal).
  const ehClone = !produto && !!clonarDe
  const base = produto ?? clonarDe ?? null

  // Código NÃO é copiado no clone (produto não tem gerador automático): abre vazio e o usuário informa um novo.
  const [codigo, setCodigo] = useState(produto?.codigo ?? '')
  const [nome, setNome] = useState(ehClone ? comCopia(base?.nome) : (produto?.nome ?? ''))
  const [descricao, setDescricao] = useState(base?.descricao ?? '')
  const [unidade, setUnidade] = useState(base?.unidade ?? 'UN')
  const [localizacao, setLocalizacao] = useState(base?.localizacao ?? '')
  const [codigoBarras, setCodigoBarras] = useState(base?.codigo_barras ?? '')
  const [estMin, setEstMin] = useState(base?.estoque_minimo != null ? String(base.estoque_minimo) : '')
  const [estMax, setEstMax] = useState(base?.estoque_maximo != null ? String(base.estoque_maximo) : '')
  const [prazoEntrega, setPrazoEntrega] = useState(base?.prazo_entrega_dias != null ? String(base.prazo_entrega_dias) : '')
  const [fornecedorPadrao, setFornecedorPadrao] = useState(base?.fornecedor_padrao_nome ?? '')
  const [unidadeCompra, setUnidadeCompra] = useState(base?.unidade_compra ?? '')
  const [fatorConv, setFatorConv] = useState(base?.fator_conversao != null ? String(base.fator_conversao) : '')
  const [controlaLote, setControlaLote] = useState(!!base?.controla_lote)
  const [controlaValidade, setControlaValidade] = useState(!!base?.controla_validade)
  const [classificacaoBom, setClassificacaoBom] = useState(base?.classificacao_bom ?? 'material')
  // Tipo de uso · default: todo produto é vendido e comprado (não some de nenhuma tela), não é produzido.
  const [usoVenda, setUsoVenda] = useState(base?.uso_venda ?? true)
  const [usoCompra, setUsoCompra] = useState(base?.uso_compra ?? true)
  const [usoProducao, setUsoProducao] = useState(base?.uso_producao ?? false)
  const ehNovo = !produto

  // Produto novo (#3255): sugere o próximo código a partir dos últimos cadastrados da empresa (o usuário pode trocar).
  useEffect(() => {
    if (produto || !companyId) return
    let vivo = true
    supabase.from('erp_produtos').select('codigo').eq('company_id', companyId)
      .order('created_at', { ascending: false }).limit(200)
      .then(({ data }) => {
        if (!vivo || !data) return
        const sugestao = sugerirProximoCodigo((data as { codigo: string }[]).map((r) => r.codigo))
        if (sugestao) setCodigo((atual) => atual || sugestao)
      })
    return () => { vivo = false }
  }, [produto, companyId])
  const [precoVenda, setPrecoVenda] = useState(String(base?.preco_venda ?? '0'))
  const [precoCusto, setPrecoCusto] = useState(String(base?.preco_custo ?? '0'))
  const [ncm, setNcm] = useState(base?.ncm ?? '')
  const [cest, setCest] = useState(base?.cest ?? '')
  // CEO 30/09: sem CFOP suposto (antes abria com 5102). Vazio = a nota não sai; preencha aqui ou na edição em massa.
  const [cfopVenda, setCfopVenda] = useState(base?.cfop_venda ?? '')
  const [cfopVendaFora, setCfopVendaFora] = useState(base?.cfop_venda_interestadual ?? '')
  const [origem, setOrigem] = useState(base?.origem ?? '0')
  // CEO 29/09: nada de tributação suposta. Campo vazio fica vazio (NULL) — antes a ficha abria com CST 00 / PIS e
  // COFINS 01 / alíquotas 18-1,65-7,6 e GRAVAVA isso em qualquer produto sem cadastro fiscal só por salvar a ficha.
  // Produto sem CSOSN/CST não emite NF-e (nfe-validator) — preencha aqui ou em "Edição fiscal em massa".
  const [cstIcms, setCstIcms] = useState(base?.cst_icms ?? '')
  // PAF-NFC-e SC · F2 (Req VII/IX): IAT (arredondamento/truncamento) e IPPT (produção própria/terceiros).
  // `A` só é SUGERIDO no produto NOVO (não clone, não edição). Em edição/clone, produto com iat NULL fica em
  // branco — nunca gravamos 'A' em silêncio só porque a ficha foi aberta e salva (fn_produto_paf_incompleto cobra).
  const [iat, setIat] = useState(base?.iat ?? (!produto && !clonarDe ? 'A' : ''))
  const [ippt, setIppt] = useState(base?.ippt ?? '')
  const [aliquotaIcms, setAliquotaIcms] = useState(base?.aliquota_icms != null ? String(base.aliquota_icms) : '')
  const [aliquotaIpi, setAliquotaIpi] = useState(String(base?.aliquota_ipi ?? '0'))
  const [cstPis, setCstPis] = useState(base?.cst_pis ?? '')
  const [aliquotaPis, setAliquotaPis] = useState(base?.aliquota_pis != null ? String(base.aliquota_pis) : '')
  const [cstCofins, setCstCofins] = useState(base?.cst_cofins ?? '')
  const [aliquotaCofins, setAliquotaCofins] = useState(base?.aliquota_cofins != null ? String(base.aliquota_cofins) : '')
  // CST 60/500 · ST retido (por unidade). '' = não informado (mantém NULL no banco).
  const [vbcstRet, setVbcstRet] = useState(base?.vbcst_ret != null ? String(base.vbcst_ret) : '')
  const [pst, setPst] = useState(base?.pst != null ? String(base.pst) : '')
  const [vicmsSubstituto, setVicmsSubstituto] = useState(base?.vicms_substituto != null ? String(base.vicms_substituto) : '')
  const [vicmsStRet, setVicmsStRet] = useState(base?.vicms_st_ret != null ? String(base.vicms_st_ret) : '')
  // Grupo comb (NCM 2710) · ANP. '' = não informado (mantém NULL no banco).
  const [combAnpCodigo, setCombAnpCodigo] = useState(base?.combustivel_codigo_anp != null ? String(base.combustivel_codigo_anp) : '')
  const [combAnpDescricao, setCombAnpDescricao] = useState(base?.combustivel_descricao_anp ?? '')
  // RD-107 · NT 2026.005 · cAtivSN. '' = não informado (NULL). O ERP não deduz o código: a empresa escolhe.
  const [atividadeSimples, setAtividadeSimples] = useState(base?.codigo_atividade_simples ?? '')
  // Saldo inicial (só produto novo): vira UMA movimentação de estoque com o custo unitário informado.
  const [saldoInicial, setSaldoInicial] = useState('')
  const ncmEhCombustivel = ncm.replace(/\D/g, '').startsWith('2710')

  async function salvar(cadastrarOutro = false) {
    setSalvando(true)
    setErro(null)
    try {
      const ncmLimpo = ncm.replace(/\D/g, '')
      if (!nome.trim()) throw new Error('Nome obrigatorio')
      if (!codigo.trim()) throw new Error('Codigo obrigatorio')
      if (estMin.trim() && estMax.trim() && numOuNulo(estMax)! < numOuNulo(estMin)!) {
        throw new Error('O estoque máximo não pode ser menor que o mínimo.')
      }
      const saldoIni = ehNovo && saldoInicial.trim() !== '' ? parseFloat(saldoInicial.replace(',', '.')) : null
      if (saldoIni !== null && (!Number.isFinite(saldoIni) || saldoIni < 0)) {
        throw new Error('O saldo inicial precisa ser um número maior ou igual a zero.')
      }
      if (ehNovo) {
        const aviso = validarProdutoNovo({ codigo, nome, ncm, precoVenda })
        if (aviso) throw new Error(aviso)
      }

      const payload = {
        company_id: companyId,
        codigo: codigo.trim(),
        nome: nome.trim(),
        descricao: descricao || null,
        unidade: unidade || 'UN',
        localizacao: localizacao.trim() || null,
        codigo_barras: codigoBarras.trim() || null,
        estoque_minimo: numOuNulo(estMin),
        estoque_maximo: numOuNulo(estMax),
        prazo_entrega_dias: prazoEntrega.trim() === '' ? null : parseInt(prazoEntrega.replace(/\D/g, ''), 10) || 0,
        fornecedor_padrao_nome: fornecedorPadrao.trim() || null,
        unidade_compra: unidadeCompra.trim() || null,
        fator_conversao: numOuNulo(fatorConv),
        controla_lote: controlaLote,
        controla_validade: controlaValidade,
        uso_venda: usoVenda,
        uso_compra: usoCompra,
        uso_producao: usoProducao,
        preco_venda: parseFloat(precoVenda.replace(',', '.')) || 0,
        preco_custo: parseFloat(precoCusto.replace(',', '.')) || 0,
        ncm: ncmLimpo || null,
        cest: cest || null,
        cfop_venda: cfopVenda.trim() || null,
        cfop_venda_interestadual: cfopVendaFora.trim() || null,
        origem,
        cst_icms: cstIcms.trim() || null,
        iat: iat || null,
        ippt: ippt || null,
        aliquota_icms: numOuNulo(aliquotaIcms),
        aliquota_ipi: parseFloat(aliquotaIpi) || 0,
        cst_pis: cstPis.trim() || null,
        aliquota_pis: numOuNulo(aliquotaPis),
        cst_cofins: cstCofins.trim() || null,
        aliquota_cofins: numOuNulo(aliquotaCofins),
        // ST retido (CST 60/500) · '' → NULL; 0 é valor válido, por isso não uso `|| null`.
        vbcst_ret: vbcstRet.trim() === '' ? null : parseFloat(vbcstRet.replace(',', '.')),
        pst: pst.trim() === '' ? null : parseFloat(pst.replace(',', '.')),
        vicms_substituto: vicmsSubstituto.trim() === '' ? null : parseFloat(vicmsSubstituto.replace(',', '.')),
        vicms_st_ret: vicmsStRet.trim() === '' ? null : parseFloat(vicmsStRet.replace(',', '.')),
        // Grupo comb (NCM 2710) · código ANP é inteiro; '' → NULL.
        combustivel_codigo_anp: combAnpCodigo.trim() === '' ? null : parseInt(combAnpCodigo.replace(/\D/g, ''), 10),
        combustivel_descricao_anp: combAnpDescricao.trim() === '' ? null : combAnpDescricao.trim(),
        ativo: true,
        // cAtivSN (coluna aditiva): vazio só vai quando o registro já traz a coluna — assim o salvar não quebra
        // se o código chegar antes da migration.
        ...(atividadeSimples
          ? { codigo_atividade_simples: atividadeSimples }
          : base && 'codigo_atividade_simples' in base ? { codigo_atividade_simples: null } : {}),
      }
      // Defesa: na edição, campo que NÃO veio carregado no produto e continua vazio não vai no PATCH — senão o salvar
      // apagaria no banco um valor que a ficha nem chegou a ver (CST, alíquotas, ST retido…).
      const enviado: Record<string, unknown> = { ...payload }
      // classificacao_bom (BOM da Hub · #7208) é coluna aditiva que pode ainda não existir em produção.
      // Só mando quando o registro carregado já a traz (`base?.classificacao_bom` definido) — sinal de que a
      // coluna existe neste inquilino. Assim a ordem de publicação (#7208 antes desta) deixa de ser crítica:
      // sem a coluna, o salvar não manda o campo e o PostgREST não quebra. Quando a #7208 estiver em produção,
      // os registros voltam com a coluna e o campo passa a persistir.
      if (base?.classificacao_bom !== undefined) {
        enviado.classificacao_bom = classificacaoBom || 'material'
      }
      if (produto) {
        for (const k of Object.keys(enviado)) {
          if (!(k in produto) && (enviado[k] === null || enviado[k] === '' || enviado[k] === false)) delete enviado[k]
        }
      }
      const body = produto ? { ...enviado, id: produto.id } : enviado

      const r = await authFetch('/api/cadastros/produtos', {
        method: produto ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      })
      const json = await r.json()
      if (!r.ok || !json.ok) throw new Error(json.mensagem ?? 'Erro ao salvar')
      if (saldoIni !== null && saldoIni > 0 && json.id) {
        const { data: rAj, error: eAj } = await supabase.rpc('fn_estoque_ajuste_migracao', {
          p_produto_id: json.id, p_saldo_alvo: saldoIni,
          p_custo: parseFloat(precoCusto.replace(',', '.')) || 0, p_motivo: 'Saldo inicial no cadastro do produto',
        })
        const aj = rAj as { ok?: boolean; erro?: string } | null
        if (eAj || !aj?.ok) {
          throw new Error(`O produto foi cadastrado, mas o saldo inicial não foi lançado (${eAj?.message ?? aj?.erro ?? 'erro'}). Feche e lance o saldo pela tela de Estoque.`)
        }
      }
      onSalvo(cadastrarOutro, json.id as string | undefined)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
        <div className="px-5 py-4 border-b border-[#3D2314]/10 flex items-center justify-between sticky top-0 bg-white z-10">
          <h2 className="text-[15px] font-medium text-[#3D2314]">
            {produto ? 'Editar Produto' : ehClone ? 'Clonar Produto' : 'Novo Produto'}
          </h2>
          <div className="flex items-center gap-3">
            {produto && onClonar && (
              <button
                type="button"
                onClick={() => onClonar(produto)}
                data-testid="produto-clonar-ficha"
                className="text-[#C8941A] hover:text-[#A87810] flex items-center gap-1.5 text-[12.5px] font-medium"
                title="Criar um novo produto a partir deste"
              >
                <Copy size={15} /> Clonar
              </button>
            )}
            <button onClick={onClose} className="text-[#3D2314]/60 hover:text-[#3D2314]">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex border-b border-[#3D2314]/10 px-5 sticky top-[57px] bg-white z-10">
          {(['basico', 'fiscal', 'precos'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setAba(t)}
              className={`px-4 py-2.5 text-[12.5px] font-medium border-b-2 transition-colors ${
                aba === t
                  ? 'border-[#C8941A] text-[#3D2314]'
                  : 'border-transparent text-[#3D2314]/55 hover:text-[#3D2314]'
              }`}
            >
              {t === 'basico' ? 'Basico' : t === 'fiscal' ? 'Fiscal (NCM/CFOP/CST)' : 'Precos'}
            </button>
          ))}
        </div>

        <div className="p-5 space-y-4">
          {ehClone && (
            <div data-testid="produto-clone-aviso" className="flex items-start gap-2 p-3 rounded-lg bg-[#FBF4E4] border border-[#C8941A]/40 text-[12px] text-[#3D2314]">
              <Copy size={14} className="mt-0.5 flex-shrink-0 text-[#C8941A]" />
              <span>
                Clonando a partir de <b>{clonarDe?.codigo}</b> — <b>{clonarDe?.nome}</b>. Revise os dados e salve (os
                campos fiscais foram copiados). <b>Informe um novo código</b> — ele não é copiado.
              </span>
            </div>
          )}
          {aba === 'basico' && (
            <>
              <Campo label="Codigo * (interno)" value={codigo} onChange={setCodigo} placeholder="ex: PROD-001" ajuda="cadastros.produtos.codigo" />
              <Campo label="Nome *" value={nome} onChange={setNome} placeholder="Tinta acrilica branca 18L" ajuda="cadastros.produtos.nome" />
              <Campo
                label="Descricao"
                value={descricao}
                onChange={setDescricao}
                placeholder="Detalhes adicionais (entra na NFe)"
                multiline
                ajuda="cadastros.produtos.descricao"
              />
              <Campo label="Unidade *" value={unidade} onChange={setUnidade} placeholder="UN · KG · M · L · CX" ajuda="cadastros.produtos.unidade" />
              <div>
                <div className="text-[12px] font-semibold text-[#3D2314] mb-1 flex items-center gap-1">
                  Tipo de uso <AjudaCampo chave="cadastros.produtos.tipo_uso" />
                </div>
                <div className="flex flex-wrap gap-4 text-[12px] text-[#3D2314]">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={usoVenda} onChange={(e) => setUsoVenda(e.target.checked)} data-testid="produto-uso-venda" /> É vendido <AjudaCampo chave="cadastros.produtos.uso_venda" /></label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={usoCompra} onChange={(e) => setUsoCompra(e.target.checked)} data-testid="produto-uso-compra" /> É comprado <AjudaCampo chave="cadastros.produtos.uso_compra" /></label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={usoProducao} onChange={(e) => setUsoProducao(e.target.checked)} data-testid="produto-uso-producao" /> É produzido internamente <AjudaCampo chave="cadastros.produtos.uso_producao" /></label>
                </div>
              </div>
              <div data-testid="produto-classificacao-bom">
                <Select
                  label="Classificação para o BOM"
                  value={classificacaoBom}
                  onChange={setClassificacaoBom}
                  options={[
                    ['material', 'Material'],
                    ['equipamento', 'Equipamento'],
                    ['ferramenta', 'Ferramenta'],
                    ['epi', 'EPI'],
                  ]}
                  ajuda="cadastros.produtos.classificacao_bom"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Campo label="Local de armazenagem" value={localizacao} onChange={setLocalizacao} placeholder="ex: Galpão B · Prat. 3" testId="produto-localizacao" ajuda="cadastros.produtos.localizacao" />
                <Campo label="Codigo de barras (EAN)" value={codigoBarras} onChange={setCodigoBarras} placeholder="vazio = etiqueta usa o codigo interno" mono ajuda="cadastros.produtos.codigo_barras" />
              </div>
              {ehNovo && (
                <div>
                  <Campo label="Saldo inicial em estoque" value={saldoInicial} onChange={setSaldoInicial} placeholder="quantidade que você já tem (custo = Preco de custo)" testId="produto-saldo-inicial" />
                  <AjudaCampo chave="cadastros.produtos.saldo_inicial" />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Campo label="Estoque mínimo" value={estMin} onChange={setEstMin} placeholder="avisa quando chegar aqui" testId="produto-estoque-minimo" />
                  <AjudaCampo chave="cadastros.produtos.estoque_minimo" />
                </div>
                <div>
                  <Campo label="Estoque máximo" value={estMax} onChange={setEstMax} placeholder="teto para comprar" testId="produto-estoque-maximo" />
                  <AjudaCampo chave="cadastros.produtos.estoque_maximo" />
                </div>
                <div>
                  <Campo label="Fornecedor padrão" value={fornecedorPadrao} onChange={setFornecedorPadrao} placeholder="quem costuma vender este item" testId="produto-fornecedor-padrao" />
                  <AjudaCampo chave="cadastros.produtos.fornecedor_padrao" />
                </div>
                <div>
                  <Campo label="Unidade de compra" value={unidadeCompra} onChange={setUnidadeCompra} placeholder="ex: CX · FD" testId="produto-unidade-compra" />
                  <AjudaCampo chave="cadastros.produtos.unidade_compra" />
                </div>
                <div>
                  <Campo label="Fator de conversão" value={fatorConv} onChange={setFatorConv} placeholder="ex: 12 (1 CX = 12 UN)" testId="produto-fator-conversao" />
                  <AjudaCampo chave="cadastros.produtos.fator_conversao" />
                </div>
                <div>
                  <Campo label="Prazo de entrega (dias)" value={prazoEntrega} onChange={setPrazoEntrega} placeholder="ex: 7" testId="produto-prazo-entrega" />
                  <AjudaCampo chave="cadastros.produtos.prazo_entrega" />
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-[12px] text-[#3D2314]">
                <label className="flex items-center gap-2"><input type="checkbox" checked={controlaLote} onChange={(e) => setControlaLote(e.target.checked)} data-testid="produto-controla-lote" /> Controla lote <AjudaCampo chave="cadastros.produtos.controla_lote" /></label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={controlaValidade} onChange={(e) => setControlaValidade(e.target.checked)} data-testid="produto-controla-validade" /> Controla validade <AjudaCampo chave="cadastros.produtos.controla_validade" /></label>
              </div>
            </>
          )}

          {aba === 'fiscal' && (
            <>
              {produto?.fiscal_observacao && (
                <div data-testid="produto-fiscal-observacao" className="rounded-lg border border-[#C8941A]/40 bg-[#FBF4E4] px-3 py-2 text-[12px] text-[#633806]">
                  ⚠ {produto.fiscal_observacao}
                </div>
              )}
              <Campo label="NCM * (8 digitos)" value={ncm} onChange={setNcm} placeholder="ex: 32091010" maxLength={8} mono ajuda="cadastros.produtos.ncm" />
              <Campo label="CEST" value={cest} onChange={setCest} placeholder="opcional (substituicao tributaria)" ajuda="cadastros.produtos.cest" />
              {/* PAF-NFC-e SC · F2 (Req VII/IX): IAT e IPPT — obrigatórios para vender no cupom fiscal. */}
              <div className="grid grid-cols-2 gap-3">
                <Select label={!produto && !clonarDe ? 'IAT (fecho do imposto) · sugerido A' : 'IAT (fecho do imposto)'} value={iat} onChange={setIat}
                  options={[['', '— escolher —'], ['A', 'A · Arredondamento'], ['T', 'T · Truncamento']]} ajuda="cadastros.produtos.iat" />
                <Select label="IPPT (origem da produção)" value={ippt} onChange={setIppt}
                  options={[['', '— escolher —'], ['P', 'P · Produção própria'], ['T', 'T · De terceiros']]} ajuda="cadastros.produtos.ippt" />
              </div>
              <Campo label="CFOP venda dentro do estado" value={cfopVenda} onChange={setCfopVenda} placeholder="ex.: 5102 · 5405 (com ST)" ajuda="cadastros.produtos.cfop_dentro" />
              <Campo label="CFOP venda fora do estado" value={cfopVendaFora} onChange={setCfopVendaFora} placeholder="ex.: 6102 · 6404 (com ST)" ajuda="cadastros.produtos.cfop_fora" />
              <Select
                label="Origem"
                value={origem}
                onChange={setOrigem}
                options={[
                  ['0', '0 · Nacional'],
                  ['1', '1 · Estrangeira (importacao direta)'],
                  ['2', '2 · Estrangeira (mercado interno)'],
                  ['3', '3 · Nacional com importacao > 40%'],
                ]}
                ajuda="cadastros.produtos.origem"
              />
              <Select
                label="Atividade no Simples Nacional (só empresa do Simples)"
                value={atividadeSimples}
                onChange={setAtividadeSimples}
                options={[
                  ['', '— não informado —'],
                  ...OPCOES_ATIVIDADE_SIMPLES,
                ]}
                ajuda="cadastros.produtos.atividade_simples"
              />
              <div className="grid grid-cols-2 gap-3">
                <Campo label="CST / CSOSN ICMS" value={cstIcms} onChange={setCstIcms} placeholder="Simples: 102, 500… · normal: 00, 60…" ajuda="cadastros.produtos.cst_icms" />
                <Campo label="Aliquota ICMS (%)" value={aliquotaIcms} onChange={setAliquotaIcms} placeholder="vazio = não informado" ajuda="cadastros.produtos.aliquota_icms" />
                <Campo label="Aliquota IPI (%)" value={aliquotaIpi} onChange={setAliquotaIpi} placeholder="0" ajuda="cadastros.produtos.aliquota_ipi" />
                <span />
                <Campo label="CST PIS" value={cstPis} onChange={setCstPis} placeholder="ex.: 01, 04, 49" ajuda="cadastros.produtos.cst_pis" />
                <Campo label="Aliquota PIS (%)" value={aliquotaPis} onChange={setAliquotaPis} placeholder="vazio = não informado" ajuda="cadastros.produtos.aliquota_pis" />
                <Campo label="CST COFINS" value={cstCofins} onChange={setCstCofins} placeholder="ex.: 01, 04, 49" ajuda="cadastros.produtos.cst_cofins" />
                <Campo label="Aliquota COFINS (%)" value={aliquotaCofins} onChange={setAliquotaCofins} placeholder="vazio = não informado" ajuda="cadastros.produtos.aliquota_cofins" />
              </div>

              {(cstIcms === '500' || cstIcms === '60') && (
                <div className="mt-4 rounded-lg border border-[#C99A2E]/40 bg-[#FBF6EA] p-3">
                  <div className="text-[12px] font-semibold text-[#3D2314] mb-0.5">ICMS ST retido (CST {cstIcms})</div>
                  <div className="text-[11px] text-[#6B4B33] mb-2.5">
                    Obrigatorio pelo leiaute (NT 2018.005) — sem isto a SEFAZ rejeita (938). Valores <b>por unidade</b>:
                    a nota multiplica pela quantidade vendida. A aliquota (pST) e percentual e nao multiplica.
                    Os quatro vem da nota de compra do fornecedor.
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Campo label="vBCSTRet · Base ICMS ST retido (R$/un)" value={vbcstRet} onChange={setVbcstRet} placeholder="0.00" ajuda="cadastros.produtos.vbcst_ret" />
                    <Campo label="pST · Aliquota consumidor final (%)" value={pst} onChange={setPst} placeholder="ex: 18" ajuda="cadastros.produtos.pst" />
                    <Campo label="vICMSSubstituto · ICMS do substituto (R$/un)" value={vicmsSubstituto} onChange={setVicmsSubstituto} placeholder="0.00" ajuda="cadastros.produtos.vicms_substituto" />
                    <Campo label="vICMSSTRet · ICMS ST retido (R$/un)" value={vicmsStRet} onChange={setVicmsStRet} placeholder="0.00" ajuda="cadastros.produtos.vicms_st_ret" />
                  </div>
                </div>
              )}

              {ncmEhCombustivel && (
                <div className="mt-4 rounded-lg border border-[#C99A2E]/40 bg-[#FBF6EA] p-3">
                  <div className="text-[12px] font-semibold text-[#3D2314] mb-0.5">Combustivel / lubrificante — grupo ANP (NCM 2710)</div>
                  <div className="text-[11px] text-[#6B4B33] mb-2.5">
                    Obrigatorio pelo leiaute (NT 2016/002) — sem isto a SEFAZ rejeita o grupo comb. O codigo
                    e a descricao vem da tabela SIMP da ANP (fixos por produto). A UF de consumo sai da nota
                    (destinatario), nao e preenchida aqui.
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Campo label="cProdANP · Codigo ANP (SIMP)" value={combAnpCodigo} onChange={setCombAnpCodigo} placeholder="ex: 320101001" maxLength={9} mono ajuda="cadastros.produtos.anp_codigo" />
                    <Campo label="descANP · Descricao ANP" value={combAnpDescricao} onChange={setCombAnpDescricao} placeholder="descricao conforme a ANP" ajuda="cadastros.produtos.anp_descricao" />
                  </div>
                </div>
              )}
            </>
          )}

          {aba === 'precos' && (
            <>
              <Campo label="Preco de venda (R$) *" value={precoVenda} onChange={setPrecoVenda} placeholder="0.00" ajuda="cadastros.produtos.preco_venda" />
              <Campo label="Preco de custo (R$)" value={precoCusto} onChange={setPrecoCusto} placeholder="0.00" ajuda="cadastros.produtos.preco_custo" />
              <p className="text-[11.5px] text-[#3D2314]/55 flex items-center gap-1">
                <span>Margem:{' '}
                {parseFloat(precoCusto) > 0 && parseFloat(precoVenda) > 0
                  ? (((parseFloat(precoVenda) - parseFloat(precoCusto)) / parseFloat(precoVenda)) * 100).toFixed(1) + '%'
                  : '—'}</span>
                <AjudaCampo chave="cadastros.produtos.margem" />
              </p>
              {/* markup próprio do produto (sem ele, vale o geral da empresa) — só para produto já cadastrado (#2710) */}
              {produto?.id && <MarkupProdutoCampo companyId={companyId} produtoId={produto.id} custo={parseFloat(precoCusto) || null} />}
            </>
          )}

          {erro && <div className="text-[12px] text-[#791F1F] bg-[#FCEBEB] p-2.5 rounded-lg">{erro}</div>}

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#3D2314]/15 text-[#3D2314] hover:bg-[#3D2314]/5"
            >
              Cancelar
            </button>
            {ehNovo && !ehClone && (
              <span className="flex-1 inline-flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => salvar(true)}
                  disabled={!nome || !codigo || salvando}
                  data-testid="produto-salvar-outro"
                  className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg border border-[#C8941A] text-[#C8941A] hover:bg-[#FFF8E7] disabled:opacity-40"
                >
                  Salvar e cadastrar outro
                </button>
                <AjudaCampo chave="cadastros.produtos.salvar_outro" />
              </span>
            )}
            <button
              type="button"
              onClick={() => salvar()}
              disabled={!nome || !codigo || salvando}
              data-testid="produto-salvar"
              className="flex-1 px-4 py-2.5 text-[13px] font-medium rounded-lg bg-[#C8941A] text-white hover:bg-[#A87810] disabled:opacity-40 flex items-center justify-center gap-2"
            >
              {salvando ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              Salvar
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

interface CampoProps {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder?: string
  multiline?: boolean
  maxLength?: number
  mono?: boolean
  testId?: string
  ajuda?: string
}

function Campo({ label, value, onChange, placeholder, multiline, maxLength, mono, testId, ajuda }: CampoProps) {
  const cls = `w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#C8941A]/40 ${
    mono ? 'font-mono' : ''
  }`
  return (
    <div>
      <label className="text-[12px] font-medium text-[#3D2314] mb-1.5 flex items-center gap-1">{label}{ajuda && <AjudaCampo chave={ajuda} />}</label>
      {multiline ? (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          rows={2}
          className={cls}
        />
      ) : (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
          data-testid={testId}
          className={cls}
        />
      )}
    </div>
  )
}

interface SelectProps {
  label: string
  value: string
  onChange: (v: string) => void
  options: Array<[string, string]>
  ajuda?: string
}

function Select({ label, value, onChange, options, ajuda }: SelectProps) {
  return (
    <div>
      <label className="text-[12px] font-medium text-[#3D2314] mb-1.5 flex items-center gap-1">{label}{ajuda && <AjudaCampo chave={ajuda} />}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 text-[13px] border border-[#3D2314]/15 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#C8941A]/40"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  )
}
