"use client";
// P&M · Social mínimo — Calendário de publicações (CEO 03/10). Semana ou mês, no fuso de São Paulo, com cliente, redes,
// situação e o job de cada post. Celular primeiro: a semana vira lista por dia; o mês vira grade compacta com pontos e
// a lista do dia tocado. Tocar num post abre o planejamento dele com o post aberto. "?" em todo campo.
// RD-106 (CEO 28/11) — fatia 1: cabeçalho, barra de filtros, navegação e estados vazios em tokens --ps-* do padrão de
// tela no banco. Fatia 2: as SUPERFÍCIES e os tamanhos de fonte do cartão de post (chip) passam a tokens --ps-*.
// Fatia 3 (aqui): as SUPERFÍCIES da grade (células da semana/mês, marcador de "hoje", cabeçalho dos dias, dia
// selecionado no celular) e os tamanhos de fonte dessas linhas passam a tokens --ps-* (superfície/borda/destaque/texto
// e --ps-fs-*), sem hex/px solto. As CORES DE STATUS do post (azul/verde/dourado em BORDA/PONTO) seguem para a fatia de
// design de status — não são tocadas aqui (o gate check-padrao-tela só cobra as linhas alteradas). Code: desenvolvedor_4_g.

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Briefcase, ExternalLink } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { SocialNav } from "@/components/pm/social/SocialNav";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { EstadoVazio } from "@/components/comum/EstadosTela";
import {
  DIAS_SEMANA, STATUS_POST, dataBR, diaSP, diasDaSemana, gradeDoMes, hojeSP, inicioDoMes, intervaloISO, partesSP, rotuloMes,
  siglaRede, somarDias, somarMeses, statusPost, type StatusPost,
} from "@/lib/pm/social";

type PostCal = { id: string; planejamento_id: string; cliente_id: string; assunto: string; publicar_em: string; redes: string[]; servico_id: string | null; status: StatusPost; job_id: string | null; link_publicado?: string | null };
type Visao = "semana" | "mes";

const inp = "w-full rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto)] focus:border-[color:var(--ps-destaque)] focus:outline-none";
const rot = "mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]";
// nomes curtos do dia da semana (0=domingo), para a sugestão de melhor horário (req b287bdb1)
const DOW_CURTO = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
type JanelaHorario = { dia_semana: number; hora: number; posts: number };
// RD-106: cores de status do post pelos tokens do padrão de tela (--ps-*), sem hex solto.
// em_producao = em andamento → âmbar do semáforo (--ps-amarelo), token vigente (a marca PS não tem azul).
const BORDA: Record<StatusPost, string> = { nao_iniciada: "border-l-[color:color-mix(in_srgb,var(--ps-texto)_30%,transparent)]", em_producao: "border-l-[color:var(--ps-amarelo)]", em_aprovacao: "border-l-[color:var(--ps-destaque)]", concluida: "border-l-[color:var(--ps-verde)]", publicado: "border-l-[color:var(--ps-texto)]" };
const PONTO: Record<StatusPost, string> = { nao_iniciada: "bg-[color:color-mix(in_srgb,var(--ps-texto)_30%,transparent)]", em_producao: "bg-[color:var(--ps-amarelo)]", em_aprovacao: "bg-[color:var(--ps-destaque)]", concluida: "bg-[color:var(--ps-verde)]", publicado: "bg-[color:var(--ps-texto)]" };

export default function CalendarioPage() {
  const { selInfo, companyIds } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const hoje = hojeSP();

  const [visao, setVisao] = useState<Visao>("semana");
  const [ref, setRef] = useState(hoje);
  const [diaSel, setDiaSel] = useState(hoje);
  const [cliente, setCliente] = useState("");
  const [status, setStatus] = useState<"" | StatusPost>("");
  const [posts, setPosts] = useState<PostCal[]>([]);
  const [clientes, setClientes] = useState<{ id: string; nome: string }[]>([]);
  const [redes, setRedes] = useState<Record<string, string>>({});
  const [pecas, setPecas] = useState<Record<string, string>>({});
  const [jobs, setJobs] = useState<Record<string, { numero: string | null; data_prazo: string | null }>>({});
  const [loading, setLoading] = useState(true);
  // sugestão de melhor horário por rede (req b287bdb1), com base no histórico da agência (fn_pm_melhor_horario)
  const [melhorHorario, setMelhorHorario] = useState<Record<string, JanelaHorario[]>>({});
  const [mhTotal, setMhTotal] = useState(0);
  const [mhAberto, setMhAberto] = useState(false);

  // a visão escolhida (semana/mês) fica guardada neste navegador
  useEffect(() => { try { const v = window.localStorage.getItem("pm_cal_visao"); if (v === "mes" || v === "semana") setVisao(v); } catch { /* noop */ } }, []);
  useEffect(() => { try { window.localStorage.setItem("pm_cal_visao", visao); } catch { /* noop */ } }, [visao]);

  // melhor horário por rede: recarrega ao trocar de empresa ou de cliente (respeita o filtro de cliente da tela)
  useEffect(() => {
    if (!empresa) { setMelhorHorario({}); setMhTotal(0); return; }
    void supabase.rpc("fn_pm_melhor_horario", { p_company_id: empresa, p_rede: null, p_cliente_id: cliente || null, p_top: 3 }).then(({ data }) => {
      const d = data as { ok?: boolean; total_posts?: number; por_rede?: Record<string, JanelaHorario[]> } | null;
      setMelhorHorario(d?.por_rede ?? {});
      setMhTotal(d?.total_posts ?? 0);
    });
  }, [empresa, cliente]);

  const dias = useMemo(() => (visao === "semana" ? diasDaSemana(ref) : gradeDoMes(ref).flat()), [visao, ref]);
  const semanas = useMemo(() => gradeDoMes(ref), [ref]);

  useEffect(() => {
    if (!empresa) return;
    void supabase.rpc("fn_agency_config_listar", { p_company_id: empresa, p_lista: "rede_social" }).then(({ data }) =>
      setRedes(Object.fromEntries(((data ?? []) as { valor: string; rotulo: string }[]).map((r) => [r.valor, r.rotulo]))));
    void supabase.from("agency_servico").select("id, nome").eq("company_id", empresa).then(({ data }) =>
      setPecas(Object.fromEntries(((data ?? []) as { id: string; nome: string }[]).map((s) => [s.id, s.nome]))));
    void supabase.from("agency_planejamentos").select("cliente_id").eq("company_id", empresa).is("excluido_em", null).then(async ({ data }) => {
      const ids = [...new Set(((data ?? []) as { cliente_id: string }[]).map((p) => p.cliente_id))];
      if (!ids.length) { setClientes([]); return; }
      const { data: cl } = await supabase.from("erp_clientes").select("id, nome_fantasia, razao_social").in("id", ids);
      setClientes(((cl ?? []) as { id: string; nome_fantasia: string | null; razao_social: string | null }[])
        .map((c) => ({ id: c.id, nome: c.nome_fantasia || c.razao_social || "Cliente" })).sort((a, b) => a.nome.localeCompare(b.nome)));
    });
  }, [empresa]);

  const carregar = useCallback(async () => {
    if (!empresa || !dias.length) { setLoading(false); return; }
    setLoading(true);
    const { de, ate } = intervaloISO(dias[0], dias[dias.length - 1]);
    // select("*") (não lista link_publicado explicitamente): a coluna é aditiva da #7263 e pode ainda não
    // existir na main quando este front publica. Com "*" o PostgREST nunca devolve 400 por coluna ausente
    // (independe da ordem de merge, igual à #7274); link_publicado é lido de forma opcional abaixo.
    let q = supabase.from("agency_posts").select("*")
      .eq("company_id", empresa).is("excluido_em", null).gte("publicar_em", de).lt("publicar_em", ate).order("publicar_em");
    if (cliente) q = q.eq("cliente_id", cliente);
    if (status) q = q.eq("status", status);
    const { data } = await q;
    const lista = (data ?? []) as PostCal[];
    setPosts(lista);
    const jobIds = lista.map((p) => p.job_id).filter(Boolean) as string[];
    if (jobIds.length) {
      const { data: js } = await supabase.from("agency_jobs").select("id, numero, data_prazo").in("id", jobIds);
      setJobs(Object.fromEntries(((js ?? []) as { id: string; numero: string | null; data_prazo: string | null }[]).map((j) => [j.id, j])));
    } else setJobs({});
    setLoading(false);
  }, [empresa, dias, cliente, status]);
  useEffect(() => { void carregar(); }, [carregar]);

  const porDia = useMemo(() => {
    const m: Record<string, PostCal[]> = {};
    for (const p of posts) (m[diaSP(p.publicar_em)] ??= []).push(p);
    return m;
  }, [posts]);
  const nomeCli = (id: string) => clientes.find((c) => c.id === id)?.nome ?? "";

  const andar = (n: number) => { const r = visao === "semana" ? somarDias(ref, 7 * n) : somarMeses(ref, n); setRef(r); setDiaSel(visao === "semana" ? r : inicioDoMes(r)); };
  const titulo = visao === "semana"
    ? `${dataBR(dias[0]).slice(0, 5)} a ${dataBR(dias[6]).slice(0, 5)} · ${rotuloMes(dias[3])}`
    : rotuloMes(ref);

  const chip = (p: PostCal, compacto?: boolean) => {
    const st = statusPost(p.status);
    const job = p.job_id ? jobs[p.job_id] : null;
    return (
      <Link key={p.id} href={`/dashboard/pm/planejamento?p=${p.planejamento_id}&post=${p.id}`} data-testid="calendario-post" data-status={p.status}
        className={`block rounded-lg border border-l-[3px] border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] px-2 py-1.5 text-left shadow-[var(--ps-sombra)] transition hover:border-[color:color-mix(in_srgb,var(--ps-destaque)_40%,transparent)] hover:shadow ${BORDA[p.status]}`}>
        <div className="flex items-center justify-between gap-1 text-[length:var(--ps-fs-xs)] text-[color:color-mix(in_srgb,var(--ps-texto)_55%,transparent)]">
          <span className="font-semibold text-[color:color-mix(in_srgb,var(--ps-texto)_80%,transparent)]">{partesSP(p.publicar_em).hora}</span>
          <span className="truncate">{nomeCli(p.cliente_id)}</span>
        </div>
        <div className={`${compacto ? "line-clamp-1" : "line-clamp-2"} text-[length:var(--ps-fs-sm)] font-medium leading-snug text-[color:var(--ps-texto)]`}>{p.assunto}</div>
        {!compacto && (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {p.redes.map((r) => <span key={r} title={redes[r] ?? r} className="rounded bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)] px-1 text-[length:var(--ps-fs-xs)] font-semibold tracking-wide text-[color:color-mix(in_srgb,var(--ps-texto)_70%,transparent)]">{siglaRede(r)}</span>)}
            <span className={`rounded-full px-1.5 text-[length:var(--ps-fs-xs)] font-semibold ${st.cls}`}>{st.l}</span>
            {p.servico_id && <span className="truncate text-[length:var(--ps-fs-xs)] text-[color:color-mix(in_srgb,var(--ps-texto)_50%,transparent)]">{pecas[p.servico_id]}</span>}
            {p.link_publicado && <span title="Publicado ao vivo" aria-label="publicado ao vivo" className="inline-flex items-center text-[color:var(--ps-destaque)]" data-testid="calendario-post-publicado"><ExternalLink size={11} /></span>}
          </div>
        )}
        {!compacto && job && <div className="mt-1 inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-verde)]"><Briefcase size={10} /> job {job.numero} · prazo {dataBR(job.data_prazo).slice(0, 5)}</div>}
      </Link>
    );
  };

  if (!empresa) return (
    <PaginaPremium titulo="Calendário">
      <div className="p-8 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Selecione uma empresa no topo.</div>
    </PaginaPremium>
  );

  return (
    <PaginaPremium
      titulo="Calendário"
      subtitulo="Tudo o que vai ao ar, de todos os clientes — e o job de cada post."
    >
      <div className="pb-4" data-testid="calendario-page">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <SocialNav ativo="calendario" />
        </div>

        <div className="mb-3 grid grid-cols-2 gap-3 rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-3 md:grid-cols-4">
          <div>
            <span className={rot}>Visão<AjudaCampo chave="pm.calendario.visao" /></span>
            <div className="inline-flex w-full rounded-xl border border-[color:var(--ps-borda)] bg-[var(--ps-borda)] p-0.5" role="radiogroup">
              {(["semana", "mes"] as Visao[]).map((v) => (
                <button key={v} role="radio" aria-checked={visao === v} onClick={() => { setVisao(v); setDiaSel(ref); }} data-testid={`calendario-visao-${v}`}
                  className={`flex-1 rounded-lg px-3 py-1.5 text-[length:var(--ps-fs-sm)] font-medium ${visao === v ? "bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : "text-[color:var(--ps-texto-suave)]"}`}>{v === "semana" ? "Semana" : "Mês"}</button>
              ))}
            </div>
          </div>
          <label className="block"><span className={rot}>Ir para<AjudaCampo chave="pm.calendario.data" /></span>
            <input type="date" className={inp} value={ref} onChange={(e) => { if (e.target.value) { setRef(e.target.value); setDiaSel(e.target.value); } }} data-testid="calendario-data" /></label>
          <label className="block"><span className={rot}>Cliente<AjudaCampo chave="pm.calendario.cliente" /></span>
            <select className={inp} value={cliente} onChange={(e) => setCliente(e.target.value)} data-testid="calendario-cliente">
              <option value="">Todos</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select></label>
          <label className="block"><span className={rot}>Situação do post<AjudaCampo chave="pm.calendario.status" /></span>
            <select className={inp} value={status} onChange={(e) => setStatus(e.target.value as "" | StatusPost)} data-testid="calendario-status">
              <option value="">Todas</option>
              {STATUS_POST.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}
            </select></label>
        </div>

        <div className="mb-3 rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)]">
          <button type="button" onClick={() => setMhAberto((a) => !a)} className="flex w-full items-center justify-between px-3 py-2 text-left" data-testid="calendario-melhor-horario-toggle" aria-expanded={mhAberto}>
            <span className="inline-flex items-center text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">Melhores horários por rede<AjudaCampo chave="pm.calendario.melhor_horario" /></span>
            <span className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{mhAberto ? "ocultar" : "mostrar"}</span>
          </button>
          {mhAberto ? (
            <div className="border-t border-[color:var(--ps-borda)] px-3 py-3" data-testid="calendario-melhor-horario">
              {Object.keys(melhorHorario).length === 0 ? (
                <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Ainda não há histórico de publicações suficiente para sugerir horários. A sugestão aparece conforme você publica — ou quando você conectar as métricas da rede.</div>
              ) : (
                <>
                  <div className="mb-2 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Com base no seu histórico de {mhTotal} publicação(ões). O horário em destaque é o mais usado em cada rede.</div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(melhorHorario).map(([rede, janelas]) => (
                      <div key={rede} className="rounded-xl border border-[color:var(--ps-borda)] p-2">
                        <div className="mb-1 text-[length:var(--ps-fs-sm)] font-semibold text-[color:var(--ps-texto)]">{redes[rede] ?? rede}</div>
                        <div className="flex flex-wrap gap-1">
                          {janelas.map((j, i) => (
                            <span key={`${rede}-${i}`} className={`inline-flex items-center rounded-lg px-2 py-0.5 text-[length:var(--ps-fs-xs)] ${i === 0 ? "bg-[color-mix(in_srgb,var(--ps-destaque)_14%,var(--ps-superficie))] font-semibold text-[color:var(--ps-destaque)]" : "bg-[color-mix(in_srgb,var(--ps-texto)_6%,transparent)] text-[color:var(--ps-texto-suave)]"}`}>
                              {DOW_CURTO[j.dia_semana] ?? "?"} {String(j.hora).padStart(2, "0")}h
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : null}
        </div>

        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <button onClick={() => andar(-1)} className="rounded-full border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-2 hover:bg-[var(--ps-borda)]" aria-label="anterior" data-testid="calendario-anterior"><ChevronLeft size={16} /></button>
            <button onClick={() => andar(1)} className="rounded-full border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-2 hover:bg-[var(--ps-borda)]" aria-label="próximo" data-testid="calendario-proximo"><ChevronRight size={16} /></button>
            <button onClick={() => { setRef(hoje); setDiaSel(hoje); }} className="ml-1 rounded-full border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-1.5 text-[length:var(--ps-fs-xs)] font-medium">Hoje</button>
          </div>
          <div className="text-right text-[length:var(--ps-fs-sm)] font-medium capitalize" data-testid="calendario-titulo">{titulo}</div>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-3 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
          <span className="inline-flex items-center font-semibold uppercase tracking-wide text-[color:var(--ps-texto-suave)]">Legenda<AjudaCampo chave="pm.calendario.legenda" /></span>
          {STATUS_POST.map((s) => <span key={s.v} className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${PONTO[s.v]}`} /> {s.l}</span>)}
          <span className="ml-auto inline-flex items-center">{loading ? "carregando…" : `${posts.length} post(s)`}<AjudaCampo chave="pm.calendario.total_posts" /></span>
        </div>

        {visao === "semana" ? (
          <>
            {/* computador: 7 colunas */}
            <div className="hidden grid-cols-7 gap-2 md:grid" data-testid="calendario-semana">
              {dias.map((d, i) => (
                <div key={d} className={`min-h-[220px] rounded-2xl border p-2 ${d === hoje ? "border-[color:var(--ps-destaque)] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))]" : "border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)]"}`}>
                  <div className="mb-2 flex items-baseline justify-between px-0.5">
                    <span className="text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wide text-[color:color-mix(in_srgb,var(--ps-texto)_55%,transparent)]">{DIAS_SEMANA[i]}</span>
                    <span className={`text-[length:var(--ps-fs-base)] font-medium ${d === hoje ? "text-[color:var(--ps-destaque)]" : ""}`}>{d.slice(8, 10)}</span>
                  </div>
                  <div className="space-y-1.5">{(porDia[d] ?? []).map((p) => chip(p))}</div>
                </div>
              ))}
            </div>
            {/* celular: lista por dia */}
            <div className="space-y-2 md:hidden" data-testid="calendario-semana-lista">
              {dias.map((d, i) => (
                <div key={d} className={`rounded-2xl border p-3 ${d === hoje ? "border-[color:var(--ps-destaque)] bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))]" : "border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)]"}`}>
                  <div className="mb-1.5 flex items-baseline gap-2">
                    <span className={`text-[length:var(--ps-fs-lg)] font-medium ${d === hoje ? "text-[color:var(--ps-destaque)]" : ""}`}>{d.slice(8, 10)}</span>
                    <span className="text-[length:var(--ps-fs-sm)] font-semibold uppercase tracking-wide text-[color:color-mix(in_srgb,var(--ps-texto)_55%,transparent)]">{DIAS_SEMANA[i]}{d === hoje ? " · hoje" : ""}</span>
                  </div>
                  {(porDia[d] ?? []).length ? <div className="space-y-1.5">{porDia[d].map((p) => chip(p))}</div>
                    : <div className="text-[length:var(--ps-fs-sm)] text-[color:color-mix(in_srgb,var(--ps-texto)_40%,transparent)]">Nada programado.</div>}
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="hidden overflow-hidden rounded-2xl border border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] md:block" data-testid="calendario-mes">
              <div className="grid grid-cols-7 border-b border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[color-mix(in_srgb,var(--ps-texto)_4%,var(--ps-superficie))]">
                {DIAS_SEMANA.map((d) => <div key={d} className="px-2 py-1.5 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wide text-[color:color-mix(in_srgb,var(--ps-texto)_55%,transparent)]">{d}</div>)}
              </div>
              {semanas.map((s) => (
                <div key={s[0]} className="grid grid-cols-7 border-b border-[color:color-mix(in_srgb,var(--ps-texto)_8%,transparent)] last:border-b-0">
                  {s.map((d) => {
                    const lista = porDia[d] ?? [];
                    const fora = d.slice(0, 7) !== ref.slice(0, 7);
                    return (
                      <div key={d} className={`min-h-[118px] border-r border-[color:color-mix(in_srgb,var(--ps-texto)_8%,transparent)] p-1.5 last:border-r-0 ${fora ? "bg-[color-mix(in_srgb,var(--ps-texto)_3%,var(--ps-superficie))] text-[color:color-mix(in_srgb,var(--ps-texto)_35%,transparent)]" : ""} ${d === hoje ? "bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))]" : ""}`}>
                        <div className={`mb-1 text-right text-[length:var(--ps-fs-sm)] font-medium ${d === hoje ? "text-[color:var(--ps-destaque)]" : ""}`}>{d.slice(8, 10)}</div>
                        <div className="space-y-1">
                          {lista.slice(0, 3).map((p) => chip(p, true))}
                          {lista.length > 3 && <button onClick={() => { setVisao("semana"); setRef(d); }} className="w-full text-left text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-destaque)]">+{lista.length - 3} na semana</button>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {/* celular: grade compacta com pontos + lista do dia tocado */}
            <div className="md:hidden" data-testid="calendario-mes-celular">
              <div className="rounded-2xl border border-[color:color-mix(in_srgb,var(--ps-texto)_10%,transparent)] bg-[var(--ps-superficie)] p-2">
                <div className="grid grid-cols-7 text-center text-[length:var(--ps-fs-xs)] font-semibold uppercase text-[color:color-mix(in_srgb,var(--ps-texto)_50%,transparent)]">{DIAS_SEMANA.map((d) => <div key={d} className="py-1">{d.slice(0, 1)}</div>)}</div>
                {semanas.map((s) => (
                  <div key={s[0]} className="grid grid-cols-7">
                    {s.map((d) => {
                      const lista = porDia[d] ?? [];
                      const fora = d.slice(0, 7) !== ref.slice(0, 7);
                      return (
                        <button key={d} onClick={() => setDiaSel(d)} className={`m-0.5 flex h-11 flex-col items-center justify-center rounded-xl text-[length:var(--ps-fs-sm)] ${diaSel === d ? "bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : d === hoje ? "bg-[color-mix(in_srgb,var(--ps-destaque)_12%,var(--ps-superficie))] text-[color:var(--ps-destaque)]" : fora ? "text-[color:color-mix(in_srgb,var(--ps-texto)_30%,transparent)]" : ""}`} data-testid="calendario-dia">
                          {Number(d.slice(8, 10))}
                          <span className="mt-0.5 flex h-1.5 gap-0.5">{lista.slice(0, 3).map((p) => <span key={p.id} className={`h-1.5 w-1.5 rounded-full ${PONTO[p.status]}`} />)}</span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="mt-3 space-y-1.5">
                <div className="text-[length:var(--ps-fs-sm)] font-semibold text-[color:color-mix(in_srgb,var(--ps-texto)_70%,transparent)]">{DIAS_SEMANA[new Date(`${diaSel}T12:00:00Z`).getUTCDay()]} {dataBR(diaSel)}</div>
                {(porDia[diaSel] ?? []).length ? porDia[diaSel].map((p) => chip(p)) : <div className="rounded-xl border border-dashed border-[color:color-mix(in_srgb,var(--ps-texto)_15%,transparent)] bg-[var(--ps-superficie)] p-4 text-center text-[length:var(--ps-fs-sm)] text-[color:color-mix(in_srgb,var(--ps-texto)_50%,transparent)]">Nada programado neste dia.</div>}
              </div>
            </div>
          </>
        )}

        {!loading && !posts.length && (
          // req 4968ba7f (auditoria 09/12) — estado vazio do kit (RD-106/RD-95 d): diz o que fazer E traz o botão.
          <div className="mt-4" data-testid="calendario-vazio">
            <EstadoVazio
              icone={<Briefcase size={28} strokeWidth={1.5} aria-hidden />}
              titulo="Nenhum post neste período"
              descricao="O calendário mostra os posts planejados do mês. Monte o planejamento com peça e data de publicação para eles aparecerem aqui."
              acao={
                <Link
                  href="/dashboard/pm/planejamento"
                  className="inline-flex items-center gap-1.5 rounded-[var(--ps-raio-botao)] bg-[var(--ps-destaque)] px-4 py-2.5 text-[length:var(--ps-fs-sm)] font-bold text-[color:var(--ps-contraste,var(--ps-fundo))] no-underline"
                  data-testid="calendario-vazio-planejar"
                >
                  <ExternalLink size={14} strokeWidth={1.75} aria-hidden /> Abrir o planejamento
                </Link>
              }
            />
          </div>
        )}
      </div>
    </PaginaPremium>
  );
}
