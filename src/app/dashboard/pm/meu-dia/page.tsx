"use client";
// P&M · Meu Dia (PM-D, CEO 02/10): a tela de abertura de cada pessoa da agência.
// Cronômetro (sobrevive ao recarregar), o que é meu para hoje (atrasados, hoje, próximos dias), aprovações dos meus
// jobs que vencem, menções com @ para mim, minhas últimas ações e minhas anotações (privadas — nem o gestor vê).
// Lê a mesma regra da Pauta (fn_pauta_listar com o atalho "meus"); nada de tabela nova. Todo campo tem o "?".
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (classes Tailwind arbitrárias de cor/tamanho -> var(--ps-*)).

import { AvisoCronometroEsquecido } from "@/components/pm/AvisoCronometroEsquecido";
import { BarraHorasHoje } from "@/components/pm/BarraHorasHoje";
import { ResumoFimDia } from "@/components/pm/ResumoFimDia";
import { SeuDiaInferido } from "@/components/pm/SeuDiaInferido";
import { FechamentoDia } from "@/components/pm/FechamentoDia";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AtSign, History, StickyNote, Pin, PinOff, Archive, CalendarClock, ListChecks, AlertTriangle, Pencil, Check, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { comPrazo } from "@/lib/comPrazo";
import { Cronometro, type JobCurto } from "@/components/pm/Cronometro";
import { BotaoPlay } from "@/components/pm/BotaoPlay";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { prazoAprovacao, textoAtraso, type ItemPauta } from "@/lib/pm/pauta";
import { juntarAcoes, partesComMencao, type Acao, type Pessoa } from "@/lib/pm/meuDia";
import { EVENTO_CRONOMETRO } from "@/lib/pm/cronometroGlobal";

type Nota = { id: string; texto: string; fixada: boolean; job_id: string | null; atualizado_em: string };
type Mencao = { id: string; job_id: string; texto: string; criado_em: string; autor_id: string | null };
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const cartao = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4 shadow-[var(--ps-sombra)]";
const titulo = "mb-2 flex items-center gap-1.5 text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]";

function saudacao(d = new Date()) { const h = d.getHours(); return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite"; }

export default function MeuDiaPage() {
  const { selInfo, companyIds } = useCompanyIds();
  const empresa = selInfo.tipo === "empresa" && companyIds.length === 1 ? companyIds[0] : (companyIds[0] ?? null);
  const [userId, setUserId] = useState<string | null>(null);
  const [meuNome, setMeuNome] = useState("");
  const [equipe, setEquipe] = useState<Pessoa[]>([]);
  const [meus, setMeus] = useState<ItemPauta[]>([]);
  const [aprov, setAprov] = useState<{ job_id: string; prazo_em: string }[]>([]);
  const [mencoes, setMencoes] = useState<Mencao[]>([]);
  const [acoes, setAcoes] = useState<Acao[]>([]);
  const [notas, setNotas] = useState<Nota[]>([]);
  const [novaNota, setNovaNota] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [editTexto, setEditTexto] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    if (!empresa) return;
    setCarregando(true);
    setErro(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      if (!uid) { setCarregando(false); return; }
      const desde = new Date(Date.now() - 7 * 86_400_000).toISOString();
      // Carregamento resiliente (comPrazo): prazo por tentativa + re-tentativa automática antes de desistir — uma
      // queda momentânea de rede/consulta lenta não derruba mais a tela para o banner de erro (RD-95, auditoria aud8 19/11).
      const [eq, ls, me, co, ts, lo, an] = await comPrazo(() => Promise.all([
        // mesma lista de pessoas da Pauta (Bloco 1): usuários ativos da empresa — agency_equipe não é legível pelo usuário
        supabase.rpc("fn_usuarios_da_empresa", { p_company_id: empresa }),
        supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: { atalho: "meus" }, p_situacao: null, p_agrupar: "prazo", p_pagina: 1, p_por_pagina: 200 }),
        supabase.from("agency_job_comentarios").select("id, job_id, texto, criado_em, autor_id").eq("company_id", empresa).contains("mencoes", [uid]).is("excluido_em", null).gte("criado_em", desde).order("criado_em", { ascending: false }).limit(10),
        supabase.from("agency_job_comentarios").select("criado_em, texto, job_id").eq("company_id", empresa).eq("autor_id", uid).is("excluido_em", null).order("criado_em", { ascending: false }).limit(15),
        supabase.from("agency_timesheet").select("inicio_em, created_at, horas, job_id, fim_em").eq("company_id", empresa).eq("user_id", uid).order("created_at", { ascending: false }).limit(15),
        supabase.from("agency_pauta_lote").select("criado_em, acao, job_ids, desfeito_em").eq("company_id", empresa).eq("user_id", uid).order("criado_em", { ascending: false }).limit(10),
        supabase.from("agency_anotacoes").select("id, texto, fixada, job_id, atualizado_em").eq("company_id", empresa).is("excluido_em", null).order("fixada", { ascending: false }).order("atualizado_em", { ascending: false }).limit(30),
      ]), { ms: 8000, tentativas: 2, label: "pm_meu_dia" });
      if (ls.error) { setErro(erroAmigavel(ls.error, "Não foi possível carregar o seu dia. Tente de novo.")); setCarregando(false); return; }
      const pessoas = ((eq.data ?? []) as { id: string; full_name: string | null; email: string | null; is_active: boolean }[])
        .filter((u) => u.is_active).map((u) => ({ id: u.id, nome: u.full_name || u.email || "usuário" }))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setEquipe(pessoas);
      setMeuNome(pessoas.find((p) => p.id === uid)?.nome?.split(" ")[0] ?? "");
      const itens = ((ls.data as { itens: ItemPauta[] } | null)?.itens ?? []).filter((i) => !["concluida", "publicado"].includes(i.status));
      setMeus(itens);
      const emAprov = itens.filter((i) => i.status === "em_aprovacao").map((i) => i.id);
      if (emAprov.length) {
        const { data: ap } = await supabase.from("agency_aprovacoes").select("job_id, prazo_em").in("job_id", emAprov).is("decisao", null).order("prazo_em");
        setAprov((ap ?? []) as { job_id: string; prazo_em: string }[]);
      } else setAprov([]);
      setMencoes((me.data ?? []) as Mencao[]);
      setAcoes(juntarAcoes((co.data ?? []) as { criado_em: string; texto: string; job_id: string }[],
        (ts.data ?? []) as { inicio_em: string | null; created_at: string; horas: number; job_id: string | null; fim_em: string | null }[],
        (lo.data ?? []) as { criado_em: string; acao: string; job_ids: string[] | null; desfeito_em: string | null }[]));
      setNotas((an.data ?? []) as Nota[]);
      setCarregando(false);
    } catch (e) {
      setErro(erroAmigavel(e, "Não foi possível carregar o seu dia. Tente de novo."));
      setCarregando(false);
    }
  }, [empresa]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega o Meu Dia quando a empresa muda
  useEffect(() => { void carregar(); }, [carregar]);

  // Relógio automático da P&M (A2 · #6595): ao ABRIR o Seu dia, transforma as ações que a pessoa já fez dentro do
  // sistema (comentários, troca de etapa) em blocos de esforço SUGERIDOS — origem 'sistema', confiança 'baixa' —
  // sem duplicar o que já foi apontado no mesmo relógio. Sob demanda na abertura, sem cron. A RPC usa auth.uid() do
  // servidor (não passamos p_user_id) e é idempotente, então reabrir a tela não cria horas em dobro. A pessoa confere
  // e confirma no fechamento do dia (fatia 03/07). Falha aqui nunca derruba a tela (só não sugere desta vez).
  useEffect(() => {
    if (!empresa) return;
    let vivo = true;
    void supabase.rpc("fn_pm_dia_sugerir_esforco", { p_company_id: empresa }).then(({ data }) => {
      const criadas = (data as { sugestoes_criadas?: number } | null)?.sugestoes_criadas ?? 0;
      // só mexe na barra de horas se realmente nasceram blocos novos (evita recarga à toa)
      if (vivo && criadas > 0) window.dispatchEvent(new Event(EVENTO_CRONOMETRO));
    });
    return () => { vivo = false; };
  }, [empresa]);

  const porId = useMemo(() => new Map(meus.map((m) => [m.id, m])), [meus]);
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const atrasados = meus.filter((m) => m.atrasado);
  const deHoje = meus.filter((m) => !m.atrasado && m.data_prazo?.slice(0, 10) === hoje);
  const proximos = meus.filter((m) => !m.atrasado && (m.data_prazo?.slice(0, 10) ?? "9999") > hoje).slice(0, 8);
  const jobsCrono: JobCurto[] = meus.map((m) => ({ id: m.id, codigo: m.codigo, titulo: m.titulo }));
  const codigoDe = (id: string | null | undefined) => (id ? porId.get(id)?.codigo ?? "" : "");

  async function salvarNota() {
    if (!empresa || !userId || !novaNota.trim()) return;
    const { error } = await supabase.from("agency_anotacoes").insert({ company_id: empresa, user_id: userId, texto: novaNota.trim() });
    if (error) { setErro(erroAmigavel(error, "Não foi possível salvar a anotação. Tente de novo.")); return; }
    setNovaNota(""); void carregar();
  }
  async function fixarNota(n: Nota) {
    // fixar/desafixar não é exclusão: update direto (RLS autor-only já garante a posse)
    const { error } = await supabase.from("agency_anotacoes").update({ fixada: !n.fixada, atualizado_em: new Date().toISOString() }).eq("id", n.id);
    if (error) { setErro(erroAmigavel(error, "Não foi possível fixar a anotação. Tente de novo.")); return; }
    void carregar();
  }
  async function salvarEdicao(n: Nota) {
    const t = editTexto.trim();
    if (!t) return;
    // editar o texto: update direto (RLS autor-only). CRUD completo (RD-98 p2).
    const { error } = await supabase.from("agency_anotacoes").update({ texto: t, atualizado_em: new Date().toISOString() }).eq("id", n.id);
    if (error) { setErro(erroAmigavel(error, "Não foi possível salvar a edição. Tente de novo.")); return; }
    setEditId(null); setEditTexto(""); void carregar();
  }
  async function arquivarNota(n: Nota) {
    // RD-98 p4: exclusão rastreável — RPC grava excluido_por = auth.uid() + audit_log_global
    const { error } = await supabase.rpc("fn_agency_anotacao_arquivar", { p_id: n.id });
    if (error) { setErro(erroAmigavel(error, "Não foi possível arquivar a anotação. Tente de novo.")); return; }
    void carregar();
  }

  if (!empresa) return <div className="p-6 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Escolha uma empresa no seletor para ver o seu dia.</div>;

  const Linha = ({ it }: { it: ItemPauta }) => (
    <li className="flex items-center gap-2 py-1.5 text-[length:var(--ps-fs-sm)]" data-testid={`dia-job-${it.numero}`}>
      <Link href={`/dashboard/pm/pauta?job=${it.id}`} className="shrink-0 rounded-md bg-[var(--ps-borda)] px-1.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold hover:opacity-80">{it.codigo}</Link>
      <span className="min-w-0 flex-1 truncate">{it.titulo}<span className="block truncate text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{it.cliente ?? ""}{it.atrasado ? ` · atrasado ${textoAtraso(it.dias_atraso)}` : ""}</span></span>
      {userId && <BotaoPlay empresa={empresa} userId={userId} jobId={it.id} rotulo={it.codigo} />}
    </li>
  );

  const acaoPauta = (
    <Link href="/dashboard/pm/pauta" className="inline-flex items-center gap-1.5 rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)]"><ListChecks size={14} /> Abrir a Pauta</Link>
  );

  return (
    <PaginaPremium titulo={`${saudacao()}${meuNome ? `, ${meuNome}` : ""}.`} ajudaChave="pm.dia.resumo_topo" acaoPrincipal={acaoPauta}>
      <div data-testid="meu-dia-page">
      <p className="mb-4 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">{new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })} · {atrasados.length} atrasado(s) · {deHoje.length} para hoje · {mencoes.length} menção(ões)</p>
      {erro && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]" data-testid="meu-dia-erro">
          <span>{erro}</span>
          <button onClick={() => void carregar()} className="shrink-0 rounded-md border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] px-2.5 py-1 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-vermelho)] hover:opacity-90" data-testid="meu-dia-tentar-de-novo">Tentar de novo</button>
        </div>
      )}
      {carregando && !erro && (
        <div className="mb-3 grid gap-3 lg:grid-cols-3" aria-hidden data-testid="meu-dia-skeleton">
          <div className="space-y-3 lg:col-span-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cartao}>
                <div className="mb-2 h-3 w-32 animate-pulse rounded bg-[var(--ps-borda)]" />
                <div className="space-y-2">{[0, 1, 2].map((j) => <div key={j} className="h-3 w-full animate-pulse rounded bg-[var(--ps-borda)]" />)}</div>
              </div>
            ))}
          </div>
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className={cartao}>
                <div className="mb-2 h-3 w-24 animate-pulse rounded bg-[var(--ps-borda)]" />
                <div className="space-y-2">{[0, 1].map((j) => <div key={j} className="h-3 w-full animate-pulse rounded bg-[var(--ps-borda)]" />)}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={`grid gap-3 lg:grid-cols-3 ${carregando && !erro ? "hidden" : ""}`}>
        <div className="space-y-3 lg:col-span-2">
          {userId && <AvisoCronometroEsquecido empresa={empresa} userId={userId} />}
          {userId && <BarraHorasHoje empresa={empresa} userId={userId} />}
          {userId && <SeuDiaInferido empresa={empresa} userId={userId} />}
          {userId && <FechamentoDia empresa={empresa} userId={userId} onMudou={() => void carregar()} />}
          {userId && <ResumoFimDia empresa={empresa} userId={userId} />}
          {userId && <Cronometro empresa={empresa} userId={userId} jobs={jobsCrono} onMudou={() => void carregar()} />}

          <section className={cartao} data-testid="dia-para-hoje">
            <div className={titulo}><CalendarClock size={14} /> O que é meu<AjudaCampo chave="pm.dia.o_que_e_meu" /></div>
            {!!atrasados.length && <>
              <div className="mt-1 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-vermelho)]">Atrasados · {atrasados.length}</div>
              <ul className="divide-y divide-[color:var(--ps-borda)]" data-testid="dia-atrasados">{atrasados.map((it) => <Linha key={it.id} it={it} />)}</ul>
            </>}
            <div className="mt-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-destaque)]">Hoje · {deHoje.length}</div>
            <ul className="divide-y divide-[color:var(--ps-borda)]" data-testid="dia-hoje">{deHoje.map((it) => <Linha key={it.id} it={it} />)}</ul>
            {!deHoje.length && <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nada vencendo hoje.</div>}
            <div className="mt-2 text-[length:var(--ps-fs-xs)] font-semibold text-[color:var(--ps-texto-suave)]">Próximos dias</div>
            <ul className="divide-y divide-[color:var(--ps-borda)]">{proximos.map((it) => <Linha key={it.id} it={it} />)}</ul>
          </section>

          <section className={cartao} data-testid="dia-aprovacoes">
            <div className={titulo}><AlertTriangle size={14} /> Aprovações dos meus jobs<AjudaCampo chave="pm.dia.aprovacoes" /></div>
            {!aprov.length && <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nenhuma aprovação aberta.</div>}
            <ul className="space-y-1">
              {aprov.map((a) => { const p = prazoAprovacao(a.prazo_em); const j = porId.get(a.job_id); return (
                <li key={a.job_id} className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[length:var(--ps-fs-sm)] ${p.nivel === "vencida" ? "bg-[var(--ps-superficie)] text-[color:var(--ps-vermelho)] border border-[color:var(--ps-vermelho)]" : p.nivel === "hoje" ? "bg-[var(--ps-superficie)] border border-[color:var(--ps-destaque)]" : "bg-[var(--ps-superficie)]"}`} data-nivel={p.nivel}>
                  <span className="min-w-0 truncate"><b>{j?.codigo}</b> · {j?.titulo}</span><span className="shrink-0">{p.texto}</span>
                </li>); })}
            </ul>
          </section>

          <section className={cartao} data-testid="dia-acoes">
            <div className={titulo}><History size={14} /> Minhas últimas ações<AjudaCampo chave="pm.dia.acoes" /></div>
            {!acoes.length && <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Nada ainda hoje.</div>}
            <ol className="space-y-1.5">
              {acoes.map((a, i) => (
                <li key={i} className="flex gap-2 text-[length:var(--ps-fs-sm)]" data-testid="dia-acao">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.tipo === "horas" ? "bg-[var(--ps-verde)]" : a.tipo === "acao" ? "bg-[var(--ps-destaque)]" : a.tipo === "massa" ? "bg-[var(--ps-vermelho)]" : "bg-[var(--ps-texto-suave)]"}`} />
                  <span className="min-w-0">{codigoDe(a.job_id) && <b className="mr-1">{codigoDe(a.job_id)}</b>}{a.texto}<span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{quando(a.quando)}</span></span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className="space-y-3">
          <section className={cartao} data-testid="dia-mencoes">
            <div className={titulo}><AtSign size={14} /> Menções para mim<AjudaCampo chave="pm.dia.mencoes" /></div>
            {!mencoes.length && <div className="text-[length:var(--ps-fs-sm)] text-[color:var(--ps-texto-suave)]">Ninguém te chamou nos últimos 7 dias.</div>}
            <ul className="space-y-2">
              {mencoes.map((m) => (
                <li key={m.id} className="rounded-lg bg-[var(--ps-superficie)] border border-[color:var(--ps-borda)] px-2.5 py-1.5 text-[length:var(--ps-fs-sm)]" data-testid="dia-mencao">
                  <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]"><b>{equipe.find((p) => p.id === m.autor_id)?.nome ?? "Equipe"}</b> · {quando(m.criado_em)}{codigoDe(m.job_id) ? ` · ${codigoDe(m.job_id)}` : ""}</div>
                  <div>{partesComMencao(m.texto, equipe).map((p, i) => p.mencao ? <span key={i} className="font-semibold text-[color:var(--ps-destaque)]">{p.texto}</span> : <span key={i}>{p.texto}</span>)}</div>
                </li>
              ))}
            </ul>
          </section>

          <section className={cartao} data-testid="dia-anotacoes">
            <div className={titulo}><StickyNote size={14} /> Minhas anotações<AjudaCampo chave="pm.dia.anotacoes" /></div>
            <label className="block">
              <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">Nova anotação (só você vê)<AjudaCampo chave="pm.dia.anotacao.texto" /></span>
              <textarea className="min-h-[64px] w-full rounded-lg border border-[color:var(--ps-borda)] px-2.5 py-2 text-[length:var(--ps-fs-sm)] focus:border-[color:var(--ps-destaque)] focus:outline-none" value={novaNota} onChange={(e) => setNovaNota(e.target.value)} placeholder="Ex.: ligar para a Clínica Sorriso às 15h sobre o banner" data-testid="dia-nota-texto" />
            </label>
            <div className="mt-1 flex items-center gap-1">
              <button className="rounded-lg bg-[var(--ps-estrutura)] px-3 py-1.5 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-contraste,var(--ps-fundo))] disabled:opacity-40" disabled={!novaNota.trim()} onClick={() => void salvarNota()} data-testid="dia-nota-salvar">Guardar</button>
              <AjudaCampo chave="pm.dia.anotacao.salvar" />
            </div>
            <ul className="mt-2 space-y-1.5">
              {notas.map((n) => (
                <li key={n.id} className={`flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-[length:var(--ps-fs-sm)] ${n.fixada ? "bg-[var(--ps-superficie)] border border-[color:var(--ps-destaque)]" : "bg-[var(--ps-superficie)]"}`} data-testid="dia-nota">
                  {editId === n.id ? (
                    <>
                      <label className="block min-w-0 flex-1">
                        <span className="mb-1 flex items-center text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-texto-suave)]">Editar anotação<AjudaCampo chave="pm.dia.anotacao.editar" /></span>
                        <textarea className="min-h-[52px] w-full rounded-lg border border-[color:var(--ps-destaque)] px-2 py-1.5 text-[length:var(--ps-fs-sm)] focus:outline-none" value={editTexto} onChange={(e) => setEditTexto(e.target.value)} autoFocus data-testid="dia-nota-editar-texto" />
                      </label>
                      <AjudaCampo chave="pm.dia.anotacao.editar.salvar" />
                      <button onClick={() => void salvarEdicao(n)} disabled={!editTexto.trim()} aria-label="salvar edição" title="salvar" className="disabled:opacity-40" data-testid="dia-nota-editar-salvar"><Check size={14} /></button>
                      <AjudaCampo chave="pm.dia.anotacao.editar.cancelar" />
                      <button onClick={() => { setEditId(null); setEditTexto(""); }} aria-label="cancelar edição" title="cancelar"><X size={14} /></button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 whitespace-pre-wrap">{n.texto}<span className="block text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{quando(n.atualizado_em)}</span></span>
                      <span className="flex shrink-0 items-center gap-2">
                        <AjudaCampo chave="pm.dia.anotacao.editar" />
                        <button onClick={() => { setEditId(n.id); setEditTexto(n.texto); }} aria-label="editar" title="editar o texto" data-testid="dia-nota-editar"><Pencil size={14} /></button>
                        <AjudaCampo chave="pm.dia.anotacao.fixar" />
                        <button onClick={() => void fixarNota(n)} aria-label={n.fixada ? "desafixar" : "fixar"} title={n.fixada ? "desafixar" : "fixar no topo"}>{n.fixada ? <PinOff size={14} /> : <Pin size={14} />}</button>
                        <AjudaCampo chave="pm.dia.anotacao.arquivar" />
                        <button onClick={() => void arquivarNota(n)} aria-label="arquivar" title="arquivar" data-testid="dia-nota-arquivar"><Archive size={14} /></button>
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
      </div>
    </PaginaPremium>
  );
}
