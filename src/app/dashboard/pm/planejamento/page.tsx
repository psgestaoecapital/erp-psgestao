"use client";
// P&M · Social mínimo — Planejamento (CEO 03/10, spec aprovada com as correções do Eng. Chefe).
// Lista dos planejamentos do mês (cliente do cadastro único erp_clientes, campanha, situação, posts e jobs) e o editor:
// dados do planejamento + posts com briefing estruturado. Fase 2 (CEO 09/11): o job nasce com "Gerar job" (post fica em Não Iniciada)
// (gatilho da migration 20261003120000), com prazo = publicação − antecedência da peça; mudar a publicação move o prazo.
// Mais de um planejamento por cliente e mês é permitido, um por campanha (o banco recusa a repetida).
// Celular primeiro: cartões em uma coluna, editor em tela cheia. "?" em todo campo. Lixeira em vez de apagar (RD-30).

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Plus, ChevronRight, X, Trash2, CheckCheck, Send, Megaphone, Undo2, Pencil, Briefcase, ExternalLink } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { ClienteErpBusca } from "@/components/pm/social/ClienteErpBusca";
import { SocialNav } from "@/components/pm/social/SocialNav";
import { FaixaKpi } from "@/components/comum/FaixaKpi";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { EstadoVazio } from "@/components/comum/EstadosTela";
import { PostForm, postVazio, type Opcao, type Peca, type Post, type PostRascunho, type Usuario } from "@/components/pm/social/PostForm";
import { RascunhoProximoMes } from "@/components/pm/social/RascunhoProximoMes";
import {
  STATUS_PLANEJAMENTO, dataBR, hojeSP, inicioDoMes, mensagemErro, quandoBR, rotuloMes, siglaRede, statusPlanejamento, statusPost,
  type StatusPlanejamento,
} from "@/lib/pm/social";

type Planejamento = {
  id: string; company_id: string; cliente_id: string; mes: string; campanha: string | null; titulo: string;
  status: StatusPlanejamento; responsavel_id: string | null; observacoes: string | null; created_at: string;
  fee_id: string | null; campanha_id: string | null;
};
type Job = { id: string; numero: string | null; data_prazo: string | null; status: string | null };
type Contagem = { posts: number; aprovados: number; emAprovacao: number };
type CampanhaOpc = { id: string; nome: string };
type FormPlan = { id?: string; cliente_id: string; cliente_nome: string; mes: string; campanha: string; campanha_id: string; titulo: string; status: StatusPlanejamento; responsavel_id: string; observacoes: string };

const inp = "w-full rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] focus:border-[color:var(--ps-destaque)] focus:outline-none";
const rot = "mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto)]";
const btnSec = "inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto)] hover:opacity-90 disabled:opacity-40";

function Campo({ texto, ajuda, children }: { texto: string; ajuda: string; children: React.ReactNode }) {
  return (
    <label className="block" data-ajuda={ajuda}>
      <span className={rot}>{texto}<AjudaCampo chave={ajuda} /></span>
      {children}
    </label>
  );
}

// Mensagens da RPC fn_agency_post_gerar_job (texto para o usuário; sem erro cru do banco — RD-98)
function mensagemGerarJob(erro?: string): string {
  switch (erro) {
    case "falta_peca_ou_data": return "Para gerar o job, informe a peça e a data de publicação.";
    case "sem_acesso": return "Você não tem acesso a esta empresa.";
    case "post_na_lixeira": return "Este post está na lixeira. Restaure-o antes de gerar o job.";
    case "post_nao_encontrado": return "Post não encontrado. Recarregue a tela.";
    case "post_ja_em_andamento": return "Este post já está em produção. O job só é gerado antes de o designer começar.";
    default: return "Não foi possível gerar o job. Tente de novo.";
  }
}

// Fee para "nascer do fee" (Z1 · e65d58a6): fee ativo do cliente escolhido.
type FeeOpc = { id: string; rotulo: string };
const brl = (v: number | null) => (v == null ? "" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v));
// Mensagens da RPC fn_pm_planejamento_do_fee — RD-104/CEO 01/12: o aviso diz POR QUE não deu.
function mensagemFeePlan(erro?: string): string {
  switch (erro) {
    case "fee_nao_encontrado": return "Fee não encontrado. Recarregue a tela e escolha de novo.";
    case "fee_nao_ativo": return "Este fee não está ativo; só fee ativo gera o mês.";
    case "fee_sem_cliente": return "Este fee ainda não está ligado a um cliente do cadastro. Ligue o cliente ao fee antes de gerar o mês.";
    case "mes_obrigatorio": return "Escolha o mês antes de gerar o planejamento do fee.";
    case "planejamento_de_outro_fee": return "Já existe um planejamento deste cliente e mês ligado a outro fee. Use outra campanha ou abra o planejamento existente.";
    default: return "Não foi possível gerar o mês a partir do fee. Tente de novo.";
  }
}

export default function PlanejamentoPage() {
  const { selInfo, companyIds } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);

  const [mes, setMes] = useState(() => inicioDoMes(hojeSP()).slice(0, 7));
  const [filtroStatus, setFiltroStatus] = useState<"" | StatusPlanejamento>("");
  const [planos, setPlanos] = useState<Planejamento[]>([]);
  const [contagem, setContagem] = useState<Record<string, Contagem>>({});
  const [nomesCli, setNomesCli] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const [redes, setRedes] = useState<Opcao[]>([]);
  const [pecas, setPecas] = useState<Peca[]>([]);
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [campanhasOpc, setCampanhasOpc] = useState<CampanhaOpc[]>([]);

  const [aberto, setAberto] = useState<Planejamento | null>(null);
  const [form, setForm] = useState<FormPlan | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [postEdit, setPostEdit] = useState<PostRascunho | null>(null);
  const [postErro, setPostErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Tela 132 · publicação honesta (req b287bdb1): ao marcar "Publicado", o usuário cola o link ao vivo do post
  // (RD-42: colado à mão enquanto não há conexão oficial com a rede). A gravação passa pela RPC guardada
  // fn_agency_post_publicar (#7263), que valida login + empresa e grava link_publicado/publicado_em.
  const [publicando, setPublicando] = useState<string | null>(null);
  const [linkPub, setLinkPub] = useState("");
  const [erroPlan, setErroPlan] = useState<string | null>(null);
  const [toast, setToast] = useState<{ texto: string; jobId?: string } | null>(null);
  // RD-106: confirmação por modal do kit (nada de window.confirm). Guarda a mensagem e a ação a rodar no "Confirmar".
  const [confirmar, setConfirmar] = useState<{ corpo: string; rotulo: string; onConfirm: () => Promise<void> } | null>(null);
  // Nascer do fee (Z1 · e65d58a6): fees ativos do cliente escolhido no novo planejamento.
  const [feesCliente, setFeesCliente] = useState<FeeOpc[]>([]);
  const [feeSel, setFeeSel] = useState("");

  // listas da empresa: redes (semeadas no 1º uso), peças do catálogo, usuários ativos
  useEffect(() => {
    if (!empresa) return;
    void supabase.rpc("fn_agency_config_listar", { p_company_id: empresa, p_lista: "rede_social" }).then(({ data }) => setRedes(((data ?? []) as Opcao[]).map((r) => ({ valor: r.valor, rotulo: r.rotulo }))));
    void supabase.from("agency_servico").select("id, nome, antecedencia_dias").eq("company_id", empresa).eq("ativo", true).order("ordem").order("nome")
      .then(({ data }) => setPecas((data ?? []) as Peca[]));
    void supabase.rpc("fn_usuarios_da_empresa", { p_company_id: empresa }).then(({ data }) =>
      setUsuarios(((data ?? []) as { id: string; full_name: string | null; email: string | null; is_active: boolean }[])
        .filter((u) => u.is_active).map((u) => ({ id: u.id, nome: u.full_name || u.email || "Usuário" })).sort((a, b) => a.nome.localeCompare(b.nome))));
    // Campanhas cadastradas (tela 118) para vincular o planejamento — entra na visão por campanha.
    void supabase.from("agency_campanhas").select("id, nome").eq("company_id", empresa).is("excluido_em", null).order("nome")
      .then(({ data }) => setCampanhasOpc((data ?? []) as CampanhaOpc[]));
  }, [empresa]);

  const carregar = useCallback(async () => {
    if (!empresa) { setPlanos([]); setLoading(false); return; }
    setLoading(true);
    let q = supabase.from("agency_planejamentos").select("*").eq("company_id", empresa).is("excluido_em", null).eq("mes", `${mes}-01`).order("created_at");
    if (filtroStatus) q = q.eq("status", filtroStatus);
    const { data } = await q;
    const lista = (data ?? []) as Planejamento[];
    setPlanos(lista);
    const ids = lista.map((p) => p.id);
    const cli = [...new Set(lista.map((p) => p.cliente_id))];
    const [{ data: ps }, { data: cl }] = await Promise.all([
      ids.length ? supabase.from("agency_posts").select("planejamento_id, status, job_id").in("planejamento_id", ids).is("excluido_em", null) : Promise.resolve({ data: [] }),
      cli.length ? supabase.from("erp_clientes").select("id, nome_fantasia, razao_social").in("id", cli) : Promise.resolve({ data: [] }),
    ]);
    const cont: Record<string, Contagem> = {};
    for (const p of (ps ?? []) as { planejamento_id: string; status: string; job_id: string | null }[]) {
      const c = (cont[p.planejamento_id] ??= { posts: 0, aprovados: 0, emAprovacao: 0 });
      c.posts++; if (p.job_id) c.aprovados++; if (p.status === "em_aprovacao") c.emAprovacao++;
    }
    setContagem(cont);
    setNomesCli((prev) => ({ ...prev, ...Object.fromEntries(((cl ?? []) as { id: string; nome_fantasia: string | null; razao_social: string | null }[]).map((c) => [c.id, c.nome_fantasia || c.razao_social || "Cliente"])) }));
    setLoading(false);
  }, [empresa, mes, filtroStatus]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 7000); return () => clearTimeout(t); }, [toast]);

  const carregarPosts = useCallback(async (planId: string) => {
    const { data } = await supabase.from("agency_posts").select("*").eq("planejamento_id", planId).is("excluido_em", null).order("publicar_em", { nullsFirst: false }).order("ordem");
    const lista = (data ?? []) as Post[];
    setPosts(lista);
    const jobIds = lista.map((p) => p.job_id).filter(Boolean) as string[];
    if (jobIds.length) {
      const { data: js } = await supabase.from("agency_jobs").select("id, numero, data_prazo, status").in("id", jobIds);
      setJobs(Object.fromEntries(((js ?? []) as Job[]).map((j) => [j.id, j])));
    } else setJobs({});
    return lista;
  }, []);

  const abrir = useCallback(async (p: Planejamento, postId?: string | null) => {
    setAberto(p); setErroPlan(null);
    setForm({ id: p.id, cliente_id: p.cliente_id, cliente_nome: nomesCli[p.cliente_id] ?? "", mes: p.mes.slice(0, 7), campanha: p.campanha ?? "", campanha_id: p.campanha_id ?? "", titulo: p.titulo, status: p.status, responsavel_id: p.responsavel_id ?? "", observacoes: p.observacoes ?? "" });
    try { window.history.replaceState(null, "", `/dashboard/pm/planejamento?p=${p.id}`); } catch { /* noop */ }
    const lista = await carregarPosts(p.id);
    if (!nomesCli[p.cliente_id]) {
      const { data } = await supabase.from("erp_clientes").select("nome_fantasia, razao_social").eq("id", p.cliente_id).maybeSingle();
      const nome = (data as { nome_fantasia: string | null; razao_social: string | null } | null);
      if (nome) setForm((f) => (f && f.id === p.id ? { ...f, cliente_nome: nome.nome_fantasia || nome.razao_social || "Cliente" } : f));
    }
    const alvo = postId ? lista.find((x) => x.id === postId) : null;
    if (alvo) { setPostErro(null); setPostEdit({ ...alvo }); }
  }, [carregarPosts, nomesCli]);

  // link direto: ?p=<planejamento>&post=<post> (vem do calendário)
  useEffect(() => {
    if (!empresa) return;
    let params: URLSearchParams;
    try { params = new URLSearchParams(window.location.search); } catch { return; }
    const pid = params.get("p");
    if (!pid) return;
    void supabase.from("agency_planejamentos").select("*").eq("id", pid).is("excluido_em", null).maybeSingle().then(({ data }) => {
      const p = data as Planejamento | null;
      if (p) { setMes(p.mes.slice(0, 7)); void abrir(p, params.get("post")); }
    });
  }, [empresa]); // eslint-disable-line react-hooks/exhaustive-deps

  function fechar() {
    setAberto(null); setForm(null); setPosts([]); setJobs({}); setPostEdit(null);
    try { window.history.replaceState(null, "", "/dashboard/pm/planejamento"); } catch { /* noop */ }
  }
  function novo() {
    setAberto(null); setPosts([]); setJobs({}); setErroPlan(null);
    setFeesCliente([]); setFeeSel("");
    setForm({ cliente_id: "", cliente_nome: "", mes, campanha: "", campanha_id: "", titulo: "", status: "rascunho", responsavel_id: "", observacoes: "" });
  }

  // Fees ativos do cliente escolhido (filtro pelo cliente, Z1 · e65d58a6). RLS já limita à empresa.
  const carregarFeesCliente = useCallback(async (erpClienteId: string) => {
    setFeesCliente([]); setFeeSel("");
    if (!empresa || !erpClienteId) return;
    const { data } = await supabase.from("agency_contratos")
      .select("id, tipo, fee_mensal, valor_projeto, data_inicio")
      .eq("company_id", empresa).eq("erp_cliente_id", erpClienteId).eq("status", "ativo");
    const opcoes = ((data ?? []) as { id: string; tipo: string | null; fee_mensal: number | null; valor_projeto: number | null; data_inicio: string | null }[])
      .map((f) => {
        const valor = f.fee_mensal != null ? `${brl(f.fee_mensal)}/mês` : f.valor_projeto != null ? brl(f.valor_projeto) : "";
        const tipo = f.tipo === "recorrente" ? "Fee recorrente" : f.tipo === "projeto" ? "Projeto" : "Fee";
        return { id: f.id, rotulo: [tipo, valor].filter(Boolean).join(" · ") };
      });
    setFeesCliente(opcoes);
  }, [empresa]);

  // Gera o mês a partir do fee: nasce pré-preenchido com a quantidade contratada em linhas (fn_pm_planejamento_do_fee).
  async function gerarMesDoFee() {
    if (!empresa || !form || !feeSel) return;
    setBusy(true); setErroPlan(null);
    const { data, error } = await supabase.rpc("fn_pm_planejamento_do_fee", {
      p_fee_id: feeSel, p_mes: `${form.mes}-01`, p_campanha: form.campanha.trim() || null,
    });
    setBusy(false);
    const r = data as { ok?: boolean; erro?: string; planejamento_id?: string; itens?: number; ja_existia?: boolean } | null;
    if (error || !r?.ok || !r.planejamento_id) { setErroPlan(error ? mensagemErro(error) : mensagemFeePlan(r?.erro)); return; }
    const { data: pd } = await supabase.from("agency_planejamentos").select("*").eq("id", r.planejamento_id).is("excluido_em", null).maybeSingle();
    const p = pd as Planejamento | null;
    setToast({ texto: r.ja_existia ? "Já havia um planejamento deste cliente e mês — abrindo o existente." : `Mês gerado a partir do fee — ${r.itens ?? 0} item(ns) nas linhas. Ajuste e aprove.` });
    if (p) { if (p.mes.slice(0, 7) !== mes) setMes(p.mes.slice(0, 7)); else void carregar(); void abrir(p); }
  }

  async function salvarPlano() {
    if (!empresa || !form) return;
    if (!form.cliente_id) { setErroPlan("Escolha o cliente."); return; }
    if (!form.titulo.trim()) { setErroPlan("Dê um título ao planejamento."); return; }
    setBusy(true); setErroPlan(null);
    const base = { cliente_id: form.cliente_id, mes: `${form.mes}-01`, campanha: form.campanha.trim() || null, titulo: form.titulo.trim(), status: form.status, responsavel_id: form.responsavel_id || null, observacoes: form.observacoes.trim() || null };
    // Lição #8246: a coluna campanha_id entra junto por migration. Enquanto o deploy não a cria,
    // o front aguenta a ausência: se o banco ainda não conhece a coluna, salva sem ela e tenta de novo.
    const salvar = async (c: Record<string, unknown>) =>
      form.id
        ? supabase.from("agency_planejamentos").update(c).eq("id", form.id).select("*").single()
        : supabase.from("agency_planejamentos").insert({ ...c, company_id: empresa }).select("*").single();
    let r = await salvar({ ...base, campanha_id: form.campanha_id || null });
    if (r.error && /campanha_id/i.test(`${r.error.message} ${r.error.code ?? ""}`)) {
      r = await salvar(base);
    }
    setBusy(false);
    if (r.error) { setErroPlan(mensagemErro(r.error)); return; }
    const p = r.data as Planejamento;
    setNomesCli((n) => ({ ...n, [p.cliente_id]: form.cliente_nome }));
    setToast({ texto: form.id ? "Planejamento salvo." : "Planejamento criado — agora inclua os posts." });
    if (p.mes.slice(0, 7) !== mes) setMes(p.mes.slice(0, 7)); else void carregar();
    void abrir(p);
  }

  function lixeiraPlano() {
    if (!aberto) return;
    const plano = aberto;
    setConfirmar({
      corpo: `Mandar "${plano.titulo}" para a lixeira? Os posts vão junto; os jobs já criados continuam na pauta.`,
      rotulo: "Mandar para a lixeira",
      onConfirm: async () => {
        setBusy(true);
        // RD-98 p4: exclusão rastreável — RPC grava excluido_por + audit_log (antes era UPDATE direto só com excluido_em).
        const { data, error } = await supabase.rpc("fn_pm_planejamento_excluir", { p_id: plano.id });
        setBusy(false);
        const r = data as { ok?: boolean; erro?: string } | null;
        if (error || !r?.ok) { setToast({ texto: error ? mensagemErro(error) : (r?.erro || "Não foi possível excluir.") }); return; }
        fechar(); setToast({ texto: "Planejamento na lixeira." }); void carregar();
      },
    });
  }

  async function salvarPost(p: PostRascunho) {
    if (!empresa || !aberto) return;
    setBusy(true); setPostErro(null);
    const campos = { assunto: p.assunto, publicar_em: p.publicar_em, redes: p.redes, servico_id: p.servico_id, arte: p.arte || null, texto_arte: p.texto_arte || null, legenda: p.legenda || null, hashtags: p.hashtags || null, responsavel_id: p.responsavel_id, status: p.status, legendas_por_rede: p.legendas_por_rede ?? {} };
    const r = p.id
      ? await supabase.from("agency_posts").update(campos).eq("id", p.id).select("*").single()
      : await supabase.from("agency_posts").insert({ ...campos, company_id: empresa, planejamento_id: aberto.id, cliente_id: aberto.cliente_id, ordem: posts.length + 1 }).select("*").single();
    setBusy(false);
    if (r.error) { setPostErro(mensagemErro(r.error)); return; }
    const salvo = r.data as Post;
    setPostEdit(null);
    await aposMudarPost(salvo, !p.job_id && !!salvo.job_id);
  }

  async function mudarStatus(post: Post, status: Post["status"]) {
    setBusy(true);
    const { data, error } = await supabase.from("agency_posts").update({ status }).eq("id", post.id).select("*").single();
    setBusy(false);
    if (error) { setToast({ texto: mensagemErro(error) }); return; }
    await aposMudarPost(data as Post, !post.job_id && !!(data as Post).job_id);
  }

  // Marca o post como publicado pela RPC honesta (#7263), guardando o link ao vivo quando informado. Enquanto a
  // migração #7263 não está na main, a RPC ainda não existe: caímos no update de status de sempre (sem link), sem
  // regressão. A validação do http(s) espelha a da RPC, para dar o erro em linguagem do usuário antes de ir ao banco.
  async function publicarPost(post: Post, link: string) {
    const url = link.trim();
    if (url && !/^https?:\/\//i.test(url)) { setToast({ texto: "O link da publicação precisa começar com http:// ou https://." }); return; }
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_agency_post_publicar", { p_post_id: post.id, p_link: url || null });
    const rpcAusente = !!error && (error.code === "PGRST202" || /Could not find the function|does not exist/i.test(error.message ?? ""));
    if (rpcAusente) {
      const r2 = await supabase.from("agency_posts").update({ status: "publicado" }).eq("id", post.id);
      if (r2.error) { setBusy(false); setToast({ texto: mensagemErro(r2.error) }); return; }
    } else if (error) {
      setBusy(false); setToast({ texto: mensagemErro(error) }); return;
    } else {
      const r = data as { ok?: boolean; erro?: string } | null;
      if (!r?.ok) { setBusy(false); setToast({ texto: r?.erro || "Não foi possível publicar o post." }); return; }
    }
    setBusy(false);
    setPublicando(null);
    setLinkPub("");
    await aposMudarPost(post, false);
  }

  // Gerar job (Fase 2, CEO 09/11): a RPC liga a flag do gatilho e o post fica em Não Iniciada; o banco cria o job (um só).
  async function gerarJob(post: Post, fecharEdicao = false) {
    setBusy(true);
    const { data, error } = await supabase.rpc("fn_agency_post_gerar_job", { p_post_id: post.id });
    setBusy(false);
    const r = data as { ok?: boolean; erro?: string; job_id?: string; ja_existia?: boolean } | null;
    if (error || !r?.ok || !r.job_id) { setToast({ texto: error ? mensagemErro(error) : mensagemGerarJob(r?.erro) }); return; }
    if (fecharEdicao) setPostEdit(null);
    await aposMudarPost({ ...post, status: "nao_iniciada", job_id: r.job_id }, !r.ja_existia);
  }

  function lixeiraPost(post: Post) {
    setConfirmar({
      corpo: `Mandar o post "${post.assunto}" para a lixeira?${post.job_id ? " O job dele continua na pauta." : ""}`,
      rotulo: "Mandar para a lixeira",
      onConfirm: async () => {
        // RD-98 p4: exclusão rastreável — RPC grava excluido_por + audit_log.
        const { data, error } = await supabase.rpc("fn_pm_post_excluir", { p_id: post.id });
        const r = data as { ok?: boolean; erro?: string } | null;
        if (error || !r?.ok) { setToast({ texto: error ? mensagemErro(error) : (r?.erro || "Não foi possível excluir.") }); return; }
        if (aberto) await carregarPosts(aberto.id);
        void carregar();
      },
    });
  }

  async function aposMudarPost(salvo: Post, virouJob: boolean) {
    if (!aberto) return;
    await carregarPosts(aberto.id);
    void carregar();
    if (virouJob && salvo.job_id) {
      const { data } = await supabase.from("agency_jobs").select("numero, data_prazo").eq("id", salvo.job_id).maybeSingle();
      const j = data as { numero: string | null; data_prazo: string | null } | null;
      setToast({ texto: `Job ${j?.numero ?? ""} gerado, com prazo ${dataBR(j?.data_prazo)}. O post segue em Não Iniciada.`, jobId: salvo.job_id });
    } else setToast({ texto: "Post salvo." });
  }

  // Gerar jobs dos prontos (Fase 2): mesmo caminho do botão de cada post — a RPC cria o job e o post fica em Não Iniciada.
  // Só posts com peça + data e sem job; os demais ficam como estão.
  function gerarJobsProntos() {
    if (!aberto) return;
    const plano = aberto;
    const prontos = posts.filter((p) => !p.job_id && (p.status === "nao_iniciada" || p.status === "em_aprovacao") && p.servico_id && p.publicar_em);
    if (!prontos.length) { setToast({ texto: "Nenhum post pronto: cada post precisa de peça, data de publicação e ainda não ter job." }); return; }
    setConfirmar({
      corpo: `Gerar job para ${prontos.length} post(s)? Cada um ganha um job com prazo antes da publicação.`,
      rotulo: "Gerar jobs",
      onConfirm: async () => {
        setBusy(true);
        let criados = 0; let falhas = 0;
        for (const p of prontos) {
          const { data, error } = await supabase.rpc("fn_agency_post_gerar_job", { p_post_id: p.id });
          const r = data as { ok?: boolean; ja_existia?: boolean } | null;
          if (error || !r?.ok) falhas++; else if (!r.ja_existia) criados++;
        }
        setBusy(false);
        await carregarPosts(plano.id); void carregar();
        setToast({ texto: `${criados} job(s) gerado(s)${falhas ? `; ${falhas} não puderam ser gerados` : ""}.` });
      },
    });
  }

  const kpis = useMemo(() => {
    const vals = Object.values(contagem);
    return { planos: planos.length, posts: vals.reduce((s, c) => s + c.posts, 0), jobs: vals.reduce((s, c) => s + c.aprovados, 0), aprov: vals.reduce((s, c) => s + c.emAprovacao, 0) };
  }, [planos, contagem]);
  const nomeRede = (v: string) => redes.find((r) => r.valor === v)?.rotulo ?? v;
  const nomePeca = (id: string | null) => pecas.find((p) => p.id === id)?.nome ?? "sem peça";

  if (!empresa) return (
    <PaginaPremium titulo="Planejamento">
      <div className="p-8 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Selecione uma empresa no topo.</div>
    </PaginaPremium>
  );

  return (
    <>
    <PaginaPremium
      titulo="Planejamento"
      subtitulo="O mês de cada cliente em posts com briefing completo. Cada post ganha o seu job com o botão Gerar job, com prazo antes da publicação."
      acaoPrincipal={
        <button onClick={novo} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] shadow-sm hover:opacity-90" data-testid="planejamento-novo"><Plus size={15} /> Novo planejamento</button>
      }
    >
      <div className="pb-20" data-testid="planejamento-page">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <SocialNav ativo="planejamento" />
          <RascunhoProximoMes empresa={empresa} onCriado={() => void carregar()} />
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-3 sm:flex sm:flex-wrap sm:items-end">
          <Campo texto="Mês" ajuda="pm.planejamento.filtro_mes">
            <input type="month" className={`${inp} sm:w-48`} value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} data-testid="planejamento-filtro-mes" />
          </Campo>
          <Campo texto="Situação" ajuda="pm.planejamento.filtro_status">
            <select className={`${inp} sm:w-48`} value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value as "" | StatusPlanejamento)} data-testid="planejamento-filtro-status">
              <option value="">Todas</option>
              {STATUS_PLANEJAMENTO.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
            </select>
          </Campo>
          <div className="col-span-2 self-center text-[length:var(--ps-fs-xs)] capitalize text-[color:var(--ps-texto-suave)] sm:ml-auto">{rotuloMes(`${mes}-01`)}</div>
        </div>

        <FaixaKpi
          carregando={loading}
          itens={[
            { rotulo: "Planejamentos", valor: String(kpis.planos), ajudaChave: "pm.planejamento.kpi_planejamentos" },
            { rotulo: "Posts", valor: String(kpis.posts), ajudaChave: "pm.planejamento.kpi_posts" },
            { rotulo: "Em aprovação", valor: String(kpis.aprov), ajudaChave: "pm.planejamento.kpi_em_aprovacao" },
            { rotulo: "Viraram job", valor: String(kpis.jobs), ajudaChave: "pm.planejamento.kpi_viraram_job" },
          ]}
        />

        {loading ? <div className="p-10 text-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Carregando…</div>
          : planos.length === 0 ? (
            // req 4968ba7f (auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d): diz o que fazer E traz o botão.
            <div data-testid="planejamento-vazio">
              <EstadoVazio
                icone={<Megaphone size={28} strokeWidth={1.5} aria-hidden />}
                titulo={`Nenhum planejamento em ${rotuloMes(`${mes}-01`)}`}
                descricao="Monte o mês do cliente: os posts, as redes e o briefing de cada peça. O que ficar pronto e aprovado vira job na produção."
                acao={<button onClick={novo} className="inline-flex items-center gap-1.5 rounded-[var(--ps-raio-botao)] bg-[var(--ps-estrutura)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-bold text-[color:var(--ps-contraste,var(--ps-fundo))]" data-testid="planejamento-vazio-novo"><Plus size={14} strokeWidth={1.75} aria-hidden /> Novo planejamento</button>}
              />
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {planos.map((p) => {
                const c = contagem[p.id] ?? { posts: 0, aprovados: 0, emAprovacao: 0 };
                const st = statusPlanejamento(p.status);
                const pct = c.posts ? Math.round((c.aprovados / c.posts) * 100) : 0;
                return (
                  <button key={p.id} onClick={() => void abrir(p)} className="group rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4 text-left shadow-[var(--ps-sombra)] transition hover:border-[color:var(--ps-destaque)] hover:shadow-md" data-testid="planejamento-card">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wide text-[color:var(--ps-destaque)]">{nomesCli[p.cliente_id] ?? "Cliente"}</div>
                        <div className="truncate text-[length:var(--ps-fs-md)] font-medium">{p.titulo}</div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold ${st.cls}`}>{st.l}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                      {p.campanha && <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_18%,var(--ps-superficie))] px-2 py-0.5 text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]"><Megaphone size={11} /> {p.campanha}</span>}
                      {p.fee_id && <span className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-estrutura)_14%,var(--ps-superficie))] px-2 py-0.5 text-[color-mix(in_srgb,var(--ps-estrutura)_70%,var(--ps-texto))]" data-testid="planejamento-chip-fee" title="Mês nascido de um fee recorrente do cliente"><Briefcase size={11} /> Do fee</span>}
                      <span>{c.posts} post(s)</span><span>·</span><span>{c.emAprovacao} em aprovação</span><span>·</span><span>{c.aprovados} job(s)</span>
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)]"><div className="h-full rounded-full bg-[var(--ps-estrutura)]" style={{ width: `${pct}%` }} /></div>
                      <ChevronRight size={16} className="text-[color-mix(in_srgb,var(--ps-texto)_35%,transparent)] transition group-hover:translate-x-0.5 group-hover:text-[color:var(--ps-destaque)]" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
      </div>
    </PaginaPremium>

      {form && (
        <div className="fixed inset-0 z-40 flex justify-end bg-[color-mix(in_srgb,var(--ps-estrutura)_35%,transparent)]" onClick={fechar}>
          <div className="flex h-full w-full flex-col bg-[var(--ps-fundo)] shadow-2xl md:max-w-3xl" onClick={(e) => e.stopPropagation()} data-testid="planejamento-editor">
            <div className="flex items-center justify-between gap-2 border-b border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-5 py-3.5">
              <div className="min-w-0">
                <div className="text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-[0.18em] text-[color:var(--ps-destaque)]">{form.id ? "Planejamento" : "Novo planejamento"}</div>
                <h2 className="truncate text-[length:var(--ps-fs-lg)] font-medium">{form.titulo || "Sem título"}</h2>
              </div>
              <div className="flex items-center gap-1">
                {form.id && <button onClick={() => void lixeiraPlano()} disabled={busy} className="rounded-full p-2 text-[color-mix(in_srgb,var(--ps-vermelho)_80%,transparent)] hover:bg-[color-mix(in_srgb,var(--ps-vermelho)_8%,transparent)]" aria-label="mandar para a lixeira" data-testid="planejamento-lixeira"><Trash2 size={17} /></button>}
                <button onClick={fechar} aria-label="fechar" className="rounded-full p-2 text-[color:var(--ps-texto-suave)] hover:bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)]"><X size={18} /></button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <section className="rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4">
                <div className="space-y-3">
                  <ClienteErpBusca empresa={empresa} valorNome={form.cliente_nome} ajuda="pm.planejamento.cliente" testId="planejamento-cliente"
                    onEscolher={(id, nome) => { setForm({ ...form, cliente_id: id, cliente_nome: nome, titulo: form.titulo || `${nome} · redes sociais de ${rotuloMes(`${form.mes}-01`).split(" de ")[0]}` }); if (!form.id) void carregarFeesCliente(id); }}
                    onLimpar={() => { setForm({ ...form, cliente_id: "", cliente_nome: "" }); setFeesCliente([]); setFeeSel(""); }} />
                  {!form.id && form.cliente_id && feesCliente.length > 0 && (
                    <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_10%,var(--ps-superficie))] p-3" data-testid="planejamento-do-fee">
                      <div className="mb-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color-mix(in_srgb,var(--ps-destaque)_60%,var(--ps-texto))]">Gerar o mês a partir de um fee do cliente — nasce pré-preenchido com a quantidade contratada.</div>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="block min-w-0 flex-1">
                          <span className={rot}>Fee do cliente<AjudaCampo chave="pm.fee.planejar" /></span>
                          <select className={inp} value={feeSel} onChange={(e) => setFeeSel(e.target.value)} data-testid="planejamento-fee-select">
                            <option value="">Escolha um fee…</option>
                            {feesCliente.map((f) => <option key={f.id} value={f.id}>{f.rotulo}</option>)}
                          </select>
                        </label>
                        <button type="button" disabled={busy || !feeSel} onClick={() => void gerarMesDoFee()} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] disabled:opacity-40" data-testid="planejamento-gerar-fee"><Megaphone size={15} /> {busy ? "Gerando…" : "Gerar o mês do fee"}</button>
                      </div>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Campo texto="Mês *" ajuda="pm.planejamento.mes">
                      <input type="month" className={inp} value={form.mes} onChange={(e) => e.target.value && setForm({ ...form, mes: e.target.value })} data-testid="planejamento-mes" />
                    </Campo>
                    <Campo texto="Campanha" ajuda="pm.planejamento.campanha">
                      <select
                        className={inp}
                        value={form.campanha_id || (form.campanha && !form.campanha_id ? "__texto__" : "")}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === "") setForm({ ...form, campanha_id: "", campanha: "" });
                          else if (v === "__texto__") { /* mantém o texto livre antigo */ }
                          else { const c = campanhasOpc.find((x) => x.id === v); setForm({ ...form, campanha_id: v, campanha: c?.nome ?? form.campanha }); }
                        }}
                        data-testid="planejamento-campanha"
                      >
                        <option value="">— sem campanha —</option>
                        {form.campanha && !form.campanha_id && !campanhasOpc.some((c) => c.nome.trim().toLowerCase() === form.campanha.trim().toLowerCase()) && (
                          <option value="__texto__">{form.campanha} (texto antigo)</option>
                        )}
                        {campanhasOpc.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                      </select>
                    </Campo>
                  </div>
                  <Campo texto="Título *" ajuda="pm.planejamento.titulo">
                    <input className={inp} value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} placeholder="Ex.: Café Serra Azul · redes sociais de outubro" data-testid="planejamento-titulo" />
                  </Campo>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Campo texto="Situação" ajuda="pm.planejamento.status">
                      <select className={inp} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as StatusPlanejamento })} data-testid="planejamento-status">
                        {STATUS_PLANEJAMENTO.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
                      </select>
                    </Campo>
                    <Campo texto="Responsável" ajuda="pm.planejamento.responsavel">
                      <select className={inp} value={form.responsavel_id} onChange={(e) => setForm({ ...form, responsavel_id: e.target.value })} data-testid="planejamento-responsavel">
                        <option value="">—</option>
                        {usuarios.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
                      </select>
                    </Campo>
                  </div>
                  <Campo texto="Observações" ajuda="pm.planejamento.observacoes">
                    <textarea rows={3} className={`${inp} resize-y`} value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} placeholder="Combinados do mês, datas importantes, o que evitar" data-testid="planejamento-observacoes" />
                  </Campo>
                  {erroPlan && <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-vermelho)_25%,transparent)] bg-[color-mix(in_srgb,var(--ps-vermelho)_12%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]" data-testid="planejamento-erro">{erroPlan}</div>}
                  <div className="flex justify-end">
                    <button disabled={busy} onClick={() => void salvarPlano()} className="rounded-xl bg-[var(--ps-texto)] px-5 py-2.5 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] disabled:opacity-40" data-testid="planejamento-salvar">{busy ? "Salvando…" : form.id ? "Salvar planejamento" : "Criar planejamento"}</button>
                  </div>
                </div>
              </section>

              {form.id && aberto && (
                <section className="mt-5" data-testid="planejamento-posts">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[length:var(--ps-fs-md)] font-medium">Posts <span className="text-[color:var(--ps-texto-suave)]">({posts.length})</span></h3>
                    <div className="flex flex-wrap gap-2">
                      <span className="inline-flex items-center"><button disabled={busy} onClick={() => void gerarJobsProntos()} className={btnSec} data-testid="planejamento-aprovar-prontos"><CheckCheck size={14} /> Gerar jobs dos prontos</button><AjudaCampo chave="pm.planejamento.acao_gerar_prontos" /></span>
                      <button onClick={() => { setPostErro(null); setPostEdit(postVazio()); }} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-estrutura)] px-3.5 py-2 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))]" data-testid="post-novo"><Plus size={14} /> Novo post</button>
                    </div>
                  </div>
                  {!posts.length && (
                    // req 4968ba7f (auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d): diz o que fazer E traz o botão.
                    <EstadoVazio
                      icone={<Plus size={28} strokeWidth={1.5} aria-hidden />}
                      titulo="Nenhum post ainda"
                      descricao="Comece pelo primeiro post do mês: peça, rede e data de publicação. Quando estiver pronto, ele aparece no calendário e pode virar job."
                      acao={<button onClick={() => { setPostErro(null); setPostEdit(postVazio()); }} className="inline-flex items-center gap-1.5 rounded-[var(--ps-raio-botao)] bg-[var(--ps-estrutura)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-bold text-[color:var(--ps-contraste,var(--ps-fundo))]" data-testid="post-vazio-novo"><Plus size={14} strokeWidth={1.75} aria-hidden /> Novo post</button>}
                    />
                  )}
                  <div className="space-y-2">
                    {posts.map((p) => {
                      const st = statusPost(p.status);
                      const job = p.job_id ? jobs[p.job_id] : null;
                      return (
                        <article key={p.id} className="rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-3.5" data-testid="post-item" data-status={p.status}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">{quandoBR(p.publicar_em)} · {nomePeca(p.servico_id)}</div>
                              <div className="text-[length:var(--ps-fs-sm)] font-medium">{p.assunto}</div>
                            </div>
                            <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold ${st.cls}`}>{st.l}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {p.redes.map((r) => <span key={r} title={nomeRede(r)} className="rounded-md bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)] px-1.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold tracking-wide text-[color-mix(in_srgb,var(--ps-texto)_75%,transparent)]">{siglaRede(r)} <span className="hidden font-normal sm:inline">{nomeRede(r)}</span></span>)}
                            {job && (
                              <Link href={`/dashboard/pm/pauta?job=${job.id}`} className="ml-auto inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-verde)_22%,var(--ps-superficie))] px-2.5 py-0.5 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))]" data-testid="post-job">
                                <Briefcase size={12} /> job {job.numero} · prazo {dataBR(job.data_prazo)}
                              </Link>
                            )}
                          </div>
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            <button onClick={() => { setPostErro(null); setPostEdit({ ...p }); }} className={btnSec} data-testid="post-editar"><Pencil size={13} /> Editar</button>
                            {!p.job_id && p.status !== "publicado" && (
                              <span className="inline-flex items-center"><button disabled={busy} onClick={() => void gerarJob(p)} className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--ps-verde)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-xs)] font-medium text-[color-mix(in_srgb,var(--ps-verde)_55%,var(--ps-texto))] disabled:opacity-40" data-testid="post-gerar-job"><Briefcase size={13} /> Gerar job</button><AjudaCampo chave="pm.planejamento.acao_gerar_job" /></span>
                            )}
                            {p.status === "nao_iniciada" && <span className="inline-flex items-center"><button disabled={busy} onClick={() => void mudarStatus(p, "em_aprovacao")} className={btnSec} data-testid="post-enviar"><Send size={13} /> Enviar para aprovação</button><AjudaCampo chave="pm.planejamento.acao_mudar_status" /></span>}
                            {p.status === "concluida" && <span className="inline-flex items-center"><button disabled={busy} onClick={() => { setPublicando(p.id); setLinkPub(p.link_publicado ?? ""); }} className={btnSec} data-testid="post-publicado"><Megaphone size={13} /> Publicado</button><AjudaCampo chave="pm.planejamento.acao_mudar_status" /></span>}
                            {p.status === "em_aprovacao" && <span className="inline-flex items-center"><button disabled={busy} onClick={() => void mudarStatus(p, "nao_iniciada")} className={btnSec}><Undo2 size={13} /> Não iniciada</button><AjudaCampo chave="pm.planejamento.acao_mudar_status" /></span>}
                            <button onClick={() => void lixeiraPost(p)} className="ml-auto rounded-xl p-2 text-[color-mix(in_srgb,var(--ps-vermelho)_70%,transparent)] hover:bg-[color-mix(in_srgb,var(--ps-vermelho)_8%,transparent)]" aria-label="post para a lixeira"><Trash2 size={14} /></button>
                          </div>
                          {publicando === p.id && (
                            <div className="mt-2 rounded-xl border border-[color:var(--ps-borda)] bg-[color-mix(in_srgb,var(--ps-texto)_3%,transparent)] p-3" data-testid="post-publicar-painel">
                              <label className="block">
                                <span className={rot}>Link da publicação ao vivo<AjudaCampo chave="pm.planejamento.link_publicado" /></span>
                                <input type="url" inputMode="url" placeholder="https://..." className={inp} value={linkPub} onChange={(e) => setLinkPub(e.target.value)} data-testid="post-link-input" />
                              </label>
                              <p className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Cole o endereço do post já no ar (opcional). Enquanto não há conexão oficial com a rede, o link é colado à mão.</p>
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                <button disabled={busy} onClick={() => void publicarPost(p, linkPub)} className={btnSec} data-testid="post-confirmar-publicacao"><Megaphone size={13} /> Confirmar publicação</button>
                                <button disabled={busy} onClick={() => { setPublicando(null); setLinkPub(""); }} className={btnSec} data-testid="post-cancelar-publicacao"><X size={13} /> Cancelar</button>
                              </div>
                            </div>
                          )}
                          {p.status === "publicado" && (p.link_publicado || p.publicado_em) && (
                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" data-testid="post-publicacao">
                              {p.publicado_em && <span>Publicado em {quandoBR(p.publicado_em)}</span>}
                              {p.link_publicado && (
                                <a href={p.link_publicado} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-[color:var(--ps-destaque)] hover:underline" data-testid="post-link-publicado"><ExternalLink size={12} /> Ver publicação ao vivo</a>
                              )}
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {postEdit && (
        <PostForm key={postEdit.id ?? "novo"} inicial={postEdit} redes={redes} pecas={pecas} usuarios={usuarios} busy={busy} erro={postErro}
          companyId={empresa} clienteId={aberto?.cliente_id ?? null}
          onCancelar={() => setPostEdit(null)} onSalvar={(p) => void salvarPost(p)}
          onGerarJob={() => { const alvo = posts.find((x) => x.id === postEdit.id); if (alvo) void gerarJob(alvo, true); }} />
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 z-[60] flex max-w-[92vw] -translate-x-1/2 items-center gap-3 rounded-2xl bg-[var(--ps-texto)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-contraste,var(--ps-fundo))] shadow-lg" data-testid="planejamento-toast">
          <span>{toast.texto}</span>
          {toast.jobId && <Link href={`/dashboard/pm/pauta?job=${toast.jobId}`} className="shrink-0 font-semibold text-[color:var(--ps-destaque)] underline">abrir o job</Link>}
        </div>
      )}

      {confirmar && (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-[70] flex items-center justify-center p-4" style={{ background: "color-mix(in srgb, var(--ps-texto) 45%, transparent)" }} onClick={() => !busy && setConfirmar(null)}>
          <div className="w-[min(460px,100%)] rounded-2xl bg-[var(--ps-superficie)] p-5 shadow-lg" onClick={(e) => e.stopPropagation()}>
            <p className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">{confirmar.corpo}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button disabled={busy} onClick={() => setConfirmar(null)} className={btnSec}>Cancelar</button>
              <button disabled={busy} data-testid="planejamento-confirmar" onClick={() => { const fn = confirmar.onConfirm; setConfirmar(null); void fn(); }} className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--ps-destaque)] px-3 py-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-superficie)] disabled:opacity-40">{confirmar.rotulo}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
