"use client";
// HB2 Fatia 1 — Itens do orçamento (Hub de Projetos): incluir, editar e excluir sobre erp_orcamentos_itens.
// Toda regra (guarda de empresa, escopo congelado, recálculo do total) vive nas RPCs fn_orcamento_item_*.
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import AjudaCampo from "@/components/ajuda/AjudaCampo";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { precedenciaPreco } from "@/lib/hub/precedenciaPreco";
import { parseNumBR } from "@/lib/num";

// #5660 · os campos numéricos (quantidade, preço, desconto %/R$) são digitados como texto e vão para a RPC,
// que faz `(p_item->>'campo')::numeric`. "1,5" quebrava o cast ("invalid input syntax for numeric: 1,5").
// Normaliza para ponto decimal (ou '' quando vazio, deixando a RPC aplicar o default) ANTES de enviar.
const numStrBR = (v: string): string => { const n = parseNumBR(v); return n == null ? "" : String(n); };

const ROTA = "/dashboard/hub/orcamento-itens";
type Orc = { id: string; numero: string; cliente_nome: string | null; status: string; total: number | null; escopo_congelado_em: string | null };
const EDITAVEIS = ["rascunho", "revisao", "enviado", "visualizado"];
const orcEditavel = (o: Orc) => o.escopo_congelado_em == null && EDITAVEIS.includes(o.status);
// Abre no orçamento mais útil para a jornada: editável COM itens > editável > com itens > o mais recente.
// Evita abrir "morto" num orçamento vazio e congelado (ex.: aprovado sem itens) quando há outro com conteúdo.
const escolherOrc = (l: Orc[]) =>
  l.find((o) => orcEditavel(o) && (o.total ?? 0) > 0)?.id ||
  l.find((o) => orcEditavel(o))?.id ||
  l.find((o) => (o.total ?? 0) > 0)?.id ||
  l[0]?.id || "";
type Item = { id: string; ordem: number; produto_nome: string; unidade: string; quantidade: number; preco_unitario: number;
  desconto_percentual: number; desconto_valor: number; subtotal: number; tipo_item: string; observacoes: string | null;
  produto_id: string | null };
type Lista = { ok: boolean; erro?: string; itens: Item[]; subtotal: number; total: number; status: string; congelado: boolean; editavel: boolean };
type FlutuaItem = { item_id: string; produto_nome: string; custo_registrado: number; custo_atual: number; variacao_valor: number; subiu: boolean };
type Flutua = { ok: boolean; revisavel: boolean; qtd: number; itens: FlutuaItem[] };
type Form = { id?: string; produto_nome: string; tipo_item: string; unidade: string; quantidade: string; preco_unitario: string;
  desconto_percentual: string; desconto_valor: string; observacoes: string };
const VAZIO: Form = { produto_nome: "", tipo_item: "servico", unidade: "UN", quantidade: "1", preco_unitario: "0", desconto_percentual: "0", desconto_valor: "0", observacoes: "" };
const brl = (n: number | null | undefined) => (n ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
// Exibição padronizada da unidade (auditoria 10/12: a DEMO mistura "m2" e "m²"). Só normaliza o que
// aparece na tela — "m2"→"m²", "m3"→"m³" — sem reescrever o dado gravado (o form de edição mantém o original).
const unid = (u: string | null | undefined) => { const s = (u ?? "").trim(); const l = s.toLowerCase(); return l === "m2" ? "m²" : l === "m3" ? "m³" : s; };
const lbl = "flex flex-col gap-1 text-[13px] text-[#2A1A10]";
const inp = "rounded-lg border border-[#E8E2D6] bg-white px-3 py-2 text-[15px] text-[#2A1A10]";

export default function OrcamentoItensPage() {
  const { sel } = useCompanyIds();
  const empresa = sel && !sel.startsWith("group_") && sel !== "consolidado" ? sel : null;
  const [orcs, setOrcs] = useState<Orc[]>([]);
  const [carregandoOrcs, setCarregandoOrcs] = useState(false);
  const [orcId, setOrcId] = useState("");
  const [lista, setLista] = useState<Lista | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busca, setBusca] = useState("");
  const [msg, setMsg] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [flutua, setFlutua] = useState<Flutua | null>(null);

  useEffect(() => {
    if (!empresa) { setOrcs([]); return; }
    setCarregandoOrcs(true);
    void Promise.resolve(supabase.from("erp_orcamentos").select("id,numero,cliente_nome,status,total,escopo_congelado_em").eq("company_id", empresa)
      .order("created_at", { ascending: false }).limit(100))
      .then(({ data, error }) => {
        const l = (data as Orc[]) ?? [];
        setOrcs(l);
        if (error) setMsg({ tipo: "erro", texto: erroAmigavel(error, "Não foi possível carregar os orçamentos. Tente de novo.") });
        else if (l.length > 0) setOrcId((atual) => atual || escolherOrc(l));
      }, () => setOrcs([]))
      .finally(() => setCarregandoOrcs(false));
  }, [empresa]);

  type Sug = { origem: string; preco_unitario?: number; total?: number; faixa_de?: number; faixa_ate?: number | null; unidade?: string; codigo_externo?: string | null; tabela_nome?: string; erro?: string };
  const [contrato, setContrato] = useState<{ tabela_id: string | null; tabela_nome?: string; servicos: { servico_ref: string; nome: string; unidade: string }[]; condicoes?: string[] }>({ tabela_id: null, servicos: [] });
  const [servRef, setServRef] = useState("");
  const [regime, setRegime] = useState("normal");
  const [sug, setSug] = useState<Sug | null>(null);
  // RD-106: confirmações sempre no modal do padrão PS, nunca window.confirm do navegador.
  const [confirmacao, setConfirmacao] = useState<{ titulo: string; descricao: string; confirmarLabel: string; acao: () => Promise<void> } | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  useEffect(() => {
    setServRef(""); setSug(null);
    if (!orcId) { setContrato({ tabela_id: null, servicos: [] }); return; }
    void Promise.resolve(supabase.rpc("fn_orcamento_contrato_servicos", { p_orcamento: orcId })).then(({ data }) => {
      const r = data as { ok?: boolean; tabela_id: string | null; tabela_nome?: string; servicos: { servico_ref: string; nome: string; unidade: string }[]; condicoes?: string[] } | null;
      setContrato(r?.ok ? r : { tabela_id: null, servicos: [] });
    }, () => setContrato({ tabela_id: null, servicos: [] }));
  }, [orcId]);
  useEffect(() => {
    const q = Number(String(form?.quantidade ?? "").replace(",", "."));
    if (!orcId || !servRef || !(q >= 0) || !form) { setSug(null); return; }
    void Promise.resolve(supabase.rpc("fn_orcamento_preco_sugerido", { p_orcamento: orcId, p_servico_ref: servRef, p_quantidade: q, p_condicao: regime })).then(({ data }) => setSug((data as Sug) ?? null), () => setSug(null));
  }, [orcId, servRef, regime, form?.quantidade]); // eslint-disable-line react-hooks/exhaustive-deps
  const prec = sug ? precedenciaPreco({ contratoVigente: sug.origem === "contrato", tabelaCliente: false, tabelaPadrao: false, temFaixa: sug.origem === "contrato" }) : null;
  const carregar = useCallback(async (id: string) => {
    if (!id) { setLista(null); return; }
    const { data, error } = await supabase.rpc("fn_orcamento_item_listar", { p_orcamento_id: id });
    if (error) { setMsg({ tipo: "erro", texto: erroAmigavel(error, "Não foi possível listar os itens do orçamento. Tente de novo.") }); return; }
    const l = data as Lista;
    if (!l.ok) { setMsg({ tipo: "erro", texto: codigoAmigavel(l.erro, "Não foi possível listar os itens do orçamento.") }); setLista(null); return; }
    setLista(l);
  }, []);
  // Aviso de flutuação: itens de catálogo cujo custo no estoque mudou desde que entraram no orçamento (RPC read-only).
  const revisarCustos = useCallback(async (id: string) => {
    if (!id) { setFlutua(null); return; }
    const { data } = await supabase.rpc("fn_orcamento_custos_revisar", { p_orcamento_id: id });
    setFlutua((data as Flutua) ?? null);
  }, []);
  useEffect(() => { void carregar(orcId); void revisarCustos(orcId); }, [orcId, carregar, revisarCustos]);

  async function salvar() {
    if (!form || !orcId) return;
    const corpo = { produto_nome: form.produto_nome, tipo_item: form.tipo_item, unidade: form.unidade, quantidade: numStrBR(form.quantidade),
      preco_unitario: numStrBR(form.preco_unitario), desconto_percentual: numStrBR(form.desconto_percentual), desconto_valor: numStrBR(form.desconto_valor), observacoes: form.observacoes };
    const { data, error } = form.id
      ? await supabase.rpc("fn_orcamento_item_editar", { p_item_id: form.id, p_item: corpo })
      : await supabase.rpc("fn_orcamento_item_adicionar", { p_orcamento_id: orcId, p_item: corpo });
    const r = data as { ok: boolean; erro?: string } | null;
    if (error || !r?.ok) { setMsg({ tipo: "erro", texto: error ? erroAmigavel(error, "Não foi possível salvar o item. Tente de novo.") : codigoAmigavel(r?.erro, "Não foi possível salvar o item. Tente de novo.") }); return; }
    setMsg({ tipo: "ok", texto: form.id ? "Item atualizado." : "Item incluído." });
    setForm(null); await carregar(orcId); await revisarCustos(orcId);
  }
  async function excluir(it: Item) {
    const { data, error } = await supabase.rpc("fn_orcamento_item_excluir", { p_item_id: it.id });
    const r = data as { ok: boolean; erro?: string } | null;
    if (error || !r?.ok) { setMsg({ tipo: "erro", texto: error ? erroAmigavel(error, "Não foi possível excluir o item. Tente de novo.") : codigoAmigavel(r?.erro, "Não foi possível excluir o item. Tente de novo.") }); return; }
    setMsg({ tipo: "ok", texto: "Item excluído." }); await carregar(orcId); await revisarCustos(orcId);
  }
  // Atualizar em 1 toque o custo de referência do item para o custo atual do estoque (reusa fn_orcamento_item_editar).
  async function atualizarCusto(f: FlutuaItem) {
    const { data, error } = await supabase.rpc("fn_orcamento_item_editar", { p_item_id: f.item_id, p_item: { preco_custo: String(f.custo_atual) } });
    const r = data as { ok: boolean; erro?: string } | null;
    if (error || !r?.ok) { setMsg({ tipo: "erro", texto: error ? erroAmigavel(error, "Não foi possível atualizar o custo. Tente de novo.") : codigoAmigavel(r?.erro, "Não foi possível atualizar o custo. Tente de novo.") }); return; }
    setMsg({ tipo: "ok", texto: `Custo de "${f.produto_nome}" atualizado para ${brl(f.custo_atual)}.` });
    await carregar(orcId); await revisarCustos(orcId);
  }
  // Promover item manual (sem produto vinculado) a produto do catálogo: cria o produto e vincula.
  // Toda a regra (guarda de empresa, código único, só item manual com nome) vive em fn_orcamento_item_promover_produto.
  async function promover(it: Item) {
    const { data, error } = await supabase.rpc("fn_orcamento_item_promover_produto", { p_item_id: it.id });
    const r = data as { ok: boolean; erro?: string; codigo?: string } | null;
    if (error || !r?.ok) { setMsg({ tipo: "erro", texto: error ? erroAmigavel(error, "Não foi possível cadastrar o item no catálogo. Tente de novo.") : codigoAmigavel(r?.erro, "Não foi possível cadastrar o item no catálogo. Tente de novo.") }); return; }
    setMsg({ tipo: "ok", texto: `Item cadastrado no catálogo (código ${r.codigo}). Já pode ser buscado nos próximos orçamentos.` });
    await carregar(orcId);
  }
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => (f ? { ...f, [k]: e.target.value } : f));

  // Busca por descrição/observações (cliente-side sobre os itens já carregados do orçamento).
  const termo = busca.trim().toLowerCase();
  const itensFiltrados = useMemo(() => {
    const todos = lista?.itens ?? [];
    if (!termo) return todos;
    return todos.filter((it) =>
      (it.produto_nome ?? "").toLowerCase().includes(termo) ||
      (it.observacoes ?? "").toLowerCase().includes(termo));
  }, [lista?.itens, termo]);
  // Totalizadores: nº de itens e soma das quantidades (sobre os itens visíveis/filtrados).
  const qtdItens = itensFiltrados.length;
  const qtdTotal = itensFiltrados.reduce((s, it) => s + (Number(it.quantidade) || 0), 0);

  return (
    <main className="mx-auto max-w-4xl p-4 md:p-8" data-testid="hub-orcamento-itens">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold text-[#C8941A]">Itens do orçamento</h1>
        <Link href="/dashboard/projetos/orcamentos" data-testid="orc-novo-orcamento"
          className="inline-flex items-center gap-1 rounded-lg border border-[#3D2314] px-3 py-1.5 text-[14px] text-[#3D2314] hover:bg-[#3D2314] hover:text-white">
          Novo orçamento <AjudaCampo chave="hub.orcamento_itens.novo_orcamento" rota={ROTA} />
        </Link>
      </div>
      <label className={`${lbl} mt-4`}>
        <span className="flex items-center gap-1">Orçamento <AjudaCampo chave="hub.orcamento_itens.orcamento" rota={ROTA} /></span>
        <select className={inp} value={orcId} onChange={(e) => { setOrcId(e.target.value); setMsg(null); setForm(null); setBusca(""); }} data-testid="orc-select">
          <option value="">Escolha um orçamento…</option>
          {orcs.map((o) => <option key={o.id} value={o.id}>{o.numero} · {o.cliente_nome ?? "sem cliente"} · {o.status}</option>)}
        </select>
      </label>
      {!empresa && <p className="mt-3 text-[14px] text-[#7A6A5E]" data-testid="orc-sem-empresa">Escolha uma empresa no seletor do topo para ver os orçamentos.</p>}
      {empresa && carregandoOrcs && <p className="mt-3 text-[14px] text-[#7A6A5E]">Carregando orçamentos…</p>}
      {empresa && !carregandoOrcs && orcs.length === 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3" data-testid="orc-vazio">
          <p className="text-[14px] text-[#7A6A5E]">Esta empresa ainda não tem orçamentos. Crie o primeiro para lançar os itens aqui.</p>
          <Link href="/dashboard/projetos/orcamentos" className="inline-flex items-center rounded-lg bg-[#3D2314] px-4 py-2 text-[14px] text-white">Criar orçamento</Link>
        </div>
      )}
      {msg && <p role="status" data-testid="orc-msg" className={`mt-3 rounded-lg border px-3 py-2 text-[14px] ${msg.tipo === "ok" ? "border-[#1baf7a] text-[#1baf7a]" : "border-[#c0392b] text-[#c0392b]"}`}>{msg.texto}</p>}
      {flutua?.revisavel && flutua.qtd > 0 && (
        <section className="mt-4 rounded-xl border border-[#E6C079] bg-[#FBF4E6] p-3" data-testid="orc-flutuacao">
          <div className="flex items-center gap-1 text-[14px] font-semibold text-[#8A6A14]">
            Custo do estoque mudou em {flutua.qtd} {flutua.qtd === 1 ? "item" : "itens"}
            <AjudaCampo chave="hub.orcamento_itens.aviso_flutuacao" rota={ROTA} />
          </div>
          <ul className="mt-2 divide-y divide-[#EADFC6]">
            {flutua.itens.map((f) => (
              <li key={f.item_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[13px] text-[#5A4632]" data-testid="flutua-linha">
                <span>{f.produto_nome}: {f.subiu ? "subiu" : "caiu"} de {brl(f.custo_registrado)} para {brl(f.custo_atual)}</span>
                <button type="button" data-testid="flutua-atualizar" className="shrink-0 rounded-lg border border-[#8A6A14] px-3 py-1 text-[13px] text-[#8A6A14] hover:bg-[#8A6A14] hover:text-white" onClick={() => void atualizarCusto(f)}>Atualizar custo</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lista && (
        <section className="mt-5">
          {lista.congelado && <p className="mb-3 rounded-lg bg-[#FAF7F2] px-3 py-2 text-[14px] text-[#7A6A5E]" data-testid="orc-congelado">Escopo congelado: os itens não podem mais ser alterados. Mudanças entram como mudança de escopo.</p>}
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <div className="text-[14px] text-[#7A6A5E]">Total do orçamento <AjudaCampo chave="hub.orcamento_itens.total" rota={ROTA} />
                <div className="text-xl font-semibold text-[#2A1A10]" data-testid="orc-total">{brl(lista.total)}</div></div>
              <div className="text-[14px] text-[#7A6A5E]">Itens <AjudaCampo chave="hub.orcamento_itens.qtd_itens" rota={ROTA} />
                <div className="text-xl font-semibold text-[#2A1A10]" data-testid="orc-qtd-itens">{qtdItens}<span className="ml-2 text-[13px] font-normal text-[#7A6A5E]">· qtd {qtdTotal.toLocaleString("pt-BR")}</span></div></div>
            </div>
            <button type="button" disabled={!lista.editavel} onClick={() => { setMsg(null); setForm({ ...VAZIO }); }} data-testid="item-novo"
              className="shrink-0 rounded-lg bg-[#3D2314] px-4 py-2 text-[15px] text-white disabled:opacity-40">Incluir item <AjudaCampo chave="hub.orcamento_itens.incluir" rota={ROTA} /></button>
          </div>
          {lista.itens.length > 0 && (
            <label className="mt-3 flex flex-col gap-1 text-[13px] text-[#2A1A10]">
              <span className="flex items-center gap-1">Buscar item <AjudaCampo chave="hub.orcamento_itens.busca" rota={ROTA} /></span>
              <input className={inp} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Descrição ou observação…" data-testid="orc-busca" />
            </label>
          )}
          <ul className="mt-3 divide-y divide-[#E8E2D6] rounded-xl border border-[#E8E2D6] bg-white">
            {lista.itens.length === 0 && <li className="p-4 text-[14px] text-[#7A6A5E]" data-testid="orc-sem-itens">{lista.editavel ? "Nenhum item ainda. Toque em “Incluir item”." : `Este orçamento está ${lista.status} (somente leitura) e não tem itens. Para lançar itens, escolha um orçamento em aberto no seletor acima.`}</li>}
            {lista.itens.length > 0 && itensFiltrados.length === 0 && <li className="p-4 text-[14px] text-[#7A6A5E]" data-testid="orc-busca-vazia">Nenhum item corresponde a “{busca}”.</li>}
            {itensFiltrados.map((it) => (
              <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 p-3" data-testid="item-linha">
                <div><div className="flex items-center gap-2 text-[15px] text-[#2A1A10]">{it.produto_nome}
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${it.produto_id ? "bg-[#EEF6F1] text-[#1baf7a]" : "bg-[#FAF2E3] text-[#C8941A]"}`}>{it.produto_id ? "Catálogo" : "Manual"}</span></div>
                  <div className="text-[13px] text-[#7A6A5E]">{it.quantidade} {unid(it.unidade)} × {brl(it.preco_unitario)} = {brl(it.subtotal)}</div></div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={!lista.editavel} data-testid="item-editar" className="rounded-lg border border-[#E8E2D6] px-3 py-1 text-[14px] disabled:opacity-40"
                    onClick={() => setForm({ id: it.id, produto_nome: it.produto_nome, tipo_item: it.tipo_item, unidade: it.unidade, quantidade: String(it.quantidade),
                      preco_unitario: String(it.preco_unitario), desconto_percentual: String(it.desconto_percentual ?? 0), desconto_valor: String(it.desconto_valor ?? 0), observacoes: it.observacoes ?? "" })}>Editar <AjudaCampo chave="hub.orcamento_itens.acao_editar" rota={ROTA} /></button>
                  {!it.produto_id && (
                    <button type="button" disabled={!lista.editavel} data-testid="item-promover" className="rounded-lg border border-[#3D2314] px-3 py-1 text-[14px] text-[#3D2314] disabled:opacity-40" onClick={() => setConfirmacao({ titulo: `Cadastrar "${it.produto_nome}" no catálogo?`, descricao: "Ele vira um produto com código próprio e passa a ser um item de catálogo deste orçamento.", confirmarLabel: "Cadastrar no catálogo", acao: () => promover(it) })}>Cadastrar no catálogo <AjudaCampo chave="hub.orcamento_itens.acao_promover" rota={ROTA} /></button>
                  )}
                  <button type="button" disabled={!lista.editavel} data-testid="item-excluir" className="rounded-lg border border-[#E8E2D6] px-3 py-1 text-[14px] text-[#c0392b] disabled:opacity-40" onClick={() => setConfirmacao({ titulo: `Excluir o item "${it.produto_nome}"?`, descricao: "O item sai do orçamento e o total é recalculado. Dá para incluir de novo depois.", confirmarLabel: "Excluir item", acao: () => excluir(it) })}>Excluir <AjudaCampo chave="hub.orcamento_itens.acao_excluir" rota={ROTA} /></button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {form && (
        <section className="mt-5 grid gap-3 rounded-xl border border-[#E8E2D6] bg-white p-4 md:grid-cols-2" data-testid="item-form">
          {contrato.tabela_id && (
            <div className="md:col-span-2 grid gap-2 rounded-lg border border-[#E8E2D6] bg-[#FAF7F2] p-3 md:grid-cols-2" data-testid="item-contrato">
              <label className={lbl}><span className="flex items-center gap-1">Serviço do contrato ({contrato.tabela_nome}) <AjudaCampo chave="hub.orcamento_itens.servico_contrato" rota={ROTA} /></span>
                <select className={inp} value={servRef} onChange={(e) => { const r = e.target.value; setServRef(r); const sv = contrato.servicos.find((x) => x.servico_ref === r); if (sv) setForm((f) => (f ? { ...f, produto_nome: f.produto_nome || sv.nome, unidade: sv.unidade || f.unidade } : f)); }} data-testid="f-servico-contrato">
                  <option value="">— preço digitado —</option>
                  {contrato.servicos.map((x) => <option key={x.servico_ref} value={x.servico_ref}>{x.servico_ref} · {x.nome}</option>)}
                </select></label>
              <label className={lbl}><span className="flex items-center gap-1">Regime de execução <AjudaCampo chave="hub.orcamento_itens.regime_contrato" rota={ROTA} /></span>
                <select className={inp} value={regime} onChange={(e) => setRegime(e.target.value)}>
                  <option value="normal">Normal (dia útil)</option>
                  {(contrato.condicoes ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
                </select></label>
              {sug && prec && (
                <div className="md:col-span-2 text-[14px] text-[#3D2314]" data-testid="item-origem-preco">
                  <span className="flex items-center gap-1 font-semibold">{sug.origem === "contrato" ? prec.rotulo : "Sem preço no contrato"} <AjudaCampo chave="hub.orcamento_itens.origem_preco" rota={ROTA} /></span>
                  <div>{sug.origem === "contrato"
                    ? `${brl(sug.preco_unitario ?? 0)} por ${unid(sug.unidade) || "un"} (faixa ${sug.faixa_de}${sug.faixa_ate != null ? ` a ${sug.faixa_ate}` : "+"}${sug.codigo_externo ? ` · código ${sug.codigo_externo}` : ""}). ${prec.motivo}`
                    : sug.erro ?? "Nenhuma faixa do contrato cobre esta quantidade ou regime; digite o preço."}</div>
                  {sug.origem === "contrato" && (
                    <button type="button" className="mt-2 rounded-lg border border-[#3D2314] px-3 py-1 text-[14px]" data-testid="usar-preco-contrato"
                      onClick={() => setForm((f) => (f ? { ...f, preco_unitario: String(sug.preco_unitario ?? 0) } : f))}>Usar preço do contrato <AjudaCampo chave="hub.orcamento_itens.usar_preco_contrato" rota={ROTA} /></button>)}
                </div>)}
            </div>)}
          <label className={`${lbl} md:col-span-2`}><span className="flex items-center gap-1">Descrição <AjudaCampo chave="hub.orcamento_itens.descricao" rota={ROTA} /></span>
            <input className={inp} value={form.produto_nome} onChange={set("produto_nome")} data-testid="f-descricao" /></label>
          <label className={lbl}><span className="flex items-center gap-1">Tipo <AjudaCampo chave="hub.orcamento_itens.tipo" rota={ROTA} /></span>
            <select className={inp} value={form.tipo_item} onChange={set("tipo_item")}><option value="servico">Serviço</option><option value="produto">Material / produto</option></select></label>
          <label className={lbl}><span className="flex items-center gap-1">Unidade <AjudaCampo chave="hub.orcamento_itens.unidade" rota={ROTA} /></span>
            <input className={inp} value={form.unidade} onChange={set("unidade")} /></label>
          <label className={lbl}><span className="flex items-center gap-1">Quantidade <AjudaCampo chave="hub.orcamento_itens.quantidade" rota={ROTA} /></span>
            <input className={inp} inputMode="decimal" value={form.quantidade} onChange={set("quantidade")} data-testid="f-qtd" /></label>
          <label className={lbl}><span className="flex items-center gap-1">Preço unitário <AjudaCampo chave="hub.orcamento_itens.preco" rota={ROTA} /></span>
            <input className={inp} inputMode="decimal" value={form.preco_unitario} onChange={set("preco_unitario")} data-testid="f-preco" /></label>
          <label className={lbl}><span className="flex items-center gap-1">Desconto (%) <AjudaCampo chave="hub.orcamento_itens.desconto_pct" rota={ROTA} /></span>
            <input className={inp} inputMode="decimal" value={form.desconto_percentual} onChange={set("desconto_percentual")} /></label>
          <label className={lbl}><span className="flex items-center gap-1">Desconto (R$) <AjudaCampo chave="hub.orcamento_itens.desconto_valor" rota={ROTA} /></span>
            <input className={inp} inputMode="decimal" value={form.desconto_valor} onChange={set("desconto_valor")} /></label>
          <label className={`${lbl} md:col-span-2`}><span className="flex items-center gap-1">Observações <AjudaCampo chave="hub.orcamento_itens.observacoes" rota={ROTA} /></span>
            <textarea className={inp} rows={2} value={form.observacoes} onChange={set("observacoes")} /></label>
          <div className="flex gap-2 md:col-span-2">
            <button type="button" onClick={() => void salvar()} data-testid="item-salvar" className="rounded-lg bg-[#3D2314] px-4 py-2 text-[15px] text-white">Salvar item <AjudaCampo chave="hub.orcamento_itens.salvar" rota={ROTA} /></button>
            <button type="button" onClick={() => setForm(null)} className="rounded-lg border border-[#E8E2D6] px-4 py-2 text-[15px]">Cancelar</button>
          </div>
        </section>
      )}

      {confirmacao && (
        <div role="dialog" aria-modal="true" data-testid="orc-confirmacao-modal"
          onClick={() => { if (!confirmando) setConfirmacao(null); }}
          className="fixed inset-0 z-[300] flex items-center justify-center p-4"
          style={{ background: "rgba(61,35,20,0.45)" }}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-[440px] rounded-2xl border border-[#E8E2D6] bg-white p-5"
            style={{ boxShadow: "0 20px 60px rgba(61,35,20,0.28)" }}>
            <div className="text-[17px] font-semibold text-[#2A1A10]">{confirmacao.titulo}</div>
            <p className="mt-2 text-[14px] leading-relaxed text-[#7A6A5E]">{confirmacao.descricao}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" disabled={confirmando} data-testid="orc-confirmacao-voltar"
                onClick={() => setConfirmacao(null)}
                className="rounded-lg border border-[#E8E2D6] px-4 py-2 text-[14px] text-[#7A6A5E] disabled:opacity-40">Voltar</button>
              <button type="button" disabled={confirmando} data-testid="orc-confirmacao-confirmar"
                onClick={async () => { setConfirmando(true); try { await confirmacao.acao(); } finally { setConfirmando(false); setConfirmacao(null); } }}
                className="rounded-lg bg-[#3D2314] px-4 py-2 text-[14px] text-white disabled:opacity-40">{confirmando ? "Aguarde…" : confirmacao.confirmarLabel}</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
