"use client";
// P&M · Pauta de Jobs (SPEC "P&M · Pauta", seções 5 e 6 — fase P2). Filtro no painel lateral (salvo por pessoa),
// atalhos de um toque, visões salvas, filtro por frase (IA confere, nunca aplica sozinha), abas por situação com
// contador (a mesma regra da lista: fn_pauta_contadores e fn_pauta_listar usam fn__pauta_filtrar), lista agrupada
// por prazo com "Atrasados" no topo, ações em massa com desfazer (24 h), lixeira, impressão A4 e planilha.
// Margem e valores só para gestor/financeiro (o banco devolve nulo para os demais). Todo campo tem o "?" da ajuda.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Filter, Printer, Download, Trash2, RotateCcw, Play, Paperclip, Link2, MessageCircle, Star, X, Undo2, Sparkles, ListChecks, Copy, Users, Plus, AlertTriangle, Maximize2, Minimize2, Upload, Pencil } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import EmpresaNaoResolvida from "@/components/pm/EmpresaNaoResolvida";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import Modal from "@/components/ui/Modal";
import { erroAmigavel, codigoAmigavel } from "@/lib/erroAmigavel";
import { ClienteBusca } from "@/components/pm/ClienteBusca";
import { JobFluxo } from "@/components/pm/JobFluxo";
import { BriefingFaltando } from "@/components/pm/BriefingFaltando";
import { JobEtapas } from "@/components/pm/JobEtapas";
import { JobComentarios } from "@/components/pm/JobComentarios";
import { JobAlterar } from "@/components/pm/JobAlterar";
import { JobHistorico } from "@/components/pm/JobHistorico";
import { PecasFinaisJob } from "@/components/pm/PecasFinaisJob";
import { Cronometro } from "@/components/pm/Cronometro";
import { BotaoPlay } from "@/components/pm/BotaoPlay";
import { SugestaoCronometroAviso } from "@/components/pm/SugestaoCronometro";
import { exigeApontamentoAoConcluir, sugestaoCronometro, type SugestaoCronometro } from "@/lib/pm/cronometroAuto";
import { AvisoSemHoras } from "@/components/pm/AvisoSemHoras";
import { lerCronometroAberto, totalHorasDoJob } from "@/lib/pm/cronometroGlobal";
import { exportarExcel, type Coluna } from "@/lib/export/relatorioLista";
import {
  agrupar, atalhosVisiveis, contarFiltros, descreverFiltros, limparFiltros, linkVisao, prazoAprovacao, seloEscopo, textoAguardando, textoAtraso, visaoDaUrl,
  AGRUPAMENTOS, PRIORIDADES, POR_PAGINA, SEM_ATENDIMENTO, type Agrupar, type Atalho, type FiltrosPauta, type ItemPauta,
} from "@/lib/pm/pauta";
// req 4b99c6da · vocabulário único: a situação exibida (lida) do job sai da fonte canônica da P&M
// (statusPm/StatusBadgePm), o mesmo vocabulário de Jobs, Briefings, Propostas e Aprovações.
import { statusPm, etapaJobPm } from "@/lib/pmStatus";
import { StatusBadgePm } from "@/components/pm/StatusBadgePm";

type Opcao = { valor: string; rotulo: string };
type Nome = { id: string; nome: string; cliente_id?: string | null; grupo_id?: string | null };
type Visao = { id: string; nome: string; filtros: FiltrosPauta; compartilhada: boolean; dono_id: string };
type Lista = { total: number; pode_ver_margem: boolean; itens: ItemPauta[] };
const brl = (v: number | null) => (v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const hora = (iso: string | null) => (iso && iso.length > 10 ? iso.slice(11, 16) : "");
const inp = "w-full rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]";
const btn = "rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-2.5 py-1.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto)] hover:opacity-90 disabled:opacity-40 inline-flex items-center gap-1.5";

// Campo com o "?" da ajuda ao lado do rótulo (o gate check-ajuda-campo confere que todo campo da Pauta tem o seu)
function Campo({ texto, ajuda, children }: { texto: string; ajuda: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">{texto}<AjudaCampo chave={ajuda} /></span>
      {children}
    </div>
  );
}
// seleção múltipla simples (lista com busca) — sem dependência nova
function Multi({ texto, ajuda, itens, valor, onChange, testid, primeiro }: { texto: string; ajuda: string; itens: Nome[]; valor: string[]; onChange: (v: string[]) => void; testid: string; primeiro?: Nome }) {
  const [q, setQ] = useState("");
  const todos = primeiro ? [primeiro, ...itens] : itens;
  const vis = todos.filter((i) => !q || i.nome.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  return (
    <Campo texto={texto} ajuda={ajuda}><div data-testid={testid}>
      {todos.length > 8 && <input className={`${inp} mb-1`} placeholder="buscar…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="buscar na lista" />}
      <div className="max-h-36 overflow-y-auto rounded-md border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-1">
        {vis.map((i) => (
          <label key={i.id} data-ajuda={ajuda} className="flex items-center gap-2 px-1 py-0.5 text-[length:var(--ps-fs-sm)]">
            <input type="checkbox" checked={valor.includes(i.id)} onChange={(e) => onChange(e.target.checked ? [...valor, i.id] : valor.filter((x) => x !== i.id))} />
            {i.nome}
          </label>
        ))}
        {!vis.length && <div className="px-1 py-0.5 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">nada</div>}
      </div>
    </div></Campo>
  );
}

export default function PautaPage() {
  const { selInfo, companyIds, loading: carregandoEmpresa, companies } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const [userId, setUserId] = useState<string | null>(null);
  const [semHorasJob, setSemHorasJob] = useState<string | null>(null);
  const [sugCron, setSugCron] = useState<{ jobId: string; sugestao: Exclude<SugestaoCronometro, null>; situacao: string } | null>(null);
  const [situacoes, setSituacoes] = useState<Opcao[]>([]);
  const [motivos, setMotivos] = useState<Opcao[]>([]);
  // req 4b99c6da · vocabulário único: o rótulo da situação nas ABAS, no filtro "Situação do job", na edição em
  // massa e no aviso do cronômetro é SEMPRE o canônico (o mesmo que o selo StatusBadgePm mostra), para o job não
  // aparecer com um nome na aba e outro no selo. O valor fino continua sendo o que filtra/grava; quando dois
  // status finos caem no mesmo canônico (ex.: "aguardando" e "em_aprovacao" → "Aguardando aprovação"), o rótulo
  // fino desambigua entre parênteses, para não ficarem duas abas com o mesmo nome.
  // chamado #14616 (agência piloto): o JOB tem etapas com nomes próprios — Não iniciado · Em produção · Em aprovação ·
  // Concluído · Publicado (etapaJobPm, espelho de fn_pm_etapa_job_rotulo). Abas, filtro, edição em massa, selo e
  // planilha usam o MESMO rótulo; o vocabulário geral da P&M (statusPm) segue para briefings/propostas/aprovações.
  const rotuloSituacao = useMemo(() => {
    const doCadastro = new Map(situacoes.map((s) => [s.valor, s.rotulo]));
    return (valor: string) => { const e = etapaJobPm(valor); return e.etapa !== "sem_etapa" ? e.rotulo : (doCadastro.get(valor) ?? statusPm(valor).rotulo); };
  }, [situacoes]);
  // PM-C: aprovação aberta (prazo) de cada job da página — selo "vence hoje" / "vencida" na lista
  const [prazos, setPrazos] = useState<Record<string, string>>({});
  const [clientes, setClientes] = useState<Nome[]>([]);
  const [equipe, setEquipe] = useState<Nome[]>([]);
  // #12648: equipe para o seletor de Atendimento (quem tem papel de atendimento vem primeiro — fn_pm_equipe_atendimento)
  const [atendimentos, setAtendimentos] = useState<Nome[]>([]);
  const [grupos, setGrupos] = useState<Nome[]>([]);
  const [campanhas, setCampanhas] = useState<Nome[]>([]);
  const [fees, setFees] = useState<Nome[]>([]);
  const [servicos, setServicos] = useState<Nome[]>([]);
  const [visoes, setVisoes] = useState<Visao[]>([]);
  const [podeGerir, setPodeGerir] = useState(false);
  // filtro aplicado (o que a lista usa) × rascunho do painel (o que a pessoa está montando)
  const [filtros, setFiltros] = useState<FiltrosPauta>({});
  const [rascunho, setRascunho] = useState<FiltrosPauta>({});
  const [agrup, setAgrup] = useState<Agrupar>("prazo");
  const [aba, setAba] = useState<string>("todas");
  const [painel, setPainel] = useState(false);
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [contadores, setContadores] = useState<{ por_situacao: Record<string, number>; total: number; atrasados: number } | null>(null);
  const [lista, setLista] = useState<Lista | null>(null);
  const [pagina, setPagina] = useState(1);
  const [carregando, setCarregando] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  // aviso do link de visão: estado próprio — a recarga da lista limpa "erro" e apagava o aviso antes de ser lido
  const [avisoLink, setAvisoLink] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; lote?: string } | null>(null);
  const [massa, setMassa] = useState(false);
  const [aberto, setAberto] = useState<ItemPauta | null>(null);
  // #12649: o job abre em tela maior por padrão (ocupa ~90vw, máx. 1200px); a pessoa pode trocar para o painel
  // lateral e a escolha fica lembrada no próprio navegador (conveniência por pessoa, não é dado do sistema).
  const [jobTelaCheia, setJobTelaCheia] = useState(true);
  useEffect(() => { try { const v = localStorage.getItem("ps_pauta_job_tela_cheia"); if (v !== null) setJobTelaCheia(v === "1"); } catch { /* navegador sem storage: fica no padrão */ } }, []);
  const trocarTelaCheia = () => setJobTelaCheia((v) => { const n = !v; try { localStorage.setItem("ps_pauta_job_tela_cheia", n ? "1" : "0"); } catch { /* ignora */ } return n; });
  // Alerta amarelo "contratado ultrapassado" ao MOVER o job na Pauta (Eng. Chefe 14:40 · auditor_pdca_2 · Z1):
  // nunca bloqueia; some ao abrir/fechar/trocar o job (efeito abaixo keyed em aberto?.id).
  const [avisoContratado, setAvisoContratado] = useState<string | null>(null);
  // briefing do job aberto (descricao montada pelo banco a partir do post): null = carregando; "" = sem briefing
  const [briefingJob, setBriefingJob] = useState<string | null>(null);
  // #14615: formulário "Alterar" do job aberto; versaoHist recarrega o histórico do job depois de cada mudança
  const [alterando, setAlterando] = useState(false);
  const [versaoHist, setVersaoHist] = useState(0);
  // RD-106: salvar visão por MODAL (sem window.prompt/confirm).
  const [salvarVisaoOpen, setSalvarVisaoOpen] = useState(false);
  const [visaoNome, setVisaoNome] = useState("");
  const [visaoCompart, setVisaoCompart] = useState(false);
  const [frase, setFrase] = useState("");
  const [sugestaoIA, setSugestaoIA] = useState<{ filtros: FiltrosPauta; explicacao: string } | null>(null);
  const [prefCarregada, setPrefCarregada] = useState(false);
  const [nomesCli, setNomesCli] = useState<Record<string, string>>({});
  // a empresa tem algum job? (Pauta vazia de verdade × filtro sem resultado)
  // estados separados (Eng. Chefe 30/11): "contando" (ainda consultando) nunca é "falhou".
  // só mostramos "falha ao contar" quando a consulta devolve erro de verdade.
  const [contagemJob, setContagemJob] = useState<"contando" | "falhou" | "vazio" | "tem">("contando");
  // o filtro em uso veio da preferência guardada (última visita)? a tela avisa — a pessoa pode não lembrar dele
  const [daPreferencia, setDaPreferencia] = useState(false);
  // PM-B: visão em uso (vem do menu ou do link ?visao=…) — o link abre a mesma visão para quem a pode ver
  const [visaoAtual, setVisaoAtual] = useState<Visao | null>(null);
  // tela 10 (req 3fb74697) fatia 2: tipos de item ATIVOS da agência (cadastrados em Configurações) e o tipo do job aberto.
  const [tiposItem, setTiposItem] = useState<Nome[]>([]);
  const [jobTipoId, setJobTipoId] = useState<string | null>(null);

  // ── cargas iniciais: listas da empresa, preferência salva e visões ──
  useEffect(() => {
    if (!empresa) return;
    let vivo = true;
    setContagemJob("contando");
    void (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id ?? null;
      const [op, cl, eq, at, gr, ca, co, sv, vi, pg, pr, tp] = await Promise.all([
        supabase.rpc("fn_pauta_opcoes", { p_company_id: empresa }),
        supabase.from("agency_clientes").select("id, nome, nome_fantasia, grupo_id").eq("company_id", empresa).order("nome").limit(1000),
        // Bloco 1 (CEO 02/10): responsáveis = usuários ativos da empresa (agency_equipe da Pdois não tem usuário ligado)
        supabase.rpc("fn_usuarios_da_empresa", { p_company_id: empresa }),
        // #12648: equipe com atendimento primeiro (papel pm_atendimento / pm_gestor_contas), para o seletor de Atendimento
        supabase.rpc("fn_pm_equipe_atendimento", { p_company_id: empresa }),
        supabase.from("agency_grupos_clientes").select("id, nome").eq("company_id", empresa).order("nome"),
        supabase.from("agency_campanhas").select("id, nome, cliente_id").eq("company_id", empresa).order("nome"),
        supabase.from("agency_contratos").select("id, cliente_id, tipo, status").eq("company_id", empresa).limit(1000),
        supabase.from("agency_servico").select("id, nome").eq("company_id", empresa).order("nome"),
        supabase.from("agency_visoes_pauta").select("id, nome, filtros, compartilhada, dono_id").eq("company_id", empresa).is("excluido_em", null).order("ordem"),
        supabase.rpc("fn_acessos_pode_gerir", { p_company_id: empresa }),
        uid ? supabase.from("agency_pauta_preferencia").select("filtros, agrupar, aba").eq("company_id", empresa).eq("user_id", uid).maybeSingle() : Promise.resolve({ data: null }),
        // tela 10 fatia 2: só os tipos ATIVOS, para o seletor do job na Pauta
        supabase.rpc("fn_agency_job_tipo_listar", { p_company_id: empresa, p_so_ativos: true }),
      ]);
      const { count: nJobs, error: eJobs } = await supabase.from("agency_jobs").select("id", { count: "exact", head: true }).eq("company_id", empresa);
      // erro real na contagem = "falhou" (RD-51); enquanto consultava era "contando", nunca "a pauta está vazia"
      if (vivo) setContagemJob(eJobs ? "falhou" : (nJobs ?? 0) > 0 ? "tem" : "vazio");
      if (!vivo) return;
      setUserId(uid);
      if (op.error) { setErro(erroAmigavel(op.error, "Não foi possível carregar as opções da pauta.")); return; }
      setSituacoes(((op.data as { situacoes: Opcao[] } | null)?.situacoes) ?? []);
      setMotivos(((op.data as { motivos: Opcao[] | null } | null)?.motivos) ?? []);
      const cls = ((cl.data ?? []) as { id: string; nome: string; nome_fantasia: string | null; grupo_id: string | null }[]).map((c) => ({ id: c.id, nome: c.nome_fantasia || c.nome, grupo_id: c.grupo_id }));
      setClientes(cls);
      setEquipe(((eq.data ?? []) as { id: string; full_name: string | null; email: string | null; is_active: boolean }[])
        .filter((u) => u.is_active).map((u) => ({ id: u.id, nome: u.full_name || u.email || "usuário" }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
      // #12648: já vem ordenada do banco (atendimento primeiro, depois nome)
      setAtendimentos(((at.data ?? []) as { id: string; nome: string | null }[]).map((u) => ({ id: u.id, nome: u.nome || "usuário" })));
      setGrupos((gr.data ?? []) as Nome[]);
      setCampanhas((ca.data ?? []) as Nome[]);
      const nomeCli = new Map(cls.map((c) => [c.id, c.nome]));
      setFees(((co.data ?? []) as { id: string; cliente_id: string | null; tipo: string | null; status: string | null }[])
        .map((c) => ({ id: c.id, cliente_id: c.cliente_id, nome: `${nomeCli.get(c.cliente_id ?? "") ?? "Cliente"} · ${c.tipo === "projeto" ? "projeto" : "fee"}${c.status && c.status !== "ativo" ? ` (${c.status})` : ""}` })));
      setServicos((sv.data ?? []) as Nome[]);
      setTiposItem((((tp.data as { tipos?: { id: string; nome: string }[] } | null)?.tipos) ?? []).map((t) => ({ id: t.id, nome: t.nome })));
      setVisoes((vi.data ?? []) as Visao[]);
      setPodeGerir(!!pg.data);
      const pref = pr.data as { filtros: FiltrosPauta; agrupar: Agrupar; aba: string | null } | null;
      if (pref) {
        setFiltros(pref.filtros ?? {}); setRascunho(pref.filtros ?? {}); setAgrup(pref.agrupar ?? "prazo"); setAba(pref.aba ?? "todas");
        setDaPreferencia(Object.keys(limparFiltros(pref.filtros ?? {})).length > 0 || (pref.aba ?? "todas") !== "todas");
      }
      // link da visão salva: abre direto a visão (vale mais que a preferência guardada)
      const idLink = visaoDaUrl(window.location.search);
      if (idLink) {
        const v = ((vi.data ?? []) as Visao[]).find((x) => x.id === idLink);
        if (v) { setFiltros(v.filtros ?? {}); setRascunho(v.filtros ?? {}); setAba("todas"); setVisaoAtual(v); setDaPreferencia(false); }
        else setAvisoLink("Este link é de uma visão que não existe mais ou que não foi compartilhada com você. Peça a quem mandou para compartilhar com a equipe.");
      }
      setPrefCarregada(true);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  // filtro de cada pessoa fica salvo entre visitas (seção 5)
  const salvarPreferencia = useCallback(async (f: FiltrosPauta, g: Agrupar, a: string) => {
    if (!empresa || !userId) return;
    await supabase.from("agency_pauta_preferencia").upsert(
      { company_id: empresa, user_id: userId, filtros: limparFiltros({ ...f, lixeira: undefined }), agrupar: g, aba: a, atualizado_em: new Date().toISOString() },
      { onConflict: "company_id,user_id" });
  }, [empresa, userId]);

  const filtrosAtivos = useMemo(() => limparFiltros(filtros), [filtros]);
  // cada recarga ganha um número; resposta de uma recarga mais antiga (atalho + agrupamento trocados em sequência)
  // é descartada, para o contador e a lista nunca ficarem com o resultado do filtro anterior
  const recarga = useRef(0);
  const carregar = useCallback(async (pag: number) => {
    if (!empresa) return;
    const minha = ++recarga.current;
    setCarregando(true); setErro(null);
    const [ct, ls] = await Promise.all([
      supabase.rpc("fn_pauta_contadores", { p_company_id: empresa, p_filtros: filtrosAtivos }),
      supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: filtrosAtivos, p_situacao: aba === "todas" ? null : aba, p_agrupar: agrup, p_pagina: pag, p_por_pagina: POR_PAGINA }),
    ]);
    if (minha !== recarga.current) return;
    setCarregando(false);
    if (ct.error || ls.error) { setErro(erroAmigavel(ct.error ?? ls.error, "Não foi possível carregar a pauta.")); return; }
    setContadores(ct.data as { por_situacao: Record<string, number>; total: number; atrasados: number });
    const nova = ls.data as Lista;
    setLista((ant) => (pag > 1 && ant ? { ...nova, itens: [...ant.itens, ...nova.itens] } : nova));
    setPagina(pag);
    const ids = nova.itens.filter((i) => i.status === "em_aprovacao").map((i) => i.id);
    if (ids.length) {
      const { data: ap } = await supabase.from("agency_aprovacoes").select("job_id, prazo_em").in("job_id", ids).is("decisao", null);
      if (minha !== recarga.current) return;
      const m: Record<string, string> = {};
      for (const a of (ap ?? []) as { job_id: string; prazo_em: string }[]) m[a.job_id] = a.prazo_em;
      setPrazos((ant) => (pag > 1 ? { ...ant, ...m } : m));
    } else if (pag === 1) setPrazos({});
  }, [empresa, filtrosAtivos, aba, agrup]);
  useEffect(() => { if (prefCarregada) { setSel(new Set()); void carregar(1); } }, [carregar, prefCarregada]);
  // F5 (Eng. Chefe 02/12): o filtro guardado da última visita (ex.: aba Publicada + Sem atendimento) podia esconder
  // TODOS os jobs e a Pauta parecia vazia. Restaura o filtro salvo só quando ele traz resultado; se não trouxer e a
  // empresa TEM jobs, cai para "Todas" nesta visita (sem apagar a preferência — basta filtrar de novo) e avisa.
  const quedaPref = useRef(false);
  useEffect(() => { quedaPref.current = false; }, [empresa]);
  useEffect(() => {
    if (!prefCarregada || carregando || quedaPref.current) return;
    // Só decide pela queda DEPOIS que a primeira carga completou (lista !== null). Antes disso lista é null e
    // (lista?.total ?? 0) tratava a carga ainda-pendente como "vazia", derrubando o filtro salvo numa corrida de
    // montagem — mais provável no mobile, lento (quarentena pauta-p2 [celular]: o atalho salvo não ficava marcado).
    if (!daPreferencia || contagemJob !== "tem" || lista === null || lista.total > 0) return;
    quedaPref.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- queda derivada: filtro salvo sem resultado volta a "Todas"
    setFiltros({}); setRascunho({}); setAba("todas"); setDaPreferencia(false); setAviso({ texto: "Seu filtro salvo não tem nenhum job agora — mostrando todos. É só filtrar de novo quando quiser." });
  }, [prefCarregada, carregando, daPreferencia, contagemJob, lista]);
  // o alerta de contratado é do job aberto: abrir, fechar ou trocar de job limpa o aviso (RD-98, sem estado velho).
  useEffect(() => { setAvisoContratado(null); setAlterando(false); }, [aberto?.id]);
  // #12648 (detalhe da #7123): Esc fecha o job aberto (antes só o X fechava).
  useEffect(() => {
    if (!aberto || alterando) return; // com o "Alterar" aberto, o Esc fecha só o formulário
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [aberto, alterando]);

  // /dashboard/pm/pauta?job=<id> ("abrir o job" do Briefing e link do Meu Dia) abre o job direto, sem mexer no filtro da pessoa
  const jobDoLink = useRef(false);
  useEffect(() => {
    if (!empresa || !prefCarregada || jobDoLink.current) return;
    const id = new URLSearchParams(window.location.search).get("job");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return;
    jobDoLink.current = true;
    void (async () => {
      const { data: j } = await supabase.from("agency_jobs").select("numero").eq("id", id).maybeSingle();
      const numero = (j as { numero: string | null } | null)?.numero;
      const { data } = await supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: numero ? { codigo: numero } : {}, p_situacao: null, p_agrupar: "sem", p_pagina: 1, p_por_pagina: numero ? 20 : 500 });
      const it = ((data as Lista | null)?.itens ?? []).find((x) => x.id === id);
      if (it) void abrirJob(it);
      else setAviso({ texto: "Não foi possível abrir este job: ele não existe ou você não tem acesso a esta empresa." });
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- uma vez, depois da primeira carga
  }, [empresa, prefCarregada]);

  function aplicar(f: FiltrosPauta, visao: Visao | null = null) {
    const limpo = limparFiltros(f);
    setFiltros(limpo); setRascunho(limpo); setPainel(false);
    setVisaoAtual(visao); setAvisoLink(null); setDaPreferencia(false);
    // a barra de endereço acompanha: com visão, o endereço já é o link dela; sem visão, volta ao endereço limpo
    window.history.replaceState(null, "", visao ? `?visao=${visao.id}` : window.location.pathname);
    void salvarPreferencia(limpo, agrup, aba);
  }
  async function copiarLink(v: Visao) {
    const url = linkVisao(window.location.origin, v.id);
    try { await navigator.clipboard.writeText(url); } catch { window.prompt("Copie o link da visão:", url); }
    setAviso({ texto: v.compartilhada
      ? `Link da visão "${v.nome}" copiado. Quem é da equipe abre a pauta já filtrada.`
      : `Link copiado, mas a visão "${v.nome}" é só sua: para a equipe abrir, compartilhe-a.` });
  }
  async function compartilharVisao(v: Visao) {
    const { error } = await supabase.from("agency_visoes_pauta").update({ compartilhada: true }).eq("id", v.id);
    if (error) { setErro(erroAmigavel(error, "Não foi possível compartilhar a visão.")); return; }
    const nova = { ...v, compartilhada: true };
    setVisoes((xs) => xs.map((x) => (x.id === v.id ? nova : x))); setVisaoAtual(nova);
    setAviso({ texto: `Visão "${v.nome}" agora é da equipe — o link funciona para todos.` });
  }
  // "Mostrar todos": tira filtro, atalho e aba de uma vez (e guarda assim para a próxima visita)
  function mostrarTodos() {
    setFiltros({}); setRascunho({}); setPainel(false); setVisaoAtual(null); setAvisoLink(null); setDaPreferencia(false); setAba("todas");
    window.history.replaceState(null, "", window.location.pathname);
    void salvarPreferencia({}, agrup, "todas");
  }
  function trocarAtalho(a: Atalho) { aplicar({ ...filtros, atalho: filtros.atalho === a ? undefined : a }); }
  function trocarAba(a: string) { setAba(a); void salvarPreferencia(filtros, agrup, a); }
  function trocarAgrup(g: Agrupar) { setAgrup(g); void salvarPreferencia(filtros, g, aba); }

  // RD-106: abre o MODAL de salvar visão (sem window.prompt/confirm); o insert real é confirmarSalvarVisao().
  function salvarVisao() { setVisaoNome(""); setVisaoCompart(false); setSalvarVisaoOpen(true); }
  async function confirmarSalvarVisao() {
    if (!empresa) return;
    const nome = visaoNome.trim();
    if (!nome) return;
    const compartilhada = podeGerir && visaoCompart;
    const { data: nova, error } = await supabase.from("agency_visoes_pauta").insert({ company_id: empresa, nome, filtros: limparFiltros(rascunho), compartilhada, ordem: visoes.length })
      .select("id, nome, filtros, compartilhada, dono_id").single();
    if (error) { setErro(erroAmigavel(error, "Não foi possível salvar a visão.")); return; }
    const { data } = await supabase.from("agency_visoes_pauta").select("id, nome, filtros, compartilhada, dono_id").eq("company_id", empresa).is("excluido_em", null).order("ordem");
    setVisoes((data ?? []) as Visao[]);
    setSalvarVisaoOpen(false);
    aplicar((nova as Visao).filtros, nova as Visao);
    setAviso({ texto: `Visão "${nome}" salva${compartilhada ? " para a equipe" : ""}. Use "Copiar link" para mandar a alguém.` });
  }

  async function entenderFrase() {
    if (!empresa || !frase.trim()) return;
    const { data: { session } } = await supabase.auth.getSession();
    const r = await fetch("/api/pm/pauta/filtro-ia", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` }, body: JSON.stringify({ companyId: empresa, texto: frase }) });
    const j = await r.json().catch(() => ({})) as { ok?: boolean; filtros?: FiltrosPauta; explicacao?: string; erro?: string; aviso?: string };
    if (!j.ok || !j.filtros) { setErro(j.aviso || j.erro || "Não entendi o pedido."); return; }
    setSugestaoIA({ filtros: j.filtros, explicacao: j.explicacao ?? "" });
  }

  // ── ações em massa (com desfazer) ──
  async function acaoMassa(fn: string, args: Record<string, unknown>, texto: string) {
    const { data, error } = await supabase.rpc(fn, args);
    const r = data as { ok?: boolean; erro?: string; mensagem?: string; lote_id?: string; alterados?: number } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (error ? erroAmigavel(error, "Não foi possível.") : codigoAmigavel(r?.erro, "Não foi possível."))); return; }
    setAviso({ texto: `${texto} (${r.alterados ?? 0} job${r.alterados === 1 ? "" : "s"}).`, lote: r.lote_id });
    setMassa(false); setSel(new Set()); void carregar(1);
  }
  async function desfazer(lote: string) {
    const { data, error } = await supabase.rpc("fn_pauta_desfazer", { p_lote_id: lote });
    const r = data as { ok?: boolean; mensagem?: string; erro?: string; restaurados?: number } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || (error ? erroAmigavel(error, "Não foi possível desfazer.") : codigoAmigavel(r?.erro, "Não foi possível desfazer."))); return; }
    setAviso({ texto: `Desfeito: ${r.restaurados ?? 0} job(s) voltaram como estavam.` }); void carregar(1);
  }

  // Pdois (Marciana, 07/10): link do job para mandar à equipe; quem abre precisa estar logado e na empresa (RLS)
  async function copiarLinkJob(id: string) {
    const url = `${window.location.origin}/dashboard/pm/pauta?job=${id}`;
    try { await navigator.clipboard.writeText(url); setAviso({ texto: "Link do job copiado. Quem abrir precisa estar logado na empresa." }); }
    catch { window.prompt("Copie o link do job:", url); }
  }

  // #14615: depois de Alterar, relê o job aberto (título, prazo, responsável) pela mesma lista da pauta
  async function recarregarAberto(id: string) {
    if (!empresa) return;
    const { data: j } = await supabase.from("agency_jobs").select("numero").eq("id", id).maybeSingle();
    const numero = (j as { numero: string | null } | null)?.numero;
    if (!numero) return;
    const { data } = await supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: { codigo: numero }, p_situacao: null, p_agrupar: "sem", p_pagina: 1, p_por_pagina: 20 });
    const it = ((data as Lista | null)?.itens ?? []).find((x) => x.id === id);
    if (it) setAberto((a) => (a && a.id === id ? it : a));
  }

  async function abrirJob(it: ItemPauta) {
    setAberto(it);
    setBriefingJob(null);
    setJobTipoId(null);
    const { data: bj } = await supabase.from("agency_jobs").select("descricao, agency_job_tipo_id").eq("id", it.id).maybeSingle();
    const jr = bj as { descricao: string | null; agency_job_tipo_id: string | null } | null;
    setBriefingJob((jr?.descricao ?? "").trim());
    setJobTipoId(jr?.agency_job_tipo_id ?? null);
    if (empresa && userId) {
      await supabase.from("agency_job_visto").upsert({ company_id: empresa, user_id: userId, job_id: it.id, visto_em: new Date().toISOString() }, { onConflict: "user_id,job_id" });
    }
  }

  // tela 10 fatia 2: escolhe/limpa o tipo de item do job aberto (RPC guardada valida empresa e tipo no banco)
  async function definirTipoJob(jobId: string, tipoId: string | null) {
    const anterior = jobTipoId;
    setJobTipoId(tipoId); // reflete na hora; desfaz se o banco recusar
    const { data, error } = await supabase.rpc("fn_agency_job_tipo_definir", { p_job_id: jobId, p_agency_job_tipo_id: tipoId });
    const r = data as { ok?: boolean } | null;
    if (error || !r?.ok) {
      setJobTipoId(anterior);
      setErro(erroAmigavel(error, "Não foi possível salvar o tipo de item deste job. Tente de novo."));
    }
  }

  async function exportar() {
    if (!empresa || !lista) return;
    // planilha com o filtro inteiro (não só a página): busca em lotes de 500
    const todos: ItemPauta[] = [];
    for (let p = 1; p <= 20; p++) {
      const { data } = await supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: filtrosAtivos, p_situacao: aba === "todas" ? null : aba, p_agrupar: agrup, p_pagina: p, p_por_pagina: 500 });
      const itens = (data as Lista | null)?.itens ?? [];
      todos.push(...itens);
      if (itens.length < 500) break;
    }
    const cols: Coluna<ItemPauta>[] = [
      { header: "Código", get: (r) => r.codigo }, { header: "Título", get: (r) => r.titulo ?? "", peso: 3 },
      { header: "Cliente", get: (r) => r.cliente ?? "" }, { header: "Responsável", get: (r) => r.responsavel ?? "" },
      // req 4b99c6da: a exportação mostra a situação no vocabulário canônico (mesmo rótulo de toda a P&M).
      { header: "Etapa", get: (r) => etapaJobPm(r.status).rotulo }, { header: "Prazo", get: (r) => r.data_prazo, tipo: "data" },
      { header: "Tipo de peça", get: (r) => r.servico ?? "" }, { header: "Escopo", get: (r) => seloEscopo(r) ?? "" },
      ...(lista.pode_ver_margem ? [{ header: "Valor", get: (r: ItemPauta) => r.valor_job, tipo: "moeda" as const }, { header: "Margem", get: (r: ItemPauta) => r.margem, tipo: "moeda" as const }] : []),
    ];
    await exportarExcel({ titulo: "Pauta de Jobs", empresa: selInfo.nome, filtros: `${contarFiltros(filtros)} filtro(s)${aba !== "todas" ? ` · aba ${rotuloSituacao(aba)}` : ""}`, emitidoEmISO: new Date().toISOString() }, cols, todos);
  }

  if (!empresa) return <EmpresaNaoResolvida carregando={carregandoEmpresa} temEmpresa={companies.length > 0} tela="a Pauta" />;
  const itens = lista?.itens ?? [];
  const grupos_ = agrupar(itens, agrup);
  const naLixeira = !!filtros.lixeira;
  const nFiltros = contarFiltros(filtros);
  const nomesFiltro = {
    clientes: Object.fromEntries(clientes.map((c) => [c.id, c.nome])), responsaveis: Object.fromEntries(equipe.map((c) => [c.id, c.nome])),
    atendimentos: { ...Object.fromEntries(atendimentos.map((c) => [c.id, c.nome])), [SEM_ATENDIMENTO]: "Sem atendimento" },
    grupos: Object.fromEntries(grupos.map((c) => [c.id, c.nome])), campanhas: Object.fromEntries(campanhas.map((c) => [c.id, c.nome])),
    fees: Object.fromEntries(fees.map((c) => [c.id, c.nome])), servicos: Object.fromEntries(servicos.map((c) => [c.id, c.nome])),
  };
  const abaRotulo = aba === "todas" ? null : rotuloSituacao(aba);
  const filtroEmUso = descreverFiltros(filtros, nomesFiltro, abaRotulo);
  const r = rascunho;
  const setR = (p: Partial<FiltrosPauta>) => setRascunho((x) => ({ ...x, ...p }));
  const campanhasVis = campanhas.filter((c) => (!r.clientes?.length || r.clientes.includes(c.cliente_id ?? "")));
  const feesVis = fees.filter((f) => (!r.clientes?.length || r.clientes.includes(f.cliente_id ?? "")));

  return (
    <div className="space-y-3 p-4 text-[color:var(--ps-texto)] md:p-6" data-testid="pauta-page" style={{ maxWidth: 'var(--ps-pagina-max, 1440px)', marginInline: 'auto', width: '100%' }}>
      <header className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="flex items-center gap-2 text-[length:var(--ps-fs-xl)] font-medium"><ListChecks size={22} /> Pauta de Jobs</h1>
          <p className="text-[length:var(--ps-fs-base)] text-[color:var(--ps-texto-suave)]">{selInfo.nome} · o que cada pessoa tem para fazer e o que está atrasado, parado ou estourando o escopo.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select className={btn} value={visaoAtual?.id ?? ""} aria-label="Visões salvas" data-testid="pauta-visoes" onChange={(e) => { const v = visoes.find((x) => x.id === e.target.value); if (v) aplicar(v.filtros, v); else aplicar({}); }}>
            <option value="">Visões salvas…</option>
            {visoes.map((v) => <option key={v.id} value={v.id}>{v.nome}{v.compartilhada ? " (equipe)" : ""}</option>)}
          </select>
          <AjudaCampo chave="pm.pauta.visao" />
          <span className="inline-flex items-center"><Link href="/dashboard/producao?novo=job" className="inline-flex items-center gap-1.5 rounded-md bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-superficie)] hover:opacity-90" data-testid="pauta-novo-job"><Plus size={14} /> Novo job</Link><AjudaCampo chave="pm.pauta.novo_job" /></span>
          <span className="inline-flex items-center"><Link href="/dashboard/pm/importar-sistema-anterior" className={btn} data-testid="pauta-importar"><Upload size={14} /> Importar pauta</Link><AjudaCampo chave="pm.pauta.importar" /></span>
          <span className="inline-flex items-center"><button className={btn} onClick={() => { setRascunho(filtros); setPainel(true); }} data-testid="pauta-abrir-filtro"><Filter size={14} /> Filtro{nFiltros ? ` (${nFiltros})` : ""}</button><AjudaCampo chave="pm.pauta.abrir_filtro" /></span>
          <span className="inline-flex items-center"><button className={btn} onClick={() => window.print()} data-testid="pauta-imprimir"><Printer size={14} /> Imprimir</button><AjudaCampo chave="pm.pauta.imprimir" /></span>
          <span className="inline-flex items-center"><button className={btn} onClick={() => void exportar()} data-testid="pauta-exportar"><Download size={14} /> Planilha</button><AjudaCampo chave="pm.pauta.exportar" /></span>
          <span className="inline-flex items-center"><button className={`${btn} ${naLixeira ? "border-[color:var(--ps-vermelho)] text-[color:var(--ps-vermelho)]" : ""}`} onClick={() => aplicar({ ...filtros, lixeira: !naLixeira })} data-testid="pauta-lixeira"><Trash2 size={14} /> {naLixeira ? "Sair da lixeira" : "Lixeira"}</button><AjudaCampo chave="pm.pauta.lixeira" /></span>
        </div>
      </header>

      {/* #12648: barra de filtros SEMPRE visível, logo abaixo do título — na ordem pedida pela agência (01/12):
          Cliente · Responsável · Período. O Atendimento saiu da barra (pedido da agência); continua no painel "Filtro"
          e, se estiver aplicado, aparece como chip com X — nunca filtra escondido. Responsável e Cliente aplicam na hora e
          ficam guardados por pessoa (o botão "Filtro" segue para os demais critérios). Cada filtro ativo vira um
          chip com X; "Limpar" volta a mostrar todos. No celular, a barra rola na horizontal. (Atendimento: #12648, via fn__pauta_filtrar.
          A barra usa chaves de ajuda próprias (pm.pauta.barra.*), diferentes das do painel: nunca há dois "?" com o mesmo data-testid.) */}
      <div className="flex flex-nowrap items-center gap-2 overflow-x-auto rounded-md border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] px-3 py-2 print:hidden sm:flex-wrap" data-testid="pauta-barra-filtros">
        <span className="shrink-0 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Filtrar por</span>
        <span className="inline-flex shrink-0 items-center">
          <select className={btn} aria-label="Cliente" data-testid="pauta-barra-cliente"
            value={filtros.clientes?.length === 1 ? filtros.clientes[0] : ""}
            onChange={(e) => aplicar({ ...filtros, clientes: e.target.value ? [e.target.value] : undefined })}>
            <option value="">Cliente: todos</option>
            {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <AjudaCampo chave="pm.pauta.barra.cliente" />
        </span>
        <span className="inline-flex shrink-0 items-center">
          <select className={btn} aria-label="Responsável" data-testid="pauta-barra-responsavel"
            value={filtros.responsaveis?.length === 1 ? filtros.responsaveis[0] : ""}
            onChange={(e) => aplicar({ ...filtros, responsaveis: e.target.value ? [e.target.value] : undefined })}>
            <option value="">Responsável: todos</option>
            {userId && <option value={userId}>Eu</option>}
            {equipe.filter((p) => p.id !== userId).map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
          <AjudaCampo chave="pm.pauta.barra.responsavel" />
        </span>
        <span className="inline-flex shrink-0 items-center gap-1" data-testid="pauta-barra-periodo">
          <span className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Período</span>
          <select className={btn} aria-label="Tipo de data do período" data-testid="pauta-barra-periodo-tipo"
            value={filtros.data_tipo ?? "prazo"}
            onChange={(e) => aplicar({ ...filtros, data_tipo: e.target.value as FiltrosPauta["data_tipo"] })}>
            <option value="prazo">prazo</option><option value="criacao">criação</option><option value="entrega">entrega</option><option value="conclusao">conclusão</option>
          </select>
          <input type="date" className={btn} aria-label="Período: de" data-testid="pauta-barra-periodo-de"
            value={filtros.data_de ?? ""} onChange={(e) => aplicar({ ...filtros, data_de: e.target.value || undefined })} />
          <span className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">até</span>
          <input type="date" className={btn} aria-label="Período: até" data-testid="pauta-barra-periodo-ate"
            value={filtros.data_ate ?? ""} onChange={(e) => aplicar({ ...filtros, data_ate: e.target.value || undefined })} />
          <AjudaCampo chave="pm.pauta.barra.periodo" />
        </span>
        {(filtros.responsaveis ?? []).map((id) => (
          <span key={`barra-r-${id}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-2 py-0.5 text-[length:var(--ps-fs-sm)]" data-testid="pauta-barra-chip">
            {equipe.find((p) => p.id === id)?.nome ?? (id === userId ? "Eu" : "responsável")}
            <button onClick={() => aplicar({ ...filtros, responsaveis: (filtros.responsaveis ?? []).filter((x) => x !== id) })} aria-label="tirar responsável do filtro"><X size={12} /></button>
          </span>
        ))}
        {(filtros.clientes ?? []).map((id) => (
          <span key={`barra-c-${id}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-2 py-0.5 text-[length:var(--ps-fs-sm)]" data-testid="pauta-barra-chip">
            {clientes.find((c) => c.id === id)?.nome ?? nomesCli[id] ?? "cliente"}
            <button onClick={() => aplicar({ ...filtros, clientes: (filtros.clientes ?? []).filter((x) => x !== id) })} aria-label="tirar cliente do filtro"><X size={12} /></button>
          </span>
        ))}
        {(filtros.atendimentos ?? []).map((id) => (
          <span key={`barra-a-${id}`} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-2 py-0.5 text-[length:var(--ps-fs-sm)]" data-testid="pauta-barra-chip">
            {id === SEM_ATENDIMENTO ? "Sem atendimento" : (atendimentos.find((p) => p.id === id)?.nome ?? "atendimento")}
            <button onClick={() => aplicar({ ...filtros, atendimentos: (filtros.atendimentos ?? []).filter((x) => x !== id) })} aria-label="tirar atendimento do filtro"><X size={12} /></button>
          </span>
        ))}
        {(filtros.data_de || filtros.data_ate) && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-2 py-0.5 text-[length:var(--ps-fs-sm)]" data-testid="pauta-barra-chip">
            {`${filtros.data_de ? filtros.data_de.split("-").reverse().join("/") : "…"} a ${filtros.data_ate ? filtros.data_ate.split("-").reverse().join("/") : "…"}`}
            <button onClick={() => aplicar({ ...filtros, data_de: undefined, data_ate: undefined })} aria-label="tirar período do filtro"><X size={12} /></button>
          </span>
        )}
        {(nFiltros > 0 || aba !== "todas") && (
          <button className={`${btn} ml-auto shrink-0`} onClick={mostrarTodos} data-testid="pauta-barra-limpar">Limpar</button>
        )}
      </div>

      {/* visão em uso + link para mandar à equipe (PM-B) */}
      {visaoAtual && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-gradient-to-r from-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] to-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] print:hidden" data-testid="pauta-visao-atual">
          <span className="font-medium">Visão: {visaoAtual.nome}</span>
          <span className={`rounded-full px-2 py-0.5 text-[length:var(--ps-fs-xs)] ${visaoAtual.compartilhada ? "bg-[var(--ps-texto)] text-[color:var(--ps-superficie)]" : "bg-[var(--ps-superficie)] text-[color:var(--ps-texto-suave)]"}`}>{visaoAtual.compartilhada ? "da equipe" : "só sua"}</span>
          <span className="ml-auto inline-flex flex-wrap items-center gap-2">
            <button className={btn} onClick={() => void copiarLink(visaoAtual)} data-testid="pauta-visao-copiar-link"><Copy size={13} /> Copiar link</button>
            <AjudaCampo chave="pm.pauta.visao_link" />
            {!visaoAtual.compartilhada && podeGerir && visaoAtual.dono_id === userId && (
              <button className={btn} onClick={() => void compartilharVisao(visaoAtual)} data-testid="pauta-visao-compartilhar"><Users size={13} /> Compartilhar com a equipe</button>
            )}
            <button className={btn} onClick={() => aplicar({})} aria-label="sair da visão" data-testid="pauta-visao-sair"><X size={13} /></button>
          </span>
        </div>
      )}

      {/* filtro por frase (IA): sugere, a pessoa confere e aplica */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <span className="flex items-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]"><Sparkles size={13} className="mr-1" />Descreva o que quer ver</span><AjudaCampo chave="pm.pauta.frase" />
        <input className={`${inp} max-w-md flex-1`} value={frase} onChange={(e) => setFrase(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void entenderFrase(); }} placeholder='ex.: "jobs da MBOX atrasados da Fernanda"' data-testid="pauta-frase" />
        <button className={btn} onClick={() => void entenderFrase()} disabled={!frase.trim()}>Entender</button>
      </div>
      {sugestaoIA && (
        <div className="rounded-md border border-[color-mix(in_srgb,var(--ps-destaque)_50%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_10%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] print:hidden" data-testid="pauta-sugestao-ia">
          <b>Confira antes de aplicar:</b> {sugestaoIA.explicacao || "filtros sugeridos"} · {Object.keys(sugestaoIA.filtros).length} campo(s) preenchido(s).
          <span className="ml-2 inline-flex gap-2">
            <button className={btn} onClick={() => { setRascunho({ ...filtros, ...sugestaoIA.filtros }); setSugestaoIA(null); setPainel(true); }}>Conferir no filtro</button>
            <button className={btn} onClick={() => { aplicar({ ...filtros, ...sugestaoIA.filtros }); setSugestaoIA(null); }}>Aplicar</button>
            <button className={btn} onClick={() => setSugestaoIA(null)}>Descartar</button>
          </span>
        </div>
      )}

      {/* atalhos de um toque (combinam com o filtro aberto) */}
      <div className="flex flex-wrap items-center gap-1.5 print:hidden" data-testid="pauta-atalhos">
        <span className="flex items-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Atalhos<AjudaCampo chave="pm.pauta.atalhos" /></span>
        {atalhosVisiveis(!!lista?.pode_ver_margem).map((a) => (
          <button key={a.id} onClick={() => trocarAtalho(a.id)} data-testid={`pauta-atalho-${a.id}`}
            className={`rounded-full border px-3 py-1 text-[length:var(--ps-fs-sm)] ${filtros.atalho === a.id ? "border-[color:var(--ps-destaque)] bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] font-medium" : "border-[color-mix(in_srgb,var(--ps-texto)_15%,transparent)] bg-[var(--ps-superficie)]"}`}>{a.rotulo}</button>
        ))}
        <span className="ml-auto flex items-center gap-1 text-[length:var(--ps-fs-sm)]">
          <select className={btn} value={agrup} onChange={(e) => trocarAgrup(e.target.value as Agrupar)} aria-label="Agrupar por" data-testid="pauta-agrupar">
            {AGRUPAMENTOS.map((g) => <option key={g.id} value={g.id}>{g.rotulo}</option>)}
          </select>
          <AjudaCampo chave="pm.pauta.agrupar" />
        </span>
      </div>

      {(erro || avisoLink) && <div className="rounded-md bg-[color-mix(in_srgb,var(--ps-vermelho)_12%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)] print:hidden" data-testid="pauta-erro" onClick={() => { setErro(null); setAvisoLink(null); }}>{erro ?? avisoLink}</div>}
      {aviso && (
        <div className="flex items-center justify-between gap-2 rounded-md bg-[color-mix(in_srgb,var(--ps-verde)_14%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-verde)] print:hidden" data-testid="pauta-aviso">
          <span>{aviso.texto}</span>
          <span className="flex gap-2">
            {aviso.lote && <button className={btn} onClick={() => void desfazer(aviso.lote!)} data-testid="pauta-desfazer"><Undo2 size={13} /> Desfazer</button>}
            <button onClick={() => setAviso(null)} aria-label="fechar"><X size={14} /></button>
          </span>
        </div>
      )}

      {/* abas por situação com contador (o contador respeita o filtro) */}
      <nav className="flex flex-wrap items-center gap-1 border-b border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] print:hidden" data-testid="pauta-abas">
        <span className="mr-1 flex items-center self-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Situação<AjudaCampo chave="pm.pauta.abas" /></span>
        {[{ valor: "todas", rotulo: "Todas" }, ...situacoes].map((s) => {
          const n = s.valor === "todas" ? contadores?.total ?? 0 : contadores?.por_situacao?.[s.valor] ?? 0;
          return (
            <button key={s.valor} onClick={() => trocarAba(s.valor)} data-testid={`pauta-aba-${s.valor}`}
              className={`-mb-px border-b-2 px-3 py-2 text-[length:var(--ps-fs-sm)] ${aba === s.valor ? "border-[color:var(--ps-destaque)] font-medium" : "border-transparent text-[color:var(--ps-texto-suave)]"}`}>
              {s.valor === "todas" ? s.rotulo : rotuloSituacao(s.valor)} <span data-testid={`pauta-aba-n-${s.valor}`} className="ml-1 rounded-full bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)] px-1.5 text-[length:var(--ps-fs-xs)]">{n}</span>
            </button>
          );
        })}
      </nav>

      {/* RD-51: o filtro em uso fica sempre à vista, em palavras, com "Mostrar todos" (Pdois/Marciana 07/10: o filtro
          guardado da última visita escondia o único job e a pauta parecia vazia) */}
      {filtroEmUso.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] print:hidden" data-testid="pauta-filtro-ativo">
          <span className="font-medium">Filtro aplicado{daPreferencia ? " (guardado da sua última visita)" : ""}:</span>
          {filtroEmUso.map((t) => <span key={t} className="rounded-full bg-[var(--ps-superficie)] px-2 py-0.5" data-testid="pauta-filtro-item">{t}</span>)}
          <span className="ml-auto inline-flex items-center"><button className={btn} onClick={mostrarTodos} data-testid="pauta-mostrar-todos">Mostrar todos</button><AjudaCampo chave="pm.pauta.mostrar_todos" /></span>
        </div>
      )}

      {/* barra de ações em massa */}
      <div className="flex flex-wrap items-center gap-2 text-[length:var(--ps-fs-sm)] print:hidden">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" data-testid="pauta-sel-todos" checked={!!itens.length && sel.size === itens.length} onChange={(e) => setSel(e.target.checked ? new Set(itens.map((i) => i.id)) : new Set())} />
          Selecionar todos<AjudaCampo chave="pm.pauta.selecao" />
        </label>
        <span className="text-[color:var(--ps-texto-suave)]">{sel.size ? `${sel.size} selecionado(s)` : `${lista?.total ?? 0} job(s)${naLixeira ? " na lixeira" : ""}`}</span>
        {!!sel.size && !naLixeira && <>
          <span className="inline-flex items-center"><button className={btn} onClick={() => setMassa(true)} data-testid="pauta-editar-massa">Editar em massa</button><AjudaCampo chave="pm.pauta.editar_massa" /></span>
          <span className="inline-flex items-center"><button className={btn} onClick={() => void acaoMassa("fn_pauta_excluir", { p_company_id: empresa, p_ids: [...sel] }, "Enviado para a lixeira")} data-testid="pauta-excluir"><Trash2 size={13} /> Excluir</button><AjudaCampo chave="pm.pauta.excluir" /></span>
        </>}
        {!!sel.size && naLixeira && <span className="inline-flex items-center"><button className={btn} onClick={() => void acaoMassa("fn_pauta_excluir", { p_company_id: empresa, p_ids: [...sel], p_restaurar: true }, "Restaurado")} data-testid="pauta-restaurar"><RotateCcw size={13} /> Restaurar</button><AjudaCampo chave="pm.pauta.restaurar" /></span>}
        {carregando && <span className="text-[color:var(--ps-texto-suave)]">carregando…</span>}
      </div>

      {/* lista agrupada (no celular vira cartão) */}
      <div className="space-y-4" data-testid="pauta-lista">
        {!itens.length && !carregando && contagemJob === "vazio" && !naLixeira && (
          <div className="rounded-2xl border border-[color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] bg-gradient-to-br from-[var(--ps-superficie)] to-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] p-8 text-center" data-testid="pauta-vazia">
            <div className="text-[length:var(--ps-fs-lg)] font-medium">A pauta ainda está vazia</div>
            <p className="mx-auto mt-1 max-w-md text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Os jobs do sistema anterior ainda não foram trazidos — a importação entra assim que a exportação chegar. Enquanto isso, já dá para criar jobs novos aqui.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <Link href="/dashboard/producao?novo=job" className="inline-flex items-center gap-2 rounded-xl bg-[var(--ps-texto)] px-5 py-3 text-[length:var(--ps-fs-base)] font-medium text-[color:var(--ps-superficie)] shadow-md hover:bg-[color-mix(in_srgb,var(--ps-texto)_90%,transparent)]" data-testid="pauta-vazia-novo-job"><Plus size={16} /> Novo job</Link>
              <Link href="/dashboard/pm/importar-sistema-anterior" className="inline-flex items-center gap-2 rounded-xl border border-[color-mix(in_srgb,var(--ps-texto)_20%,transparent)] bg-[var(--ps-superficie)] px-5 py-3 text-[length:var(--ps-fs-base)] font-medium text-[color:var(--ps-texto)] hover:bg-[var(--ps-superficie)]" data-testid="pauta-vazia-importar-siga">Importar jobs do sistema anterior</Link>
            </div>
            <div className="mt-2 flex items-center justify-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">como funciona<AjudaCampo chave="pm.pauta.vazia" /></div>
          </div>
        )}
        {!itens.length && !carregando && contagemJob !== "vazio" && (contagemJob === "contando" ? (
          <div className="rounded-md border border-dashed border-[color-mix(in_srgb,var(--ps-texto)_20%,transparent)] p-6 text-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]" role="status" data-testid="pauta-contando">
            carregando…
          </div>
        ) : filtroEmUso.length > 0 ? (
          <div className="rounded-xl border border-[color-mix(in_srgb,var(--ps-destaque)_50%,transparent)] bg-[var(--ps-superficie)] p-5 text-center text-[length:var(--ps-fs-sm)]" role="status" data-testid="pauta-filtro-escondendo">
            <div className="font-medium">{contagemJob === "tem" ? "A pauta tem jobs, mas nenhum passa no filtro aplicado" : "Nenhum job passa no filtro aplicado"}{daPreferencia ? " (guardado da sua última visita)" : ""}.</div>
            <div className="mt-1 text-[color:var(--ps-texto-suave)]">{filtroEmUso.join(" · ")}</div>
            <button className="mt-3 rounded-lg bg-[var(--ps-texto)] px-4 py-2 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-superficie)]" onClick={mostrarTodos} data-testid="pauta-vazia-mostrar-todos">Mostrar todos os jobs</button>
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-[color-mix(in_srgb,var(--ps-texto)_20%,transparent)] p-6 text-center text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]" data-testid="pauta-sem-resultado">
            {contagemJob === "falhou" ? "Não consegui confirmar se a empresa tem jobs (falha ao contar). Recarregue a página; se continuar, avise o suporte." : "Nenhum job para mostrar."}
          </div>
        ))}
        {grupos_.map((g, gi) => (
          <section key={`${g.grupo}-${gi}`} className="break-inside-avoid">
            {/* O grupo "Atrasados" usa o total do servidor (fn_pauta_contadores, respeita o filtro ativo) — não a página carregada, que mostrava menos (ex.: "Atrasados · 50" com Carregar mais). */}
            {g.grupo && (() => { const nGrupo = g.grupo === "Atrasados" && contadores ? contadores.atrasados : g.itens.length; return (
              <h2 className={`mb-1 text-[length:var(--ps-fs-sm)] font-medium ${g.grupo === "Atrasados" ? "text-[color:var(--ps-vermelho)]" : "text-[color:var(--ps-texto-suave)]"}`} data-testid="pauta-grupo">{g.grupo} · {nGrupo}</h2>
            ); })()}
            <div className="divide-y divide-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)] rounded-md border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)]">
              {g.itens.map((it) => {
                const selo = seloEscopo(it);
                return (
                  <div key={it.id} data-ajuda="pm.pauta.selecao" data-testid={`pauta-linha-${it.numero}`} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2 gap-y-1 px-2 py-2 text-[length:var(--ps-fs-sm)] md:grid-cols-[24px_70px_110px_minmax(0,1fr)_160px_150px_90px_28px] md:items-center">
                    <input type="checkbox" className="print:hidden" aria-label={`selecionar ${it.codigo}`} checked={sel.has(it.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(it.id); else n.delete(it.id); setSel(n); }} />
                    <span className={it.atrasado ? "text-[color:var(--ps-vermelho)]" : "text-[color:var(--ps-texto-suave)]"}>{hora(it.data_prazo) || (it.data_prazo ? it.data_prazo.slice(8, 10) + "/" + it.data_prazo.slice(5, 7) : "—")}{it.atrasado && <span className="block text-[length:var(--ps-fs-xs)]">{textoAtraso(it.dias_atraso)}</span>}</span>
                    <span className="inline-flex items-start gap-1">
                    <button className="text-left font-medium underline-offset-2 hover:underline" onClick={() => void abrirJob(it)} data-testid={`pauta-codigo-${it.numero}`}>
                      {it.codigo}
                      <span className="ml-1 inline-flex gap-0.5 align-middle text-[color:var(--ps-texto-suave)]">
                        {it.tem_anexo && <Paperclip size={12} aria-label="tem anexo" />}{it.tem_link && <Link2 size={12} aria-label="tem link de arquivo" />}
                        {it.comentarios_novos > 0 && <span className="inline-flex items-center text-[color:var(--ps-destaque)]" title={`${it.comentarios_novos} comentário(s) novo(s)`}><MessageCircle size={12} />{it.comentarios_novos}</span>}
                      </span>
                    </button>
                    <button className="print:hidden text-[color:var(--ps-texto-suave)] hover:text-[color:var(--ps-texto)]" title="Copiar link do job" aria-label={`copiar link do job ${it.codigo}`} onClick={() => void copiarLinkJob(it.id)} data-testid={`pauta-copiar-link-${it.numero}`}><Link2 size={12} /></button>
                    </span>
                    <span className="col-span-2 min-w-0 break-words md:col-span-1">
                      {it.nota ? <span className="mr-1 inline-flex text-[color:var(--ps-destaque)]" title={`nota ${it.nota}`}>{Array.from({ length: it.nota }).map((_, i) => <Star key={i} size={11} fill="currentColor" />)}</span> : null}
                      <button className="text-left underline-offset-2 hover:underline" onClick={() => void abrirJob(it)} data-testid={`pauta-titulo-${it.numero}`}>{it.titulo}</button>
                      {it.rodada > 0 && <span className="ml-1 rounded bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)] px-1 text-[length:var(--ps-fs-xs)]">rodada {it.rodada}</span>}
                      {it.status === "aguardando" && <span className="ml-1 rounded bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-1 text-[length:var(--ps-fs-xs)]" data-testid="pauta-selo-aguardando">{textoAguardando(it.aguardando_de, it.aguardando_dias, motivos.find((m) => m.valor === it.aguardando_motivo)?.rotulo)}</span>}
                      {prazos[it.id] && (() => { const pr = prazoAprovacao(prazos[it.id]); return (
                        <span className={`ml-1 rounded px-1 text-[length:var(--ps-fs-xs)] ${pr.nivel === "vencida" ? "bg-[color-mix(in_srgb,var(--ps-vermelho)_12%,var(--ps-superficie))] text-[color:var(--ps-vermelho)]" : pr.nivel === "hoje" ? "bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] text-[color:var(--ps-destaque)]" : "bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)]"}`} data-testid="pauta-selo-aprovacao" data-nivel={pr.nivel}>aprovação {pr.texto}</span>); })()}
                      {selo && <span className={`ml-1 rounded px-1 text-[length:var(--ps-fs-xs)] ${it.escopo_estourou ? "bg-[color-mix(in_srgb,var(--ps-vermelho)_12%,var(--ps-superficie))] text-[color:var(--ps-vermelho)]" : "bg-[color-mix(in_srgb,var(--ps-texto)_8%,transparent)]"}`} data-testid="pauta-selo-escopo">{selo}</span>}
                      <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{it.servico ?? it.tipo ?? ""}</span>
                    </span>
                    <span className={it.atrasado ? "text-[color:var(--ps-vermelho)]" : ""}>{it.cliente ?? "—"}</span>
                    <span>{it.responsavel ?? "—"}{it.atendimento && <span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]" data-testid={`pauta-atendimento-${it.numero}`}>at.: {it.atendimento}</span>}</span>
                    <span className="text-right text-[length:var(--ps-fs-xs)]">{lista?.pode_ver_margem && it.margem != null ? <span className={it.margem < 0 ? "text-[color:var(--ps-vermelho)]" : "text-[color:var(--ps-verde)]"} title="margem do job">{brl(it.margem)}</span> : null}</span>
                    {empresa && <BotaoPlay empresa={empresa} userId={userId} jobId={it.id} rotulo={it.codigo} />}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
        {lista && itens.length < lista.total && (
          <button className={`${btn} print:hidden`} onClick={() => void carregar(pagina + 1)} disabled={carregando} data-testid="pauta-mais">Carregar mais ({itens.length} de {lista.total})</button>
        )}
      </div>

      {/* painel de filtro (lateral; no celular, tela cheia) */}
      {painel && (
        <div className="fixed inset-0 z-[120] flex justify-end bg-[color-mix(in_srgb,var(--ps-estrutura)_30%,transparent)] print:hidden" onClick={() => setPainel(false)}>
          <div className="h-full w-full overflow-y-auto bg-[var(--ps-superficie)] p-4 sm:w-[420px]" onClick={(e) => e.stopPropagation()} data-testid="pauta-painel">
            <div className="mb-3 flex items-center justify-between"><h2 className="text-[length:var(--ps-fs-base)] font-medium">Filtro</h2><button onClick={() => setPainel(false)} aria-label="fechar"><X size={16} /></button></div>
            <div className="space-y-3">
              <div data-testid="pauta-f-cliente">
                <ClienteBusca empresa={empresa} modo="filtro" valorNome="" rotulo="Cliente" ajuda="pm.pauta.filtro.cliente" testId="pauta-f-cliente-busca"
                  onEscolher={(id, nome) => { setNomesCli((m) => ({ ...m, [id]: nome })); setR({ clientes: [...new Set([...(r.clientes ?? []), id])] }); }} />
                {!!r.clientes?.length && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {r.clientes.map((id) => (
                      <span key={id} className="inline-flex items-center gap-1 rounded-full bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] px-2 py-0.5 text-[length:var(--ps-fs-sm)]" data-testid="pauta-f-cliente-chip">
                        {nomesCli[id] ?? clientes.find((c) => c.id === id)?.nome ?? "cliente"}
                        <button onClick={() => setR({ clientes: (r.clientes ?? []).filter((x) => x !== id) })} aria-label="tirar cliente do filtro"><X size={12} /></button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <Multi texto="Responsável" ajuda="pm.pauta.filtro.responsavel" itens={equipe.filter((p) => p.id !== userId)} primeiro={userId ? { id: userId, nome: "Eu" } : undefined} valor={r.responsaveis ?? []} onChange={(v) => setR({ responsaveis: v })} testid="pauta-f-responsavel" />
              {/* #12648: filtro por Atendimento, com "Sem atendimento" para achar os jobs ainda sem atendimento atribuído */}
              <Multi texto="Atendimento" ajuda="pm.pauta.filtro.atendimento" itens={atendimentos} primeiro={{ id: SEM_ATENDIMENTO, nome: "Sem atendimento" }} valor={r.atendimentos ?? []} onChange={(v) => setR({ atendimentos: v })} testid="pauta-f-atendimento" />
              <Campo texto="Situação do job" ajuda="pm.pauta.filtro.situacao">
                <select className={inp} value={aba} onChange={(e) => trocarAba(e.target.value)} data-testid="pauta-f-situacao">
                  <option value="todas">Por abas</option>{situacoes.map((s) => <option key={s.valor} value={s.valor}>{rotuloSituacao(s.valor)}</option>)}
                </select></Campo>
              <span className="inline-flex items-center"><button className="text-[length:var(--ps-fs-sm)] underline" onClick={() => setMaisFiltros((v) => !v)} data-testid="pauta-mais-filtros">{maisFiltros ? "Menos filtros" : "Mais filtros"}</button><AjudaCampo chave="pm.pauta.mais_filtros" /></span>
              {maisFiltros && <>
                <Campo texto="Data" ajuda="pm.pauta.filtro.data">
                  <div className="grid grid-cols-3 gap-1">
                    <select className={inp} value={r.data_tipo ?? "prazo"} onChange={(e) => setR({ data_tipo: e.target.value as FiltrosPauta["data_tipo"] })} aria-label="tipo de data">
                      <option value="prazo">prazo</option><option value="criacao">criação</option><option value="entrega">entrega</option><option value="conclusao">conclusão</option>
                    </select>
                    <input type="date" className={inp} value={r.data_de ?? ""} onChange={(e) => setR({ data_de: e.target.value })} aria-label="de" />
                    <input type="date" className={inp} value={r.data_ate ?? ""} onChange={(e) => setR({ data_ate: e.target.value })} aria-label="até" />
                  </div></Campo>
                <Campo texto="Título" ajuda="pm.pauta.filtro.titulo"><input className={inp} value={r.titulo ?? ""} onChange={(e) => setR({ titulo: e.target.value })} data-testid="pauta-f-titulo" /></Campo>
                <Campo texto="Código" ajuda="pm.pauta.filtro.codigo"><input className={inp} value={r.codigo ?? ""} onChange={(e) => setR({ codigo: e.target.value })} placeholder="113223 ou 113223A" data-testid="pauta-f-codigo" /></Campo>
                <Multi texto="Grupo de clientes" ajuda="pm.pauta.filtro.grupo" itens={grupos} valor={r.grupos ?? []} onChange={(v) => setR({ grupos: v })} testid="pauta-f-grupo" />
                <Multi texto="Campanha" ajuda="pm.pauta.filtro.campanha" itens={campanhasVis} valor={r.campanhas ?? []} onChange={(v) => setR({ campanhas: v })} testid="pauta-f-campanha" />
                <Multi texto="Fee (contrato)" ajuda="pm.pauta.filtro.fee" itens={feesVis} valor={r.fees ?? []} onChange={(v) => setR({ fees: v })} testid="pauta-f-fee" />
                <Multi texto="Situação do cliente" ajuda="pm.pauta.filtro.situacao_cliente" itens={[{ id: "ativo", nome: "Ativo" }, { id: "pausado", nome: "Pausado" }, { id: "encerrado", nome: "Encerrado" }]} valor={r.situacao_cliente ?? []} onChange={(v) => setR({ situacao_cliente: v })} testid="pauta-f-sitcliente" />
                <Multi texto="Tipo de peça" ajuda="pm.pauta.filtro.tipo_peca" itens={servicos} valor={r.servicos ?? []} onChange={(v) => setR({ servicos: v })} testid="pauta-f-servico" />
                <Campo texto="Aguardando" ajuda="pm.pauta.filtro.aguardando">
                  <select className={inp} value={r.aguardando == null ? "" : r.aguardando ? "sim" : "nao"} onChange={(e) => setR({ aguardando: e.target.value === "" ? undefined : e.target.value === "sim" })} aria-label="aguardando">
                    <option value="">tanto faz</option><option value="sim">sim</option><option value="nao">não</option>
                  </select>
                  <div className="mt-1"><Multi texto="De quem" ajuda="pm.pauta.filtro.aguardando" itens={[{ id: "cliente", nome: "Cliente" }, { id: "planejamento", nome: "Planejamento" }, { id: "fornecedor", nome: "Fornecedor" }, { id: "interno", nome: "Interno" }]} valor={r.aguardando_de ?? []} onChange={(v) => setR({ aguardando_de: v })} testid="pauta-f-aguardando-de" /></div></Campo>
              </>}
            </div>
            <div className="sticky bottom-0 mt-4 flex flex-wrap gap-2 bg-[var(--ps-superficie)] py-2">
              <span className="inline-flex items-center"><button className="rounded-md bg-[var(--ps-texto)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-superficie)]" onClick={() => aplicar(rascunho)} data-testid="pauta-filtrar">Filtrar</button><AjudaCampo chave="pm.pauta.filtrar" /></span>
              <span className="inline-flex items-center"><button className={btn} onClick={() => setRascunho({ lixeira: filtros.lixeira })} data-testid="pauta-limpar">Limpar</button><AjudaCampo chave="pm.pauta.limpar" /></span>
              <span className="inline-flex items-center"><button className={btn} onClick={() => void salvarVisao()} data-testid="pauta-salvar-visao">Salvar como visão</button><AjudaCampo chave="pm.pauta.visao" /></span>
            </div>
          </div>
        </div>
      )}

      {/* edição em massa */}
      {massa && <EdicaoMassa n={sel.size} situacoes={situacoes} rotuloSituacao={rotuloSituacao} equipe={equipe} onCancelar={() => setMassa(false)}
        onAplicar={(campos) => void acaoMassa("fn_pauta_editar_em_massa", { p_company_id: empresa, p_ids: [...sel], p_campos: campos }, "Alterado")} />}

      {/* job aberto (resumo; a edição completa continua em Jobs) */}
      {aberto && (
        <div className={`fixed inset-0 z-[120] flex bg-[color-mix(in_srgb,var(--ps-estrutura)_30%,transparent)] print:hidden ${jobTelaCheia ? "sm:justify-center" : "justify-end"}`} onClick={() => setAberto(null)}>
          <div className={`h-full w-full overflow-y-auto bg-[var(--ps-superficie)] p-4 ${jobTelaCheia ? "sm:my-6 sm:h-[calc(100%-3rem)] sm:w-[90vw] sm:max-w-[1200px] sm:rounded-2xl sm:p-6" : "sm:w-[480px]"}`} onClick={(e) => e.stopPropagation()} data-testid="pauta-job">
            {/* #12649: cabeçalho em destaque — cliente · peça, título grande, e prazo/responsável/situação à vista */}
            <div className="mb-3 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">{aberto.cliente ?? "—"}{(aberto.servico ?? aberto.tipo) ? ` · ${aberto.servico ?? aberto.tipo}` : ""}</div>
                <h2 className="text-[length:var(--ps-fs-lg)] font-medium" data-testid="pauta-job-titulo">{aberto.codigo} · {aberto.titulo}</h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">
                  <span className={aberto.atrasado ? "text-[color:var(--ps-vermelho)]" : ""}>Prazo {aberto.data_prazo?.slice(0, 10).split("-").reverse().join("/") ?? "—"} {textoAtraso(aberto.dias_atraso)}</span>
                  <span>{aberto.responsavel ?? "sem responsável"}</span>
                  <span data-testid="pauta-job-atendimento">Atendimento: {aberto.atendimento ?? "—"}</span>
                  {/* req 4b99c6da: a situação do job no cabeçalho usa o selo canônico da P&M */}
                  <StatusBadgePm status={aberto.status} vocab="job" testId="pauta-job-situacao" />
                </div>
              </div>
              <span className="flex shrink-0 items-center gap-2">
                {/* #14615: Alterar o lançamento do job até Publicado (título, prazo, publicação, texto, legenda, responsável) */}
                {aberto.status !== "publicado" && (
                  <span className="inline-flex items-center"><button className={`${btn} font-medium`} onClick={() => setAlterando(true)} data-testid="pauta-job-alterar"><Pencil size={13} /> Alterar</button><AjudaCampo chave="pm.job.alterar" /></span>
                )}
                <button className={`${btn} hidden sm:inline-flex`} onClick={trocarTelaCheia} data-testid="pauta-job-tela-cheia">{jobTelaCheia ? <><Minimize2 size={13} /> Painel lateral</> : <><Maximize2 size={13} /> Tela cheia</>}</button>
                <button className={btn} onClick={() => void copiarLinkJob(aberto.id)} data-testid="pauta-job-copiar-link"><Link2 size={13} /> Copiar link do job</button>
                <button onClick={() => setAberto(null)} aria-label="fechar"><X size={16} /></button>
              </span>
            </div>
            <dl className="grid grid-cols-[110px_1fr] gap-y-1 text-[length:var(--ps-fs-sm)]">
              {aberto.status === "aguardando" && <><dt className="text-[color:var(--ps-texto-suave)]">Aguardando</dt><dd>{textoAguardando(aberto.aguardando_de, aberto.aguardando_dias, motivos.find((m) => m.valor === aberto.aguardando_motivo)?.rotulo)}</dd></>}
              <dt className="text-[color:var(--ps-texto-suave)]">Tipo de peça</dt><dd>{aberto.servico ?? aberto.tipo ?? "—"}</dd>
              {/* tela 10 fatia 2 (req 3fb74697): classificar o job por Tipo de item (catálogo da agência) */}
              <dt className="text-[color:var(--ps-texto-suave)]">Tipo de item</dt>
              <dd className="inline-flex items-center gap-1">
                {tiposItem.length === 0 ? (
                  <span className="text-[color:var(--ps-texto-suave)]">Nenhum tipo cadastrado — crie em Configurações · Tipos de item.</span>
                ) : (
                  <select
                    className={inp}
                    aria-label="Tipo de item do job"
                    data-testid="pauta-job-tipo-item"
                    value={jobTipoId ?? ""}
                    onChange={(e) => void definirTipoJob(aberto.id, e.target.value || null)}
                  >
                    <option value="">Sem tipo</option>
                    {tiposItem.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                  </select>
                )}
                <AjudaCampo chave="pm.pauta.job_tipo_item" />
              </dd>
              <dt className="text-[color:var(--ps-texto-suave)]">Escopo</dt><dd>{seloEscopo(aberto) ?? "sem limite de ajustes"}</dd>
              {lista?.pode_ver_margem && <><dt className="text-[color:var(--ps-texto-suave)]">Valor · margem</dt><dd>{brl(aberto.valor_job)} · {brl(aberto.margem)}</dd></>}
            </dl>
            {/* briefing do post (arte, texto da arte, legenda, hashtags, redes) — o que o designer precisa para produzir */}
            <div className="mt-3 rounded-lg border border-[color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] p-3" data-testid="pauta-job-briefing">
              <div className="mb-1 text-[length:var(--ps-fs-xs)] uppercase tracking-wider text-[color:var(--ps-texto-suave)]">Briefing</div>
              {briefingJob === null
                ? <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">carregando briefing…</div>
                : briefingJob
                  ? <pre className="whitespace-pre-wrap font-sans text-[length:var(--ps-fs-base)] leading-relaxed text-[color:var(--ps-texto)]">{briefingJob.replace(/\*\*/g, "")}</pre>
                  : <BriefingFaltando jobId={aberto.id} onSalvo={(t) => setBriefingJob(t)} />}
            </div>
            {userId && empresa && <div className="mt-3"><Cronometro key={`c-${aberto.id}`} empresa={empresa} userId={userId} jobFixo={{ id: aberto.id, codigo: aberto.codigo, titulo: aberto.titulo }} /></div>}
            {sugCron && sugCron.jobId === aberto.id && userId && empresa && <SugestaoCronometroAviso empresa={empresa} userId={userId} jobId={sugCron.jobId} sugestao={sugCron.sugestao} situacao={sugCron.situacao} onFechar={() => setSugCron(null)} />}
            {semHorasJob === aberto.id && <AvisoSemHoras jobId={aberto.id} onFechar={() => setSemHorasJob(null)} />}
            {avisoContratado && (
              <div className="mt-3 flex items-start gap-2 rounded-[10px] border border-[color-mix(in_srgb,var(--ps-destaque)_55%,var(--ps-superficie))] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-destaque)]" data-testid="pauta-alerta-contratado">
                <AlertTriangle size={16} strokeWidth={1.75} aria-hidden className="mt-[1px] shrink-0" />
                <span className="flex-1">{avisoContratado} <b>O job seguiu mesmo assim.</b></span>
                <AjudaCampo chave="pm.pauta.alerta_contratado" />
                <button onClick={() => setAvisoContratado(null)} aria-label="fechar"><X size={14} /></button>
              </div>
            )}
            <JobFluxo key={aberto.id} jobId={aberto.id} motivos={motivos} situacoes={situacoes}
              onSituacao={async (id, status) => {
                // F10 (Eng. Chefe 02/12): o cabeçalho do modal lê `aberto.status`; sem isto ele seguia
                // "Não iniciada" depois de "Começar produção" (o banco já estava em_producao). Espelha a nova situação.
                setAberto((a) => (a && a.id === id ? { ...a, status } : a));
                if (!userId) return;
                const a = await lerCronometroAberto(userId);
                const sug = sugestaoCronometro(status, id, a?.job_id ?? null);
                setSugCron(sug ? { jobId: id, sugestao: sug, situacao: rotuloSituacao(status) } : null);
                setSemHorasJob(null);
                if (sug !== 'parar' && status === 'concluida' && exigeApontamentoAoConcluir(status, await totalHorasDoJob(id))) setSemHorasJob(id);
                // Alerta amarelo "contratado ultrapassado" TAMBÉM ao MOVER o job na Pauta — Eng. Chefe 14:40 (auditor_pdca_2 · Z1):
                // o aviso tem de aparecer ao criar E ao mover em Briefings, Pauta e Workspace, não só em Contratado × realizado.
                // Mesma RPC de leitura de Briefings/Produção (RD-26 reúso, RD-38 provado no dado). Nunca bloqueia: o job já mudou.
                setAvisoContratado(null);
                const cliJob = aberto?.cliente_id; const tipoJob = aberto?.tipo;
                if (empresa && cliJob && tipoJob) {
                  const { data: pc } = await supabase.rpc('fn_pm_job_previa_contratado', { p_company_id: empresa, p_cliente_id: cliJob, p_tipo: tipoJob, p_servico_id: null });
                  const rc = pc as { estouraria?: boolean; mensagem?: string } | null;
                  if (rc?.estouraria) setAvisoContratado(rc.mensagem ?? 'Este job ultrapassa o contratado do item no período.');
                }
              }}
              onMudou={(codigo) => { if (codigo) setAberto((a) => (a ? { ...a, codigo } : a)); setVersaoHist((v) => v + 1); void carregar(1); }} />
            <JobHistorico key={`h-${aberto.id}`} jobId={aberto.id} versao={versaoHist} />
            {empresa && <JobEtapas key={`e-${aberto.id}`} empresa={empresa} jobId={aberto.id} />}
            <PecasFinaisJob key={`pf-${aberto.id}`} jobId={aberto.id} clienteId={aberto.cliente_id} companyId={empresa} />
            {empresa && <JobComentarios key={`k-${aberto.id}`} empresa={empresa} jobId={aberto.id} userId={userId} equipe={equipe} />}
            <div className="mt-3 flex gap-2">
              <Link className={btn} href={`/dashboard/producao`}>Abrir em Jobs</Link>
              <Link className={btn} href={`/dashboard/pm/apontamento-horas?job=${aberto.id}`}><Play size={13} /> Lançar horas à mão</Link>
            </div>
          </div>
        </div>
      )}

      {aberto && alterando && (
        <JobAlterar jobId={aberto.id} equipe={equipe} onFechar={() => setAlterando(false)}
          onSalvo={(r) => {
            setAlterando(false); setVersaoHist((v) => v + 1);
            setAviso({ texto: r.alterados ? `Job ALTERADO (${r.alterados} campo(s)).${r.notificou_responsavel ? " O novo responsável recebeu um aviso." : ""}` : "Nada mudou no job." });
            void recarregarAberto(aberto.id); void carregar(1);
          }} />
      )}

      <Modal
        open={salvarVisaoOpen}
        onClose={() => setSalvarVisaoOpen(false)}
        title="Salvar como visão"
        subtitle="Guarda o filtro atual para reabrir depois com um clique."
        footer={<>
          <button className={btn} onClick={() => setSalvarVisaoOpen(false)} data-testid="pauta-visao-cancelar">Cancelar</button>
          <button className={btn} disabled={!visaoNome.trim()} onClick={() => void confirmarSalvarVisao()} data-testid="pauta-visao-salvar"><Star size={13} /> Salvar visão</button>
        </>}
      >
        <div className="space-y-3">
          <Campo texto="Nome da visão" ajuda="pm.pauta.visao_nome">
            <input className={inp} value={visaoNome} autoFocus onChange={(e) => setVisaoNome(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && visaoNome.trim()) void confirmarSalvarVisao(); }}
              placeholder="Ex.: Atrasados da equipe" data-testid="pauta-visao-nome" />
          </Campo>
          {podeGerir && (
            <Campo texto="Compartilhamento" ajuda="pm.pauta.visao_compartilhar">
              <label data-ajuda="pm.pauta.visao_compartilhar" className="flex items-center gap-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)]">
                <input type="checkbox" checked={visaoCompart} onChange={(e) => setVisaoCompart(e.target.checked)} data-testid="pauta-visao-compartilhar" />
                Compartilhar com a equipe (quem é da equipe abre a pauta já filtrada)
              </label>
            </Campo>
          )}
        </div>
      </Modal>

      {/* impressão: pauta por responsável, A4, preto e branco, agrupada por prazo */}
      <div className="hidden print:block" data-testid="pauta-impressao">
        {/* Bloco só de impressão: a página já tem o título principal (um só por página, RD-106/acessibilidade), então a hierarquia de impressão começa no nível de seção (h2). */}
        <h2 className="text-[length:var(--ps-fs-lg)] font-semibold">Pauta de Jobs · {selInfo.nome} · {new Date().toLocaleDateString("pt-BR")}</h2>
        {agrupar([...itens].sort((a, b) => (a.responsavel ?? "").localeCompare(b.responsavel ?? "")), "responsavel").map((g) => (
          <section key={g.grupo} className="mt-3 break-inside-avoid">
            <h3 className="border-b border-[color:var(--ps-texto)] text-[length:var(--ps-fs-base)] font-semibold">{g.grupo}</h3>
            {agrupar(g.itens, "prazo").map((p) => (
              <div key={p.grupo} className="mt-1">
                <div className="text-[length:var(--ps-fs-sm)] font-semibold">{p.grupo}</div>
                {p.itens.map((it) => <div key={it.id} className="text-[length:var(--ps-fs-sm)]">☐ {it.codigo} · {it.titulo} · {it.cliente ?? ""}</div>)}
              </div>
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}

function EdicaoMassa({ n, situacoes, rotuloSituacao, equipe, onCancelar, onAplicar }: {
  n: number; situacoes: Opcao[]; rotuloSituacao: (valor: string) => string; equipe: Nome[]; onCancelar: () => void; onAplicar: (c: Record<string, string | null>) => void;
}) {
  const [resp, setResp] = useState(""); const [prazo, setPrazo] = useState(""); const [sit, setSit] = useState(""); const [prio, setPrio] = useState("");
  const campos: Record<string, string | null> = {};
  if (resp) campos.responsavel_id = resp; if (prazo) campos.data_prazo = prazo; if (sit) campos.status = sit; if (prio) campos.prioridade = prio;
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-[color-mix(in_srgb,var(--ps-estrutura)_30%,transparent)] p-4 print:hidden" onClick={onCancelar}>
      <div className="w-full max-w-sm rounded-lg bg-[var(--ps-superficie)] p-4" onClick={(e) => e.stopPropagation()} data-testid="pauta-massa">
        <h2 className="mb-1 text-[length:var(--ps-fs-base)] font-medium">Editar {n} job(s)</h2>
        <p className="mb-3 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Só muda o que você preencher. Dá para desfazer por 24 horas.</p>
        <div className="space-y-2">
          <Campo texto="Responsável" ajuda="pm.pauta.massa.responsavel">
            <select className={inp} value={resp} onChange={(e) => setResp(e.target.value)} data-testid="pauta-massa-responsavel"><option value="">não mudar</option>{equipe.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></Campo>
          <Campo texto="Prazo" ajuda="pm.pauta.massa.prazo"><input type="date" className={inp} value={prazo} onChange={(e) => setPrazo(e.target.value)} data-testid="pauta-massa-prazo" /></Campo>
          <Campo texto="Situação" ajuda="pm.pauta.massa.situacao">
            <select className={inp} value={sit} onChange={(e) => setSit(e.target.value)} data-testid="pauta-massa-situacao"><option value="">não mudar</option>{situacoes.map((s) => <option key={s.valor} value={s.valor}>{rotuloSituacao(s.valor)}</option>)}</select></Campo>
          <Campo texto="Prioridade" ajuda="pm.pauta.massa.prioridade">
            <select className={inp} value={prio} onChange={(e) => setPrio(e.target.value)} data-testid="pauta-massa-prioridade"><option value="">não mudar</option>{PRIORIDADES.map((p) => <option key={p} value={p}>{p}</option>)}</select></Campo>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button className={btn} onClick={onCancelar}>Cancelar</button>
          <button className="rounded-md bg-[var(--ps-texto)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-superficie)] disabled:opacity-40" disabled={!Object.keys(campos).length} onClick={() => onAplicar(campos)} data-testid="pauta-massa-aplicar">Aplicar</button>
        </div>
      </div>
    </div>
  );
}
