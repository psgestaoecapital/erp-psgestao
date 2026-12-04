"use client";
// P&M · Meus Trabalhos (blueprint V8): o que é meu, em 3 agrupamentos (Por prazo / Por início / Por situação),
// 6 indicadores, situação na própria linha e agenda semanal. Lê a regra da Pauta (atalho "meus") e minhas tarefas; só leitura.
// Play em cada job (onda 2 da P&M da Pdois, Parte S, atrito 18): apontar hora em 1 toque também na fila pessoal.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (classes Tailwind arbitrárias de cor/tamanho -> var(--ps-*)).

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Briefcase, Play } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { comPrazo } from "@/lib/comPrazo";
import EmpresaNaoResolvida from "@/components/pm/EmpresaNaoResolvida";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { BotaoPlay } from "@/components/pm/BotaoPlay";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import type { ItemPauta } from "@/lib/pm/pauta";
import { agendaSemana, agrupar, indicadores, rotuloSituacao, type Agrupamento, type TrabalhoJob, type TrabalhoTarefa } from "@/lib/pm/meusTrabalhos";

const cartao = "rounded-2xl border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] p-4";
const ABAS: { id: Agrupamento; rotulo: string }[] = [{ id: "prazo", rotulo: "Por prazo" }, { id: "inicio", rotulo: "Por início" }, { id: "situacao", rotulo: "Por situação" }];

export default function MeusTrabalhosPage() {
  const { companyIds, loading: carregandoEmpresa, companies } = useCompanyIds();
  const empresa = companyIds[0] ?? null;
  const [modo, setModo] = useState<Agrupamento>("prazo");
  const [jobs, setJobs] = useState<TrabalhoJob[]>([]);
  const [tarefas, setTarefas] = useState<TrabalhoTarefa[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  // RD-51 (Pdois/Marciana 07/10): sem job seu, diga quantos a empresa tem — "nada para você" sem contexto parece tela quebrada
  const [totalEmpresa, setTotalEmpresa] = useState<number | null>(null);
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

  const carregar = useCallback(async () => {
    if (!empresa) return;
    setCarregando(true);
    setErro(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id ?? null;
      setUserId(uid);
      // Carregamento resiliente (comPrazo): prazo por tentativa + re-tentativa automática antes de desistir — uma queda
      // momentânea de rede/consulta lenta não derruba mais a tela para o banner de erro (auditoria aud8 19/11).
      const [ls, ct] = await comPrazo(() => Promise.all([
        supabase.rpc("fn_pauta_listar", { p_company_id: empresa, p_filtros: { atalho: "meus" }, p_situacao: null, p_agrupar: "prazo", p_pagina: 1, p_por_pagina: 200 }),
        supabase.rpc("fn_pauta_contadores", { p_company_id: empresa, p_filtros: {} }),
      ]), { ms: 8000, tentativas: 2, label: "pm_meus_trabalhos" });
      setTotalEmpresa(ct.error ? null : Number((ct.data as { total?: number } | null)?.total ?? 0));
      // RD-98 critério e: nunca o erro cru do banco ao usuário — mensagem em linguagem dele.
      if (ls.error) { setErro(erroAmigavel(ls.error, "Não foi possível carregar seus trabalhos. Tente de novo.")); setCarregando(false); return; }
      const itens = ((ls.data as { itens: ItemPauta[] } | null)?.itens ?? []);
      const ids = itens.map((i) => i.id);
      const [ini, ta] = await comPrazo(() => Promise.all([
        ids.length ? supabase.from("agency_jobs").select("id, data_inicio").in("id", ids) : Promise.resolve({ data: [] as { id: string; data_inicio: string | null }[] }),
        // #5440: antes carregava 500 linhas SEM ordem e de QUALQUER status, filtrando o "ativo" só no cliente — com
        // muitas tarefas o corte de 500 engolia parte das ativas e os indicadores "destoavam" (ex.: 250 em vez do total
        // real). Agora traz só as ATIVAS (as fechadas não entram em nenhum indicador nem na agenda), ordenadas por prazo,
        // com teto folgado. O filtro continua batendo com o ativo() da lib no cliente.
        uid ? supabase.from("agency_tarefas").select("id, job_id, titulo, status, data_prazo, data_inicio").eq("company_id", empresa).eq("responsavel_id", uid).not("status", "in", '("concluida","concluido","publicado","cancelado","cancelada")').order("data_prazo", { ascending: true, nullsFirst: false }).limit(5000) : Promise.resolve({ data: [] }),
      ]), { ms: 8000, tentativas: 2, label: "pm_meus_trabalhos_detalhe" });
      const inicio = new Map(((ini.data ?? []) as { id: string; data_inicio: string | null }[]).map((r) => [r.id, r.data_inicio]));
      setJobs(itens.map((i) => ({ id: i.id, codigo: i.codigo, titulo: i.titulo, cliente: i.cliente, status: i.status, data_prazo: i.data_prazo, data_inicio: inicio.get(i.id) ?? null, atrasado: i.atrasado })));
      setTarefas((ta.data ?? []) as TrabalhoTarefa[]);
      setCarregando(false);
    } catch (e) {
      setErro(erroAmigavel(e, "Não foi possível carregar seus trabalhos. Tente de novo."));
      setCarregando(false);
    }
  }, [empresa]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega quando a empresa muda
  useEffect(() => { void carregar(); }, [carregar]);

  const ind = useMemo(() => indicadores(jobs, tarefas, hoje), [jobs, tarefas, hoje]);
  const grupos = useMemo(() => agrupar(jobs, modo, hoje), [jobs, modo, hoje]);
  const agenda = useMemo(() => agendaSemana(jobs, tarefas, hoje), [jobs, tarefas, hoje]);
  const cods = useMemo(() => new Map(jobs.map((j) => [j.id, j.codigo])), [jobs]);

  if (!empresa) return <EmpresaNaoResolvida carregando={carregandoEmpresa} temEmpresa={companies.length > 0} tela="Meus trabalhos" />;
  // [rótulo, valor, id do testid, chave de ajuda RD-95]
  const cards: [string, number, string, string][] = [
    ["Jobs ativos", ind.jobsAtivos, "jobs-ativos", "pm.meus_trabalhos.ind_jobs_ativos"], ["Jobs atrasados", ind.jobsAtrasados, "jobs-atrasados", "pm.meus_trabalhos.ind_jobs_atrasados"],
    ["Tarefas ativas", ind.tarefasAtivas, "tarefas-ativas", "pm.meus_trabalhos.ind_tarefas_ativas"], ["Tarefas atrasadas", ind.tarefasAtrasadas, "tarefas-atrasadas", "pm.meus_trabalhos.ind_tarefas_atrasadas"],
    ["Início hoje", ind.inicioHoje, "inicio-hoje", "pm.meus_trabalhos.ind_inicio_hoje"], ["Prazo hoje", ind.prazoHoje, "prazo-hoje", "pm.meus_trabalhos.ind_prazo_hoje"],
  ];

  const acaoMeuDia = (
    <span className="inline-flex items-center"><Link href="/dashboard/pm/meu-dia" className="rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)]">Meu dia</Link><AjudaCampo chave="pm.meus_trabalhos.meu_dia" /></span>
  );

  return (
    <PaginaPremium titulo="Meus trabalhos" subtitulo="O que é meu, em ordem" ajudaChave="pm.meus_trabalhos.tela" acaoPrincipal={acaoMeuDia}>
      <div data-testid="meus-trabalhos-page">
      {erro && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] px-3 py-2 text-[length:var(--ps-fs-sm)] text-[color:var(--ps-vermelho)]" data-testid="mt-erro">
          <span>{erro}</span>
          <button onClick={() => void carregar()} className="shrink-0 rounded-md border border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] px-2.5 py-1 text-[length:var(--ps-fs-xs)] font-medium text-[color:var(--ps-vermelho)] hover:opacity-90" data-testid="mt-tentar-de-novo">Tentar de novo</button>
        </div>
      )}
      {carregando && !erro && (
        <div aria-hidden data-testid="mt-skeleton">
          <div className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-6">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className={cartao}>
                <div className="mb-2 h-3 w-16 animate-pulse rounded bg-[var(--ps-borda)]" />
                <div className="h-5 w-10 animate-pulse rounded bg-[var(--ps-borda)]" />
              </div>
            ))}
          </div>
          <div className="grid gap-3 lg:grid-cols-3">
            <div className={`${cartao} space-y-2 lg:col-span-2`}>{[0, 1, 2, 3].map((i) => <div key={i} className="h-4 w-full animate-pulse rounded bg-[var(--ps-borda)]" />)}</div>
            <div className={`${cartao} space-y-2`}>{[0, 1, 2].map((i) => <div key={i} className="h-4 w-full animate-pulse rounded bg-[var(--ps-borda)]" />)}</div>
          </div>
        </div>
      )}

      <div className={`mb-3 grid grid-cols-2 gap-2 md:grid-cols-6 ${carregando && !erro ? "hidden" : ""}`} data-testid="mt-indicadores">
        {cards.map(([rot, n, id, ajuda]) => (
          <div key={id} className={`${cartao} ${n > 0 && id.includes("atrasad") ? "border-[color:var(--ps-vermelho)]" : ""}`} data-testid={`mt-ind-${id}`}>
            <div className="flex items-center text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{rot}<AjudaCampo chave={ajuda} /></div><div className="text-[length:var(--ps-fs-lg)] font-medium">{n}</div>
          </div>))}
      </div>

      <div className={`grid gap-3 lg:grid-cols-3 ${carregando && !erro ? "hidden" : ""}`}>
        <section className={`${cartao} lg:col-span-2`} data-testid="mt-lista">
          <div className="mb-3 flex flex-wrap items-center gap-1" role="tablist">
            {ABAS.map((a) => (
              <button key={a.id} role="tab" aria-selected={modo === a.id} onClick={() => setModo(a.id)} data-testid={`mt-aba-${a.id}`}
                className={`rounded-lg px-3 py-1.5 text-[length:var(--ps-fs-sm)] ${modo === a.id ? "bg-[var(--ps-estrutura)] text-[color:var(--ps-contraste,var(--ps-fundo))]" : "border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)]"}`}>{a.rotulo}</button>))}
            <AjudaCampo chave="pm.meus_trabalhos.agrupar" />
            <span className="inline-flex items-center text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">situação<AjudaCampo chave="pm.meus_trabalhos.situacao" /></span>
            <span className="ml-auto inline-flex items-center gap-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]"><Play size={11} fill="currentColor" /> aponta horas <AjudaCampo chave="pm.meus_trabalhos.apontar" /></span>
          </div>
          {erro && (
            // Critério d (auditoria 19/11): quando a carga falha, o painel central nunca fica em branco — mostra o que
            // aconteceu, como tentar de novo e um caminho para seguir (Ver a Pauta), além do aviso do topo.
            <div className="rounded-xl border border-dashed border-[color:var(--ps-vermelho)] bg-[var(--ps-superficie)] px-4 py-6 text-center" data-testid="mt-lista-erro">
              <Briefcase size={22} className="mx-auto mb-2 text-[color:var(--ps-vermelho)]" />
              <div className="text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-texto)]">Não foi possível carregar seus trabalhos agora.</div>
              <div className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">Pode ser uma instabilidade momentânea de conexão. Tente de novo ou abra a Pauta.</div>
              <span className="mt-3 inline-flex items-center justify-center gap-2">
                <button onClick={() => void carregar()} className="rounded-lg bg-[var(--ps-estrutura)] px-3.5 py-2 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] hover:opacity-90" data-testid="mt-lista-erro-tentar">Tentar de novo</button>
                <Link href="/dashboard/pm/pauta" className="rounded-lg border border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-3.5 py-2 text-[length:var(--ps-fs-sm)] font-medium hover:opacity-90" data-testid="mt-lista-erro-pauta">Ver a Pauta</Link>
                <AjudaCampo chave="pm.meus_trabalhos.ver_pauta" />
              </span>
            </div>
          )}
          {!grupos.length && !carregando && !erro && (
            <div className="rounded-xl border border-dashed border-[color:var(--ps-borda)] bg-[var(--ps-superficie)] px-4 py-6 text-center" data-testid="mt-vazio">
              <Briefcase size={22} className="mx-auto mb-2 text-[color:var(--ps-destaque)]" />
              <div className="text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-texto)]">Nenhum job em andamento está com você como responsável.</div>
              <div className="mt-1 text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">
                {totalEmpresa !== null && totalEmpresa > 0 && <>A pauta da empresa tem {totalEmpresa} job(s) com outras pessoas.</>}
                {totalEmpresa === 0 && <>A empresa ainda não tem jobs na pauta.</>}
              </div>
              <span className="mt-3 inline-flex items-center justify-center">
                <Link href="/dashboard/pm/pauta" className="rounded-lg bg-[var(--ps-estrutura)] px-3.5 py-2 text-[length:var(--ps-fs-sm)] font-medium text-[color:var(--ps-contraste,var(--ps-fundo))] hover:opacity-90" data-testid="mt-ver-pauta">Ver a Pauta</Link>
                <AjudaCampo chave="pm.meus_trabalhos.ver_pauta" />
              </span>
            </div>
          )}
          {grupos.map((g) => (
            <div key={g.grupo} className="mb-3" data-testid="mt-grupo">
              <div className={`text-[length:var(--ps-fs-xs)] font-semibold ${g.grupo === "Atrasados" ? "text-[color:var(--ps-vermelho)]" : "text-[color:var(--ps-texto-suave)]"}`}>{g.grupo} · {g.itens.length}</div>
              <ul className="divide-y divide-[color:var(--ps-borda)]">
                {g.itens.map((j) => (
                  <li key={j.id} className="flex items-center gap-2 py-1.5 text-[length:var(--ps-fs-sm)]" data-testid="mt-job">
                    <BotaoPlay empresa={empresa} userId={userId} jobId={j.id} rotulo={j.codigo} />
                    <Link href={`/dashboard/pm/pauta?job=${j.id}`} className="shrink-0 rounded-md bg-[var(--ps-borda)] px-1.5 py-0.5 text-[length:var(--ps-fs-xs)] font-semibold hover:opacity-80">{j.codigo}</Link>
                    <span className="min-w-0 flex-1 truncate">{j.titulo}<span className="block truncate text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">{j.cliente ?? ""}</span></span>
                    <span className="shrink-0 rounded-full bg-[var(--ps-superficie)] border border-[color:var(--ps-borda)] px-2 py-0.5 text-[length:var(--ps-fs-xs)]" data-testid="mt-situacao">{rotuloSituacao(j.status)}</span>
                  </li>))}
              </ul>
            </div>))}
        </section>

        <section className={cartao} data-testid="mt-agenda">
          <div className="mb-2 flex items-center text-[length:var(--ps-fs-xs)] font-semibold uppercase tracking-wider text-[color:var(--ps-texto-suave)]">Agenda da semana<AjudaCampo chave="pm.meus_trabalhos.agenda" /></div>
          <ul className="space-y-1.5">
            {agenda.map((d) => (
              <li key={d.data} className={`rounded-lg px-2.5 py-1.5 text-[length:var(--ps-fs-sm)] ${d.data === hoje ? "bg-[var(--ps-superficie)] border border-[color:var(--ps-destaque)]" : "bg-[var(--ps-superficie)]"}`} data-testid="mt-agenda-dia">
                <div className="font-medium">{d.rotulo}{d.data === hoje ? " · hoje" : ""}</div>
                {!d.jobs.length && !d.tarefas.length && <div className="text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">livre</div>}
                {d.jobs.map((j) => <div key={j.id} className="truncate text-[length:var(--ps-fs-xs)]"><b>{j.codigo}</b> {j.titulo}</div>)}
                {d.tarefas.map((t) => <div key={t.id} className="truncate text-[length:var(--ps-fs-xs)] text-[color:var(--ps-texto-suave)]">tarefa · {t.titulo}{cods.get(t.job_id) ? ` (${cods.get(t.job_id)})` : ""}</div>)}
              </li>))}
          </ul>
        </section>
      </div>
      </div>
    </PaginaPremium>
  );
}
