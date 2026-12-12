"use client";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CampoMoeda } from "@/components/comum/CampoMoeda";
import { CampoPercent } from "@/lib/ui/CampoPercent";
import { moedaParaNumero, numeroParaMoeda } from "@/lib/moeda-mascara";
import { parseNumBR } from "@/lib/num";
import { APP_URL } from "@/lib/appUrl";
import { orFiltroClienteBusca } from "@/lib/clienteBusca";
import { useCompanyIds } from "@/lib/useCompanyIds";
import ServicoAutocomplete, { type ServicoSelecionado } from "@/components/comum/ServicoAutocomplete";
import ServicoEngenhariaAutocomplete, { type ServicoEngSelecionado } from "@/components/comum/ServicoEngenhariaAutocomplete";
import NumeracaoConfigModal from "@/components/orcamento/NumeracaoConfigModal";
import BuscaItemUnificada, { type ResultadoBusca } from "@/components/orcamento/BuscaItemUnificada";
import { FinalizarOrcamentoModal, type OrcParaFinalizar } from "@/components/orcamento/FinalizarOrcamentoModal";
import AnexosCard from "@/components/crm/AnexosCard";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { PencilLine } from "lucide-react";
import { UNIDADES_MEDIDA } from "@/lib/projetos/unidades";
import ProdutoForm, { type Produto as ProdutoCad } from "@/components/cadastros/ProdutoForm";
import ServicoForm, { type Servico as ServicoCad } from "@/components/cadastros/ServicoForm";
import { resumoFunil } from "@/lib/hub/propostas";
import { FaixaPedidoDoOrcamento, GerarPedidoModal, PainelPedidoModal, ROTA_AJUDA_PEDIDO, podeGerarPedido, rotaPedidos } from "@/components/orcamento/PedidoDoOrcamento";

const BG="var(--ps-bg,#FAF7F2)",BG2="var(--ps-bg2,#FFFFFF)",BG3="var(--ps-bg3,#F0ECE3)";
const TX="var(--ps-text,#3D2314)",TXM="var(--ps-text-m,#6B5D4F)",TXD="var(--ps-text-d,#9C8E80)";
const BD="var(--ps-border,#E0D8CC)",GO="var(--ps-gold,#C8941A)";
const G="#22C55E",R="#EF4444",B="#3B82F6",Y="#F59E0B",P="#8B5CF6",T="#14B8A6";

// FEAT-OS-ONDA1-ITENS-SERVICO-BOM-v1 · item polimorfico
type ItemOrc = {
  id?:string; ordem:number;
  tipo_item:'produto'|'servico'|'despesa';
  // Despesa/omisso (Diego/FC) — linha livre: descrição em produto_nome, categoria da lista fixa, reembolsável.
  categoria_despesa?:string|null; reembolsavel?:boolean|null;
  frente?:string|null; // divisão por área/parte (qualquer item), N partes livre
  produto_id?:string; produto_codigo:string; produto_nome:string; produto_descricao?:string;
  servico_id?:string; servico_codigo?:string; servico_descricao?:string;
  // CEO 01/12 · ITEM AVULSO (texto livre): linha digitada à mão, sem cadastro. A natureza é o próprio tipo_item
  // ('servico' ou 'produto'); a descrição fica em produto_nome (vai à proposta pública) e, p/ serviço, em servico_descricao.
  avulso?:boolean;
  unidade:string; quantidade:number; preco_unitario:number; preco_custo?:number;
  desconto_percentual:number; desconto_valor:number;
  subtotal:number; margem_percentual?:number; bdi_percentual?:number;
  aliquota_iss?:number; // override do ISS por item (default vem do cadastro do serviço)
  iss_retido?:boolean;  // ISS retido na fonte por item (override do cadastro)
  valor_iss?:number;    // valor do ISS (subtotal * aliquota/100) — persistido p/ emissão/financeiro
  setor_id?:string|null; // DEPRECATED (era compliance_setores) — não usar
  centro_custo_id?:string|null; // rateio gerencial → erp_centros_custo
  _srv_aliquota_padrao?:number; // só p/ hint "padrão do cadastro" — não persiste
  observacoes?:string;
  _srv_eng?:boolean; // linha = serviço do catálogo de ENGENHARIA (projetos_servicos), precificado com BDI
};

// Semáforo de margem (diferencial "Saúde"): negativa (prejuízo) → apertada → saudável.
const statusMargem=(m?:number|null):{cor:string;label:string}=>{
  if(m==null||!Number.isFinite(m)) return {cor:TXD,label:'—'};
  if(m<0) return {cor:R,label:'negativa'};
  if(m<15) return {cor:Y,label:'apertada'};
  return {cor:G,label:'saudável'};
};

type Orcamento = {
  id:string; company_id:string; numero:string; versao:number;
  pdf_anexo_path?:string|null; // Tryo #264 · PDF do orçamento feito fora (fn_orcamento_anexar_pdf)
  cliente_id:string; cliente_nome:string; cliente_cnpj:string; cliente_email:string; cliente_telefone:string;
  gestora_nome?:string|null; gestora_logo_url?:string|null; gestora_cadastro_id?:string|null; cliente_logo_url?:string|null; // logos das 3 partes
  data_emissao:string; data_validade:string; data_aprovacao:string; data_previsao_faturamento?:string|null;
  status:string; vendedor_nome:string; comissao_percentual:number;
  condicao_pagamento:string; prazo_entrega_dias:number; forma_pagamento:string;
  entrada_percentual?:number|null; // #13250 · % de entrada (30/40/50); null = sem entrada
  parcelas_qtd?:number|null; // #13250 fatia 2 · nº de parcelas do restante (30/30 dias); null = à vista
  frete_tipo:string; frete_valor:number;
  subtotal:number; desconto_percentual:number; desconto_valor:number; acrescimo_valor:number; total:number;
  observacoes:string; observacoes_internas:string; texto_proposta:string;
  hash_publico:string; visualizado_em:string; qtd_visualizacoes:number;
  pedido_id:string; convertido_em:string;
  orcamentista_id?:string|null; orcamentista_nome?:string|null; // #3270/#3271 · quem elabora o orçamento
  eh_permuta?:boolean|null; permuta_percentual?:number|null; // #5165 · condição de permuta
  eh_obra?:boolean|null; // #82③ · este orçamento é de obra? controla criação automática da obra no Hub
  created_at:string; updated_at:string;
  itens?:ItemOrc[];
};

// ONDA 1 (Hub) · item de catálogo cujo custo de estoque mudou desde a inclusão no orçamento.
// Fonte = fn_orcamento_custos_revisar (slice 1, #3880): só leitura, respeita acesso/congelamento.
type FlutuacaoItem = {
  item_id:string; produto_id:string|null; produto_codigo:string|null; produto_nome:string|null;
  unidade:string|null; quantidade:number|null; custo_registrado:number; custo_atual:number;
  variacao_valor:number; variacao_pct:number|null; subiu:boolean;
};

// Sugestões do prazo de pagamento (Eng. Chefe 04/12): o campo é LIVRE ("30/45 dias", "Entrada + 30/60") — a lista só sugere.
const CONDS = ['À vista','7 dias','14 dias','21 dias','30 dias','30/60 dias','30/60/90 dias','45 dias','60 dias','90 dias','120 dias','150 dias','180 dias'];
const FORMAS = ['PIX','Boleto','Transferência','Cartão Crédito','Cartão Débito','Dinheiro','Cheque','Múltiplas'];
// frete_tipo é varchar(20) no banco: o VALOR gravado cabe em 20; o texto longo fica só no rótulo da opção.
// (CEO 01/12: "CIF (por conta do fornecedor)" tem 29 letras e derrubava o "Criar orçamento" com erro sem motivo.)
const FRETES: { valor: string; rotulo: string }[] = [
  { valor: 'CIF · fornecedor', rotulo: 'CIF (por conta do fornecedor)' },
  { valor: 'FOB · cliente', rotulo: 'FOB (por conta do cliente)' },
  { valor: 'Retira', rotulo: 'Retira' },
  { valor: 'Incluso no valor', rotulo: 'Incluso no valor' },
  { valor: 'Combinar', rotulo: 'Combinar' },
];
// Tamanho máximo de cada campo de texto de erp_orcamentos (information_schema, 01/12) com o nome que o usuário vê.
const LIMITES_ORC: { campo: string; rotulo: string; max: number; digitos?: boolean }[] = [
  { campo: 'numero', rotulo: 'Número do orçamento', max: 20 },
  { campo: 'cliente_telefone', rotulo: 'Telefone do cliente', max: 20 },
  { campo: 'frete_tipo', rotulo: 'Frete', max: 20 },
  { campo: 'status', rotulo: 'Situação', max: 20 },
  { campo: 'cliente_cnpj', rotulo: 'CPF/CNPJ do cliente', max: 18, digitos: true },
  { campo: 'forma_pagamento', rotulo: 'Forma de pagamento', max: 50 },
  { campo: 'condicao_pagamento', rotulo: 'Condição de pagamento', max: 100 },
  { campo: 'vendedor_nome', rotulo: 'Vendedor', max: 100 },
  { campo: 'cliente_email', rotulo: 'E-mail do cliente', max: 150 },
  { campo: 'cliente_nome', rotulo: 'Nome do cliente', max: 200 },
];
// Lista, em linguagem do usuário, os campos que passam do tamanho do banco (o aviso diz POR QUE não salva).
function problemasTamanhoOrc(f: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const l of LIMITES_ORC) {
    const bruto = f[l.campo];
    if (bruto === null || bruto === undefined) continue;
    const v = l.digitos ? String(bruto).replace(/\D/g, '') : String(bruto);
    if (v.length > l.max) out.push(`${l.rotulo} tem ${v.length} caracteres (máximo ${l.max})`);
  }
  return out;
}
// Erro do banco → motivo claro. Texto longo aponta o campo; o resto usa a frase amigável (que já diz o campo/limite).
function motivoErroOrc(error: unknown, f: Record<string, unknown>): string {
  const p = problemasTamanhoOrc(f);
  const code = (error as { code?: string } | null)?.code;
  const msg = String((error as { message?: string } | null)?.message ?? '');
  if ((code === '22001' || /value too long/i.test(msg)) && p.length) return p.join(' · ');
  return erroAmigavel(error, 'confira os campos e tente de novo.');
}

const STATUS_CFG:Record<string,{cor:string;icon:string;label:string}> = {
  rascunho:    {cor:TXD,icon:"📝",label:"Rascunho"},
  aguardando:  {cor:Y,  icon:"⏳",label:"Aguardando"},
  em_andamento:{cor:B,  icon:"🛠️",label:"Em andamento"},
  enviado_aprovacao:{cor:P,icon:"📤",label:"Enviado para aprovação"},
  enviado:     {cor:B,  icon:"📨",label:"Enviado"},
  visualizado: {cor:P,  icon:"👁️",label:"Visualizado"},
  aprovado:    {cor:G,  icon:"✅",label:"Aprovado"},
  recusado:    {cor:R,  icon:"❌",label:"Recusado"},
  expirado:    {cor:Y,  icon:"⏰",label:"Expirado"},
  convertido:  {cor:GO, icon:"🎯",label:"Virou Pedido"},
};

const fmtR=(v:number)=>`R$ ${(v||0).toLocaleString("pt-BR",{minimumFractionDigits:2})}`;
const fmtQ=(v:number)=>(v||0).toLocaleString("pt-BR",{maximumFractionDigits:3});
const fmtD=(v:string)=>v?new Date(v+'T00:00:00').toLocaleDateString("pt-BR"):'—';
const addDias=(d:number)=>{const x=new Date();x.setDate(x.getDate()+d);return x.toISOString().slice(0,10);};
const addDiasEm=(base:string|undefined,d:number)=>{if(!base)return '';const x=new Date(base+'T00:00:00');x.setDate(x.getDate()+d);return x.toISOString().slice(0,10);};
// Validade padrão por empresa (orcamento_config_empresa); sem configuração mantém os 15 dias de sempre.
const VALIDADE_PADRAO_DIAS=15;
const getValidadeDias=async(companyId:string)=>{
  const{data}=await supabase.from('orcamento_config_empresa').select('validade_dias').eq('company_id',companyId).maybeSingle();
  return data?.validade_dias||VALIDADE_PADRAO_DIAS;
};

// Modelo padrão da observação (demanda #3 Jordana): pré-preenche o campo em orçamento
// novo; a vendedora edita os valores antes de enviar. Sai na proposta pública (PDF).
const OBS_PADRAO="O presente orçamento pode sofrer variações durante a execução do serviço.\nFormas de pagamento: À vista R$ ____ | Parcelado (cartão ou boleto) R$ ____.";
const EMPTY_ITEM:ItemOrc = {ordem:0,tipo_item:'produto',produto_codigo:'',produto_nome:'',unidade:'UN',quantidade:1,preco_unitario:0,desconto_percentual:0,desconto_valor:0,subtotal:0};
const EMPTY_ITEM_SERVICO:ItemOrc = {ordem:0,tipo_item:'servico',produto_codigo:'',produto_nome:'',servico_codigo:'',servico_descricao:'',unidade:'UN',quantidade:1,preco_unitario:0,desconto_percentual:0,desconto_valor:0,subtotal:0};
const EMPTY_ITEM_SERVICO_ENG:ItemOrc = {ordem:0,tipo_item:'servico',_srv_eng:true,produto_codigo:'',produto_nome:'',servico_codigo:'',servico_descricao:'',unidade:'UN',quantidade:1,preco_unitario:0,preco_custo:0,desconto_percentual:0,desconto_valor:0,subtotal:0};
// Despesa/omisso (Diego/FC): custo indireto (hospedagem, alimentação, mobilização...). Linha livre, sem catálogo.
const EMPTY_ITEM_DESPESA:ItemOrc = {ordem:0,tipo_item:'despesa',produto_codigo:'',produto_nome:'',unidade:'verba',quantidade:1,preco_unitario:0,desconto_percentual:0,desconto_valor:0,subtotal:0,reembolsavel:false};
// Item avulso (texto livre) no orçamento PRINCIPAL. Padrão natureza Serviço (caso mais comum). Descrição em produto_nome.
const EMPTY_ITEM_AVULSO:ItemOrc = {ordem:0,tipo_item:'servico',avulso:true,produto_codigo:'',produto_nome:'',servico_codigo:'',servico_descricao:'',unidade:'un',quantidade:1,preco_unitario:0,desconto_percentual:0,desconto_valor:0,subtotal:0};
// Lista fixa (bate com o CHECK chk_orc_item_categoria_despesa da migration da Parte 1 / #6056).
const CATEGORIAS_DESPESA:{v:string;rotulo:string}[] = [
  {v:'hospedagem',rotulo:'Hospedagem'},{v:'alimentacao',rotulo:'Alimentação'},{v:'deslocamento',rotulo:'Deslocamento/Mobilização'},
  {v:'equipamento',rotulo:'Equipamento'},{v:'diarias',rotulo:'Diárias'},{v:'outros',rotulo:'Outros'},
];

export default function OrcamentosPage(){
  const router = useRouter();
  const { companyIds, selInfo, companies, sel } = useCompanyIds();
  const [orcamentos,setOrcamentos]=useState<Orcamento[]>([]);
  const [loading,setLoading]=useState(true);
  // #6723 (Tryo/Angélica) · exclusão em lote: seleção por linha + "Excluir selecionados".
  const [selExcluir,setSelExcluir]=useState<Set<string>>(new Set());
  const [confirmaExcluir,setConfirmaExcluir]=useState(false);
  const [motivoLote,setMotivoLote]=useState("");
  const [excluindoLote,setExcluindoLote]=useState(false);
  const [busca,setBusca]=useState("");
  const [filtroStatus,setFiltroStatus]=useState("todos");
  // F2.7 · vínculo com oportunidade: filtro "Sem oportunidade" + recorte por ?oportunidades= (link da coluna do Kanban).
  const [filtroVinculo,setFiltroVinculo]=useState<'todos'|'sem_oport'>('todos');
  // #3270/#3271 · orçamentista: lista de usuários por empresa, usuário logado e filtro "Meus".
  const [usuariosPorEmpresa,setUsuariosPorEmpresa]=useState<Record<string,{id:string;full_name:string|null;email:string|null}[]>>({});
  const [meuId,setMeuId]=useState<string|null>(null);
  const [filtroMeus,setFiltroMeus]=useState(false);
  // #3272 · oportunidade de origem do orçamento aberto em edição.
  const [infoOport,setInfoOport]=useState<{oportunidade_id:string|null;titulo:string|null;obra_endereco:string|null;obra_cidade:string|null;obra_bairro:string|null;responsavel_nome:string|null;observacoes:string|null;cliente:string|null;visita:string|null}|null>(null);
  const [linkedOrcIds,setLinkedOrcIds]=useState<Set<string>>(new Set());
  const [oportFiltroOrcIds,setOportFiltroOrcIds]=useState<string[]|null>(null);
  const [oportFiltroAtivo,setOportFiltroAtivo]=useState(false);
  const [showForm,setShowForm]=useState(false);
  const [showNumeracao,setShowNumeracao]=useState(false);
  const [editing,setEditing]=useState<Orcamento|null>(null);
  // Tryo #264 · PDF do orçamento escolhido já na criação — sobe assim que o orçamento é criado
  const [pdfNovo,setPdfNovo]=useState<File|null>(null);
  const [pdfValor,setPdfValor]=useState<string>("");
  const [permEdit,setPermEdit]=useState<{pode_editar:boolean;precisa_liberacao:boolean;edicao_liberada:boolean;pode_liberar:boolean;motivo:string;status:string}|null>(null);
  // ONDA 1 (Hub) · aviso de flutuação de custo (itens de catálogo com custo de estoque alterado).
  const [flutuacao,setFlutuacao]=useState<FlutuacaoItem[]>([]);
  const [flutuacaoAberta,setFlutuacaoAberta]=useState(false);
  const [msg,setMsg]=useState("");

  // Form state
  const [form,setForm]=useState<Partial<Orcamento>>({});
  const [logoBusy,setLogoBusy]=useState<string|null>(null); // upload de logo da gestora/cliente em andamento
  const [itens,setItens]=useState<ItemOrc[]>([]);
  const [dividirFrente,setDividirFrente]=useState(false); // mostra o campo "frente" por item + subtotal por frente
  // Centros de custo p/ rateio do item (erp_centros_custo — cadastro certo, não setor de RH)
  const [centrosCusto,setCentrosCusto]=useState<{id:string;nome:string;codigo:string|null}[]>([]);
  
  // Autocomplete
  const clienteInputRef=useRef<HTMLInputElement>(null); // F1: foco no Cliente ao abrir via deep-link do catálogo
  const [buscaCliente,setBuscaCliente]=useState("");
  const [clientesBusca,setClientesBusca]=useState<any[]>([]);
  const [showBuscaCliente,setShowBuscaCliente]=useState(false);
  const [produtosCache,setProdutosCache]=useState<any[]>([]);
  const [buscaProduto,setBuscaProduto]=useState<{idx:number;termo:string}|null>(null);
  const [produtosBusca,setProdutosBusca]=useState<any[]>([]);
  // Contexto de ENGENHARIA (Hub/Projetos): BDI + trava de preço. Decidido por presença de config, não por empresa hardcoded.
  const [bdiPct,setBdiPct]=useState(0);
  const [temProjetos,setTemProjetos]=useState(false);
  const [podeAlterarPreco,setPodeAlterarPreco]=useState(true);
  // Busca unificada (CEO 24/11): item escolhido vira linha do tipo certo reusando os selecionar* existentes.
  const [pendingPick,setPendingPick]=useState<{idx:number;r:ResultadoBusca}|null>(null);
  // Finalização (CEO 24/11): painel pós-salvar (imprimir/enviar). Nunca envia sozinho.
  const [finalizarOrc,setFinalizarOrc]=useState<OrcParaFinalizar|null>(null);
  // Hub (CEO/cliente 08/12): "Gerar pedido" e "Voltar a orçamento" — reusa fn_converter_orcamento_em_pedido e
  // fn_pedido_reverter_para_orcamento (com a trava fiscal). Dentro do Hub o pedido abre no alias do Hub.
  const pathnameAtual=usePathname();
  const rotaPed=rotaPedidos(pathnameAtual);
  const [gerarPedidoDe,setGerarPedidoDe]=useState<string|null>(null);
  const [painelPedido,setPainelPedido]=useState<Orcamento|null>(null);

  // Empresa individual para novos orçamentos
  const companyIdParaCadastro = useMemo(()=>{
    if(sel && !sel.startsWith("group_") && sel!=="consolidado") return sel;
    return companyIds[0] || "";
  },[sel, companyIds]);

  // Validade padrão da empresa (config opcional; vazio = 15 dias de sempre)
  const [validadePadraoDias,setValidadePadraoDias]=useState<number|null>(null);
  useEffect(()=>{
    const cid=editing?.company_id||companyIdParaCadastro;
    if(!showForm||!cid){return;}
    supabase.from('orcamento_config_empresa').select('validade_dias').eq('company_id',cid).maybeSingle()
      .then(({data})=>setValidadePadraoDias(data?.validade_dias??null));
  },[showForm,editing?.company_id,companyIdParaCadastro]);
  // #3268 · flag "visita feita vai para Orçando" (opt-in por empresa).
  const [visitaVaiOrcar,setVisitaVaiOrcar]=useState(false);
  useEffect(()=>{
    const cid=editing?.company_id||companyIdParaCadastro;
    if(!showForm||!cid){return;}
    supabase.from('orcamento_config_empresa').select('visita_feita_vai_orcar').eq('company_id',cid).maybeSingle()
      .then(({data})=>setVisitaVaiOrcar(!!data?.visita_feita_vai_orcar));
  },[showForm,editing?.company_id,companyIdParaCadastro]);
  const salvarVisitaVaiOrcar=async(v:boolean)=>{
    const cid=editing?.company_id||companyIdParaCadastro;
    if(!cid)return;
    const{error}=await supabase.from('orcamento_config_empresa').upsert({company_id:cid,visita_feita_vai_orcar:v,updated_at:new Date().toISOString()});
    if(error){setMsg("Não foi possível salvar a opção da visita");return;}
    setVisitaVaiOrcar(v);setMsg(v?"Visita feita agora leva a oportunidade para Orçando":"Visita feita volta ao comportamento anterior");
  };
  // #3272 · "Informações da oportunidade" dentro de Editar orçamento (somente leitura).
  useEffect(()=>{
    setInfoOport(null);
    const oid=editing?.id;
    if(!showForm||!oid){return;}
    let vivo=true;
    (async()=>{
      const{data:op}=await supabase.from('erp_crm_oportunidade').select('id,titulo,obra_endereco,obra_cidade,obra_bairro,responsavel_nome,observacoes,erp_clientes(nome_fantasia,razao_social)').eq('orcamento_id',oid).is('deleted_at',null).limit(1).maybeSingle();
      if(!op||!vivo)return;
      const{data:vis}=await supabase.from('erp_crm_visita').select('anotacoes').eq('oportunidade_id',op.id).eq('status','realizada').order('data_visita',{ascending:false}).limit(1).maybeSingle();
      const cli=(op as any).erp_clientes;
      if(vivo)setInfoOport({oportunidade_id:op.id,titulo:op.titulo,obra_endereco:op.obra_endereco,obra_cidade:op.obra_cidade,obra_bairro:op.obra_bairro,responsavel_nome:op.responsavel_nome,observacoes:op.observacoes,cliente:cli?(cli.nome_fantasia||cli.razao_social):null,visita:vis?.anotacoes??null});
    })();
    return()=>{vivo=false;};
  },[showForm,editing?.id]);
  // ONDA 1 (Hub) · ao abrir um orçamento ABERTO existente, busca os itens de catálogo cujo custo
  // de estoque mudou desde a inclusão (fn_orcamento_custos_revisar — só leitura). Orçamento
  // aprovado/congelado devolve revisavel=false (custo congelado) → sem faixa.
  useEffect(()=>{
    setFlutuacao([]);setFlutuacaoAberta(false);
    const oid=editing?.id;
    if(!showForm||!oid){return;}
    let vivo=true;
    (async()=>{
      const{data}=await supabase.rpc('fn_orcamento_custos_revisar',{p_orcamento_id:oid});
      const j=data as {ok?:boolean;revisavel?:boolean;itens?:FlutuacaoItem[]}|null;
      if(vivo&&j?.ok&&j.revisavel&&Array.isArray(j.itens))setFlutuacao(j.itens);
    })();
    return()=>{vivo=false;};
  },[showForm,editing?.id]);
  const salvarValidadePadrao=async(v:string)=>{
    const cid=editing?.company_id||companyIdParaCadastro;
    const n=parseInt(v,10);
    if(!cid||!n||n<1||n>365||n===validadePadraoDias)return;
    const{error}=await supabase.from('orcamento_config_empresa').upsert({company_id:cid,validade_dias:n,updated_at:new Date().toISOString()});
    if(error){setMsg("Não foi possível salvar a validade padrão");return;}
    setValidadePadraoDias(n);setMsg(`Validade padrão: ${n} dias para os próximos orçamentos`);
  };


  useEffect(()=>{
    if(companyIds.length>0){loadOrcamentos();loadProdutos();}
  },[companyIds.join(",")]);

  // Carrega os centros de custo da empresa do orçamento (rateio do item).
  useEffect(()=>{
    const cid=editing?.company_id||companyIdParaCadastro;
    if(!showForm||!cid){return;}
    let alive=true;
    void(async()=>{
      const{data}=await supabase.from("erp_centros_custo").select("id,nome,codigo").eq("company_id",cid).eq("ativo",true).order("nome");
      if(alive)setCentrosCusto((data||[]) as {id:string;nome:string;codigo:string|null}[]);
    })();
    return()=>{alive=false;};
  },[showForm,editing,companyIdParaCadastro]);

  // Contexto de engenharia: se a empresa tem projetos_modulo_config → habilita busca de serviço
  // de engenharia + BDI. Trava de preço: vendedor_pode_alterar_preco, senão só quem pode gerir (master).
  useEffect(()=>{
    const cid=companyIdParaCadastro;
    if(!cid){setTemProjetos(false);setBdiPct(0);setPodeAlterarPreco(true);return;}
    (async()=>{
      const{data:cfg}=await supabase.from("projetos_modulo_config").select("bdi_total_pct,vendedor_pode_alterar_preco").eq("company_id",cid).maybeSingle();
      if(!cfg){setTemProjetos(false);setBdiPct(0);setPodeAlterarPreco(true);return;}
      setTemProjetos(true);
      setBdiPct(Number(cfg.bdi_total_pct)||0);
      let pode=!!cfg.vendedor_pode_alterar_preco;
      if(!pode){
        const{data:g}=await supabase.rpc("fn_acessos_pode_gerir",{p_company_id:cid});
        pode=!!g;
      }
      setPodeAlterarPreco(pode);
    })();
  },[companyIdParaCadastro]);

  useEffect(()=>{
    if(buscaCliente.length<2){setClientesBusca([]);return;}
    if(companyIds.length===0)return;
    const orFiltro=orFiltroClienteBusca(buscaCliente);
    if(!orFiltro){setClientesBusca([]);return;}
    const t=setTimeout(async()=>{
      const{data}=await supabase.from("erp_clientes").select("id,razao_social,nome_fantasia,cpf_cnpj,email,telefone,company_id").in("company_id",companyIds).eq("ativo",true).or(orFiltro).limit(8);
      setClientesBusca(data||[]);
    },250);
    return()=>clearTimeout(t);
  },[buscaCliente,companyIds.join(",")]);

  useEffect(()=>{
    if(!buscaProduto||buscaProduto.termo.length<1){setProdutosBusca([]);return;}
    const termo=buscaProduto.termo.toLowerCase();
    const r=produtosCache.filter(p=>(p.nome||'').toLowerCase().includes(termo)||(p.codigo||'').toLowerCase().includes(termo)).slice(0,8);
    setProdutosBusca(r);
  },[buscaProduto,produtosCache]);

  const loadOrcamentos=async()=>{
    if(companyIds.length===0){setLoading(false);return;}
    setLoading(true);
    const{data,error}=await supabase.from("erp_orcamentos").select("*").in("company_id",companyIds).order("data_emissao",{ascending:false}).order("created_at",{ascending:false}).limit(100).is("deleted_at",null);
    if(data)setOrcamentos(data);
    if(error&&!error.message.includes('does not exist'))setMsg("Não foi possível carregar os orçamentos. Tente novamente.");
    setLoading(false);
  };

  useEffect(()=>{
    supabase.auth.getUser().then(({data})=>setMeuId(data.user?.id??null));
    if(companyIds.length===0)return;
    let vivo=true;
    Promise.all(companyIds.map(async cid=>{
      const{data}=await supabase.rpc('fn_usuarios_da_empresa',{p_company_id:cid});
      return [cid,((data||[]) as {id:string;full_name:string|null;email:string|null;is_active?:boolean}[]).filter(u=>u.is_active!==false)] as const;
    })).then(r=>{if(vivo)setUsuariosPorEmpresa(Object.fromEntries(r));});
    return()=>{vivo=false;};
  },[companyIds.join(',')]);
  const atribuirOrcamentista=async(o:Orcamento,uid:string)=>{
    const u=(usuariosPorEmpresa[o.company_id]||[]).find(x=>x.id===uid);
    const nome=u?(u.full_name||u.email||null):null;
    const{error}=await supabase.from("erp_orcamentos").update({orcamentista_id:uid||null,orcamentista_nome:uid?nome:null}).eq("id",o.id);
    if(error){setMsg("Não foi possível atribuir o orçamentista");return;}
    setOrcamentos(l=>l.map(x=>x.id===o.id?{...x,orcamentista_id:uid||null,orcamentista_nome:uid?nome:null}:x));
    setMsg(uid?`${nome} é o orçamentista de ${o.numero}`:`Orçamentista removido de ${o.numero}`);setTimeout(()=>setMsg(""),3000);
  };

  const loadProdutos=async()=>{
    if(companyIds.length===0)return;
    const{data}=await supabase.from("erp_produtos").select("id,codigo,nome,unidade,preco_venda,preco_custo,company_id").in("company_id",companyIds).eq("ativo",true).limit(1000);
    if(data)setProdutosCache(data);
  };

  // Deep-link: abrir automaticamente o orçamento do ?id= na URL (ex: vindo do
  // botão "Abrir orçamento vinculado" da ficha da oportunidade). Antes o link
  // navegava pra cá mas a página ignorava o id → "não abria". Abre 1x quando a
  // lista carrega. (window.location evita o Suspense-boundary do useSearchParams.)
  const deepLinkAberto=useRef(false);
  useEffect(()=>{
    if(deepLinkAberto.current || orcamentos.length===0) return;
    const id=typeof window!=='undefined' ? new URLSearchParams(window.location.search).get('id') : null;
    if(!id) return;
    const o=orcamentos.find(x=>x.id===id);
    if(o){ deepLinkAberto.current=true; void abrirEdicao(o); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[orcamentos]);

  // F2.7 · linkagem oportunidade↔orçamento (erp_orcamentos não tem oportunidade_id; o vínculo mora na
  // oportunidade). Carrega o conjunto de orçamentos vinculados + o recorte do ?oportunidades= da URL.
  useEffect(()=>{
    if(companyIds.length===0)return;
    let alive=true;
    void(async()=>{
      const{data}=await supabase.from("erp_crm_oportunidade").select("id,orcamento_id").in("company_id",companyIds).is("deleted_at",null).not("orcamento_id","is",null);
      if(!alive)return;
      const rows=(data??[]) as {id:string;orcamento_id:string}[];
      setLinkedOrcIds(new Set(rows.map(r=>r.orcamento_id)));
      const param=typeof window!=='undefined'?new URLSearchParams(window.location.search).get('oportunidades'):null;
      if(param){
        const opIds=param.split(',').filter(Boolean);
        setOportFiltroOrcIds(rows.filter(r=>opIds.includes(r.id)).map(r=>r.orcamento_id));
        setOportFiltroAtivo(true);
      } else { setOportFiltroOrcIds(null); setOportFiltroAtivo(false); }
    })();
    return()=>{alive=false;};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[companyIds.join(",")]);

  // clientePrefill (opcional): quando vem da ficha do cliente no Hub ("Nova proposta"), o novo orçamento já
  // nasce com o cliente preenchido — o orçamento "inicia direto" do cliente (jornada cliente → orçamento).
  const abrirNovo=async(clientePrefill?:{id:string;nome_fantasia?:string|null;razao_social?:string|null;cpf_cnpj?:string|null;email?:string|null;telefone?:string|null})=>{
    if(!companyIdParaCadastro){setMsg("❌ Selecione uma empresa");return;}

    if(sel==="consolidado" || sel.startsWith("group_")){
      const empresaNome = companies.find(c=>c.id===companyIdParaCadastro)?.nome_fantasia || "primeira empresa";
      if(!confirm(`Novo orçamento será criado em "${empresaNome}". Continuar?`))return;
    }

    setEditing(null);setPdfNovo(null);setPdfValor("");
    // Gera número automático
    const{data}=await supabase.rpc('next_orcamento_numero',{p_company_id:companyIdParaCadastro});
    const numero=data||`ORC-${new Date().getFullYear()}-0001`;
    const validadeDias=await getValidadeDias(companyIdParaCadastro);
    const nomeCli=clientePrefill?(clientePrefill.nome_fantasia||clientePrefill.razao_social||''):'';
    setForm({
      numero,data_emissao:new Date().toISOString().slice(0,10),data_validade:addDias(validadeDias),
      status:'rascunho',versao:1,
      condicao_pagamento:'30 dias',prazo_entrega_dias:10,entrada_percentual:null,parcelas_qtd:null,
      subtotal:0,desconto_percentual:0,desconto_valor:0,acrescimo_valor:0,frete_valor:0,total:0,
      observacoes:OBS_PADRAO,
      ...(clientePrefill?{cliente_id:clientePrefill.id,cliente_nome:nomeCli,cliente_cnpj:clientePrefill.cpf_cnpj||'',cliente_email:clientePrefill.email||'',cliente_telefone:clientePrefill.telefone||''}:{}),
    });
    setItens([{...EMPTY_ITEM,ordem:1}]);
    setDividirFrente(false);
    setBuscaCliente(nomeCli);
    setShowForm(true);
  };

  // Deep-link ?cliente=<id> (vem de "Nova proposta" da ficha do cliente no Hub): abre um NOVO orçamento já com o
  // cliente preenchido. Dispara 1x quando as empresas carregam. (window.location evita o Suspense do useSearchParams.)
  const deepLinkClienteAberto=useRef(false);
  useEffect(()=>{
    if(deepLinkClienteAberto.current || companyIds.length===0) return;
    const cid=typeof window!=='undefined' ? new URLSearchParams(window.location.search).get('cliente') : null;
    if(!cid) return;
    deepLinkClienteAberto.current=true;
    void(async()=>{
      const{data}=await supabase.from('erp_clientes').select('id,razao_social,nome_fantasia,cpf_cnpj,email,telefone,company_id').in('company_id',companyIds).eq('id',cid).eq('ativo',true).maybeSingle();
      await abrirNovo(data?{id:data.id,nome_fantasia:data.nome_fantasia,razao_social:data.razao_social,cpf_cnpj:data.cpf_cnpj,email:data.email,telefone:data.telefone}:undefined);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[companyIds.join(',')]);

  // F1 (Eng. Chefe 03/12): deep-link ?novo=1&servico=<id> vindo do ícone "Gerar orçamento com este
  // serviço" do catálogo do Hub. Antes o catálogo criava um rascunho SEM cliente e caía na tela antiga;
  // agora abre um NOVO orçamento aqui (nada gravado até salvar), pré-carrega o serviço de engenharia
  // pelo MESMO motor de preço (selecionarServicoEng → v_projetos_bdi_impacto) e foca o campo Cliente.
  const deepLinkNovoServicoAberto=useRef(false);
  useEffect(()=>{
    if(deepLinkNovoServicoAberto.current || companyIds.length===0) return;
    const sp=typeof window!=='undefined' ? new URLSearchParams(window.location.search) : null;
    if(!sp || sp.get('novo')!=='1') return;
    const servicoId=sp.get('servico');
    deepLinkNovoServicoAberto.current=true;
    void(async()=>{
      await abrirNovo();
      if(servicoId){
        const{data:r}=await supabase.from('v_projetos_servicos_catalogo')
          .select('id,codigo,nome,unidade,custo_unitario_total,company_id')
          .in('company_id',companyIds).eq('id',servicoId).maybeSingle();
        if(r){
          const eng={id:r.id as string,codigo:(r.codigo as string|null)??null,nome:r.nome as string,unidade:(r.unidade as string|null)??null,custo_unitario_total:Number(r.custo_unitario_total)||0};
          setItens([{...EMPTY_ITEM_SERVICO_ENG,ordem:1}]);
          setPendingPick({idx:0,r:{tipo:'catalogo',eng,codigo:eng.codigo,nome:eng.nome,preco:eng.custo_unitario_total}});
        }
      }
      // foco no Cliente: a jornada começa por quem recebe o orçamento
      setTimeout(()=>{try{clienteInputRef.current?.focus();}catch{/* sem foco: ok */}},150);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[companyIds.join(',')]);

  const carregarPerm=async(o:Orcamento)=>{
    const{data}=await supabase.rpc('fn_orcamento_pode_editar',{p_orcamento_id:o.id});
    const p=data as {ok:boolean;pode_editar?:boolean;precisa_liberacao?:boolean;edicao_liberada?:boolean;pode_liberar?:boolean;motivo?:string;status?:string;erro?:string}|null;
    if(!p||p.ok===false){setMsg('Erro: '+(p?.erro||'sem permissao'));return null;}
    return {
      pode_editar:!!p.pode_editar, precisa_liberacao:!!p.precisa_liberacao,
      edicao_liberada:!!p.edicao_liberada, pode_liberar:!!p.pode_liberar,
      motivo:p.motivo||'', status:p.status||'',
    };
  };

  const abrirEdicao=async(o:Orcamento,liberar=false)=>{
    // Já virou pedido: o editor não edita pedido — abre o painel do pedido (Ver pedido · Voltar a orçamento).
    if(o.pedido_id||o.status==='convertido'){setPainelPedido(o);return;}
    const perm=await carregarPerm(o);
    if(!perm)return;
    setPermEdit(perm);
    // Aprovado sem edição liberada: primeiro a escolha (Gerar pedido · Liberar edição), sem pedir motivo à toa.
    if(!perm.pode_editar&&perm.precisa_liberacao&&perm.pode_liberar&&!liberar&&podeGerarPedido(o)){setPainelPedido(o);return;}
    if(!perm.pode_editar){
      if(perm.precisa_liberacao && !perm.pode_liberar){
        setMsg('🔒 '+perm.motivo+'. Peça a um gestor para liberar a edição.');
        setTimeout(()=>setMsg(""),5000);
        return;
      }
      if(!perm.precisa_liberacao){
        setMsg('🔒 '+perm.motivo);
        setTimeout(()=>setMsg(""),5000);
        return;
      }
      // precisa_liberacao && pode_liberar: prompt motivo e libera
      const motivo=prompt('Motivo da liberação da edição (opcional):','Revisão solicitada pelo cliente');
      if(motivo===null)return;
      const{data:lib,error}=await supabase.rpc('fn_orcamento_liberar_edicao',{p_orcamento_id:o.id,p_motivo:motivo||null});
      if(error){setMsg(erroAmigavel(error,'Não foi possível liberar a edição do orçamento. Tente de novo.'));return;}
      const r=lib as {ok:boolean;erro?:string}|null;
      if(!r||r.ok===false){setMsg('Não foi possível liberar a edição do orçamento. Tente de novo.');return;}
      const perm2=await carregarPerm(o);
      if(!perm2||!perm2.pode_editar){setMsg('Falha ao reabrir após liberação.');return;}
      setPermEdit(perm2);
    }
    setEditing(o);setForm({...o,observacoes:o.observacoes||OBS_PADRAO});
    const{data:itensData}=await supabase.from("erp_orcamentos_itens").select("*").eq("orcamento_id",o.id).order("ordem");
    setItens((itensData||[]).map(i=>({
      ...i,
      tipo_item:(i.tipo_item==='servico'?'servico':i.tipo_item==='despesa'?'despesa':'produto') as 'produto'|'servico'|'despesa',
      _srv_eng: !i.avulso && i.tipo_item==='servico' && Number(i.preco_custo||0)>0, // serviço com custo = engenharia (BDI)
      categoria_despesa:i.categoria_despesa??null, frente:i.frente??null, reembolsavel:i.reembolsavel??null,
      avulso:i.avulso??false,
      quantidade:Number(i.quantidade),preco_unitario:Number(i.preco_unitario),
      desconto_percentual:Number(i.desconto_percentual),desconto_valor:Number(i.desconto_valor),
      subtotal:Number(i.subtotal),
      bdi_percentual:i.bdi_percentual!=null?Number(i.bdi_percentual):undefined,
      margem_percentual:i.margem_percentual!=null?Number(i.margem_percentual):undefined,
      aliquota_iss:i.aliquota_iss!=null?Number(i.aliquota_iss):undefined,
    })));
    setDividirFrente((itensData||[]).some(i=>(i.frente??'').trim()!=='')); // reabre já dividido se tiver frente gravada
    setBuscaCliente(o.cliente_nome||'');
    setShowForm(true);
  };

  const selecionarCliente=(c:any)=>{
    setForm({...form,cliente_id:c.id,cliente_nome:c.nome_fantasia||c.razao_social,cliente_cnpj:c.cpf_cnpj,cliente_email:c.email,cliente_telefone:c.telefone});
    setBuscaCliente(c.nome_fantasia||c.razao_social);
    setShowBuscaCliente(false);
  };

  // Logo da gestora/cliente por orçamento: bucket público company-assets (mesmo padrão do logo da empresa). PNG/JPG/SVG ≤ 2 MB.
  async function enviarLogo(parte:"gestora"|"cliente", file:File){
    const cid = editing?.company_id || clientesBusca.find(c=>c.id===form.cliente_id)?.company_id || companyIdParaCadastro;
    if(!cid){setMsg("❌ Escolha a empresa antes de enviar o logo.");return;}
    if(!/^image\/(png|jpe?g|svg\+xml)$/.test(file.type)){setMsg("❌ O logo deve ser PNG, JPG ou SVG.");return;}
    if(file.size>2*1024*1024){setMsg("❌ O logo pode ter até 2 MB.");return;}
    setLogoBusy(parte);
    try{
      const ext=(file.name.split(".").pop()||"png").toLowerCase();
      // a política do bucket exige a EMPRESA como 1ª pasta (company-assets/<empresa>/...); 'orcamentos/<empresa>' era barrado pela RLS.
      const path=`${cid}/orcamentos/${parte}-${Date.now()}.${ext}`;
      const up=await supabase.storage.from("company-assets").upload(path,file,{upsert:true,contentType:file.type});
      if(up.error){setMsg("❌ "+erroAmigavel(up.error,"Não foi possível enviar o logo."));return;}
      const pub=supabase.storage.from("company-assets").getPublicUrl(path);
      setForm(f=>({...f,[parte==="gestora"?"gestora_logo_url":"cliente_logo_url"]:pub.data.publicUrl}));
    } finally { setLogoBusy(null); }
  }

  const selecionarProduto=(idx:number,p:any)=>{
    const novosItens=[...itens];
    novosItens[idx]={...novosItens[idx],produto_id:p.id,produto_codigo:p.codigo,produto_nome:p.nome,unidade:p.unidade||'UN',preco_unitario:Number(p.preco_venda)||0,preco_custo:Number(p.preco_custo)||0};
    recalcularItem(idx,novosItens);
    setBuscaProduto(null);
  };

  // CEO 26/11: adicionar produto/serviço = busca unificada (adicionarPorBusca). Só o omisso (texto livre)
  // tem botão próprio, na seção de omissos.
  const addItemDespesa=()=>setItens([...itens,{...EMPTY_ITEM_DESPESA,ordem:itens.length+1}]);
  // CEO 01/12 · item avulso (texto livre) no orçamento PRINCIPAL. Opcionalmente já nasce com a descrição digitada
  // na busca ("Usar '<texto>' como item avulso"). Natureza padrão Serviço — a pessoa troca para Produto na linha.
  const addItemAvulso=(descricaoInicial?:string)=>setItens(prev=>[...prev,{...EMPTY_ITEM_AVULSO,ordem:prev.length+1,produto_nome:(descricaoInicial||'').slice(0,255)}]);
  // troca a natureza (Serviço ⇄ Produto) de uma linha avulsa, zerando os ids de cadastro (sempre livre).
  const alterarNaturezaAvulso=(idx:number,natureza:'servico'|'produto')=>setItens(prev=>prev.map((it,i)=>i===idx?{...it,tipo_item:natureza,avulso:true,servico_id:undefined,produto_id:undefined,_srv_eng:false,unidade:it.unidade||'un'}:it));
  // Serviço de ENGENHARIA (RD-26): consome a v_projetos_bdi_impacto — custo do BOM, BDI do catálogo e
  // preço de venda (= custo × (1+BDI)) já calculados pelo "cérebro" do BDI. Não recalcula BDI aqui; só
  // usa. Fallback: se o serviço não estiver na view (BOM incompleto), usa o BDI padrão da empresa.
  const selecionarServicoEng=async(idx:number,s:ServicoEngSelecionado)=>{
    const cid=companyIdParaCadastro;
    let custo=Number(s.custo_unitario_total)||0;
    let bdi=bdiPct;
    let preco=Math.round(custo*(1+bdi/100)*100)/100;
    if(cid){
      const{data:v}=await supabase.from('v_projetos_bdi_impacto')
        .select('custo,bdi_total_pct,preco_venda,margem_aparente_pct')
        .eq('company_id',cid).eq('servico_id',s.id).maybeSingle();
      if(v){
        custo=Number(v.custo)||custo;
        bdi=Number(v.bdi_total_pct)||bdi;
        preco=Number(v.preco_venda)||Math.round(custo*(1+bdi/100)*100)/100;
      }
    }
    const novosItens=[...itens];
    novosItens[idx]={
      ...novosItens[idx],
      tipo_item:'servico', _srv_eng:true,
      servico_id:s.id, servico_codigo:s.codigo ?? '', servico_descricao:s.nome,
      produto_nome:s.nome, unidade:s.unidade || 'UN',
      preco_custo:custo, preco_unitario:preco, bdi_percentual:Math.round(bdi*100)/100,
    };
    recalcularItem(idx,novosItens); // recalcularItem deriva margem_percentual de (preço-custo)/preço
  };
  // FIX4 · editar o BDI% de um item recalcula o preço de venda na hora: preco = custo × (1 + BDI/100).
  const alterarBdiItem=(idx:number,bdiNovo:number)=>{
    const novos=[...itens]; const it=novos[idx];
    const custo=Number(it.preco_custo)||0;
    it.bdi_percentual=bdiNovo;
    it.preco_unitario=Math.round(custo*(1+bdiNovo/100)*100)/100;
    recalcularItem(idx,novos);
  };
  const limparServicoEng=(idx:number)=>{
    const novosItens=[...itens];
    novosItens[idx]={...novosItens[idx],servico_id:undefined,servico_codigo:'',servico_descricao:'',produto_nome:'',preco_custo:0,preco_unitario:0};
    setItens(novosItens);
  };
  const selecionarServico=(idx:number,s:ServicoSelecionado)=>{
    const novosItens=[...itens];
    novosItens[idx]={
      ...novosItens[idx],
      tipo_item:'servico',
      servico_id:s.id,
      servico_codigo:s.codigo ?? '',
      servico_descricao:s.descricao_resumida,
      produto_nome:s.descricao_resumida, // pra exibicao + filtro de "valido"
      unidade:'SV',
      preco_unitario:Number(s.valor_unitario ?? 0),
      // ISS: pré-preenche com o do cadastro (default), editável ali → vira override do item.
      aliquota_iss:s.aliquota_iss!=null?Number(s.aliquota_iss):undefined,
      _srv_aliquota_padrao:s.aliquota_iss!=null?Number(s.aliquota_iss):undefined,
    };
    recalcularItem(idx,novosItens);
  };
  const limparServico=(idx:number)=>{
    const novosItens=[...itens];
    novosItens[idx]={...novosItens[idx],servico_id:undefined,servico_codigo:'',servico_descricao:'',produto_nome:''};
    setItens(novosItens);
  };
  // Busca unificada: cria a linha do tipo certo e deixa o efeito abaixo chamar o selecionar* correspondente
  // (reuso exato da lógica de preço/BDI/ISS já existente — não recria nada).
  const adicionarPorBusca=(r:ResultadoBusca)=>{
    const idx=itens.length;
    const base = r.tipo==='produto'?EMPTY_ITEM : r.tipo==='catalogo'?EMPTY_ITEM_SERVICO_ENG : EMPTY_ITEM_SERVICO;
    setItens(prev=>[...prev,{...base,ordem:prev.length+1}]);
    setPendingPick({idx,r});
  };
  useEffect(()=>{
    if(!pendingPick)return;
    const {idx,r}=pendingPick;
    if(itens.length>idx){
      if(r.tipo==='produto')selecionarProduto(idx,r.produto);
      else if(r.tipo==='servico')selecionarServico(idx,r.servico);
      else selecionarServicoEng(idx,r.eng);
      setPendingPick(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[itens,pendingPick]);
  const removerItem=(idx:number)=>setItens(itens.filter((_,i)=>i!==idx).map((it,i)=>({...it,ordem:i+1})));
  // Reordenar (CEO 26/11): sobe/desce o item trocando com o vizinho do MESMO grupo (principal × omisso),
  // para não misturar as seções. A ordem do array é a que o salvar grava em `ordem` (idx+1).
  const moverItem=(idx:number,dir:-1|1)=>{
    setItens(prev=>{
      const arr=[...prev];
      if(idx<0||idx>=arr.length)return prev;
      const ehDespesa=arr[idx].tipo_item==='despesa';
      let j=idx+dir;
      while(j>=0&&j<arr.length&&((arr[j].tipo_item==='despesa')!==ehDespesa))j+=dir;
      if(j<0||j>=arr.length)return prev;
      [arr[idx],arr[j]]=[arr[j],arr[idx]];
      return arr.map((it,i)=>({...it,ordem:i+1}));
    });
  };
  // Arrastar (CEO 26/11): move o item de `from` para `to` SÓ dentro da mesma seção (principal × omisso),
  // igual aos botões ▲/▼; regrava ordem. Pointer events (mouse + toque), pegando no "pega" (⠿).
  const reordenarArrastar=(from:number,to:number)=>{
    setItens(prev=>{
      if(from===to||from<0||to<0||from>=prev.length||to>=prev.length)return prev;
      if((prev[from].tipo_item==='despesa')!==(prev[to].tipo_item==='despesa'))return prev; // não cruza seção
      const arr=[...prev];
      const [m]=arr.splice(from,1);
      arr.splice(to,0,m);
      return arr.map((it,i)=>({...it,ordem:i+1}));
    });
  };
  const [arrasto,setArrasto]=useState<{from:number;over:number}|null>(null);
  // CEO 01/12 · "Salvar no catálogo": abre o cadastro (produto/serviço) preenchido a partir da linha avulsa.
  const [salvarCat,setSalvarCat]=useState<{idx:number;natureza:'servico'|'produto'}|null>(null);
  // depois de salvo, a linha deixa de ser avulsa e passa a apontar para o cadastro (nunca cadastra sozinho).
  const linkarCadastro=(idx:number,natureza:'servico'|'produto',novoId?:string)=>{
    setSalvarCat(null);
    if(!novoId){return;}
    setItens(prev=>prev.map((it,i)=>i===idx?{...it,avulso:false,tipo_item:natureza,_srv_eng:false,
      ...(natureza==='servico'?{servico_id:novoId,servico_descricao:it.servico_descricao||it.produto_nome}:{produto_id:novoId})}:it));
    setMsg('✅ Item salvo no catálogo e vinculado à linha do orçamento.');
  };
  const arrastoRef=useRef<{from:number;over:number}|null>(null);
  const iniciarArrasto=(e:React.PointerEvent,idx:number)=>{
    e.preventDefault();
    try{(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);}catch{/* sem suporte */}
    arrastoRef.current={from:idx,over:idx};
    setArrasto({from:idx,over:idx});
    const mover=(ev:PointerEvent)=>{
      const alvo=(document.elementFromPoint(ev.clientX,ev.clientY) as HTMLElement|null)?.closest('[data-item-idx]') as HTMLElement|null;
      if(!alvo)return;
      const over=Number(alvo.getAttribute('data-item-idx'));
      if(Number.isNaN(over))return;
      const a=arrastoRef.current; if(!a||a.over===over)return;
      arrastoRef.current={from:a.from,over}; setArrasto({from:a.from,over});
    };
    const soltar=()=>{
      document.removeEventListener('pointermove',mover);
      document.removeEventListener('pointerup',soltar);
      const a=arrastoRef.current; arrastoRef.current=null; setArrasto(null);
      if(a&&a.over!==a.from)reordenarArrastar(a.from,a.over);
    };
    document.addEventListener('pointermove',mover);
    document.addEventListener('pointerup',soltar);
  };
  
  const atualizarItem=(idx:number,campo:keyof ItemOrc,valor:any)=>{
    const novosItens=[...itens];
    (novosItens[idx] as any)[campo]=valor;
    recalcularItem(idx,novosItens);
  };

  const recalcularItem=(idx:number,arr:ItemOrc[])=>{
    const it=arr[idx];
    const bruto=(Number(it.quantidade)||0)*(Number(it.preco_unitario)||0);
    const descPct=bruto*(Number(it.desconto_percentual)||0)/100;
    it.subtotal=Math.max(bruto-descPct-(Number(it.desconto_valor)||0),0);
    if(it.preco_custo&&it.preco_custo>0&&it.preco_unitario>0){
      it.margem_percentual=Math.round(((it.preco_unitario-it.preco_custo)/it.preco_unitario)*1000)/10;
    }
    setItens(arr);
  };

  const totalItens=useMemo(()=>itens.reduce((s,i)=>s+i.subtotal,0),[itens]);
  const totalFinal=useMemo(()=>{
    const descPct=totalItens*(Number(form.desconto_percentual)||0)/100;
    return Math.max(totalItens-descPct-(Number(form.desconto_valor)||0)+(Number(form.acrescimo_valor)||0)+(Number(form.frete_valor)||0),0);
  },[totalItens,form.desconto_percentual,form.desconto_valor,form.acrescimo_valor,form.frete_valor]);

  const salvar=async()=>{
    if(!form.cliente_id&&!form.cliente_nome){setMsg("❌ Selecione um cliente.");return;}
    // avulso: válido pela descrição (produto_nome), não pelo id de cadastro
    const itensValidosCheck = itens.filter(i => i.avulso ? !!(i.produto_nome||'').trim() : (i.tipo_item==='servico' ? !!i.servico_id : !!i.produto_nome));
    // CEO 01/12: o aviso diz POR QUE não salva, item a item (1-based pela posição na lista).
    const problemasItens:string[]=[];
    itens.forEach((it,i)=>{
      if(!it.avulso) return;
      const n=i+1;
      if(!(it.produto_nome||'').trim()) problemasItens.push(`Item ${n} (avulso): falta a descrição`);
      if(!(Number(it.quantidade)>0)) problemasItens.push(`Item ${n}: quantidade precisa ser maior que zero`);
      const d=Number(it.desconto_percentual)||0;
      if(d<0||d>100) problemasItens.push(`Item ${n}: desconto entre 0 e 100%`);
      if((it.produto_nome||'').length>255) problemasItens.push(`Item ${n}: a descrição passa de 255 caracteres`);
    });
    if(problemasItens.length){setMsg('❌ Não dá para salvar: '+problemasItens.join(' · '));return;}
    // Tryo #264 · orçamento feito FORA do sistema: basta o PDF (sem lista de itens). Com PDF escolhido agora ou já
    // anexado, não exige item; sem PDF, continua exigindo pelo menos um item.
    const temPdf = !!pdfNovo || !!editing?.pdf_anexo_path;
    if(itensValidosCheck.length===0&&!temPdf){setMsg("❌ Adicione pelo menos um item (produto ou serviço) — ou anexe o PDF do orçamento feito fora do sistema.");return;}

    // Em modo consolidado, usa a empresa do cliente selecionado (se tiver) ou a primeira
    const clienteSel = clientesBusca.find(c=>c.id===form.cliente_id);
    const companyIdOrc = editing?.company_id || clienteSel?.company_id || companyIdParaCadastro;
    
    if(!companyIdOrc){setMsg("❌ Não foi possível determinar a empresa.");return;}
    // CEO 01/12: o aviso tem de dizer POR QUE não salva. Confere antes os campos com tamanho máximo no banco.
    const problemas=problemasTamanhoOrc(form);
    if(problemas.length){setMsg("❌ Não dá para salvar o orçamento: "+problemas.join(" · "));return;}

    const dadosOrc={
      company_id:companyIdOrc,
      numero:form.numero,
      versao:form.versao||1,
      cliente_id:form.cliente_id,cliente_nome:form.cliente_nome,cliente_cnpj:(form.cliente_cnpj||'').replace(/\D/g,''),
      cliente_email:form.cliente_email,cliente_telefone:form.cliente_telefone,
      // Logos das 3 partes (nullable; proposta sem gestora/logo segue como antes)
      gestora_nome:form.gestora_nome||null, gestora_logo_url:form.gestora_logo_url||null,
      gestora_cadastro_id:form.gestora_cadastro_id||null, cliente_logo_url:form.cliente_logo_url||null,
      data_emissao:form.data_emissao,data_validade:form.data_validade,
      data_previsao_faturamento:form.data_previsao_faturamento||null,
      status:form.status||'rascunho',
      vendedor_nome:form.vendedor_nome,comissao_percentual:Number(form.comissao_percentual)||0,
      condicao_pagamento:form.condicao_pagamento,prazo_entrega_dias:Number(form.prazo_entrega_dias)||0,
      forma_pagamento:form.forma_pagamento,
      // #13250 · % de entrada: só 30/40/50 (múltiplos de 10, mín. 30, máx. 50); vazio/inválido = sem entrada
      entrada_percentual:[30,40,50].includes(Number(form.entrada_percentual))?Number(form.entrada_percentual):null,
      // #13250 fatia 2 · parcelas do restante: 1..60 (de 30 em 30 dias); vazio/inválido = à vista
      parcelas_qtd:Number(form.parcelas_qtd)>=1?Math.min(Number(form.parcelas_qtd),60):null,
      frete_tipo:form.frete_tipo,frete_valor:Number(form.frete_valor)||0,
      desconto_percentual:Number(form.desconto_percentual)||0,
      desconto_valor:Number(form.desconto_valor)||0,
      acrescimo_valor:Number(form.acrescimo_valor)||0,
      subtotal:totalItens,total:totalFinal,
      observacoes:form.observacoes,texto_proposta:form.texto_proposta,
      // #82③ · este orçamento é de obra? controla a criação automática da obra no Hub (trigger condicional)
      eh_obra:form.eh_obra??null,
      // #5165 · condição de permuta (percentual só vale quando marcada)
      eh_permuta:!!form.eh_permuta,
      permuta_percentual:form.eh_permuta?(form.permuta_percentual===null||form.permuta_percentual===undefined||(form.permuta_percentual as unknown)===''?null:Math.min(100,Math.max(0,Number(form.permuta_percentual)||0))):null,
    };

    let orcId=editing?.id;
    let hashSalvo:string|null=editing?.hash_publico||null;
    if(editing){
      // #6730 · orçamento feito FORA (só PDF, sem itens): o valor vem do "Salvar valor" do anexo (fn_orcamento_anexar_pdf).
      // O total calculado dos itens seria 0 e apagaria esse valor — então, sem itens, não regrava subtotal/total.
      const somentePdfSemItens = itensValidosCheck.length===0 && !!editing.pdf_anexo_path;
      const dadosUpd:Record<string,unknown>={...dadosOrc};
      if(somentePdfSemItens){delete dadosUpd.subtotal;delete dadosUpd.total;}
      const{error}=await supabase.from("erp_orcamentos").update(dadosUpd).eq("id",editing.id);
      if(error){setMsg("❌ Não foi possível salvar o orçamento: "+motivoErroOrc(error,form));return;}
    }else{
      const{data,error}=await supabase.from("erp_orcamentos").insert(dadosOrc).select().single();
      if(error){setMsg("❌ Não foi possível criar o orçamento: "+motivoErroOrc(error,form));return;}
      orcId=data.id;
      // O banco gera o hash_publico no INSERT (default): guarda para o painel de envio não tentar gerar outro.
      hashSalvo=(data as {hash_publico?:string|null}).hash_publico??null;
    }

    // Salvar itens.
    // Para orcamento EXISTENTE nao-rascunho: usa fn_orcamento_salvar_itens (valida trava + consome liberacao + log).
    // Para criacao nova ou rascunho: delete+insert direto (caminho antigo).
    if(orcId){
      const usaRpc = !!editing && (editing.status && editing.status !== 'rascunho');
      const itensValidos=itens
        .filter(i => i.avulso ? !!(i.produto_nome||'').trim() : (i.tipo_item==='servico' ? !!i.servico_id : !!i.produto_nome))
        // CEO 26/11: grava os omissos (despesa) DEPOIS dos itens principais (ordem), p/ a proposta
        // listar o orçamento principal e depois os omissos. Estável dentro de cada grupo.
        .sort((a,b)=>(a.tipo_item==='despesa'?1:0)-(b.tipo_item==='despesa'?1:0));
      if(usaRpc){
        const payload=itensValidos.map(i=>({
          tipo_item:i.tipo_item,
          avulso:!!i.avulso,
          produto_id:(i.tipo_item==='produto'&&!i.avulso)?i.produto_id:null,
          produto_codigo:(i.tipo_item==='produto'&&!i.avulso)?i.produto_codigo:null,
          // avulso (qualquer natureza) guarda a descrição em produto_nome — é o que a proposta pública mostra
          produto_nome:(i.tipo_item==='produto'||i.tipo_item==='despesa'||i.avulso)?i.produto_nome:null,
          produto_descricao:(i.tipo_item==='produto'&&!i.avulso)?i.produto_descricao:null,
          servico_id:(i.tipo_item==='servico'&&!i.avulso)?i.servico_id:null,
          servico_codigo:(i.tipo_item==='servico'&&!i.avulso)?i.servico_codigo:null,
          servico_descricao:i.tipo_item==='servico'?(i.servico_descricao || i.produto_nome):null,
          unidade:i.unidade,quantidade:i.quantidade,preco_unitario:i.preco_unitario,preco_custo:i.preco_custo,
          desconto_percentual:i.desconto_percentual,desconto_valor:i.desconto_valor,observacoes:i.observacoes,
          margem_percentual:i.margem_percentual,bdi_percentual:i.bdi_percentual,
          aliquota_iss:i.tipo_item==='servico'?(i.aliquota_iss ?? null):null,
          iss_retido:i.tipo_item==='servico'?(i.iss_retido ?? null):null,
          setor_id:i.setor_id ?? null, centro_custo_id:i.centro_custo_id ?? null,
          categoria_despesa:i.tipo_item==='despesa'?(i.categoria_despesa||null):null,
          frente:(i.frente||'').trim()||null,
          reembolsavel:i.tipo_item==='despesa'?(i.reembolsavel??false):null,
        }));
        const{data:rpc,error:rpcErr}=await supabase.rpc('fn_orcamento_salvar_itens',{p_orcamento_id:orcId,p_itens:payload});
        if(rpcErr){setMsg('Erro ao salvar itens: '+rpcErr.message);return;}
        const r=rpc as {ok:boolean;erro?:string}|null;
        if(!r||r.ok===false){setMsg('Erro ao salvar itens: '+(r?.erro||'falha'));return;}
      } else {
        await supabase.from("erp_orcamentos_itens").delete().eq("orcamento_id",orcId);
        const insertItens=itensValidos.map((i,idx)=>({
          orcamento_id:orcId,company_id:companyIdOrc,ordem:idx+1,
          tipo_item:i.tipo_item,
          avulso:!!i.avulso,
          produto_id:(i.tipo_item==='produto'&&!i.avulso)?i.produto_id:null,
          produto_codigo:(i.tipo_item==='produto'&&!i.avulso)?i.produto_codigo:null,
          produto_nome:(i.tipo_item==='produto'||i.tipo_item==='despesa'||i.avulso)?i.produto_nome:null,
          produto_descricao:(i.tipo_item==='produto'&&!i.avulso)?i.produto_descricao:null,
          servico_id:(i.tipo_item==='servico'&&!i.avulso)?i.servico_id:null,
          servico_codigo:(i.tipo_item==='servico'&&!i.avulso)?i.servico_codigo:null,
          servico_descricao:i.tipo_item==='servico'?(i.servico_descricao || i.produto_nome):null,
          unidade:i.unidade,quantidade:i.quantidade,preco_unitario:i.preco_unitario,preco_custo:i.preco_custo,
          desconto_percentual:i.desconto_percentual,desconto_valor:i.desconto_valor,subtotal:i.subtotal,
          margem_percentual:i.margem_percentual,bdi_percentual:i.bdi_percentual,observacoes:i.observacoes,
          aliquota_iss:i.tipo_item==='servico'?(i.aliquota_iss ?? null):null,
          iss_retido:i.tipo_item==='servico'?(i.iss_retido ?? null):null,
          valor_iss:i.tipo_item==='servico'&&(i.aliquota_iss??0)>0?Math.round(i.subtotal*(i.aliquota_iss??0)/100*100)/100:null,
          setor_id:i.setor_id ?? null, centro_custo_id:i.centro_custo_id ?? null,
          categoria_despesa:i.tipo_item==='despesa'?(i.categoria_despesa||null):null,
          frente:(i.frente||'').trim()||null,
          reembolsavel:i.tipo_item==='despesa'?(i.reembolsavel??false):null,
        }));
        if(insertItens.length>0)await supabase.from("erp_orcamentos_itens").insert(insertItens);
      }
    }

    // Log no histórico
    await supabase.from("erp_orcamento_historico").insert({
      orcamento_id:orcId,company_id:companyIdOrc,
      evento:editing?'editado':'criado',
      detalhe:`${editing?'Atualizado':'Criado'} — Total ${fmtR(totalFinal)}`,
    });

    // Tryo #264 · PDF escolhido na criação: sobe para crm-anexos e grava pela RPC oficial (fn_orcamento_anexar_pdf)
    let avisoPdf="";
    if(!editing&&pdfNovo&&orcId){
      try{
        const safe=pdfNovo.name.replace(/[^\w.\-]+/g,"_").slice(-80);
        const pdfPath=`${companyIdOrc}/orcamentos/${orcId}/${Date.now()}-${safe}`;
        const up=await supabase.storage.from("crm-anexos").upload(pdfPath,pdfNovo,{upsert:false,contentType:"application/pdf"});
        if(up.error)throw new Error(up.error.message);
        const vNum=pdfValor.trim()===""?null:Number(pdfValor.replace(/\./g,"").replace(",","."));
        const{data:rp,error:ep}=await supabase.rpc("fn_orcamento_anexar_pdf",{p_orcamento_id:orcId,p_path:pdfPath,p_valor:vNum!=null&&Number.isFinite(vNum)?vNum:null});
        if(ep||!(rp as {ok?:boolean}|null)?.ok)throw new Error(ep?.message||"não gravou");
      }catch{avisoPdf=" (o PDF não subiu — abra o orçamento e anexe de novo)";}
    }
    setPdfNovo(null);setPdfValor("");

    setMsg(`✅ Orçamento ${form.numero} ${editing?'atualizado':'criado'}!${avisoPdf}`);
    // Finalização (CEO 24/11): oferece imprimir/enviar. Salvar já está feito; enviar é opcional.
    if(orcId)setFinalizarOrc({id:String(orcId),numero:String(form.numero||""),hash_publico:hashSalvo||form.hash_publico||null,company_id:String(companyIdOrc),cliente_id:form.cliente_id||null,cliente_nome:form.cliente_nome||null,cliente_email:form.cliente_email||null,cliente_telefone:form.cliente_telefone||null});
    setShowForm(false);setEditing(null);setPermEdit(null);loadOrcamentos();
    setTimeout(()=>setMsg(""),3000);
  };

  const mudarStatus=async(o:Orcamento,novoStatus:string)=>{
    const update:any={status:novoStatus};
    if(novoStatus==='aprovado')update.data_aprovacao=new Date().toISOString();
    if(novoStatus==='recusado')update.data_recusa=new Date().toISOString();
    // Enviar: garante o hash público (link do cliente). enviado_em não existe como coluna —
    // o histórico abaixo já timestampa o envio (RD-44: não escrever em coluna inexistente).
    if(novoStatus==='enviado'&&!o.hash_publico){
      // hash_publico é varchar(32) no banco: 40 caracteres derrubava o update ("não foi possível gerar o link").
      update.hash_publico=crypto.randomUUID().replace(/-/g,"");
    }
    await supabase.from("erp_orcamentos").update(update).eq("id",o.id);
    await supabase.from("erp_orcamento_historico").insert({
      orcamento_id:o.id,company_id:o.company_id,evento:`status_${novoStatus}`,detalhe:`Status alterado para ${STATUS_CFG[novoStatus]?.label}`
    });
    // #9473 · ao enviar o orçamento, a oportunidade vinculada (Hub) saía de "Orçando" para
    // "Proposta enviada" só no arrasto manual do Kanban — ficava presa em Orçando. Agora o envio
    // avança a etapa automaticamente. Só avança quando AINDA está em "orcando" (não regride
    // negociação/ganho/perdido) e usa a RPC oficial fn_crm_mover_etapa (RLS + histórico "etapa_mudou").
    let avisoKanban="";
    if(novoStatus==='enviado'){
      const{data:op}=await supabase.from('erp_crm_oportunidade')
        .select('id').eq('orcamento_id',o.id).eq('etapa','orcando').is('deleted_at',null).limit(1).maybeSingle();
      if(op?.id){
        const{data:mv}=await supabase.rpc('fn_crm_mover_etapa',{p_id:op.id,p_etapa:'proposta_enviada',p_motivo_perda:null});
        if((mv as {ok?:boolean}|null)?.ok)avisoKanban=" · oportunidade movida para Proposta enviada no Kanban";
      }
    }
    setMsg(`✅ Status alterado para ${STATUS_CFG[novoStatus]?.label}${avisoKanban}`);
    loadOrcamentos();
    setTimeout(()=>setMsg(""),3000);
  };

  const linkPublico=(o:Orcamento)=>`${APP_URL}/orcamento/${o.hash_publico}`;

  const copiarLinkPublico=(o:Orcamento)=>{
    navigator.clipboard.writeText(linkPublico(o));
    setMsg(`✅ Link copiado: ${linkPublico(o)}`);
    setTimeout(()=>setMsg(""),3000);
  };

  // Compartilha a proposta por WhatsApp (o vendedor escolhe o contato). Só o link do hash — Pilar 2.
  const enviarWhatsApp=(o:Orcamento)=>{
    const texto=`Olá! Segue a proposta ${o.numero}: ${linkPublico(o)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`,"_blank");
  };

  // Abre a MESMA página pública que o cliente vê (não recria — RD-52/#674).
  const verComoCliente=(o:Orcamento)=>window.open(linkPublico(o),"_blank");

  const duplicar=async(o:Orcamento)=>{
    const{data:numero}=await supabase.rpc('next_orcamento_numero',{p_company_id:o.company_id});
    // #3269/Tryo: a nova versão também segue a validade padrão DA EMPRESA (orcamento_config_empresa.validade_dias),
    // não um fixo de 15 dias — mesma regra do cadastro de um orçamento novo.
    const validadeDias=await getValidadeDias(o.company_id);
    const novoOrc={...o,id:undefined,numero,versao:(o.versao||1)+1,status:'rascunho',data_emissao:new Date().toISOString().slice(0,10),data_validade:addDias(validadeDias),data_aprovacao:null,data_recusa:null,pedido_id:null,convertido_em:null,created_at:undefined,updated_at:undefined};
    const{data:novo,error}=await supabase.from("erp_orcamentos").insert(novoOrc).select().single();
    if(error){setMsg("❌ Não foi possível duplicar o orçamento: "+motivoErroOrc(error,novoOrc));return;}
    // Copiar itens
    const{data:itensAnt}=await supabase.from("erp_orcamentos_itens").select("*").eq("orcamento_id",o.id);
    if(itensAnt&&itensAnt.length>0){
      const novosItens=itensAnt.map(i=>({...i,id:undefined,orcamento_id:novo.id,created_at:undefined,updated_at:undefined}));
      await supabase.from("erp_orcamentos_itens").insert(novosItens);
    }
    setMsg(`✅ Orçamento duplicado como ${numero}`);
    loadOrcamentos();
    setTimeout(()=>setMsg(""),3000);
  };

  // #6723 · excluir orçamento (RD-98 critério g): exclusão LÓGICA e rastreável via RPC fn_orcamento_excluir
  // (SECURITY DEFINER, guarda por empresa, exige motivo, grava em audit_log_global). A RPC recusa orçamento
  // que já virou pedido — documento financeiro não se apaga. Nunca é DELETE físico (deleted_at + motivo_exclusao).
  const excluir=async(o:Orcamento)=>{
    if(o.status==='convertido'||o.pedido_id){setMsg("❌ Orçamento já virou pedido — não pode ser excluído.");setTimeout(()=>setMsg(""),4000);return;}
    const motivo=window.prompt(`Excluir o orçamento ${o.numero}? Ele sai da lista mas fica no histórico (exclusão rastreável).\n\nInforme o motivo da exclusão:`);
    if(motivo===null)return;
    if(!motivo.trim()){setMsg("❌ Informe o motivo da exclusão.");setTimeout(()=>setMsg(""),4000);return;}
    const{data,error}=await supabase.rpc('fn_orcamento_excluir',{p_orcamento_id:o.id,p_motivo:motivo.trim()});
    const res=data as {ok:boolean;erro?:string;numero?:string}|null;
    if(error||!res?.ok){setMsg("❌ "+(res?.erro||"Não foi possível excluir. Tente de novo; se continuar, fale com o suporte."));setTimeout(()=>setMsg(""),5000);return;}
    setMsg(`🗑️ Orçamento ${res.numero||o.numero} excluído.`);
    loadOrcamentos();
    setTimeout(()=>setMsg(""),3000);
  };

  // #6723 · exclui em lote reusando a MESMA RPC guardada fn_orcamento_excluir (soft-delete rastreável, por empresa).
  // Cada orçamento é tratado individualmente: o que já virou pedido/obra fica de fora e a tela mostra o motivo.
  const excluirSelecionados=async()=>{
    const ids=Array.from(selExcluir);
    if(ids.length===0)return;
    const motivo=motivoLote.trim();
    if(!motivo){setMsg("❌ Informe o motivo da exclusão.");setTimeout(()=>setMsg(""),4000);return;}
    setExcluindoLote(true);
    let apagados=0; const ignorados:string[]=[];
    for(const o of filtrados.filter(x=>selExcluir.has(x.id))){
      const{data,error}=await supabase.rpc('fn_orcamento_excluir',{p_orcamento_id:o.id,p_motivo:motivo});
      const res=data as {ok:boolean;erro?:string}|null;
      if(error||!res?.ok){ignorados.push(`${o.numero} (${res?.erro||"erro"})`);}
      else{apagados++;}
    }
    setExcluindoLote(false);setConfirmaExcluir(false);setMotivoLote("");
    setSelExcluir(new Set());
    setMsg(`🗑️ ${apagados} orçamento(s) excluído(s).`+(ignorados.length?` Ficaram de fora ${ignorados.length}: ${ignorados.join('; ')}`:''));
    loadOrcamentos();
    setTimeout(()=>setMsg(""),6000);
  };

  const filtrados=useMemo(()=>{
    let r=orcamentos;
    if(filtroStatus!=="todos")r=r.filter(o=>o.status===filtroStatus);
    if(busca.trim()){
      const b=busca.toLowerCase();
      r=r.filter(o=>(o.numero||'').toLowerCase().includes(b)||(o.cliente_nome||'').toLowerCase().includes(b)||(o.cliente_cnpj||'').includes(b.replace(/\D/g,'')));
    }
    if(oportFiltroOrcIds!==null)r=r.filter(o=>oportFiltroOrcIds.includes(o.id)); // F2.7 · recorte por oportunidades da coluna
    if(filtroVinculo==='sem_oport')r=r.filter(o=>!linkedOrcIds.has(o.id));       // F2.7 · só os sem oportunidade
    if(filtroMeus)r=r.filter(o=>!!meuId&&o.orcamentista_id===meuId);              // #3270 · só os meus
    return r;
  },[orcamentos,filtroStatus,busca,oportFiltroOrcIds,filtroVinculo,linkedOrcIds,filtroMeus,meuId]);

  // F2.7 · "Total ativos" deixa de contar rascunho: Ativos e Rascunhos separados (achado P2).
  const kpiAtivos=orcamentos.filter(o=>!['recusado','expirado','rascunho','aguardando','em_andamento'].includes(o.status)).length;
  const kpiRascunhos=orcamentos.filter(o=>o.status==='rascunho').length;
  const kpiAprovados=orcamentos.filter(o=>o.status==='aprovado').length;
  // HUB (CEO 04/12): ao virar pedido o orçamento sai de 'aprovado' (status 'convertido'), então "Aprovados" zera.
  // Em FC Pisos os 5 orçamentos aprovados viraram pedido e o card mostrava "Aprovados 0 · Conversão 100%", confuso.
  // Card próprio "Viraram Pedido" torna o funil honesto sem esconder o que já fechou.
  const kpiConvertidos=orcamentos.filter(o=>o.status==='convertido'||!!o.pedido_id).length;
  const kpiPendentes=orcamentos.filter(o=>['enviado','visualizado'].includes(o.status)).length;
  const kpiValorPendente=orcamentos.filter(o=>['enviado','visualizado','rascunho'].includes(o.status)).reduce((s,o)=>s+Number(o.total||0),0);
  // F2 (CEO 03/12 · Tryo): UMA definição de taxa de conversão em todo o Hub — a mesma de /dashboard/projetos/propostas
  // (resumoFunil, RD-52: uma fonte, uma regra): aprovadas+viraram pedido ÷ respondidas (aprovadas+recusadas+expiradas).
  // Antes esta tela usava aprovados ÷ (tudo menos recusado/expirado), divergindo do Hub para os MESMOS orçamentos
  // (ex.: DEMO Construtora 5 aprovados + 1 enviado = 83,3% aqui × 100% no Hub). null = ninguém respondeu ainda → "—".
  const kpiTaxaConversao=resumoFunil(orcamentos.map(o=>({status:o.status,total:Number(o.total||0),data_validade:null}))).taxaAprovacao;

  // HUB (CEO 04/12 · item 4): alerta de possível orçamento duplicado — mesmo cliente e mesmo valor total em
  // orçamentos de números diferentes (ex.: FC Pisos ORC-2026-0002 e ORC-2026-0003, ambos R$ 98.165,70). Só ALERTA:
  // não bloqueia nem altera dado — o usuário decide se é duplicidade ou dois trabalhos iguais. Ignora recusado/expirado.
  const orcDupInfo=useMemo(()=>{
    const porChave=new Map<string,{id:string;numero:string}[]>();
    for(const o of orcamentos){
      if(['recusado','expirado'].includes(o.status))continue;
      const cents=Math.round(Number(o.total||0)*100);
      if(!o.cliente_id||cents<=0)continue;
      const chave=`${o.cliente_id}|${cents}`;
      const arr=porChave.get(chave)??[];arr.push({id:o.id,numero:o.numero});porChave.set(chave,arr);
    }
    const outros=new Map<string,string[]>();
    for(const grupo of porChave.values()){
      if(grupo.length<2)continue;
      for(const g of grupo)outros.set(g.id,grupo.filter(x=>x.id!==g.id).map(x=>x.numero));
    }
    return outros;
  },[orcamentos]);

  const inp:React.CSSProperties={background:BG3,border:`1px solid ${BD}`,color:TX,borderRadius:6,padding:"8px 10px",fontSize:12,outline:"none",width:"100%"};

  return(
    <div style={{minHeight:"100vh",background:BG,padding:20}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div>
          <div style={{fontSize:22,fontWeight:700,color:TX,display:'flex',alignItems:'center',gap:8}}>
            💰 Orçamentos
            <span style={{fontSize:9,padding:'2px 6px',borderRadius:4,background:GO+'20',color:GO,fontWeight:700,letterSpacing:0.5}}>v4</span>
          </div>
          <div style={{fontSize:11,color:TXD,display:"flex",alignItems:"center",gap:6}}>
            <span>Ciclo de vendas — propostas comerciais com aprovação digital</span>
            <span>·</span>
            <span style={{fontWeight:600,color:selInfo.isGroup?GO:TXM}}>
              {selInfo.tipo==='consolidado'?'📊 Todas':selInfo.tipo==='grupo'?'📁 Grupo':'🏢'} {selInfo.nome}
              {selInfo.isGroup&&` (${selInfo.count})`}
            </span>
          </div>
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          {companyIdParaCadastro && (
            <button onClick={()=>setShowNumeracao(true)} title="Configurar a numeração dos orçamentos"
              style={{padding:"8px 12px",borderRadius:8,background:"transparent",color:"#3D2314",fontSize:12,fontWeight:600,border:"1px solid rgba(61,35,20,0.15)",cursor:"pointer"}}>⚙ Numeração</button>
          )}
          <button onClick={()=>abrirNovo()} style={{padding:"8px 16px",borderRadius:8,background:"#C8941A",color:"#FFF",fontSize:12,fontWeight:600,border:"none",cursor:"pointer"}}>+ Novo Orçamento</button>
        </div>
      </div>
      {showNumeracao && companyIdParaCadastro && (
        <NumeracaoConfigModal companyId={companyIdParaCadastro} onClose={()=>setShowNumeracao(false)} />
      )}

      {msg&&<div style={{background:msg.startsWith("✅")?G+"15":msg.startsWith("❌")?R+"15":Y+"15",border:`1px solid ${msg.startsWith("✅")?G:msg.startsWith("❌")?R:Y}40`,borderRadius:8,padding:"8px 14px",marginBottom:12,fontSize:11,color:msg.startsWith("✅")?G:msg.startsWith("❌")?R:Y,cursor:"pointer"}} onClick={()=>setMsg("")}>{msg}</div>}

      {/* F2.7 · aviso honesto quando o link da coluna trouxe um recorte (e pode estar vazio) */}
      {oportFiltroAtivo && (
        <div className="no-print" style={{background:GO+"12",border:`1px solid ${GO}55`,borderRadius:8,padding:"8px 12px",marginBottom:12,fontSize:11.5,color:"#7A5A0F",display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <span>{(oportFiltroOrcIds?.length??0)===0
            ? "Nenhuma oportunidade desta etapa tem orçamento vinculado ainda. Use “+ Gerar orçamento” no card do Kanban."
            : `Mostrando só os orçamentos das oportunidades desta etapa (${oportFiltroOrcIds?.length}).`}</span>
          <button onClick={()=>router.push('/dashboard/orcamentos')} style={{border:`1px solid ${GO}`,background:"#fff",color:"#7A5A0F",borderRadius:6,padding:"3px 10px",fontSize:11,fontWeight:600,cursor:"pointer"}}>Ver todos</button>
        </div>
      )}

      {/* KPIs */}
      <div className="no-print" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:8,marginBottom:16}}>
        {[
          {l:"Ativos",v:String(kpiAtivos),c:B,icon:"📋"},
          {l:"Rascunhos",v:String(kpiRascunhos),c:TXM,icon:"📝"},
          {l:"Aguardando",v:String(kpiPendentes),c:Y,icon:"⏳"},
          {l:"Aprovados",v:String(kpiAprovados),c:G,icon:"✅"},
          {l:"Viraram Pedido",v:String(kpiConvertidos),c:GO,icon:"🎯"},
          {l:"Taxa de conversão",v:kpiTaxaConversao===null?"—":`${kpiTaxaConversao}%`,c:kpiTaxaConversao===null?TXM:kpiTaxaConversao>50?G:kpiTaxaConversao>30?Y:R,icon:"📊",ajuda:"projetos.propostas.taxa_aprovacao"},
          {l:"Valor em Negociação",v:fmtR(kpiValorPendente),c:P,icon:"💰"},
        ].map((k:{l:string;v:string;c:string;icon:string;ajuda?:string},i:number)=>(
          <div key={i} style={{background:BG2,borderRadius:10,padding:"10px 14px",border:`1px solid ${BD}`}}>
            <div style={{fontSize:8,color:TXD,textTransform:"uppercase",letterSpacing:0.5,display:"flex",alignItems:"center",gap:4}}>{k.icon} {k.l}{k.ajuda&&<AjudaCampo chave={k.ajuda} rota="/dashboard/projetos/propostas" alinhar="fim" />}</div>
            <div style={{fontSize:16,fontWeight:700,color:k.c,marginTop:2}}>{k.v}</div>
          </div>
        ))}
      </div>

      {/* Filtros */}
      <div className="no-print" style={{display:"flex",gap:8,marginBottom:12,alignItems:"center",flexWrap:"wrap"}}>
        <div style={{flex:1,minWidth:200,position:"relative"}}>
          <input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="Buscar por número, cliente, CNPJ..." style={{...inp,paddingLeft:32}}/>
          <span style={{position:"absolute",left:10,top:"50%",transform:"translateY(-50%)",fontSize:14,color:TXD}}>🔍</span>
        </div>
        <div style={{display:"flex",gap:4,flexWrap:"wrap"}}>
          <button onClick={()=>setFiltroStatus("todos")} style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroStatus==="todos"?GO:BD}`,background:filtroStatus==="todos"?GO+"12":"transparent",color:filtroStatus==="todos"?GO:TXM,cursor:"pointer",fontWeight:filtroStatus==="todos"?600:400}}>Todos</button>
          {Object.entries(STATUS_CFG).map(([k,cfg])=>(
            <button key={k} onClick={()=>setFiltroStatus(k)} style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroStatus===k?cfg.cor:BD}`,background:filtroStatus===k?cfg.cor+"12":"transparent",color:filtroStatus===k?cfg.cor:TXM,cursor:"pointer",fontWeight:filtroStatus===k?600:400}}>{cfg.icon} {cfg.label}</button>
          ))}
          {/* F2.7 · filtrar os órfãos (sem oportunidade vinculada) */}
          <button onClick={()=>setFiltroVinculo(v=>v==='sem_oport'?'todos':'sem_oport')} title="Orçamentos que não estão vinculados a nenhuma oportunidade"
            style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroVinculo==='sem_oport'?GO:BD}`,background:filtroVinculo==='sem_oport'?GO+"12":"transparent",color:filtroVinculo==='sem_oport'?GO:TXM,cursor:"pointer",fontWeight:filtroVinculo==='sem_oport'?600:400}}>🔗 Sem oportunidade</button>
          {/* #3270 · filtro "Meus" (orçamentista = eu) */}
          <button onClick={()=>setFiltroMeus(v=>!v)} title="Só os orçamentos em que você é o orçamentista"
            style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroMeus?GO:BD}`,background:filtroMeus?GO+"12":"transparent",color:filtroMeus?GO:TXM,cursor:"pointer",fontWeight:filtroMeus?700:500}}>Meus</button>
          <AjudaCampo chave="orcamentos.filtro.meus" rota="/dashboard/orcamentos"/>
        </div>
      </div>

      {/* Formulário */}
      {showForm&&(
        <div style={{background:BG2,borderRadius:12,padding:20,marginBottom:16,border:`1px solid ${GO}40`}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
            <div>
              <div style={{fontSize:16,fontWeight:700,color:TX,display:"flex",alignItems:"center",gap:6}}>
                {editing?"Editar":"Novo"} Orçamento
                {editing && permEdit?.edicao_liberada && (
                  <span title="Liberação consumida ao salvar" style={{fontSize:9,padding:"2px 6px",borderRadius:3,background:"#FEF3C7",color:"#7A5A0F",fontWeight:700,letterSpacing:0.4,textTransform:"uppercase"}}>🟡 Edição liberada</span>
                )}
              </div>
              <div style={{fontSize:11,color:TXD}}>Número: <span style={{fontFamily:"monospace",fontWeight:600,color:GO}}>{form.numero}</span>{(form.versao||1)>1&&<span> · v{form.versao}</span>}</div>
            </div>
            <button onClick={()=>{setShowForm(false);setEditing(null);setPermEdit(null);}} style={{background:"none",border:"none",color:TXD,fontSize:18,cursor:"pointer"}}>✕</button>
          </div>

          {editing&&(
            <FaixaPedidoDoOrcamento orcamento={editing} rotaPedido={rotaPed}
              onMudou={()=>{setShowForm(false);setEditing(null);setPermEdit(null);void loadOrcamentos();}}/>
          )}

          {editing&&infoOport&&(
            <div style={{background:BG3,border:`1px solid ${BD}`,borderRadius:8,padding:"10px 12px",marginBottom:12,fontSize:11,color:TX}}>
              <div style={{fontSize:11,fontWeight:600,color:GO,marginBottom:6,display:"flex",alignItems:"center",gap:4}}>Informações da oportunidade<AjudaCampo chave="orcamentos.oportunidade.info" rota="/dashboard/orcamentos"/></div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:6}}>
                <div><span style={{color:TXD}}>Oportunidade: </span>{infoOport.titulo||'—'}</div>
                <div><span style={{color:TXD}}>Cliente: </span>{infoOport.cliente||'—'}</div>
                <div><span style={{color:TXD}}>Responsável: </span>{infoOport.responsavel_nome||'—'}</div>
                <div><span style={{color:TXD}}>Obra: </span>{(()=>{const end=[infoOport.obra_endereco,infoOport.obra_bairro,infoOport.obra_cidade].filter(Boolean).join(' · ');return end?<a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(end)}`} target="_blank" rel="noopener noreferrer" style={{color:GO,fontWeight:600}} title="Abrir a localização no mapa">{end}</a>:'—';})()}</div>
              </div>
              {infoOport.visita&&<div style={{marginTop:6,whiteSpace:"pre-wrap"}}><span style={{color:TXD}}>Anotações da visita: </span>{infoOport.visita}</div>}
              {infoOport.observacoes&&<div style={{marginTop:6,whiteSpace:"pre-wrap"}}><span style={{color:TXD}}>Observações: </span>{infoOport.observacoes}</div>}
              {infoOport.oportunidade_id&&editing&&(
                <div style={{marginTop:8}}>
                  {/* CEO 11/12 (Tryo): a equipe anexa fotos (câmera do celular ou galeria/WhatsApp) direto no orçamento.
                      Os anexos ficam na oportunidade deste orçamento — a mesma lista que a oportunidade e a proposta mostram. */}
                  <AnexosCard companyId={editing.company_id} vinculoTipo="oportunidade" vinculoId={infoOport.oportunidade_id}/>
                </div>
              )}
            </div>
          )}

          {/* Cliente */}
          <div style={{fontSize:11,fontWeight:600,color:B,marginBottom:8}}>👥 Cliente</div>
          <div style={{display:"grid",gridTemplateColumns:"2fr 1fr 1fr",gap:10,marginBottom:12,position:"relative"}}>
            <div style={{position:"relative"}}>
              <div style={{fontSize:10,color:TXD,marginBottom:3}}>Buscar Cliente *</div>
              <input ref={clienteInputRef} value={buscaCliente} onChange={e=>{setBuscaCliente(e.target.value);setShowBuscaCliente(true);}} onFocus={()=>setShowBuscaCliente(true)} placeholder="Digite nome, fantasia ou CNPJ..." style={inp}/>
              {showBuscaCliente&&clientesBusca.length>0&&(
                <div style={{position:"absolute",top:"100%",left:0,right:0,background:BG2,border:`1px solid ${BD}`,borderRadius:6,marginTop:2,zIndex:10,maxHeight:240,overflowY:"auto",boxShadow:"0 4px 12px rgba(0,0,0,0.1)"}}>
                  {clientesBusca.map(c=>(
                    <div key={c.id} onClick={()=>selecionarCliente(c)} style={{padding:"8px 12px",cursor:"pointer",borderBottom:`1px solid ${BD}`}} onMouseEnter={e=>(e.currentTarget.style.background=BG3)} onMouseLeave={e=>(e.currentTarget.style.background='transparent')}>
                      <div style={{fontSize:12,fontWeight:500,color:TX}}>{c.nome_fantasia||c.razao_social}</div>
                      <div style={{fontSize:9,color:TXD}}>{c.cpf_cnpj?`CNPJ: ${c.cpf_cnpj}`:''}  {c.email?`· ${c.email}`:''}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Data Emissão</div>
              <input type="date" value={form.data_emissao} onChange={e=>setForm({...form,data_emissao:e.target.value})} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Validade</div>
              <input type="date" value={form.data_validade} onChange={e=>setForm({...form,data_validade:e.target.value})} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Validade padrão (dias)</div>
              <AjudaCampo chave="orcamentos.config.validade_dias" rota="/dashboard/orcamentos"/>
              <input type="number" min={1} max={365} placeholder={String(VALIDADE_PADRAO_DIAS)} defaultValue={validadePadraoDias??''} key={`vp-${editing?.company_id||companyIdParaCadastro}-${validadePadraoDias??''}`}
                onBlur={e=>salvarValidadePadrao(e.target.value)} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Visita feita vai para Orçando</div>
              <label style={{display:"flex",alignItems:"center",gap:6,fontSize:11,color:TX}}>
                <AjudaCampo chave="orcamentos.config.visita_vai_orcar" rota="/dashboard/orcamentos"/>
                <input type="checkbox" checked={visitaVaiOrcar} onChange={e=>salvarVisitaVaiOrcar(e.target.checked)}/> Ligado nesta empresa</label></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}} title="Quando se espera faturar — alimenta a previsão de receita">Previsão de Faturamento</div>
              <input type="date" value={form.data_previsao_faturamento??''} onChange={e=>setForm({...form,data_previsao_faturamento:e.target.value||null})} style={inp}/></div>
          </div>

          {/* Logomarcas da proposta (opcional) — Prestadora (logo da empresa) · Gestão da obra · Cliente */}
          <div style={{background:BG3,borderRadius:8,padding:"10px 12px",marginBottom:12}}>
            <div style={{fontSize:11,fontWeight:600,color:B,marginBottom:6}}>🏷️ Logomarcas da proposta (opcional)</div>
            <div style={{fontSize:10.5,color:TXD,marginBottom:8}}>Até 3 logos no cabeçalho da proposta (tela, PDF e link público). A <b>Prestadora</b> usa o logo da sua empresa (Configurações › Empresa); informe abaixo <b>Gestão da obra</b> e <b>Cliente</b> se quiser.</div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
              <label style={{fontSize:10,color:TXD}}><span style={{display:"flex",alignItems:"center",gap:3}}>Gestora da obra (nome)<AjudaCampo chave="orcamentos.logos.gestora_nome" rota="/dashboard/orcamentos"/></span>
                <input value={form.gestora_nome??""} onChange={e=>setForm({...form,gestora_nome:e.target.value||null})} placeholder="Ex.: Construtora Alfa" data-testid="orc-gestora-nome" style={{...inp,marginTop:3}}/></label>
              <div/>
              <label style={{fontSize:10,color:TXD}}><span style={{display:"flex",alignItems:"center",gap:3}}>Logo da gestão da obra<AjudaCampo chave="orcamentos.logos.gestora_logo" rota="/dashboard/orcamentos"/></span>
                <div style={{display:"flex",alignItems:"center",gap:8,marginTop:3,flexWrap:"wrap"}}>
                  {form.gestora_logo_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={form.gestora_logo_url} alt="Logo da gestora" style={{height:30,maxWidth:90,objectFit:"contain",background:"#fff",borderRadius:4,padding:2,border:`1px solid ${BD}`}}/>
                  )}
                  <input type="file" accept="image/png,image/jpeg,image/svg+xml" data-testid="orc-logo-gestora" disabled={logoBusy==="gestora"} onChange={e=>{const f=e.target.files?.[0]; if(f)void enviarLogo("gestora",f); e.currentTarget.value="";}} style={{fontSize:11}}/>
                  {logoBusy==="gestora" && <span style={{fontSize:10,color:TXD}}>enviando…</span>}
                  {form.gestora_logo_url && <button type="button" onClick={()=>setForm({...form,gestora_logo_url:null})} style={{fontSize:10,color:R,background:"none",border:"none",cursor:"pointer",textDecoration:"underline"}}>remover</button>}
                </div></label>
              <label style={{fontSize:10,color:TXD}}><span style={{display:"flex",alignItems:"center",gap:3}}>Logo do cliente<AjudaCampo chave="orcamentos.logos.cliente_logo" rota="/dashboard/orcamentos"/></span>
                <div style={{display:"flex",alignItems:"center",gap:8,marginTop:3,flexWrap:"wrap"}}>
                  {form.cliente_logo_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={form.cliente_logo_url} alt="Logo do cliente" style={{height:30,maxWidth:90,objectFit:"contain",background:"#fff",borderRadius:4,padding:2,border:`1px solid ${BD}`}}/>
                  )}
                  <input type="file" accept="image/png,image/jpeg,image/svg+xml" data-testid="orc-logo-cliente" disabled={logoBusy==="cliente"} onChange={e=>{const f=e.target.files?.[0]; if(f)void enviarLogo("cliente",f); e.currentTarget.value="";}} style={{fontSize:11}}/>
                  {logoBusy==="cliente" && <span style={{fontSize:10,color:TXD}}>enviando…</span>}
                  {form.cliente_logo_url && <button type="button" onClick={()=>setForm({...form,cliente_logo_url:null})} style={{fontSize:10,color:R,background:"none",border:"none",cursor:"pointer",textDecoration:"underline"}}>remover</button>}
                </div></label>
            </div>
          </div>

          {/* #82③ · obra é ESCOLHA: só aparece p/ empresa com Hub de Obras. Marcado = cria obra ao aprovar. */}
          {temProjetos && (
            <div style={{background:GO+"10",border:`1px solid ${GO}40`,borderRadius:8,padding:"8px 12px",marginBottom:12,display:"flex",alignItems:"flex-start",gap:8}}>
              <input type="checkbox" id="orc-eh-obra" checked={form.eh_obra ?? true} onChange={e=>setForm({...form,eh_obra:e.target.checked})} style={{marginTop:2}}/>
              <label htmlFor="orc-eh-obra" style={{fontSize:11.5,color:"#3D2314",cursor:"pointer",lineHeight:1.4}}>
                <b>Este orçamento é de obra.</b> Ao aprovar/converter, cria a obra no Hub de Projetos. <b>Desmarque</b> se for só serviço (não cria obra) — é o caso de quem fatura só serviço.
              </label>
            </div>
          )}

          {/* #5165 · condição de permuta */}
          <div style={{background:BG3,borderRadius:8,padding:"8px 12px",marginBottom:12,display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
            <label htmlFor="orc-eh-permuta" style={{fontSize:11.5,cursor:"pointer",display:"flex",alignItems:"center",gap:6}}>
              <input type="checkbox" id="orc-eh-permuta" data-testid="orc-eh-permuta" checked={!!form.eh_permuta} onChange={e=>setForm({...form,eh_permuta:e.target.checked,permuta_percentual:e.target.checked?form.permuta_percentual:null})}/>
              <b>Condição de permuta</b>
            </label>
            <AjudaCampo chave="orcamentos.campo.eh_permuta" rota="/dashboard/orcamentos"/>
            {form.eh_permuta && (
              <label style={{fontSize:11.5,display:"flex",alignItems:"center",gap:6}}>
                Percentual de permuta (%)
                <CampoPercent testId="orc-permuta-pct" value={form.permuta_percentual} onChange={n=>setForm({...form,permuta_percentual:n==null?null:Math.min(100,Math.max(0,n))})} style={{...inp,width:90}}/>
                <AjudaCampo chave="orcamentos.campo.permuta_percentual" rota="/dashboard/orcamentos"/>
              </label>
            )}
          </div>

          {/* ONDA 1 (Hub) · faixa de flutuação de custo: itens de catálogo cujo custo de estoque
              mudou desde a inclusão. Não-intrusiva (só aparece com itens afetados), só leitura:
              aponta quais itens revisar antes de enviar/aprovar. */}
          {editing?.id && flutuacao.length>0 && (
            <div data-testid="orc-flutuacao-custo" style={{background:"#FBF3E0",border:`1px solid #E6CE97`,borderRadius:8,padding:"10px 12px",marginBottom:12}}>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,flexWrap:"wrap"}}>
                <div style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,fontWeight:700,color:"#8A5A00"}}>
                  <span aria-hidden>⚠</span>
                  {flutuacao.length===1
                    ? "1 item do catálogo teve o custo do estoque alterado desde a inclusão"
                    : `${flutuacao.length} itens do catálogo tiveram o custo do estoque alterado desde a inclusão`}
                  <AjudaCampo chave="orcamentos.flutuacao_custo" rota="/dashboard/orcamentos"/>
                </div>
                <button type="button" onClick={()=>setFlutuacaoAberta(a=>!a)}
                  style={{fontSize:11,fontWeight:600,padding:"4px 10px",borderRadius:6,border:`1px solid #D9A441`,background:"#FFF",color:"#8A5A00",cursor:"pointer"}}>
                  {flutuacaoAberta?"Ocultar":"Revisar"}
                </button>
              </div>
              {flutuacaoAberta && (
                <div style={{marginTop:8,display:"flex",flexDirection:"column",gap:6}}>
                  {flutuacao.map(f=>(
                    <div key={f.item_id} style={{fontSize:11.5,color:TX,display:"flex",flexWrap:"wrap",alignItems:"center",gap:6}}>
                      <span style={{fontWeight:600}}>{f.produto_nome||f.produto_codigo||"Item"}</span>
                      <span style={{color:TXM}}>custo {f.subiu?"subiu":"caiu"} de {fmtR(f.custo_registrado)} para {fmtR(f.custo_atual)}</span>
                      <span style={{fontWeight:700,color:f.subiu?"#B45309":"#1F5A1F"}}>
                        ({f.variacao_valor>0?"+":""}{fmtR(f.variacao_valor)}{f.variacao_pct!=null?` · ${f.variacao_pct>0?"+":""}${f.variacao_pct}%`:""})
                      </span>
                    </div>
                  ))}
                  <div style={{fontSize:10.5,color:TXD,marginTop:2}}>Abra o item para atualizar o custo, se quiser aplicar o valor atual do estoque.</div>
                </div>
              )}
            </div>
          )}

          {/* Itens */}
          {/* Busca unificada (CEO 24/11): um campo só acha em Catálogo · Serviço fiscal · Produto — o usuário não precisa saber o tipo antes. */}
          <div style={{marginBottom:10}}>
            <BuscaItemUnificada companyId={companyIdParaCadastro} produtos={produtosCache} onPick={adicionarPorBusca} onAvulso={addItemAvulso} />
            <div style={{display:"flex",flexWrap:"wrap",gap:12,marginTop:5,fontSize:10,color:TXD}}>
              <span style={{display:"inline-flex",alignItems:"center",gap:3}}>Catálogo<AjudaCampo chave="orcamentos.item.fonte_catalogo" rota="/dashboard/orcamentos"/></span>
              <span style={{display:"inline-flex",alignItems:"center",gap:3}}>Serviço fiscal<AjudaCampo chave="orcamentos.item.fonte_servico" rota="/dashboard/orcamentos"/></span>
              <span style={{display:"inline-flex",alignItems:"center",gap:3}}>Produto<AjudaCampo chave="orcamentos.item.fonte_produto" rota="/dashboard/orcamentos"/></span>
            </div>
          </div>
          <div style={{fontSize:11,fontWeight:600,color:GO,marginBottom:8,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span>📦 Itens do Orçamento</span>
            <div style={{display:"flex",gap:6,alignItems:"center"}}>
              {/* CEO 26/11: adicionar item = digitar na busca unificada acima (catálogo/serviço/produto).
                  Os 4 botões saíram; omisso é texto livre → "+ adicionar omisso" na seção de omissos. */}
              <span style={{fontSize:10,color:TXD,fontWeight:500}}>Para adicionar, use a busca acima ↑</span>
              {/* CEO 01/12 · 2º caminho: item avulso (texto livre) no orçamento principal */}
              <span style={{display:"inline-flex",alignItems:"center",gap:3}}>
                <button type="button" onClick={()=>addItemAvulso()} data-testid="orc-add-avulso" title="Incluir um item digitado à mão, fora do catálogo de serviços e do cadastro de produtos" style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,padding:"3px 10px",borderRadius:6,background:"var(--ps-info-bg,#E8F1FB)",color:"var(--ps-info,#0B6BCB)",border:"1px solid var(--ps-info,#0B6BCB)",cursor:"pointer",fontWeight:600}}><PencilLine size={12}/> Item avulso (texto livre)</button>
                <AjudaCampo chave="orcamentos.item.avulso" rota="/dashboard/orcamentos"/>
              </span>
              <label style={{display:"flex",alignItems:"center",gap:4,fontSize:10,color:TXD,cursor:"pointer",marginLeft:4}} title="Dividir o orçamento por frente/área e ver o subtotal de cada uma">
                <input type="checkbox" checked={dividirFrente} onChange={e=>setDividirFrente(e.target.checked)} style={{accentColor:GO}}/>
                <span style={{fontWeight:600}}>Dividir por frente</span>
                <AjudaCampo chave="projetos.orcamento.frente_agrupar" rota="/dashboard/orcamentos"/>
              </label>
            </div>
          </div>
          <div style={{background:BG3,borderRadius:8,padding:12,marginBottom:12}}>
            {/* unidades do sistema (sugestão; o campo aceita digitar uma nova) — CEO 01/12 */}
            <datalist id="orc-unidades">{UNIDADES_MEDIDA.map(u=><option key={u.value} value={u.value}>{u.label}</option>)}</datalist>
            <div style={{display:"grid",gridTemplateColumns:"54px 2fr 80px 80px 100px 70px 90px 30px",gap:6,alignItems:"center",fontSize:10,color:TXD,fontWeight:600,padding:"4px 0",borderBottom:`1px solid ${BD}`}}>
              <div>#</div><div>Produto / Serviço</div><div style={{display:"flex",alignItems:"center",gap:3}}>Qtd<AjudaCampo chave="orcamentos.item.quantidade" rota="/dashboard/orcamentos"/></div><div>UN</div><div>Preço Unit</div><div>Desc %</div><div style={{textAlign:"right"}}>Subtotal</div><div></div>
            </div>
            {itens.map((it,idx)=>({it,idx})).sort((a,b)=>(a.it.tipo_item==='despesa'?1:0)-(b.it.tipo_item==='despesa'?1:0)).map(({it,idx},pos,arr)=>(
              <React.Fragment key={idx}>
              {/* CEO 26/11: omissos (despesa) numa seção separada, com o "+ adicionar omisso" aqui */}
              {it.tipo_item==='despesa' && (pos===0 || arr[pos-1].it.tipo_item!=='despesa') && (
                <div style={{margin:"12px 0 4px",paddingTop:8,borderTop:`1px solid ${BD}`,display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:6}}>
                  <span style={{fontSize:11,fontWeight:700,color:"#B45309"}}>🧾 Itens omissos — fora do orçamento principal</span>
                  <button onClick={addItemDespesa} data-testid="orc-add-despesa" style={{fontSize:10,padding:"3px 10px",borderRadius:6,background:"#B4530915",color:"#B45309",border:"1px solid #B4530940",cursor:"pointer",fontWeight:600}}>+ adicionar omisso</button>
                </div>
              )}
              <div data-item-idx={idx} data-item-grupo={it.tipo_item==='despesa'?'d':'p'} style={{display:"grid",gridTemplateColumns:"54px 2fr 80px 80px 100px 70px 90px 30px",gap:6,alignItems:"center",padding:"4px 0",borderBottom:`0.5px solid ${BD}`,position:"relative",opacity:arrasto?.from===idx?0.4:1,borderTop:(arrasto&&arrasto.over===idx&&arrasto.from!==idx)?`2px solid ${GO}`:undefined,background:(arrasto&&arrasto.over===idx&&arrasto.from!==idx)?GO+"0F":undefined}}>
                <div style={{fontSize:10,color:TXD,textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:1}}>
                  {/* "pega" de arrastar (CEO 26/11): pointer events = mouse + toque; touchAction:none evita brigar com o scroll */}
                  <button onPointerDown={(e)=>iniciarArrasto(e,idx)} title="Arrastar para reordenar" aria-label="Arrastar para reordenar" style={{background:"none",border:"none",cursor:arrasto?.from===idx?"grabbing":"grab",fontSize:12,color:TXD,lineHeight:1,padding:0,touchAction:"none"}}>⠿</button>
                  <div style={{display:"flex",gap:3}}>
                    <button onClick={()=>moverItem(idx,-1)} title="Subir" aria-label="Subir item" style={{background:"none",border:"none",cursor:"pointer",fontSize:10,color:TXD,lineHeight:1,padding:0}}>▲</button>
                    <button onClick={()=>moverItem(idx,1)} title="Descer" aria-label="Descer item" style={{background:"none",border:"none",cursor:"pointer",fontSize:10,color:TXD,lineHeight:1,padding:0}}>▼</button>
                  </div>
                  <span>{it.ordem}</span>
                  {it.avulso ? (
                    <div title="Item digitado à mão (fora do cadastro)" style={{fontSize:8,fontWeight:700,color:"var(--ps-info,#0B6BCB)",display:"inline-flex",alignItems:"center",gap:2}}><PencilLine size={8} aria-hidden/>AVULSO</div>
                  ) : (
                    <div style={{fontSize:8,fontWeight:700,color:it._srv_eng?"#7C3AED":(it.tipo_item==='servico'?P:it.tipo_item==='despesa'?"#B45309":GO)}}>{it._srv_eng?'SRV-ENG':(it.tipo_item==='servico'?'SRV':it.tipo_item==='despesa'?'DSP':'PRD')}</div>
                  )}
                </div>
                <div style={{position:"relative"}}>
                  {it.avulso ? (
                    <div data-ajuda="orcamentos.item.avulso" style={{display:"flex",flexDirection:"column",gap:3}}>
                      <input value={it.produto_nome} maxLength={255} onChange={e=>atualizarItem(idx,'produto_nome',e.target.value)} placeholder="Descreva o item avulso (ex.: Remoção de entulho)" style={{...inp,padding:"6px 8px",fontSize:11}}/>
                      <div data-ajuda="orcamentos.item.avulso_natureza" style={{display:"flex",alignItems:"center",gap:8,fontSize:9,color:TXD}}>
                        <span style={{fontWeight:600}}>Natureza</span>
                        <label data-ajuda="orcamentos.item.avulso_natureza" style={{display:"inline-flex",alignItems:"center",gap:3,cursor:"pointer"}}><input type="radio" name={`avnat-${idx}`} checked={it.tipo_item==='servico'} onChange={()=>alterarNaturezaAvulso(idx,'servico')} style={{accentColor:"var(--ps-info,#0B6BCB)"}}/>Serviço</label>
                        <label data-ajuda="orcamentos.item.avulso_natureza" style={{display:"inline-flex",alignItems:"center",gap:3,cursor:"pointer"}}><input type="radio" name={`avnat-${idx}`} checked={it.tipo_item==='produto'} onChange={()=>alterarNaturezaAvulso(idx,'produto')} style={{accentColor:"var(--ps-info,#0B6BCB)"}}/>Produto</label>
                        <AjudaCampo chave="orcamentos.item.avulso_natureza" rota="/dashboard/orcamentos"/>
                      </div>
                      <div style={{display:"inline-flex",alignItems:"center",gap:3}}>
                        <button type="button" onClick={()=>setSalvarCat({idx, natureza: it.tipo_item==='produto'?'produto':'servico'})} disabled={!(it.produto_nome||'').trim()} data-testid="orc-avulso-salvar-catalogo" title="Cadastrar este item como produto/serviço, já preenchido — depois a linha aponta para o cadastro" style={{display:"inline-flex",alignItems:"center",gap:3,fontSize:9,padding:"2px 7px",borderRadius:5,background:"transparent",color:"var(--ps-info,#0B6BCB)",border:"1px solid var(--ps-info,#0B6BCB)",cursor:(it.produto_nome||'').trim()?"pointer":"not-allowed",opacity:(it.produto_nome||'').trim()?1:0.5,fontWeight:600}}>Salvar no catálogo</button>
                        <AjudaCampo chave="orcamentos.item.salvar_catalogo" rota="/dashboard/orcamentos"/>
                      </div>
                    </div>
                  ) : it._srv_eng ? (
                    <ServicoEngenhariaAutocomplete
                      companyId={companyIdParaCadastro || ''}
                      selecionado={it.servico_id ? { id: it.servico_id, codigo: it.servico_codigo ?? null, nome: it.servico_descricao || it.produto_nome, unidade: it.unidade, custo_unitario_total: it.preco_custo ?? 0 } : null}
                      onSelect={s=>{void selecionarServicoEng(idx,s)}}
                      onClear={()=>limparServicoEng(idx)}
                      testId={`orc-servico-eng-${idx}`}
                    />
                  ) : it.tipo_item==='servico' ? (
                    <ServicoAutocomplete
                      companyId={companyIdParaCadastro || ''}
                      selecionado={it.servico_id ? { id: it.servico_id, codigo: it.servico_codigo ?? null, descricao_resumida: it.servico_descricao || it.produto_nome, valor_unitario: it.preco_unitario } : null}
                      onSelect={s=>selecionarServico(idx,s)}
                      onClear={()=>limparServico(idx)}
                      testId={`orc-servico-${idx}`}
                    />
                  ) : it.tipo_item==='despesa' ? (
                    <div data-ajuda="projetos.orcamento.despesa.descricao" style={{display:"contents"}}>
                      <input value={it.produto_nome} onChange={e=>atualizarItem(idx,'produto_nome',e.target.value)} placeholder="Descreva a despesa/omisso (ex.: Hospedagem da equipe)" style={{...inp,padding:"6px 8px",fontSize:11}}/>
                    </div>
                  ) : (<>
                    <input value={it.produto_nome} onChange={e=>{atualizarItem(idx,'produto_nome',e.target.value);setBuscaProduto({idx,termo:e.target.value});}} onFocus={()=>setBuscaProduto({idx,termo:it.produto_nome||''})} placeholder="Buscar produto ou digitar manualmente" style={{...inp,padding:"6px 8px",fontSize:11}}/>
                    {buscaProduto?.idx===idx&&produtosBusca.length>0&&(
                      <div style={{position:"absolute",top:"100%",left:0,right:0,background:BG2,border:`1px solid ${BD}`,borderRadius:6,marginTop:2,zIndex:20,maxHeight:200,overflowY:"auto",boxShadow:"0 4px 12px rgba(0,0,0,0.1)"}}>
                        {produtosBusca.map(p=>(
                          <div key={p.id} onClick={()=>selecionarProduto(idx,p)} style={{padding:"6px 10px",cursor:"pointer",borderBottom:`1px solid ${BD}`,fontSize:11}} onMouseEnter={e=>(e.currentTarget.style.background=BG3)} onMouseLeave={e=>(e.currentTarget.style.background='transparent')}>
                            <div style={{fontWeight:500,color:TX}}><span style={{color:P,fontFamily:"monospace",fontSize:10}}>{p.codigo}</span> {p.nome}</div>
                            <div style={{fontSize:9,color:G}}>{fmtR(Number(p.preco_venda))}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </>)}
                </div>
                {/* #5660 · aceita vírgula · "?" (RD-95) no cabeçalho da coluna; data-ajuda no campo cobre a régua sem alterar o layout */}
                <div data-ajuda="orcamentos.item.quantidade" style={{display:"contents"}}><input type="text" inputMode="decimal" placeholder="0" value={it.quantidade||''} onChange={e=>atualizarItem(idx,'quantidade',parseNumBR(e.target.value)||0)} style={{...inp,padding:"6px 8px",fontSize:11,textAlign:"right"}}/></div>
                <div data-ajuda="orcamentos.item.unidade" style={{display:"contents"}}><input list="orc-unidades" value={it.unidade} onChange={e=>atualizarItem(idx,'unidade',e.target.value)} style={{...inp,padding:"6px 8px",fontSize:11,textAlign:"center"}}/></div>
                <div data-ajuda="orcamentos.item.preco_unitario">
                  {/* #6874 — preço unitário com máscara em R$ (valor gravado continua numérico) */}
                  <CampoMoeda value={it.preco_unitario?numeroParaMoeda(it.preco_unitario):''}
                    readOnly={!!it._srv_eng && !podeAlterarPreco}
                    title={(it._srv_eng && !podeAlterarPreco) ? "Preço definido pelo catálogo (custo + BDI). Ajuste requer engenheiro/master." : undefined}
                    onChange={v=>atualizarItem(idx,'preco_unitario',moedaParaNumero(v)||0)}
                    style={{...inp,padding:"6px 8px",fontSize:11,textAlign:"right",background:(it._srv_eng && !podeAlterarPreco)?BG3:'#fff',cursor:(it._srv_eng && !podeAlterarPreco)?'not-allowed':'auto'}}/>
                  {it._srv_eng && (it.preco_custo??0)>0 && (
                    <div style={{fontSize:12,textAlign:"right",marginTop:2,color:TXD,display:"flex",gap:6,justifyContent:"flex-end",alignItems:"center",flexWrap:"wrap"}}>{/* F6: custo/BDI/margem sob o preço estavam em 8 px ("números pequenos", auditoria Tryo) → 12 px mín. (RD-106) */}
                      <span>custo {fmtR(it.preco_custo||0)}</span>
                      <span>· BDI {podeAlterarPreco ? (
                        <CampoPercent value={it.bdi_percentual} onChange={n=>alterarBdiItem(idx,n||0)}
                          title="BDI % — recalcula o preço de venda na hora"
                          style={{width:52,fontSize:12,padding:'1px 4px',textAlign:'right',border:`1px solid ${BD}`,borderRadius:3}}/>
                      ) : <b>{it.bdi_percentual!=null?it.bdi_percentual:'—'}</b>}%</span>
                      <span style={{color:statusMargem(it.margem_percentual).cor,fontWeight:700}}>
                        · mrg {it.margem_percentual!=null?it.margem_percentual+'%':'—'} ({statusMargem(it.margem_percentual).label})
                      </span>
                      {!podeAlterarPreco ? <span>🔒 eng.</span> : null}
                    </div>
                  )}
                </div>
                <div data-ajuda="orcamentos.item.desconto" style={{display:"contents"}}><CampoPercent value={it.desconto_percentual} onChange={n=>atualizarItem(idx,'desconto_percentual',n||0)} style={{...inp,padding:"6px 8px",fontSize:11,textAlign:"right"}}/></div>
                <div style={{textAlign:"right",fontSize:12,fontWeight:600,color:G}}>{fmtR(it.subtotal)}</div>
                <button onClick={()=>removerItem(idx)} style={{background:"none",border:"none",color:R,cursor:"pointer",fontSize:14}} title="Remover">🗑</button>
                {it.tipo_item==='servico' && (
                  <div style={{gridColumn:"2 / -1",display:"flex",alignItems:"center",gap:8,fontSize:10,color:TXD,paddingTop:2,flexWrap:"wrap"}}>
                    <span style={{fontWeight:600}}>ISS %</span>
                    <CampoPercent value={it.aliquota_iss}
                      onChange={n=>atualizarItem(idx,'aliquota_iss', n==null?undefined:n)}
                      placeholder={it._srv_aliquota_padrao!=null?`padrão ${it._srv_aliquota_padrao}`:'0'}
                      title="Alíquota ISS deste orçamento (override do cadastro do serviço)"
                      style={{width:70,padding:"3px 6px",fontSize:10,textAlign:"right",border:`1px solid ${BD}`,borderRadius:4}}/>
                    {it._srv_aliquota_padrao!=null && <span>padrão do cadastro: {it._srv_aliquota_padrao}%</span>}
                    {(it.aliquota_iss??0)>0 && it.subtotal>0 && <span style={{color:P}}>· ISS ≈ {fmtR(it.subtotal*(it.aliquota_iss??0)/100)}</span>}
                    <label style={{display:"flex",alignItems:"center",gap:4,cursor:"pointer",marginLeft:6}} title="ISS retido na fonte neste orçamento (afeta o a receber e a NFS-e)">
                      <input type="checkbox" checked={!!it.iss_retido} onChange={e=>atualizarItem(idx,'iss_retido',e.target.checked)} style={{accentColor:P}}/>
                      <span style={{fontWeight:600,color:it.iss_retido?P:TXD}}>Retido{it.iss_retido?' na fonte':''}</span>
                    </label>
                  </div>
                )}
                {centrosCusto.length>0 && (
                  <div style={{gridColumn:"1 / -1",display:"flex",alignItems:"center",gap:8,fontSize:10,color:TXD,paddingTop:2}}>
                    <span style={{fontWeight:600}} title="Rateio gerencial deste item — centro de custo (não setor de RH)">Rateio</span>
                    <select value={it.centro_custo_id??''} onChange={e=>atualizarItem(idx,'centro_custo_id', e.target.value||null)}
                      style={{flex:1,maxWidth:300,padding:"3px 6px",fontSize:10,border:`1px solid ${BD}`,borderRadius:4,background:'#fff',cursor:'pointer'}}>
                      <option value="">— sem rateio —</option>
                      {centrosCusto.map(cc=><option key={cc.id} value={cc.id}>{cc.codigo?`${cc.codigo} · `:''}{cc.nome}</option>)}
                    </select>
                  </div>
                )}
                {/* Despesa/omisso: categoria + reembolsável (Diego/FC) */}
                {it.tipo_item==='despesa' && (
                  <div style={{gridColumn:"2 / -1",display:"flex",alignItems:"center",gap:10,fontSize:10,color:TXD,paddingTop:2,flexWrap:"wrap"}}>
                    <label style={{display:"flex",alignItems:"center",gap:4}}>
                      <span style={{fontWeight:600}}>Categoria</span>
                      <select value={it.categoria_despesa??''} onChange={e=>atualizarItem(idx,'categoria_despesa',e.target.value||null)} style={{padding:"3px 6px",fontSize:10,border:`1px solid ${BD}`,borderRadius:4,background:'#fff',cursor:'pointer'}}>
                        <option value="">— escolher —</option>
                        {CATEGORIAS_DESPESA.map(c=><option key={c.v} value={c.v}>{c.rotulo}</option>)}
                      </select>
                      <AjudaCampo chave="projetos.orcamento.despesa.categoria" rota="/dashboard/orcamentos"/>
                    </label>
                    <label style={{display:"flex",alignItems:"center",gap:4,cursor:"pointer"}} title="Despesa reembolsável pelo cliente (repassada), em vez de embutida no preço">
                      <input type="checkbox" checked={!!it.reembolsavel} onChange={e=>atualizarItem(idx,'reembolsavel',e.target.checked)} style={{accentColor:"#B45309"}}/>
                      <span style={{fontWeight:600,color:it.reembolsavel?"#B45309":TXD}}>Reembolsável</span>
                      <AjudaCampo chave="projetos.orcamento.despesa.reembolsavel" rota="/dashboard/orcamentos"/>
                    </label>
                  </div>
                )}
                {/* Frente/parte (qualquer item) — visível quando "Dividir por frente" está ligado */}
                {dividirFrente && (
                  <div style={{gridColumn:"2 / -1",display:"flex",alignItems:"center",gap:6,fontSize:10,color:TXD,paddingTop:2}}>
                    <label style={{flex:1,maxWidth:340,display:"flex",alignItems:"center",gap:4}}>
                      <span style={{fontWeight:600,whiteSpace:"nowrap"}}>Frente/parte</span>
                      <input value={it.frente??''} onChange={e=>atualizarItem(idx,'frente',e.target.value||null)} placeholder="Ex.: Área 1 · Pavimento térreo" style={{flex:1,padding:"3px 6px",fontSize:10,border:`1px solid ${BD}`,borderRadius:4}}/>
                      <AjudaCampo chave="projetos.orcamento.frente" rota="/dashboard/orcamentos"/>
                    </label>
                  </div>
                )}
              </div>
              </React.Fragment>
            ))}
            {/* "+ adicionar omisso" sempre disponível (inclusive quando ainda não há nenhum omisso) */}
            {!itens.some(i=>i.tipo_item==='despesa') && (
              <div style={{padding:"8px 0 0"}}>
                <button onClick={addItemDespesa} data-testid="orc-add-despesa-vazio" style={{fontSize:10,padding:"4px 10px",borderRadius:6,background:"#B4530915",color:"#B45309",border:"1px solid #B4530940",cursor:"pointer",fontWeight:600}}>+ adicionar item omisso</button>
                <span style={{fontSize:9,color:TXD,marginLeft:8}}>custo indireto fora do orçamento principal (hospedagem, deslocamento, diárias…)</span>
              </div>
            )}
            {/* FEAT-OS-ONDA1: Subtotais separados Servicos vs Produtos */}
            {itens.length>0 && (
              <div style={{display:"flex",justifyContent:"flex-end",alignItems:"center",flexWrap:"wrap",gap:18,padding:"8px 4px 0",borderTop:`1px solid ${BD}`,marginTop:4,fontSize:10,color:TXD}}>
                {/* 3 blocos (Diego/FC): Serviços/M.O. · Materiais · Despesas/Omissos → Total geral */}
                <span>Serviços: <strong style={{color:P}}>{fmtR(itens.filter(i=>i.tipo_item==='servico').reduce((s,i)=>s+(i.subtotal||0),0))}</strong></span>
                <span>Materiais: <strong style={{color:GO}}>{fmtR(itens.filter(i=>i.tipo_item==='produto').reduce((s,i)=>s+(i.subtotal||0),0))}</strong></span>
                <span data-testid="orc-subtotal-despesas">Despesas/Omissos: <strong style={{color:"#B45309"}}>{fmtR(itens.filter(i=>i.tipo_item==='despesa').reduce((s,i)=>s+(i.subtotal||0),0))}</strong></span>
                {itens.some(i=>i.tipo_item==='servico'&&(i.aliquota_iss??0)>0) && (
                  <span title="ISS embutido (informativo) — não soma ao total">ISS (incl.): <strong style={{color:P}}>{fmtR(itens.filter(i=>i.tipo_item==='servico').reduce((s,i)=>s+(i.subtotal||0)*(i.aliquota_iss??0)/100,0))}</strong></span>
                )}
                <span data-testid="orc-total-geral" title="Serviços + Materiais + Despesas/Omissos">Total geral: <strong style={{color:G,fontSize:12}}>{fmtR(totalItens)}</strong></span>
              </div>
            )}
            {itens.length>0 && dividirFrente && itens.some(i=>(i.frente??'').trim()) && (
              <div data-testid="orc-subtotais-frente" style={{display:"flex",justifyContent:"flex-end",flexWrap:"wrap",gap:14,padding:"6px 4px 0",fontSize:10,color:TXD}}>
                <span style={{fontWeight:600}}>Por frente:</span>
                {Object.entries(itens.reduce((m,i)=>{const f=(i.frente??'').trim()||'(sem frente)';m[f]=(m[f]||0)+(i.subtotal||0);return m;},{} as Record<string,number>)).map(([f,v])=>(
                  <span key={f}>{f}: <strong style={{color:GO}}>{fmtR(v)}</strong></span>
                ))}
              </div>
            )}
          </div>

          {/* Condições */}
          <div style={{fontSize:11,fontWeight:600,color:G,marginBottom:8}}>📝 Condições Comerciais</div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:12}}>
            <div data-ajuda="orcamentos.campo.condicao_pagamento"><div style={{fontSize:10,color:TXD,marginBottom:3,display:"flex",alignItems:"center",gap:4}}>Cond. Pagamento<AjudaCampo chave="orcamentos.campo.condicao_pagamento" rota="/dashboard/orcamentos"/></div>
              {/* Eng. Chefe 04/12: prazo LIVRE com sugestões (antes era lista fechada e "30/45 dias" não cabia).
                  O valor já gravado aparece como está; limite de 100 letras do banco mantido (maxLength). */}
              <input list="orc-conds-pagamento" value={form.condicao_pagamento||''} maxLength={100} placeholder="Ex.: 30/45 dias"
                onChange={e=>setForm({...form,condicao_pagamento:e.target.value})} style={inp}/>
              <datalist id="orc-conds-pagamento">{CONDS.map(c=><option key={c} value={c}/>)}</datalist></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Forma Pagamento</div>
              <select value={form.forma_pagamento} onChange={e=>setForm({...form,forma_pagamento:e.target.value})} style={{...inp,cursor:"pointer"}}>
                <option value="">—</option>{FORMAS.map(f=><option key={f} value={f}>{f}</option>)}
              </select></div>
            {/* #13250 · entrada 30/40/50% (múltiplos de 10); o restante vira o parcelamento */}
            <div data-ajuda="orcamentos.campo.entrada_percentual"><div style={{fontSize:10,color:TXD,marginBottom:3,display:"flex",alignItems:"center",gap:4}}>Entrada (%)<AjudaCampo chave="orcamentos.campo.entrada_percentual" rota="/dashboard/orcamentos"/></div>
              <select value={form.entrada_percentual??''} onChange={e=>setForm({...form,entrada_percentual:e.target.value?Number(e.target.value):null})} style={{...inp,cursor:"pointer"}}>
                <option value="">Sem entrada</option>
                <option value="30">30%</option>
                <option value="40">40%</option>
                <option value="50">50%</option>
              </select>
              {form.entrada_percentual?<div style={{fontSize:9,color:TXD,marginTop:3}}>Restante parcelado: {100-Number(form.entrada_percentual)}%</div>:null}</div>
            {/* #13250 fatia 2 · parcelas do restante (de 30 em 30 dias) */}
            <div data-ajuda="orcamentos.campo.parcelas_qtd"><div style={{fontSize:10,color:TXD,marginBottom:3,display:"flex",alignItems:"center",gap:4}}>Parcelas (restante)<AjudaCampo chave="orcamentos.campo.parcelas_qtd" rota="/dashboard/orcamentos"/></div>
              <input type="number" min={1} max={60} placeholder="à vista" value={form.parcelas_qtd??''} onChange={e=>setForm({...form,parcelas_qtd:e.target.value?Math.min(Math.max(parseInt(e.target.value)||0,1),60):null})} style={inp}/>
              {form.parcelas_qtd&&Number(form.parcelas_qtd)>=1?(()=>{const restante=totalFinal*(100-Number(form.entrada_percentual||0))/100;const val=restante/Number(form.parcelas_qtd);return <div style={{fontSize:9,color:TXD,marginTop:3}}>{form.parcelas_qtd}× de {fmtR(val)} · a cada 30 dias · 1ª em {fmtD(addDiasEm(form.data_emissao,30))}</div>;})():null}</div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Prazo Entrega (dias)</div>
              <input type="number" value={form.prazo_entrega_dias||''} onChange={e=>setForm({...form,prazo_entrega_dias:parseInt(e.target.value)||0})} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Vendedor</div>
              <input value={form.vendedor_nome} onChange={e=>setForm({...form,vendedor_nome:e.target.value})} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Frete</div>
              <select value={form.frete_tipo} onChange={e=>setForm({...form,frete_tipo:e.target.value})} style={{...inp,cursor:"pointer"}}>
                <option value="">—</option>{FRETES.map(f=><option key={f.valor} value={f.valor}>{f.rotulo}</option>)}
                {form.frete_tipo&&!FRETES.some(f=>f.valor===form.frete_tipo)&&<option value={form.frete_tipo}>{form.frete_tipo}</option>}
              </select></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3,display:"flex",alignItems:"center",gap:4}}>Valor Frete (R$)<AjudaCampo chave="orcamentos.campo.frete_valor" rota="/dashboard/orcamentos"/></div>
              <CampoMoeda value={form.frete_valor?numeroParaMoeda(form.frete_valor):''} onChange={m=>setForm({...form,frete_valor:moedaParaNumero(m)??0})} placeholder="R$ 0,00" style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3}}>Desc. Geral (%)</div>
              <CampoPercent value={form.desconto_percentual} onChange={n=>setForm({...form,desconto_percentual:n||0})} style={inp}/></div>
            <div><div style={{fontSize:10,color:TXD,marginBottom:3,display:"flex",alignItems:"center",gap:4}}>Desc. Geral (R$)<AjudaCampo chave="orcamentos.campo.desconto_valor" rota="/dashboard/orcamentos"/></div>
              <CampoMoeda value={form.desconto_valor?numeroParaMoeda(form.desconto_valor):''} onChange={m=>setForm({...form,desconto_valor:moedaParaNumero(m)??0})} placeholder="R$ 0,00" style={inp}/></div>
          </div>

          {/* Totais · FEAT-ONDA-4-ORCAMENTO-PEDIDO-UX-v1: composicao Servicos/Produtos/Total */}
          <div style={{background:BG3,borderRadius:8,padding:16,marginBottom:12,border:`1px solid ${GO}40`}}>
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,fontSize:11}}>
              <div>
                <div style={{color:TXD,fontSize:9}}>Subtotal</div>
                <div style={{color:TX,fontWeight:600}}>{fmtR(totalItens)}</div>
              </div>
              <div>
                <div style={{color:TXD,fontSize:9}}>Descontos</div>
                <div style={{color:R,fontWeight:600}}>- {fmtR(totalItens*(Number(form.desconto_percentual)||0)/100+(Number(form.desconto_valor)||0))}</div>
              </div>
              <div>
                <div style={{color:TXD,fontSize:9}}>Frete / Acréscimo</div>
                <div style={{color:Y,fontWeight:600}}>+ {fmtR((Number(form.frete_valor)||0)+(Number(form.acrescimo_valor)||0))}</div>
              </div>
              <div style={{textAlign:"right"}}>
                <div style={{color:TXD,fontSize:9}}>TOTAL GERAL</div>
                <div style={{color:G,fontWeight:700,fontSize:22}}>{fmtR(totalFinal)}</div>
              </div>
            </div>
            <div style={{marginTop:10,paddingTop:10,borderTop:`1px dashed ${BD}`,display:"flex",justifyContent:"flex-end",gap:18,fontSize:11,color:TXM}}>
              <span>Serviços <strong style={{color:P}}>{fmtR(itens.filter(i=>i.tipo_item==='servico').reduce((s,i)=>s+(i.subtotal||0),0))}</strong></span>
              <span>·</span>
              <span>Produtos <strong style={{color:GO}}>{fmtR(itens.filter(i=>i.tipo_item==='produto').reduce((s,i)=>s+(i.subtotal||0),0))}</strong></span>
              <span>·</span>
              <span>Total <strong style={{color:G}}>{fmtR(totalFinal)}</strong></span>
            </div>
          </div>

          {/* Observações */}
          <div style={{marginBottom:16}}>
            <div style={{fontSize:10,color:TXD,marginBottom:3}}>Texto da Proposta (visível para o cliente)</div>
            <textarea value={form.texto_proposta} onChange={e=>setForm({...form,texto_proposta:e.target.value})} rows={2} style={{...inp,resize:"vertical"}} placeholder="Ex: Prezado cliente, apresentamos nossa proposta comercial conforme solicitado..."/>
          </div>
          <div style={{marginBottom:16}}>
            <div style={{fontSize:10,color:TXD,marginBottom:3}}>Observações (visível para o cliente)</div>
            <textarea value={form.observacoes} onChange={e=>setForm({...form,observacoes:e.target.value})} rows={3} style={{...inp,resize:"vertical"}} placeholder="Garantia, condições especiais, etc."/>
          </div>

          {/* CRM ② (Wesley) · anexar o PDF do orçamento feito FORA do sistema + informar o valor.
              Só em orçamento já salvo (precisa do id para o caminho no storage). */}
          {/* CEO 11/12 (Tryo): posição GPS da obra, gravada no celular — base do mapa de obras do Hub. */}
          {editing?.id ? <OrcamentoLocalizacaoGps orcamentoId={editing.id} /> : null}

          {editing?.id ? (
            <OrcamentoPdfAnexo orcamentoId={editing.id} companyId={editing.company_id} onSaved={(novoPath)=>{ setEditing(e=>e?{...e,pdf_anexo_path:novoPath}:e); loadOrcamentos(); }} />
          ) : (
            /* Tryo #264 · no orçamento novo o PDF já pode ser escolhido; sobe ao clicar em "Criar Orçamento" */
            <div style={{marginBottom:16,background:BG3,borderRadius:8,padding:14,border:`1px solid ${GO}40`}} data-testid="orc-pdf-novo">
              <div style={{fontSize:12,fontWeight:700,color:TX,marginBottom:2}}>📎 Orçamento em PDF</div>
              <div style={{fontSize:10,color:TXD,marginBottom:10}}>Orçamento feito fora do sistema? Escolha o PDF aqui — ele é anexado assim que você criar o orçamento.</div>
              <label style={{display:"inline-block",padding:"8px 14px",borderRadius:6,background:GO,color:"#fff",fontSize:12,fontWeight:600,cursor:"pointer"}}>
                {pdfNovo?`✅ ${pdfNovo.name} (trocar)`:"📎 Escolher PDF do orçamento"}
                <input type="file" accept="application/pdf,.pdf" data-testid="orc-pdf-novo-input" style={{display:"none"}}
                  onChange={e=>{const f=e.target.files?.[0]??null;if(f&&f.type!=="application/pdf"&&!f.name.toLowerCase().endsWith(".pdf")){setMsg("Envie um arquivo PDF.");return;}setPdfNovo(f);}}/>
              </label>
              {pdfNovo&&<button type="button" onClick={()=>setPdfNovo(null)} style={{marginLeft:8,padding:"6px 12px",borderRadius:6,background:"transparent",border:`1px solid ${BD}`,color:TX,fontSize:11,cursor:"pointer"}}>Remover</button>}
              {pdfNovo&&(
                <div style={{marginTop:10}}>
                  <div style={{fontSize:10,color:TXD,marginBottom:3}}>Valor do orçamento (R$) — com o PDF, a lista de itens é opcional</div>
                  <input value={pdfValor} onChange={e=>setPdfValor(e.target.value)} inputMode="decimal" placeholder="0,00" data-testid="orc-pdf-novo-valor"
                    style={{padding:"8px 10px",border:`1px solid ${BD}`,borderRadius:6,fontSize:13,background:"#fff",color:TX,width:160}}/>
                </div>
              )}
            </div>
          )}

          <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
            <button onClick={()=>{setShowForm(false);setEditing(null);}} style={{padding:"10px 20px",borderRadius:8,background:"transparent",border:`1px solid ${BD}`,color:TX,fontSize:12,cursor:"pointer"}}>Cancelar</button>
            <button onClick={salvar} style={{padding:"10px 24px",borderRadius:8,background:"#C8941A",color:"#FFF",fontSize:13,fontWeight:600,border:"none",cursor:"pointer"}}>{editing?"Salvar Alterações":"Criar Orçamento"}</button>
          </div>
        </div>
      )}

      {/* Tabela */}
      {loading?(<div style={{textAlign:"center",padding:40,color:TXD}}>Carregando...</div>):(
        <div style={{background:BG2,borderRadius:12,border:`1px solid ${BD}`,overflow:"auto"}}>
          {filtrados.length===0?(
            <div style={{padding:40,textAlign:"center"}}>
              <div style={{fontSize:40,marginBottom:8}}>💰</div>
              <div style={{fontSize:14,fontWeight:600,color:TX,marginBottom:4}}>Nenhum orçamento ainda</div>
              <div style={{fontSize:11,color:TXD,marginBottom:16}}>Crie seu primeiro orçamento e acompanhe o ciclo de vendas.</div>
              <button onClick={()=>abrirNovo()} style={{padding:"10px 20px",borderRadius:8,background:"#C8941A",color:"#FFF",fontSize:12,fontWeight:600,border:"none",cursor:"pointer"}}>+ Primeiro Orçamento</button>
            </div>
          ):(
            <>
            {selExcluir.size>0&&(
              <div data-testid="orc-barra-excluir" style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",background:R+"10",borderBottom:`1px solid ${BD}`,flexWrap:"wrap"}}>
                <span style={{fontSize:12,color:TX,fontWeight:600}}>{selExcluir.size} selecionado(s)</span>
                <button data-testid="orc-excluir-selecionados" onClick={()=>{setMotivoLote("");setConfirmaExcluir(true);}} style={{fontSize:11,padding:"6px 12px",borderRadius:6,background:R,color:"#FFF",border:"none",cursor:"pointer",fontWeight:600}}>🗑️ Excluir selecionados</button>
                <AjudaCampo chave="orcamentos.lista.excluir_selecionados" rota="/dashboard/orcamentos"/>
                <button onClick={()=>setSelExcluir(new Set())} style={{fontSize:11,padding:"6px 12px",borderRadius:6,background:"transparent",color:TXM,border:`1px solid ${BD}`,cursor:"pointer"}}>Limpar seleção</button>
              </div>
            )}
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
              <thead><tr style={{borderBottom:`2px solid ${BD}`,background:BG3}}>
                <th style={{padding:"8px",width:28,textAlign:"center"}}>
                  <input type="checkbox" aria-label="Selecionar todos os orçamentos da lista" data-testid="orc-sel-todos"
                    checked={filtrados.length>0&&filtrados.every(x=>selExcluir.has(x.id))}
                    onChange={e=>setSelExcluir(e.target.checked?new Set(filtrados.map(x=>x.id)):new Set())}/>
                  <AjudaCampo chave="orcamentos.lista.selecionar" rota="/dashboard/orcamentos"/>
                </th>
                <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Número</th>
                <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Cliente</th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Emissão</th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Validade</th>
                <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Orçamentista <AjudaCampo chave="orcamentos.campo.orcamentista" rota="/dashboard/orcamentos"/></th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Status</th>
                <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10}}>Total</th>
                <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10}}>Ações</th>
              </tr></thead>
              <tbody>
                {filtrados.map(o=>{
                  const cfg=STATUS_CFG[o.status]||STATUS_CFG.rascunho;
                  const expirado=o.data_validade&&new Date(o.data_validade)<new Date()&&!['aprovado','recusado','convertido'].includes(o.status);
                  return(
                    <tr key={o.id} style={{borderBottom:`0.5px solid ${BD}`,background:selExcluir.has(o.id)?R+"0C":expirado?R+"06":"transparent"}}>
                      <td style={{padding:"8px",textAlign:"center"}}>
                        <input type="checkbox" aria-label={`Selecionar orçamento ${o.numero}`} data-testid="orc-sel-linha" checked={selExcluir.has(o.id)}
                          onChange={e=>setSelExcluir(prev=>{const n=new Set(prev);if(e.target.checked)n.add(o.id);else n.delete(o.id);return n;})}/>
                      </td>
                      <td style={{padding:"8px"}}>
                        <div style={{fontFamily:"monospace",fontWeight:600,color:GO}}>{o.numero}</div>
                        {(o.versao||1)>1&&<div style={{fontSize:9,color:TXD}}>v{o.versao}</div>}
                        {orcDupInfo.has(o.id)&&(
                          <div data-testid="orc-possivel-duplicado" title={`Mesmo cliente e mesmo valor que ${orcDupInfo.get(o.id)!.join(", ")} — confira se não é duplicidade`}
                            style={{display:"inline-flex",alignItems:"center",gap:3,marginTop:3,fontSize:9,padding:"2px 8px",borderRadius:6,background:Y+"18",color:Y,fontWeight:700,whiteSpace:"nowrap"}}>
                            ⚠ Possível duplicado
                          </div>
                        )}
                      </td>
                      <td style={{padding:"8px"}}>
                        <div style={{fontWeight:500,color:TX}}>{o.cliente_nome||"—"}</div>
                        {o.cliente_cnpj&&<div style={{fontSize:9,color:TXD,fontFamily:"monospace"}}>{o.cliente_cnpj}</div>}
                      </td>
                      <td style={{padding:"8px",textAlign:"center",color:TXM,fontSize:10}}>{fmtD(o.data_emissao)}</td>
                      <td style={{padding:"8px",textAlign:"center",fontSize:10,color:expirado?R:TXM,fontWeight:expirado?600:400}}>{fmtD(o.data_validade)}{expirado&&" ⚠️"}</td>
                      <td style={{padding:"8px"}}>
                        <select aria-label="Orçamentista" value={o.orcamentista_id||''} onChange={e=>atribuirOrcamentista(o,e.target.value)}
                          style={{fontSize:10,padding:"3px 4px",borderRadius:4,border:`1px solid ${BD}`,background:BG3,color:o.orcamentista_id?TX:TXD,maxWidth:130}}>
                          <option value="">— sem orçamentista —</option>
                          {(usuariosPorEmpresa[o.company_id]||[]).map(u=><option key={u.id} value={u.id}>{u.full_name||u.email}</option>)}
                        </select>
                      </td>
                      <td style={{padding:"8px",textAlign:"center"}}>
                        <span style={{fontSize:9,padding:"3px 10px",borderRadius:6,background:cfg.cor+"15",color:cfg.cor,fontWeight:600,whiteSpace:"nowrap"}}>{o.status==='rascunho'&&o.orcamentista_id?"Em elaboração":`${cfg.icon} ${cfg.label}`}</span>
                        {/* #9474 · validade vencida: alerta vermelho "Em atraso" claro na coluna de Status (o ⚠️ na
                            data é discreto). dias em atraso = hoje − validade, só nos status que ainda aguardam o cliente. */}
                        {expirado&&(()=>{const diasAtraso=Math.max(1,Math.floor((Date.now()-new Date(o.data_validade).getTime())/86400000));return(
                          <div data-testid="orc-em-atraso" title={`Validade venceu há ${diasAtraso} dia${diasAtraso>1?'s':''} — orçamento em atraso`}
                            style={{display:"inline-flex",alignItems:"center",gap:3,marginTop:3,fontSize:9,padding:"2px 8px",borderRadius:6,background:R+"18",color:R,fontWeight:700,whiteSpace:"nowrap"}}>
                            ⚠ Em atraso · {diasAtraso}d
                          </div>);})()}
                        {o.qtd_visualizacoes>0&&<div style={{fontSize:8,color:TXD,marginTop:2}}>👁 {o.qtd_visualizacoes} visualiz.</div>}
                      </td>
                      <td style={{padding:"8px",textAlign:"right",color:G,fontWeight:600}}>{fmtR(Number(o.total))}</td>
                      <td style={{padding:"8px"}}>
                        <div style={{display:"flex",gap:3,justifyContent:"flex-end",flexWrap:"wrap"}}>
                          <button onClick={()=>abrirEdicao(o)} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:B+"12",color:B,border:`1px solid ${B}25`,cursor:"pointer"}}>Editar</button>
                          {/* Tryo #264 · abre o PDF anexado direto da lista */}
                          {o.pdf_anexo_path&&<button onClick={async()=>{const{data}=await supabase.storage.from("crm-anexos").createSignedUrl(o.pdf_anexo_path as string,3600);if(data?.signedUrl)window.open(data.signedUrl,"_blank");}} data-testid="orc-lista-pdf" title="Abrir o PDF do orçamento" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontWeight:600}}>📎 PDF</button>}
                          {(o.status==='convertido'||!!o.pedido_id)&&o.pedido_id&&<button onClick={()=>router.push(`${rotaPed}?id=${o.pedido_id}`)} data-testid="orc-lista-ver-pedido" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontWeight:600}} title="Abrir o pedido deste orçamento">Ver pedido</button>}
                          {(o.status==='convertido'||!!o.pedido_id)&&<><button onClick={()=>setPainelPedido(o)} data-testid="orc-lista-voltar-orcamento" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:R+"10",color:R,border:`1px solid ${R}30`,cursor:"pointer",fontWeight:600}} title="Pedido em aberto e sem nota volta a orçamento">Voltar a orçamento</button><AjudaCampo chave="projetos.pedido.voltar" rota={ROTA_AJUDA_PEDIDO}/></>}
                          {['rascunho','aguardando'].includes(o.status)&&<button onClick={()=>mudarStatus(o,'em_andamento')} title="Marca que o orçamento está sendo elaborado" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:B+"12",color:B,border:`1px solid ${B}25`,cursor:"pointer"}}>🛠️ Em andamento</button>}
                          {o.status==='rascunho'&&<button onClick={()=>mudarStatus(o,'aguardando')} title="Marca que está aguardando informações" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:Y+"12",color:Y,border:`1px solid ${Y}25`,cursor:"pointer"}}>⏳ Aguardando</button>}
                          {o.status==='em_andamento'&&<button onClick={()=>mudarStatus(o,'enviado_aprovacao')} title="Envia para a aprovação interna antes de ir ao cliente" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:P+"12",color:P,border:`1px solid ${P}25`,cursor:"pointer"}}>📤 Enviar p/ aprovação</button>}
                          {['rascunho','enviado_aprovacao'].includes(o.status)&&<button onClick={()=>mudarStatus(o,'enviado')} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:B+"12",color:B,border:`1px solid ${B}25`,cursor:"pointer"}}>📨 Enviar</button>}
                          {['enviado','visualizado'].includes(o.status)&&<button onClick={()=>mudarStatus(o,'aprovado')} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:G+"12",color:G,border:`1px solid ${G}25`,cursor:"pointer"}}>✅ Aprovar</button>}
                          {['enviado','visualizado'].includes(o.status)&&<button onClick={()=>mudarStatus(o,'recusado')} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:R+"12",color:R,border:`1px solid ${R}25`,cursor:"pointer"}}>❌ Recusar</button>}
                          {podeGerarPedido(o)&&<><button onClick={()=>setGerarPedidoDe(o.id)} data-testid="orc-lista-gerar-pedido" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontWeight:600}} title="Confirma o orçamento e gera o pedido">Gerar pedido</button><AjudaCampo chave="projetos.pedido.gerar" rota={ROTA_AJUDA_PEDIDO}/></>}
                          <button onClick={()=>copiarLinkPublico(o)} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:P+"12",color:P,border:`1px solid ${P}25`,cursor:"pointer"}} title="Copiar link público">🔗</button>
                          <button onClick={()=>enviarWhatsApp(o)} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:G+"12",color:G,border:`1px solid ${G}25`,cursor:"pointer"}} title="Enviar por WhatsApp">📱</button>
                          <button onClick={()=>verComoCliente(o)} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:B+"12",color:B,border:`1px solid ${B}25`,cursor:"pointer"}} title="Ver como cliente (página pública)">👁</button>
                          <button onClick={()=>duplicar(o)} style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:Y+"12",color:Y,border:`1px solid ${Y}25`,cursor:"pointer"}} title="Duplicar/Nova versão">📋</button>
                          {o.status!=='convertido'&&!o.pedido_id&&<button onClick={()=>excluir(o)} data-testid="orc-lista-excluir" style={{fontSize:9,padding:"3px 8px",borderRadius:4,background:R+"12",color:R,border:`1px solid ${R}25`,cursor:"pointer"}} title="Excluir orçamento (sai da lista, fica no histórico)">🗑️ Excluir</button>}
                          <AjudaCampo chave="orcamentos.acao.excluir" rota="/dashboard/orcamentos"/>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {confirmaExcluir&&(
              <div role="dialog" aria-modal="true" data-testid="orc-confirma-excluir" style={{position:"fixed",inset:0,background:"rgba(0,0,0,.55)",display:"flex",alignItems:"center",justifyContent:"center",zIndex:1000,padding:16}}>
                <div style={{background:BG2,border:`1px solid ${BD}`,borderRadius:12,padding:20,maxWidth:440,width:"100%"}}>
                  <div style={{fontSize:15,fontWeight:700,color:TX,marginBottom:8}}>Excluir {selExcluir.size} orçamento(s)?</div>
                  <div style={{fontSize:12,color:TXM,marginBottom:12,lineHeight:1.5}}>Eles saem da lista mas ficam no histórico (exclusão rastreável). Orçamentos que já viraram pedido não são excluídos — a tela mostra quais ficaram de fora e por quê.</div>
                  <label style={{display:"block",marginBottom:16}}>
                    <span style={{fontSize:11,color:TXD,display:"inline-flex",alignItems:"center",gap:4,marginBottom:4}}>Motivo da exclusão *<AjudaCampo chave="orcamentos.lista.excluir_selecionados" rota="/dashboard/orcamentos"/></span>
                    <textarea data-testid="orc-motivo-lote" value={motivoLote} onChange={e=>setMotivoLote(e.target.value)} rows={2} placeholder="Ex.: limpeza de orçamentos antigos que não viraram negócio" style={{width:"100%",fontSize:12,padding:"8px 10px",borderRadius:6,border:`1px solid ${BD}`,background:BG3,color:TX,resize:"vertical"}}/>
                  </label>
                  <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
                    <button onClick={()=>{setConfirmaExcluir(false);setMotivoLote("");}} disabled={excluindoLote} style={{fontSize:12,padding:"8px 14px",borderRadius:6,background:"transparent",color:TXM,border:`1px solid ${BD}`,cursor:"pointer"}}>Cancelar</button>
                    <button data-testid="orc-confirmar-excluir" onClick={excluirSelecionados} disabled={excluindoLote||!motivoLote.trim()} style={{fontSize:12,padding:"8px 14px",borderRadius:6,background:R,color:"#FFF",border:"none",cursor:excluindoLote||!motivoLote.trim()?"default":"pointer",opacity:excluindoLote||!motivoLote.trim()?0.6:1,fontWeight:600}}>{excluindoLote?"Excluindo…":"Excluir selecionados"}</button>
                  </div>
                </div>
              </div>
            )}
            </>
          )}
        </div>
      )}

      <div style={{fontSize:9,color:TXD,textAlign:"center",marginTop:20}}>PS Gestão e Capital — Orçamentos v1.0 · Link público · Histórico · IA de preço em breve</div>

      {finalizarOrc && <FinalizarOrcamentoModal orc={finalizarOrc} onClose={()=>setFinalizarOrc(null)} />}
      {gerarPedidoDe && <GerarPedidoModal orcamentoId={gerarPedidoDe} rotaPedido={rotaPed} onClose={()=>{setGerarPedidoDe(null);void loadOrcamentos();}} />}
      {painelPedido && <PainelPedidoModal orcamento={painelPedido} rotaPedido={rotaPed}
        onClose={()=>setPainelPedido(null)} onMudou={()=>{void loadOrcamentos();}}
        onEditar={painelPedido.pedido_id||painelPedido.status==='convertido'?undefined:()=>{const o=painelPedido;setPainelPedido(null);void abrirEdicao(o,true);}} />}

      {/* CEO 01/12 · "Salvar no catálogo" da linha avulsa: abre o cadastro preenchido (clonarDe); nunca cria sozinho.
          Ao salvar, linkarCadastro liga a linha ao id novo e tira o avulso. */}
      {salvarCat && (() => {
        const it = itens[salvarCat.idx];
        const cid = editing?.company_id || clientesBusca.find(c=>c.id===form.cliente_id)?.company_id || companyIdParaCadastro;
        if(!it || !cid) return null;
        return salvarCat.natureza==='servico' ? (
          <ServicoForm companyId={cid} servico={null}
            clonarDe={{ descricao_resumida: it.produto_nome, valor_unitario: it.preco_unitario, aliquota_iss: it.aliquota_iss ?? null } as unknown as ServicoCad}
            onClose={()=>setSalvarCat(null)}
            onSalvo={(novoId)=>linkarCadastro(salvarCat.idx,'servico',novoId)} />
        ) : (
          <ProdutoForm companyId={cid} produto={null}
            clonarDe={{ nome: it.produto_nome, unidade: it.unidade, preco_venda: it.preco_unitario } as unknown as ProdutoCad}
            onClose={()=>setSalvarCat(null)}
            onSalvo={(_outro,novoId)=>linkarCadastro(salvarCat.idx,'produto',novoId)} />
        );
      })()}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// CRM ② (Wesley/Tryo) — anexo do PDF do orçamento (feito FORA) + valor manual.
// O arquivo vai no bucket crm-anexos (privado) sob {company_id}/orcamentos/{id}/... (RLS por empresa).
// A gravação (path + valor) passa pela RPC fn_orcamento_anexar_pdf (com guarda de empresa).
function OrcamentoPdfAnexo({ orcamentoId, companyId, onSaved }: { orcamentoId: string; companyId: string; onSaved: (pdfPath: string | null) => void }) {
  const [path, setPath] = useState<string | null>(null);
  const [em, setEm] = useState<string | null>(null);
  const [valor, setValor] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase.from("erp_orcamentos").select("pdf_anexo_path, pdf_anexo_em, total").eq("id", orcamentoId).maybeSingle();
      if (!alive || !data) return;
      const d = data as { pdf_anexo_path: string | null; pdf_anexo_em: string | null; total: number | null };
      setPath(d.pdf_anexo_path); setEm(d.pdf_anexo_em);
      setValor(d.total != null && Number(d.total) > 0 ? String(d.total) : "");
    })();
    return () => { alive = false; };
  }, [orcamentoId]);

  const gravar = async (novoPath: string | null) => {
    const valorNum = valor.trim() === "" ? null : Number(valor.replace(",", "."));
    const { data, error } = await supabase.rpc("fn_orcamento_anexar_pdf", { p_orcamento_id: orcamentoId, p_path: novoPath, p_valor: Number.isFinite(valorNum as number) ? valorNum : null });
    if (error) throw new Error(error.message);
    const j = data as { ok?: boolean; erro?: string } | null;
    if (!j?.ok) throw new Error(j?.erro ?? "falha ao gravar");
  };

  async function subir(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) { setErr("Envie um arquivo PDF."); return; }
    setBusy(true); setErr(null);
    try {
      const safe = f.name.replace(/[^\w.\-]+/g, "_").slice(-80);
      const novoPath = `${companyId}/orcamentos/${orcamentoId}/${Date.now()}-${safe}`;
      const up = await supabase.storage.from("crm-anexos").upload(novoPath, f, { upsert: false, contentType: "application/pdf" });
      if (up.error) throw new Error(up.error.message);
      await gravar(novoPath);
      setPath(novoPath); setEm(new Date().toISOString());
      onSaved(novoPath);
    } catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  async function baixar() {
    if (!path) return;
    const { data } = await supabase.storage.from("crm-anexos").createSignedUrl(path, 3600);
    if (data?.signedUrl) window.open(data.signedUrl, "_blank");
  }

  async function remover() {
    if (!window.confirm("Remover o PDF anexado deste orçamento?")) return;
    setBusy(true); setErr(null);
    try { await gravar(null); setPath(null); setEm(null); onSaved(null); }
    catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); }
  }

  async function salvarValor() {
    setBusy(true); setErr(null);
    try { await gravar(path); onSaved(path); }
    catch (e2) { setErr((e2 as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div style={{ marginBottom: 16, background: BG3, borderRadius: 8, padding: 14, border: `1px solid ${GO}40` }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: TX, marginBottom: 2 }}>📎 Orçamento em PDF</div>
      <div style={{ fontSize: 10, color: TXD, marginBottom: 10 }}>
        Anexe o PDF do orçamento feito fora do sistema e informe o valor — assim o funil soma e o card mostra a proposta.
      </div>
      <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 10, color: TXD, marginBottom: 3 }}>Valor do orçamento (R$)</div>
          {/* #6874 — valor do orçamento com máscara em R$ (valor continua numérico, ver valorNum) */}
          <CampoMoeda value={valor === "" ? "" : numeroParaMoeda(Number(valor.replace(",", ".")))} onChange={(v) => setValor(v === "" ? "" : String(moedaParaNumero(v) ?? ""))}
            style={{ padding: "8px 10px", border: `1px solid ${BD}`, borderRadius: 6, fontSize: 13, background: "#fff", color: TX, width: 160 }} placeholder="0,00" />
        </div>
        <button type="button" onClick={salvarValor} disabled={busy}
          style={{ padding: "8px 14px", borderRadius: 6, background: "transparent", border: `1px solid ${GO}`, color: GO, fontSize: 12, fontWeight: 600, cursor: busy ? "wait" : "pointer" }}>
          Salvar valor
        </button>
      </div>
      <div style={{ marginTop: 12 }}>
        {path ? (
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", fontSize: 12, color: TXM }}>
            <span style={{ color: G, fontWeight: 600 }}>✅ PDF anexado</span>
            {em && <span style={{ color: TXD, fontSize: 11 }}>em {new Date(em).toLocaleString("pt-BR")}</span>}
            <button type="button" onClick={baixar} disabled={busy} style={{ padding: "6px 12px", borderRadius: 6, background: "transparent", border: `1px solid ${BD}`, color: TX, fontSize: 11, cursor: "pointer" }}>Ver / baixar</button>
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} style={{ padding: "6px 12px", borderRadius: 6, background: "transparent", border: `1px solid ${BD}`, color: TX, fontSize: 11, cursor: "pointer" }}>Substituir</button>
            <button type="button" onClick={remover} disabled={busy} style={{ padding: "6px 12px", borderRadius: 6, background: "transparent", border: `1px solid ${R}`, color: R, fontSize: 11, cursor: "pointer" }}>Remover</button>
          </div>
        ) : (
          <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}
            style={{ padding: "8px 14px", borderRadius: 6, background: GO, color: "#fff", fontSize: 12, fontWeight: 600, border: "none", cursor: busy ? "wait" : "pointer" }}>
            {busy ? "Enviando…" : "📎 Anexar PDF do orçamento"}
          </button>
        )}
        <input ref={fileRef} type="file" accept="application/pdf,.pdf" onChange={subir} style={{ display: "none" }} />
      </div>
      {err && <div style={{ marginTop: 8, fontSize: 12, color: R }}>❌ {err}</div>}
    </div>
  );
}

// CEO 11/12/2026 (Tryo) — localização GPS da obra no orçamento. Grava pela RPC fn_orcamento_localizacao_salvar
// (guarda de usuário e de empresa; não mexe em valor, itens nem na trava de edição). Base do mapa de obras do Hub.
function OrcamentoLocalizacaoGps({ orcamentoId }: { orcamentoId: string }) {
  const [pos, setPos] = useState<{ lat: number; lng: number; prec: number | null; em: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data } = await supabase.from("erp_orcamentos")
        .select("obra_latitude, obra_longitude, obra_localizacao_precisao_m, obra_localizacao_em")
        .eq("id", orcamentoId).maybeSingle();
      const d = data as { obra_latitude: number | null; obra_longitude: number | null; obra_localizacao_precisao_m: number | null; obra_localizacao_em: string | null } | null;
      if (!vivo) return;
      setPos(d && d.obra_latitude != null && d.obra_longitude != null
        ? { lat: Number(d.obra_latitude), lng: Number(d.obra_longitude), prec: d.obra_localizacao_precisao_m != null ? Number(d.obra_localizacao_precisao_m) : null, em: d.obra_localizacao_em }
        : null);
    })();
    return () => { vivo = false; };
  }, [orcamentoId]);

  const salvar = async (lat: number | null, lng: number | null, prec: number | null) => {
    const { data, error } = await supabase.rpc("fn_orcamento_localizacao_salvar", { p_orcamento_id: orcamentoId, p_latitude: lat, p_longitude: lng, p_precisao_m: prec });
    const r = (data ?? {}) as { ok?: boolean; erro?: string };
    if (error || !r.ok) {
      setErr(r.erro === "orcamento_nao_encontrado" ? "Orçamento não encontrado." : erroAmigavel(error, "Não foi possível gravar a localização. Tente de novo."));
      return false;
    }
    return true;
  };

  const gravar = () => {
    setErr(null); setMsg(null);
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErr("Este aparelho ou navegador não informa a localização. Use o celular com o GPS ligado.");
      return;
    }
    setBusy(true); setMsg("Buscando o sinal do GPS…");
    navigator.geolocation.getCurrentPosition(async (p) => {
      const lat = Number(p.coords.latitude.toFixed(6)), lng = Number(p.coords.longitude.toFixed(6));
      const prec = Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null;
      const ok = await salvar(lat, lng, prec);
      setBusy(false);
      if (ok) {
        setPos({ lat, lng, prec, em: new Date().toISOString() });
        setMsg(prec != null && prec > 100
          ? `Localização gravada, mas com precisão baixa (${prec} m). Se puder, vá para um lugar aberto e grave de novo.`
          : "Localização da obra gravada.");
      } else setMsg(null);
    }, (e) => {
      setBusy(false); setMsg(null);
      setErr(e.code === 1
        ? "A permissão de localização foi negada. Libere a localização para este site nas configurações do navegador e tente de novo."
        : e.code === 3 ? "O GPS demorou para responder. Vá para um lugar aberto e tente de novo."
        : "Não foi possível obter a localização. Confira se o GPS do celular está ligado.");
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  };

  const limpar = async () => {
    setErr(null); setMsg(null); setBusy(true);
    const ok = await salvar(null, null, null);
    setBusy(false);
    if (ok) { setPos(null); setMsg("Localização removida."); }
  };

  const btnStyle: React.CSSProperties = { padding: "8px 14px", borderRadius: 6, background: GO, color: "var(--ps-contraste, #fff)", border: "none", fontSize: 12, fontWeight: 600, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 };
  const btnSec: React.CSSProperties = { padding: "8px 14px", borderRadius: 6, background: "transparent", color: TX, border: `1px solid ${BD}`, fontSize: 12, fontWeight: 600, cursor: busy ? "default" : "pointer" };
  return (
    <div style={{ marginBottom: 16, background: BG3, borderRadius: 8, padding: 14, border: `1px solid ${BD}` }} data-testid="orc-localizacao-gps">
      <div style={{ fontSize: 12, fontWeight: 700, color: TX, marginBottom: 2, display: "flex", alignItems: "center", gap: 4 }}>
        Localização da obra (GPS)
        <AjudaCampo chave="orcamentos.obra.localizacao_gps" rota="/dashboard/orcamentos" />
      </div>
      <div style={{ fontSize: 11, color: TXD, marginBottom: 10 }}>
        {pos
          ? <>Gravada: {pos.lat.toFixed(6)}, {pos.lng.toFixed(6)}{pos.prec != null ? ` · precisão ${pos.prec} m` : ""}{pos.em ? ` · ${new Date(pos.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}</>
          : "Na obra, grave a posição pelo celular: ela aparece no mapa de obras do Hub."}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" onClick={gravar} disabled={busy} style={btnStyle} data-testid="orc-gps-gravar">
          {busy ? "Aguarde…" : pos ? "Gravar de novo" : "Gravar localização da obra"}
        </button>
        {pos ? (
          <>
            <a href={`https://www.google.com/maps/search/?api=1&query=${pos.lat},${pos.lng}`} target="_blank" rel="noopener noreferrer" style={{ color: GO, fontWeight: 600, fontSize: 12 }} data-testid="orc-gps-mapa">Abrir no mapa</a>
            <button type="button" onClick={() => { void limpar(); }} disabled={busy} style={btnSec} data-testid="orc-gps-limpar">Limpar</button>
          </>
        ) : null}
      </div>
      {msg ? <div role="status" style={{ marginTop: 8, fontSize: 11, color: TX }}>{msg}</div> : null}
      {err ? <div role="alert" style={{ marginTop: 8, fontSize: 11, color: R }}>{err}</div> : null}
    </div>
  );
}
