"use client";
import React, { useState, useEffect, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CampoMoeda } from "@/components/comum/CampoMoeda";
import { CampoPercent } from "@/lib/ui/CampoPercent";
import { moedaParaNumero, numeroParaMoeda } from "@/lib/moeda-mascara";
import { CancelarPedidoModal } from "@/components/comum/CancelarPedidoModal";
import OrcamentoItensEditor, { type EditorItem } from "@/components/comum/OrcamentoItensEditor";
import { LockKeyholeOpen } from "lucide-react";

const BG="var(--ps-bg,#FAF7F2)",BG2="var(--ps-bg2,#FFFFFF)",BG3="var(--ps-bg3,#F0ECE3)";
const TX="var(--ps-text,#3D2314)",TXM="var(--ps-text-m,#6B5D4F)",TXD="var(--ps-text-d,#9C8E80)";
const BD="var(--ps-border,#E0D8CC)",GO="var(--ps-gold,#C8941A)";
const G="#22C55E",R="#EF4444",B="#3B82F6",Y="#F59E0B",P="#8B5CF6",T="#14B8A6";

type Pedido = {
  id:string; company_id:string; numero:string; orcamento_origem_id:string;
  cliente_id:string; cliente_nome:string; cliente_cnpj:string; cliente_email:string; cliente_telefone:string;
  endereco_entrega:string;
  data_pedido:string; data_prevista_entrega:string; data_entrega:string; data_faturamento:string;
  status:string;
  vendedor_nome:string; comissao_percentual:number; comissao_valor:number;
  condicao_pagamento:string; forma_pagamento:string; parcelas:number; primeiro_vencimento:string;
  prazo_entrega_dias:number; frete_tipo:string; frete_valor:number; transportadora:string;
  subtotal:number; desconto_percentual:number; desconto_valor:number; acrescimo_valor:number; total:number; total_pago:number;
  observacoes:string; observacoes_internas:string;
  nf_numero:string; nf_emitida:boolean; titulos_gerados:boolean;
  edicao_liberada?:boolean; edicao_liberada_motivo?:string;
  hash_publico:string;
  created_at:string;
};

const STATUS_CFG:Record<string,{cor:string;icon:string;label:string}> = {
  aberto:      {cor:B, icon:"📋", label:"Aberto"},
  producao:    {cor:P, icon:"🔨", label:"Em Produção"},
  separacao:   {cor:T, icon:"📦", label:"Separação"},
  despachado:  {cor:Y, icon:"🚚", label:"Despachado"},
  entregue:    {cor:G, icon:"✅", label:"Entregue"},
  faturado:    {cor:GO,icon:"📄", label:"Faturado"},
  concluido:   {cor:G, icon:"🎯", label:"Concluído"},
  cancelado:   {cor:R, icon:"❌", label:"Cancelado"},
  cancelado_parcial: {cor:R, icon:"", label:"Cancelado parcial"},
};

const CONDS = ['À vista','7 dias','14 dias','21 dias','30 dias','30/60 dias','30/60/90 dias','45 dias','60 dias','90 dias'];
const FORMAS = ['PIX','Boleto','Transferência','Cartão Crédito','Cartão Débito','Dinheiro','Cheque','Múltiplas'];

const fmtR=(v:any)=>`R$ ${(Number(v)||0).toLocaleString("pt-BR",{minimumFractionDigits:2})}`;
const fmtD=(v:string)=>v?new Date(v+'T00:00:00').toLocaleDateString("pt-BR"):'—';

export default function PedidosPage(){
  const { companyIds, selInfo, companies, sel } = useCompanyIds();
  const [pedidos,setPedidos]=useState<Pedido[]>([]);
  const [orcamentosAprovados,setOrcamentosAprovados]=useState<any[]>([]);
  const [loading,setLoading]=useState(true);
  const [busca,setBusca]=useState("");
  const [filtroStatus,setFiltroStatus]=useState("todos");
  const [msg,setMsg]=useState("");
  const [showConverter,setShowConverter]=useState(false);
  const [showDetalhes,setShowDetalhes]=useState<Pedido|null>(null);
  const [itensDetalhe,setItensDetalhe]=useState<any[]>([]);
  const [showGerarTitulos,setShowGerarTitulos]=useState<Pedido|null>(null);
  // SPEC "Cancelar pedido + nota juntos" — cancela a NFS-e autorizada (provedor) + o pedido juntos.
  const [cancelarPed,setCancelarPed]=useState<Pedido|null>(null);
  const [cancelarNfse,setCancelarNfse]=useState<{autorizada:boolean;notaId:string|null;notaNumero:string|null}>({autorizada:false,notaId:null,notaNumero:null});
  // FEAT-ONDA-4-ORCAMENTO-PEDIDO-UX-v1 · editor de itens do pedido
  const [editarItens,setEditarItens]=useState<Pedido|null>(null);
  const [itensEdicao,setItensEdicao]=useState<EditorItem[]>([]);
  const [salvandoItens,setSalvandoItens]=useState(false);
  const [deepLinkAberto,setDeepLinkAberto]=useState(false);
  // SPEC Vender e Faturar · liberação de edição de pedido faturado/com NF
  const [liberarPedido,setLiberarPedido]=useState<Pedido|null>(null);
  const [liberarMotivo,setLiberarMotivo]=useState("");
  const [liberando,setLiberando]=useState(false);
  // #14960/P1 GE nova_venda (req 0c24c576): parcelas editáveis uma a uma (valor e vencimento) antes de gerar os títulos,
  // em vez do rateio só igual. Pré-preenchidas com o rateio igual; a soma precisa bater com o total do pedido.
  const [parcelasEdit,setParcelasEdit]=useState<{valor:number;vencimento:string}[]>([]);

  useEffect(()=>{
    if(companyIds.length>0){loadPedidos();loadOrcamentosAprovados();}
  },[companyIds.join(",")]);

  // Deep-link "Abrir Pedido →" vindo da tela de Orçamentos (/dashboard/pedidos?abrir=<id>):
  // assim que os pedidos carregam, abre o Detalhes daquele pedido (onde vive "Editar Itens").
  useEffect(()=>{
    if(deepLinkAberto||pedidos.length===0)return;
    // ?id= é o deep-link do Hub (/dashboard/projetos/pedidos?id=<pedido>, "Ver pedido"); ?abrir= continua valendo.
    const sp=new URLSearchParams(window.location.search);
    const abrir=sp.get('id')||sp.get('abrir');
    if(!abrir)return;
    const p=pedidos.find(x=>x.id===abrir);
    if(p){setDeepLinkAberto(true);abrirDetalhes(p);}
  },[pedidos,deepLinkAberto]);

  const loadPedidos=async()=>{
    if(companyIds.length===0){setLoading(false);return;}
    setLoading(true);
    const{data,error}=await supabase.from("erp_pedidos").select("*").in("company_id",companyIds).order("data_pedido",{ascending:false}).limit(200);
    if(data)setPedidos(data);
    if(error&&!error.message.includes('does not exist'))setMsg("Não foi possível carregar os pedidos. Tente novamente.");
    setLoading(false);
  };

  const loadOrcamentosAprovados=async()=>{
    if(companyIds.length===0)return;
    const{data}=await supabase.from("erp_orcamentos").select("*").in("company_id",companyIds).eq("status","aprovado").order("data_aprovacao",{ascending:false}).limit(50);
    if(data)setOrcamentosAprovados(data);
  };

  const converterOrcamento=async(orcId:string)=>{
    const{data:{user}}=await supabase.auth.getUser();
    const{data,error}=await supabase.rpc('converter_orcamento_pedido',{p_orcamento_id:orcId,p_user_id:user?.id});
    if(error){setMsg("❌ Não foi possível converter o orçamento em pedido. Tente novamente.");return;}
    setMsg("✅ Orçamento convertido em pedido!");
    setShowConverter(false);
    loadPedidos();loadOrcamentosAprovados();
    setTimeout(()=>setMsg(""),3000);
  };

  // Abre o fluxo próprio de cancelamento (NFS-e + pedido): busca a última NFS-e do pedido p/ saber se há
  // nota autorizada a cancelar antes. O cancelamento NÃO passa pelo "Atualizar status" (evita caminho que
  // não cancela a nota nem as parcelas).
  const abrirCancelar=async(ped:Pedido)=>{
    const{data}=await supabase
      .from("erp_nfse_emitidas")
      .select("id,numero,status")
      .eq("pedido_id",ped.id)
      .order("criado_em",{ascending:false})
      .limit(1)
      .maybeSingle();
    const nota=data as {id:string;numero:string|null;status:string}|null;
    const autorizada=nota?.status==='autorizada';
    setCancelarNfse({autorizada:!!autorizada,notaId:autorizada?(nota?.id??null):null,notaNumero:nota?.numero??null});
    setCancelarPed(ped);
    setShowDetalhes(null);
  };

  const mudarStatus=async(ped:Pedido,novoStatus:string)=>{
    // Cancelamento só pelo fluxo próprio (abrirCancelar) — nunca um UPDATE cru de status.
    if(novoStatus==='cancelado'||novoStatus==='cancelado_parcial'){ void abrirCancelar(ped); return; }
    const update:any={status:novoStatus};
    if(novoStatus==='entregue')update.data_entrega=new Date().toISOString().slice(0,10);
    if(novoStatus==='faturado')update.data_faturamento=new Date().toISOString().slice(0,10);
    await supabase.from("erp_pedidos").update(update).eq("id",ped.id);
    setMsg(`✅ Status alterado para ${STATUS_CFG[novoStatus]?.label}`);
    loadPedidos();
    setTimeout(()=>setMsg(""),3000);
  };

  const abrirDetalhes=async(p:Pedido)=>{
    setShowDetalhes(p);
    const{data}=await supabase.from("erp_pedidos_itens").select("*").eq("pedido_id",p.id).order("ordem");
    setItensDetalhe(data||[]);
  };

  // SPEC Vender e Faturar (#8085): o pedido 'aberto' (e demais status pré-faturamento) edita direto.
  // 'faturado' OU NF emitida exigem LIBERAÇÃO explícita (fn_pedido_liberar_edicao grava
  // edicao_liberada + por/em/motivo) por causa do impacto fiscal/financeiro — depois de liberado,
  // edita como os demais. O backend (fn_pedido_editar_itens) é a defesa real.
  // #8147: pedido 'cancelado' nem 'cancelado_parcial' nunca edita.
  const pedidoPrecisaLiberacao=(p:Pedido)=>p.status!=='cancelado' && p.status!=='cancelado_parcial' && (p.nf_emitida || p.status==='faturado');
  const pedidoEditavel=(p:Pedido)=>p.status!=='cancelado' && p.status!=='cancelado_parcial' && (!pedidoPrecisaLiberacao(p) || !!p.edicao_liberada);

  const abrirEditarItens=async(p:Pedido)=>{
    const{data}=await supabase.from("erp_pedidos_itens").select("*").eq("pedido_id",p.id).order("ordem");
    setItensEdicao((data||[]).map((i,idx):EditorItem=>({
      id:i.id,
      ordem:Number(i.ordem)||idx+1,
      tipo_item:i.tipo_item==='servico'?'servico':'produto',
      produto_id:i.produto_id??null, produto_codigo:i.produto_codigo??null,
      produto_nome:i.produto_nome??null, produto_descricao:i.produto_descricao??null,
      servico_id:i.servico_id??null, servico_codigo:i.servico_codigo??null,
      servico_descricao:i.servico_descricao??null,
      unidade:i.unidade||'UN',
      quantidade:Number(i.quantidade)||0,
      preco_unitario:Number(i.preco_unitario)||0,
      preco_custo:i.preco_custo??null,
      desconto_percentual:Number(i.desconto_percentual)||0,
      desconto_valor:Number(i.desconto_valor)||0,
      avulso:!!i.avulso,
      subtotal:Number(i.subtotal)||0,
    })));
    setEditarItens(p);
  };

  const liberarEdicaoPedido=async()=>{
    if(!liberarPedido)return;
    const motivo=liberarMotivo.trim();
    if(motivo.length<5){setMsg("Descreva o motivo da liberação (mín. 5 caracteres).");return;}
    setLiberando(true);
    const{data,error}=await supabase.rpc('fn_pedido_liberar_edicao',{p_pedido_id:liberarPedido.id,p_motivo:motivo});
    setLiberando(false);
    if(error){setMsg("Não foi possível liberar a edição do pedido. Tente novamente.");return;}
    const r=data as {ok?:boolean;erro?:string}|null;
    if(!r||r.ok===false){setMsg(r?.erro||"Falha ao liberar a edição");return;}
    const p={...liberarPedido,edicao_liberada:true,edicao_liberada_motivo:motivo};
    setLiberarPedido(null); setLiberarMotivo("");
    setShowDetalhes(prev=>prev&&prev.id===p.id?p:prev);
    await loadPedidos();
    // já abre o editor de itens com a edição liberada
    abrirEditarItens(p); setShowDetalhes(null);
    setMsg("Edição liberada · o impacto fiscal/financeiro é de sua responsabilidade. Revise as Contas a Receber após salvar.");
    setTimeout(()=>setMsg(""),6000);
  };

  const salvarItensEdicao=async()=>{
    if(!editarItens)return;
    setSalvandoItens(true);
    // RD-25: grava via fn_pedido_editar_itens (defesa REAL no backend — valida NF emitida,
    // regrava itens, trigger recalc_pedido_total cuida do total, registra trilha). Substitui
    // o delete/insert cru do front (que não checava NF nem deixava rastro).
    const{data,error}=await supabase.rpc('fn_pedido_editar_itens',{
      p_pedido_id:editarItens.id,
      p_itens:itensEdicao,
    });
    setSalvandoItens(false);
    if(error){setMsg("❌ Não foi possível salvar os itens do pedido. Tente novamente.");return;}
    const r=data as {ok?:boolean;erro?:string;itens?:number;titulos_precisa_revisao?:boolean}|null;
    if(!r||r.ok===false){setMsg("❌ "+(r?.erro||"Falha ao salvar itens do pedido"));return;}
    setEditarItens(null);
    setMsg(r.titulos_precisa_revisao
      ? `✅ ${r.itens} item(ns) salvos · total recalculado. ⚠️ Títulos já gerados — revise as Contas a Receber.`
      : `✅ ${r.itens} item(ns) salvos · total recalculado.`);
    loadPedidos();
    setTimeout(()=>setMsg(""),r.titulos_precisa_revisao?6000:3000);
  };

  // Rateio igual padrão (ajuste do arredondamento na última parcela), usado para pré-preencher a edição.
  const montarParcelasPadrao=(p:Pedido):{valor:number;vencimento:string}[]=>{
    const parcelas=Math.max(1,Number(p.parcelas)||1);
    const total=Number(p.total)||0;
    const valorParcela=Math.round((total/parcelas)*100)/100;
    const primeiroVenc=p.primeiro_vencimento?new Date(p.primeiro_vencimento+'T00:00:00'):new Date();
    const r:{valor:number;vencimento:string}[]=[];
    for(let i=0;i<parcelas;i++){
      const dataVenc=new Date(primeiroVenc);
      dataVenc.setMonth(dataVenc.getMonth()+i);
      const valorFinal=i===parcelas-1?Math.round((total-(valorParcela*(parcelas-1)))*100)/100:valorParcela;
      r.push({valor:valorFinal,vencimento:dataVenc.toISOString().slice(0,10)});
    }
    return r;
  };

  // Abre o modal já com as parcelas editáveis pré-preenchidas pelo rateio igual.
  const abrirGerarTitulos=(p:Pedido)=>{ setParcelasEdit(montarParcelasPadrao(p)); setShowGerarTitulos(p); };

  const somaParcelas=parcelasEdit.reduce((s,x)=>s+(Number(x.valor)||0),0);
  const parcelasBatem=!!showGerarTitulos && Math.abs(somaParcelas-(Number(showGerarTitulos.total)||0))<0.01 && parcelasEdit.every(x=>x.vencimento);

  const gerarTitulosReceber=async(p:Pedido)=>{
    if(p.titulos_gerados){setMsg("⚠️ Títulos já foram gerados para este pedido");return;}
    // Usa as parcelas editadas; se por algum motivo estiverem vazias, cai no rateio igual.
    const linhas=parcelasEdit.length?parcelasEdit:montarParcelasPadrao(p);
    const total=Number(p.total)||0;
    const soma=linhas.reduce((s,x)=>s+(Number(x.valor)||0),0);
    if(Math.abs(soma-total)>=0.01){setMsg(`❌ A soma das parcelas (${fmtR(soma)}) precisa ser igual ao total do pedido (${fmtR(total)}) para gerar os títulos.`);return;}
    if(linhas.some(x=>!x.vencimento)){setMsg("❌ Informe o vencimento de todas as parcelas antes de gerar os títulos.");return;}
    const n=linhas.length;

    const lancamentos=linhas.map((x,i)=>({
      company_id:p.company_id,
      tipo:'receita',
      descricao:`Pedido ${p.numero} - ${p.cliente_nome}${n>1?` (${i+1}/${n})`:''}`,
      valor:Math.round((Number(x.valor)||0)*100)/100,
      data_vencimento:x.vencimento,
      data_emissao:new Date().toISOString().slice(0,10),
      cliente_nome:p.cliente_nome,
      cliente_cnpj:p.cliente_cnpj,
      status:'pendente',
      origem:'pedido',
      ref_tipo:'pedido',
      ref_id:p.id,
      observacoes:`Gerado automaticamente do pedido ${p.numero}`,
    }));

    const{error}=await supabase.from("erp_lancamentos").insert(lancamentos);
    if(error){setMsg("❌ Não foi possível gerar os títulos do pedido. Tente novamente.");return;}

    await supabase.from("erp_pedidos").update({titulos_gerados:true}).eq("id",p.id);
    setMsg(`✅ ${n} título(s) gerado(s) no Operacional - Contas a Receber`);
    setShowGerarTitulos(null);
    loadPedidos();
    setTimeout(()=>setMsg(""),4000);
  };

  const filtrados=useMemo(()=>{
    let r=pedidos;
    if(filtroStatus!=="todos")r=r.filter(p=>p.status===filtroStatus);
    if(busca.trim()){
      const b=busca.toLowerCase();
      r=r.filter(p=>(p.numero||'').toLowerCase().includes(b)||(p.cliente_nome||'').toLowerCase().includes(b)||(p.cliente_cnpj||'').includes(b.replace(/\D/g,'')));
    }
    return r;
  },[pedidos,filtroStatus,busca]);

  const kpiTotal=pedidos.filter(p=>!['cancelado','cancelado_parcial','concluido'].includes(p.status)).length;
  const kpiProducao=pedidos.filter(p=>['producao','separacao'].includes(p.status)).length;
  const kpiEntrega=pedidos.filter(p=>['despachado','entregue'].includes(p.status)).length;
  const kpiValorAberto=pedidos.filter(p=>!['cancelado','cancelado_parcial','concluido'].includes(p.status)).reduce((s,p)=>s+Number(p.total||0),0);
  const kpiFaturado30d=pedidos.filter(p=>{if(!p.data_faturamento)return false;const d=new Date(p.data_faturamento);return(Date.now()-d.getTime())<30*24*60*60*1000;}).reduce((s,p)=>s+Number(p.total||0),0);

  const inp:React.CSSProperties={background:BG3,border:`1px solid ${BD}`,color:TX,borderRadius:6,padding:"8px 10px",fontSize:12,outline:"none",width:"100%"};

  return(
    <div style={{minHeight:"100vh",background:BG,padding:20}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16,flexWrap:"wrap",gap:8}}>
        <div>
          <h1 style={{margin:0,fontSize:22,fontWeight:700,color:TX,display:'flex',alignItems:'center',gap:8}}>
            Pedidos de Venda
            <span style={{fontSize:9,padding:'2px 6px',borderRadius:4,background:GO+'20',color:GO,fontWeight:700,letterSpacing:0.5}}>v4</span>
          </h1>
          <div style={{fontSize:11,color:TXD,display:"flex",alignItems:"center",gap:6}}>
            <span>Gestão completa: do pedido à entrega e faturamento</span>
            <span>·</span>
            <span style={{fontWeight:600,color:selInfo.isGroup?GO:TXM}}>
              {selInfo.tipo==='consolidado'?'📊 Todas':selInfo.tipo==='grupo'?'📁 Grupo':'🏢'} {selInfo.nome}
              {selInfo.isGroup&&` (${selInfo.count})`}
            </span>
          </div>
        </div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
          {orcamentosAprovados.length>0&&(
            <span style={{display:"inline-flex",alignItems:"center",gap:4}}>
              <button onClick={()=>setShowConverter(true)} style={{padding:"8px 16px",borderRadius:8,background:G+"15",color:G,fontSize:12,fontWeight:600,border:`1px solid ${G}40`,cursor:"pointer"}}>✅ Converter Orçamento ({orcamentosAprovados.length})</button>
              <AjudaCampo chave="pedidos.acao_converter" />
            </span>
          )}
        </div>
      </div>

      {msg&&<div style={{background:msg.startsWith("✅")?G+"15":msg.startsWith("❌")?R+"15":Y+"15",border:`1px solid ${msg.startsWith("✅")?G:msg.startsWith("❌")?R:Y}40`,borderRadius:8,padding:"8px 14px",marginBottom:12,fontSize:11,color:msg.startsWith("✅")?G:msg.startsWith("❌")?R:Y,cursor:"pointer"}} onClick={()=>setMsg("")}>{msg}</div>}

      {/* KPIs */}
      <div className="no-print" style={{display:"grid",gridTemplateColumns:"repeat(5,1fr)",gap:8,marginBottom:16}}>
        {[
          {l:"Pedidos Ativos",v:String(kpiTotal),c:B,icon:"🎯",a:"pedidos.kpi_ativos"},
          {l:"Em Produção",v:String(kpiProducao),c:P,icon:"🔨",a:"pedidos.kpi_producao"},
          {l:"Em Entrega",v:String(kpiEntrega),c:Y,icon:"🚚",a:"pedidos.kpi_entrega"},
          {l:"Valor em Aberto",v:fmtR(kpiValorAberto),c:GO,icon:"💰",a:"pedidos.kpi_valor_aberto"},
          {l:"Faturado 30d",v:fmtR(kpiFaturado30d),c:G,icon:"📊",a:"pedidos.kpi_faturado30d"},
        ].map((k,i)=>(
          <div key={i} style={{background:BG2,borderRadius:10,padding:"10px 14px",border:`1px solid ${BD}`}}>
            <div style={{display:"flex",alignItems:"center",fontSize:8,color:TXD,textTransform:"uppercase",letterSpacing:0.5}}>{k.icon} {k.l}<AjudaCampo chave={k.a} /></div>
            <div style={{fontSize:15,fontWeight:700,color:k.c,marginTop:2}}>{k.v}</div>
          </div>
        ))}
      </div>

      {/* Filtros */}
      <div className="no-print" style={{display:"flex",gap:8,marginBottom:12,alignItems:"center",flexWrap:"wrap"}}>
        <div style={{flex:1,minWidth:200,position:"relative",display:"flex",alignItems:"center",gap:4}}>
          <input value={busca} onChange={e=>setBusca(e.target.value)} placeholder="Buscar por número, cliente, CNPJ..." style={{...inp,paddingLeft:32}}/>
          <span style={{position:"absolute",left:10,top:"50%",transform:"translateY(-50%)",fontSize:14,color:TXD}}>🔍</span>
          <AjudaCampo chave="pedidos.busca" />
        </div>
        <div style={{display:"flex",gap:4,flexWrap:"wrap",alignItems:"center"}}>
          <AjudaCampo chave="pedidos.filtro_status" />
          <button onClick={()=>setFiltroStatus("todos")} style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroStatus==="todos"?GO:BD}`,background:filtroStatus==="todos"?GO+"12":"transparent",color:filtroStatus==="todos"?GO:TXM,cursor:"pointer",fontWeight:filtroStatus==="todos"?600:400}}>Todos</button>
          {Object.entries(STATUS_CFG).map(([k,cfg])=>(
            <button key={k} onClick={()=>setFiltroStatus(k)} style={{padding:"6px 10px",borderRadius:6,fontSize:10,border:`1px solid ${filtroStatus===k?cfg.cor:BD}`,background:filtroStatus===k?cfg.cor+"12":"transparent",color:filtroStatus===k?cfg.cor:TXM,cursor:"pointer",fontWeight:filtroStatus===k?600:400}}>{cfg.icon} {cfg.label}</button>
          ))}
        </div>
      </div>

      {/* Modal: converter orçamento */}
      {showConverter&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setShowConverter(false)}>
          <div style={{background:BG2,borderRadius:16,padding:24,maxWidth:800,width:"100%",maxHeight:"85vh",overflowY:"auto",border:`1px solid ${BD}`}} onClick={e=>e.stopPropagation()}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
              <div>
                <div style={{fontSize:18,fontWeight:700,color:TX}}>✅ Converter Orçamento Aprovado em Pedido</div>
                <div style={{fontSize:11,color:TXD}}>Todos os itens, condições e valores serão copiados automaticamente</div>
              </div>
              <button onClick={()=>setShowConverter(false)} style={{background:"none",border:"none",color:TXD,fontSize:22,cursor:"pointer"}}>✕</button>
            </div>
            {orcamentosAprovados.length===0?(
              <div style={{padding:30,textAlign:"center",color:TXD}}>Nenhum orçamento aprovado pendente de conversão.</div>
            ):(
              <div style={{display:"flex",flexDirection:"column",gap:8}}>
                {orcamentosAprovados.map(o=>(
                  <div key={o.id} style={{background:BG3,borderRadius:10,padding:14,border:`1px solid ${BD}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div>
                      <div style={{fontSize:13,fontWeight:600,color:TX}}>
                        <span style={{color:GO,fontFamily:"monospace"}}>{o.numero}</span> · {o.cliente_nome}
                      </div>
                      <div style={{fontSize:10,color:TXD,marginTop:3}}>
                        Emissão: {fmtD(o.data_emissao)} · Aprovado: {fmtD(o.data_aprovacao?.slice(0,10))}
                      </div>
                      <div style={{fontSize:14,fontWeight:700,color:G,marginTop:4}}>{fmtR(o.total)}</div>
                    </div>
                    <button onClick={()=>converterOrcamento(o.id)} style={{padding:"8px 16px",borderRadius:8,background:"#C8941A",color:"#FFF",fontSize:12,fontWeight:600,border:"none",cursor:"pointer"}}>→ Criar Pedido</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal: Detalhes do Pedido */}
      {showDetalhes&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:100,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setShowDetalhes(null)}>
          <div style={{background:BG2,borderRadius:16,padding:24,maxWidth:900,width:"100%",maxHeight:"90vh",overflowY:"auto",border:`1px solid ${BD}`}} onClick={e=>e.stopPropagation()}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
              <div>
                <div style={{fontSize:18,fontWeight:700,color:TX}}>Pedido <span style={{color:GO,fontFamily:"monospace"}}>{showDetalhes.numero}</span></div>
                <div style={{fontSize:11,color:TXD}}>{showDetalhes.cliente_nome}</div>
              </div>
              <button onClick={()=>setShowDetalhes(null)} style={{background:"none",border:"none",color:TXD,fontSize:22,cursor:"pointer"}}>✕</button>
            </div>

            {/* Info cards */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:16}}>
              <div style={{background:BG3,borderRadius:8,padding:10}}><div style={{fontSize:9,color:TXD}}>EMISSÃO</div><div style={{fontSize:13,fontWeight:600,color:TX}}>{fmtD(showDetalhes.data_pedido)}</div></div>
              <div style={{background:BG3,borderRadius:8,padding:10}}><div style={{fontSize:9,color:TXD}}>ENTREGA PREV.</div><div style={{fontSize:13,fontWeight:600,color:TX}}>{fmtD(showDetalhes.data_prevista_entrega)}</div></div>
              <div style={{background:BG3,borderRadius:8,padding:10}}><div style={{fontSize:9,color:TXD}}>CONDIÇÃO</div><div style={{fontSize:13,fontWeight:600,color:TX}}>{showDetalhes.condicao_pagamento||'—'}</div></div>
              <div style={{background:BG3,borderRadius:8,padding:10}}><div style={{fontSize:9,color:TXD}}>TOTAL</div><div style={{fontSize:15,fontWeight:700,color:G}}>{fmtR(showDetalhes.total)}</div></div>
            </div>

            {/* FEAT-ONDA-4: TOTAL GERAL com composicao Servicos/Produtos/Total */}
            <div style={{background:BG3,borderRadius:10,padding:14,marginBottom:14,border:`1px solid ${GO}40`}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
                <div>
                  <div style={{fontSize:9,color:TXD,textTransform:"uppercase",letterSpacing:0.5}}>TOTAL GERAL</div>
                  <div style={{fontSize:24,fontWeight:700,color:G}}>{fmtR(showDetalhes.total)}</div>
                </div>
                <div style={{fontSize:11,color:TXM,display:"flex",gap:14,flexWrap:"wrap",justifyContent:"flex-end"}}>
                  <span>Serviços <strong style={{color:P}}>{fmtR(itensDetalhe.filter((i:any)=>i.tipo_item==='servico').reduce((s:number,i:any)=>s+Number(i.subtotal||0),0))}</strong></span>
                  <span>·</span>
                  <span>Produtos <strong style={{color:GO}}>{fmtR(itensDetalhe.filter((i:any)=>(i.tipo_item||'produto')==='produto').reduce((s:number,i:any)=>s+Number(i.subtotal||0),0))}</strong></span>
                </div>
              </div>
            </div>

            {/* Itens */}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
              <div style={{fontSize:11,fontWeight:600,color:GO}}>📦 Itens</div>
              {pedidoEditavel(showDetalhes)?(
                <span style={{display:"inline-flex",alignItems:"center",gap:4}}>
                  <button className="no-print" onClick={()=>{abrirEditarItens(showDetalhes);setShowDetalhes(null);}} style={{fontSize:10,padding:"4px 10px",borderRadius:6,background:B+"15",color:B,border:`1px solid ${B}40`,cursor:"pointer",fontWeight:600}}>✏️ Editar Itens</button>
                  {showDetalhes.edicao_liberada&&<span title="Edição liberada após faturamento/NF" style={{display:"inline-flex",alignItems:"center",gap:3,fontSize:8,fontWeight:700,color:Y,background:Y+"18",padding:"2px 6px",borderRadius:5}}><LockKeyholeOpen size={9} strokeWidth={1.5}/> liberado</span>}
                  <AjudaCampo chave="pedidos.acao_editar_itens" alinhar="fim" />
                </span>
              ):pedidoPrecisaLiberacao(showDetalhes)?(
                <span style={{display:"inline-flex",alignItems:"center",gap:4}}>
                  <button className="no-print" onClick={()=>{setLiberarPedido(showDetalhes);setLiberarMotivo("");}} style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,padding:"4px 10px",borderRadius:6,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontWeight:600}} title={showDetalhes.nf_emitida?"NF emitida — editar exige liberação (impacto fiscal/financeiro)":"Pedido faturado — editar exige liberação (impacto financeiro)"}><LockKeyholeOpen size={12} strokeWidth={1.5}/> Liberar edição</button>
                  <AjudaCampo chave="pedidos.acao_liberar_edicao" alinhar="fim" />
                </span>
              ):null}
            </div>
            <div style={{background:BG3,borderRadius:10,overflow:"hidden",marginBottom:16}}>
              <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
                <thead><tr style={{borderBottom:`1px solid ${BD}`}}>
                  <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Produto</th>
                  <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10,width:80}}>Qtd</th>
                  <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10,width:100}}>Preço</th>
                  <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10,width:110}}>Subtotal</th>
                </tr></thead>
                <tbody>
                  {itensDetalhe.map(it=>(
                    <tr key={it.id} style={{borderBottom:`0.5px solid ${BD}`}}>
                      <td style={{padding:"6px 8px"}}>
                        <div style={{fontWeight:500,color:TX}}>{it.produto_nome}</div>
                        {it.produto_codigo&&<div style={{fontSize:9,color:TXD,fontFamily:"monospace"}}>{it.produto_codigo}</div>}
                      </td>
                      <td style={{padding:"6px 8px",textAlign:"center",color:TXM}}>{Number(it.quantidade).toLocaleString("pt-BR")} {it.unidade}</td>
                      <td style={{padding:"6px 8px",textAlign:"right",color:TXM}}>{fmtR(it.preco_unitario)}</td>
                      <td style={{padding:"6px 8px",textAlign:"right",fontWeight:600,color:G}}>{fmtR(it.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Ações */}
            <div className="no-print" style={{background:BG3,borderRadius:10,padding:14,marginBottom:12}}>
              <div style={{display:"flex",alignItems:"center",fontSize:11,fontWeight:600,color:GO,marginBottom:10}}>🔄 Atualizar Status<AjudaCampo chave="pedidos.acao_status" /></div>
              <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
                {Object.entries(STATUS_CFG).filter(([k])=>k!==showDetalhes.status&&k!=='cancelado'&&k!=='cancelado_parcial').map(([k,cfg])=>(
                  <button key={k} onClick={()=>{mudarStatus(showDetalhes,k);setShowDetalhes(null);}} style={{padding:"6px 12px",borderRadius:6,fontSize:10,background:cfg.cor+"12",color:cfg.cor,border:`1px solid ${cfg.cor}30`,cursor:"pointer",fontWeight:600}}>{cfg.icon} {cfg.label}</button>
                ))}
              </div>
            </div>

            {/* SPEC "Cancelar pedido + nota juntos" (RD-98): ação própria, fora do "Atualizar status", pois
                cancela a NFS-e autorizada vinculada (no provedor) e as parcelas previstas junto ao pedido. */}
            {showDetalhes.status!=='cancelado'&&showDetalhes.status!=='cancelado_parcial'&&(
              <div className="no-print" style={{display:"flex",alignItems:"center",gap:6,marginBottom:12}}>
                <button data-testid="pedido-cancelar-abrir" onClick={()=>{void abrirCancelar(showDetalhes);}}
                  style={{flex:1,padding:"10px 12px",borderRadius:10,background:R+"12",color:R,border:`1px solid ${R}40`,cursor:"pointer",fontSize:12,fontWeight:600}}>
                  Cancelar pedido e nota
                </button>
                <AjudaCampo chave="pedidos.acao_cancelar_pedido_nota" rota="/dashboard/commerce/otc" alinhar="fim" />
              </div>
            )}

            {!showDetalhes.titulos_gerados&&(
              <div style={{display:"flex",alignItems:"center",gap:6}}>
                <button onClick={()=>abrirGerarTitulos(showDetalhes)} style={{flex:1,padding:"12px",borderRadius:10,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontSize:13,fontWeight:600}}>
                  💸 Gerar Contas a Receber no Operacional
                </button>
                <AjudaCampo chave="pedidos.acao_gerar_titulos" alinhar="fim" />
              </div>
            )}
            {showDetalhes.titulos_gerados&&(
              <div style={{padding:"10px",borderRadius:8,background:G+"15",color:G,textAlign:"center",fontSize:11,fontWeight:600}}>✅ Títulos já foram gerados no Operacional</div>
            )}
          </div>
        </div>
      )}

      {/* FEAT-ONDA-4: Modal Editar Itens do Pedido (status nao faturado/cancelado) */}
      {editarItens&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.5)",zIndex:105,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setEditarItens(null)}>
          <div style={{background:BG2,borderRadius:16,padding:24,maxWidth:1000,width:"100%",maxHeight:"90vh",overflowY:"auto",border:`1px solid ${BD}`}} onClick={e=>e.stopPropagation()}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}}>
              <div>
                <div style={{fontSize:18,fontWeight:700,color:TX}}>✏️ Editar Itens · <span style={{color:GO,fontFamily:"monospace"}}>{editarItens.numero}</span></div>
                <div style={{fontSize:11,color:TXD}}>Status: {STATUS_CFG[editarItens.status]?.label || editarItens.status} · O total será recalculado automaticamente.</div>
              </div>
              <button onClick={()=>setEditarItens(null)} style={{background:"none",border:"none",color:TXD,fontSize:22,cursor:"pointer"}}>✕</button>
            </div>

            {/* SPEC Vender e Faturar: MESMO editor de itens do Orçamento (produto/serviço/avulso +
                desconto). Inclui/edita/exclui com vínculo real (produto_id/servico_id) · o subtotal e
                o total são recalculados pelas triggers do GE ao salvar (sem rota paralela). */}
            <div style={{background:BG3,borderRadius:8,padding:12,marginBottom:12}}>
              <OrcamentoItensEditor
                companyId={editarItens.company_id}
                itens={itensEdicao}
                onChange={setItensEdicao}
                comDesconto
                comAvulso
                rotaAjuda="/dashboard/pedidos"
              />
            </div>

            <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
              <button onClick={()=>setEditarItens(null)} style={{padding:"10px 20px",borderRadius:8,background:"transparent",border:`1px solid ${BD}`,color:TX,fontSize:12,cursor:"pointer"}}>Cancelar</button>
              <button onClick={salvarItensEdicao} disabled={salvandoItens} style={{padding:"10px 24px",borderRadius:8,background:GO,color:"#FFF",fontSize:13,fontWeight:600,border:"none",cursor:salvandoItens?"wait":"pointer",opacity:salvandoItens?0.6:1}}>{salvandoItens?'Salvando…':'Salvar Itens'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Cancelar pedido + nota (fluxo próprio, compartilhado com o Vender e Faturar) */}
      {cancelarPed&&(
        <CancelarPedidoModal
          pedido={{id:cancelarPed.id,numero:cancelarPed.numero,cliente_nome:cancelarPed.cliente_nome,total:cancelarPed.total,company_id:cancelarPed.company_id}}
          nfseAutorizada={cancelarNfse.autorizada}
          notaId={cancelarNfse.notaId}
          notaNumero={cancelarNfse.notaNumero}
          onClose={()=>setCancelarPed(null)}
          onDone={async()=>{setCancelarPed(null);await loadPedidos();}}
        />
      )}

      {/* SPEC Vender e Faturar: Modal Liberar edição de pedido faturado/com NF */}
      {liberarPedido&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:106,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>{if(!liberando){setLiberarPedido(null);setLiberarMotivo("");}}}>
          <div style={{background:BG2,borderRadius:16,padding:24,maxWidth:520,width:"100%",border:`1px solid ${BD}`}} onClick={e=>e.stopPropagation()}>
            <div style={{display:"flex",alignItems:"center",gap:6,fontSize:18,fontWeight:700,color:GO,marginBottom:6}}><LockKeyholeOpen size={18} strokeWidth={1.5}/> Liberar edição · <span style={{fontFamily:"monospace"}}>{liberarPedido.numero}</span></div>
            <div style={{fontSize:12.5,color:TXM,marginBottom:14,lineHeight:1.5}}>
              Este pedido está <b style={{color:TX}}>{liberarPedido.nf_emitida?"com NF emitida":"faturado"}</b>. Editar os itens agora
              <b style={{color:R}}> altera valores com impacto fiscal e financeiro</b> — se já houver Contas a Receber geradas,
              revise-as depois. A liberação fica registrada (quem, quando e o motivo).
            </div>
            <label style={{display:"block",marginBottom:16}}>
              <span style={{display:"flex",alignItems:"center",fontSize:11,fontWeight:600,color:TX,marginBottom:4}}>
                Motivo da liberação
                <AjudaCampo chave="pedidos.acao_liberar_edicao" />
              </span>
              <textarea
                value={liberarMotivo}
                onChange={e=>setLiberarMotivo(e.target.value)}
                rows={3}
                placeholder="Ex.: correção de quantidade acordada com o cliente após o faturamento."
                style={{...inp,resize:"vertical",minHeight:64}}
              />
            </label>
            <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
              <button onClick={()=>{setLiberarPedido(null);setLiberarMotivo("");}} disabled={liberando} style={{padding:"10px 20px",borderRadius:8,background:"transparent",border:`1px solid ${BD}`,color:TX,fontSize:12,cursor:liberando?"wait":"pointer"}}>Cancelar</button>
              <button onClick={liberarEdicaoPedido} disabled={liberando||liberarMotivo.trim().length<5} style={{padding:"10px 24px",borderRadius:8,background:GO,color:"#FFF",fontSize:13,fontWeight:600,border:"none",cursor:(liberando||liberarMotivo.trim().length<5)?"not-allowed":"pointer",opacity:(liberando||liberarMotivo.trim().length<5)?0.6:1}}>{liberando?"Liberando…":"Liberar e editar"}</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Confirmar geração de títulos */}
      {showGerarTitulos&&(
        <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.6)",zIndex:110,display:"flex",alignItems:"center",justifyContent:"center",padding:20}} onClick={()=>setShowGerarTitulos(null)}>
          <div style={{background:BG2,borderRadius:16,padding:24,maxWidth:500,width:"100%"}} onClick={e=>e.stopPropagation()}>
            <div style={{fontSize:18,fontWeight:700,color:GO,marginBottom:8}}>💸 Gerar Contas a Receber</div>
            <div style={{fontSize:13,color:TXM,marginBottom:16}}>Serão criados <b style={{color:TX}}>{parcelasEdit.length} título(s)</b> no Operacional (Contas a Receber) no valor total de <b style={{color:G}}>{fmtR(showGerarTitulos.total)}</b>.</div>
            <div style={{background:BG3,borderRadius:8,padding:12,marginBottom:12,fontSize:11,color:TXM}}>
              <div>Cliente: <b style={{color:TX}}>{showGerarTitulos.cliente_nome}</b></div>
              <div>Condição: <b style={{color:TX}}>{showGerarTitulos.condicao_pagamento||'—'}</b></div>
            </div>

            {/* P1 GE nova_venda (req 0c24c576): cada parcela com valor e vencimento próprios; a soma precisa bater com o total. */}
            <div style={{display:"flex",alignItems:"center",fontSize:11,fontWeight:600,color:GO,marginBottom:6}}>
              Parcelas (valor e vencimento)<AjudaCampo chave="pedidos.gerar_titulos_parcelas" rota="/dashboard/pedidos" />
            </div>
            <div data-ajuda="pedidos.gerar_titulos_parcelas" style={{maxHeight:220,overflowY:"auto",marginBottom:8}}>
              {parcelasEdit.map((pc,i)=>(
                <div key={i} style={{display:"grid",gridTemplateColumns:"28px 1.2fr 1.3fr",gap:6,alignItems:"center",marginBottom:6}}>
                  <div style={{fontSize:11,color:TXD,textAlign:"center"}}>{i+1}</div>
                  <CampoMoeda
                    value={pc.valor?numeroParaMoeda(pc.valor):''}
                    onChange={v=>setParcelasEdit(ps=>ps.map((x,j)=>j===i?{...x,valor:moedaParaNumero(v)||0}:x))}
                    placeholder="0,00"
                    style={inp}
                  />
                  <input
                    type="date"
                    value={pc.vencimento||''}
                    onChange={e=>setParcelasEdit(ps=>ps.map((x,j)=>j===i?{...x,vencimento:e.target.value}:x))}
                    style={inp}
                  />
                </div>
              ))}
            </div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:4}}>
              <button
                onClick={()=>showGerarTitulos&&setParcelasEdit(montarParcelasPadrao(showGerarTitulos))}
                style={{background:"none",border:"none",color:GO,fontSize:11,cursor:"pointer",textDecoration:"underline"}}
              >Redividir igualmente</button>
              <div style={{fontSize:12,color:parcelasBatem?G:R,fontWeight:600}}>
                Soma: {fmtR(somaParcelas)} / {fmtR(showGerarTitulos.total)}
              </div>
            </div>
            {!parcelasBatem&&(
              <div style={{fontSize:10,color:R,marginBottom:8}}>A soma das parcelas precisa ser igual ao total do pedido e toda parcela precisa de vencimento.</div>
            )}
            <div style={{display:"flex",gap:8,justifyContent:"flex-end",marginTop:8}}>
              <button onClick={()=>setShowGerarTitulos(null)} style={{padding:"10px 20px",borderRadius:8,background:"transparent",border:`1px solid ${BD}`,color:TX,fontSize:12,cursor:"pointer"}}>Cancelar</button>
              <button onClick={()=>gerarTitulosReceber(showGerarTitulos)} disabled={!parcelasBatem} style={{padding:"10px 24px",borderRadius:8,background:parcelasBatem?GO:BD,color:"#FFF",fontSize:13,fontWeight:600,border:"none",cursor:parcelasBatem?"pointer":"not-allowed",opacity:parcelasBatem?1:0.6}}>Gerar Títulos</button>
            </div>
          </div>
        </div>
      )}

      {/* Tabela */}
      {loading?(<div style={{textAlign:"center",padding:40,color:TXD}}>Carregando...</div>):(
        <div style={{background:BG2,borderRadius:12,border:`1px solid ${BD}`,overflow:"auto"}}>
          {filtrados.length===0?(
            <div style={{padding:40,textAlign:"center"}}>
              <div style={{fontSize:40,marginBottom:8}}>🎯</div>
              <div style={{fontSize:14,fontWeight:600,color:TX,marginBottom:4}}>Nenhum pedido ainda</div>
              <div style={{fontSize:11,color:TXD,marginBottom:16}}>Aprove orçamentos e converta em pedidos automaticamente.</div>
              {orcamentosAprovados.length>0&&<button onClick={()=>setShowConverter(true)} style={{padding:"10px 20px",borderRadius:8,background:G+"15",color:G,fontSize:12,fontWeight:600,border:`1px solid ${G}40`,cursor:"pointer"}}>✅ Converter {orcamentosAprovados.length} Orçamento(s)</button>}
            </div>
          ):(
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
              <thead><tr style={{borderBottom:`2px solid ${BD}`,background:BG3}}>
                <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Número<AjudaCampo chave="pedidos.col_numero" /></th>
                <th style={{padding:"8px",textAlign:"left",color:TXD,fontSize:10}}>Cliente<AjudaCampo chave="pedidos.col_cliente" /></th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Emissão<AjudaCampo chave="pedidos.col_emissao" /></th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Entrega Prev.<AjudaCampo chave="pedidos.col_entrega_prev" /></th>
                <th style={{padding:"8px",textAlign:"center",color:TXD,fontSize:10}}>Status<AjudaCampo chave="pedidos.col_status" /></th>
                <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10}}>Total<AjudaCampo chave="pedidos.col_total" alinhar="fim" /></th>
                <th style={{padding:"8px",textAlign:"right",color:TXD,fontSize:10}}>Ações<AjudaCampo chave="pedidos.col_acoes" alinhar="fim" /></th>
              </tr></thead>
              <tbody>
                {filtrados.map(p=>{
                  const cfg=STATUS_CFG[p.status]||STATUS_CFG.aberto;
                  return(
                    <tr key={p.id} style={{borderBottom:`0.5px solid ${BD}`}}>
                      <td style={{padding:"8px"}}>
                        <div style={{fontFamily:"monospace",fontWeight:600,color:GO}}>{p.numero}</div>
                        {p.orcamento_origem_id&&<div style={{fontSize:9,color:TXD}}>📋 de orçamento</div>}
                      </td>
                      <td style={{padding:"8px"}}>
                        <div style={{fontWeight:500,color:TX}}>{p.cliente_nome}</div>
                        {p.cliente_cnpj&&<div style={{fontSize:9,color:TXD,fontFamily:"monospace"}}>{p.cliente_cnpj}</div>}
                      </td>
                      <td style={{padding:"8px",textAlign:"center",color:TXM,fontSize:10}}>{fmtD(p.data_pedido)}</td>
                      <td style={{padding:"8px",textAlign:"center",color:TXM,fontSize:10}}>{fmtD(p.data_prevista_entrega)}</td>
                      <td style={{padding:"8px",textAlign:"center"}}>
                        <span style={{fontSize:9,padding:"3px 10px",borderRadius:6,background:cfg.cor+"15",color:cfg.cor,fontWeight:600,whiteSpace:"nowrap"}}>{cfg.icon} {cfg.label}</span>
                        {p.titulos_gerados&&<div style={{fontSize:8,color:G,marginTop:2,fontWeight:600}}>💸 Títulos ✓</div>}
                      </td>
                      <td style={{padding:"8px",textAlign:"right",color:G,fontWeight:600}}>{fmtR(p.total)}</td>
                      <td style={{padding:"8px",textAlign:"right"}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:4,justifyContent:"flex-end"}}>
                          <button onClick={()=>abrirDetalhes(p)} style={{fontSize:10,padding:"4px 10px",borderRadius:6,background:GO+"15",color:GO,border:`1px solid ${GO}40`,cursor:"pointer",fontWeight:600}}>Detalhes →</button>
                          <AjudaCampo chave="pedidos.acao_detalhes" alinhar="fim" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      <div style={{fontSize:9,color:TXD,textAlign:"center",marginTop:20}}>PS Gestão e Capital — Pedidos v1.0 · Conversão automática de orçamentos · Geração de títulos em lote</div>
    </div>
  );
}
