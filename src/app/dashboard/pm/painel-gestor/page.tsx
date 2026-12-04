"use client";
// P&M · Painel do gestor (PM-T 5): cobertura de apontamento da equipe, jobs sem horas e alerta de 80% do estimado.
// Só leitura (RLS por empresa); mostra horas, nunca custo.
// RD-106 (CEO 28/11): casco PaginaPremium + tokens --ps-* (padrão de tela no banco), sem hex/fonte solta e sem emoji.
// Code: desenvolvedor_4_g.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { codigoPainel, hojeISO, type JobPainel } from "@/lib/pm/painel";
import { alertasEstimado, cobertura, janelaDias, jobsSemHoras, type HoraDia, type Pessoa } from "@/lib/pm/painelGestor";
import AjudaCampo from "@/components/ajuda/AjudaCampo";
import { PaginaPremium } from "@/components/comum/PaginaPremium";
import { EstadoVazio, ErroAmigavel } from "@/components/comum/EstadosTela";

const ROTA = "/dashboard/pm/painel-gestor";

const TEXTM = "var(--ps-texto-suave)";
const cartao: CSSProperties = { borderRadius: "var(--ps-raio-cartao)", border: "1px solid var(--ps-borda)", background: "var(--ps-superficie)", padding: 16, marginBottom: "var(--ps-space-4)" };
const h2: CSSProperties = { fontSize: "var(--ps-fs-sm)", fontWeight: 600, color: "var(--ps-texto)", display: "inline-flex", alignItems: "center" };
const JANELAS = [{ d: 1, l: "Hoje" }, { d: 7, l: "7 dias" }, { d: 30, l: "30 dias" }];

export default function PainelGestorPage() {
  const { companyIds } = useCompanyIds();
  const empresa = companyIds[0] ?? null;
  const [jobs, setJobs] = useState<JobPainel[]>([]);
  const [horas, setHoras] = useState<HoraDia[]>([]);
  const [equipe, setEquipe] = useState<Pessoa[]>([]);
  // quantas pessoas estão na equipe mas INATIVAS (ativo=false, não removidas): para o estado vazio
  // ser honesto — "N pessoas inativas, reative" em vez de "Sem equipe cadastrada" (uso real 02/12).
  const [inativos, setInativos] = useState(0);
  const [dias, setDias] = useState(7);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [buscaSem, setBuscaSem] = useState("");
  const [respSem, setRespSem] = useState("");

  useEffect(() => {
    if (!empresa) { setCarregando(false); return; }
    let vivo = true;
    setCarregando(true); setErro(null);
    void (async () => {
      const desde = janelaDias(30).de;
      const [j, h, eq, inat] = await Promise.all([
        supabase.from("agency_jobs").select("id, numero, titulo, status, prioridade, cliente_id, campanha_id, responsavel_id, servico_id, tipo, data_inicio, data_prazo, data_entrega, created_at, updated_at, rodada_ajuste, horas_estimadas, horas_realizadas").eq("company_id", empresa).is("excluido_em", null).limit(5000),
        supabase.from("agency_timesheet").select("user_id, data, horas").eq("company_id", empresa).gte("data", desde).limit(50000),
        // Equipe da própria agência (agency_equipe), não todos os usuários da empresa (que inclui
        // BPO/consultoria). user_id = login vinculado, usado para casar com o apontamento.
        supabase.from("agency_equipe").select("id, user_id, nome, jornada_horas_dia").eq("company_id", empresa).eq("ativo", true).is("excluido_em", null).order("nome"),
        // Pessoas na equipe porém inativas (não removidas) — para o estado vazio honesto.
        supabase.from("agency_equipe").select("id", { count: "exact", head: true }).eq("company_id", empresa).eq("ativo", false).is("excluido_em", null),
      ]);
      if (!vivo) return;
      if (j.error) { console.error("painel-gestor: falha ao carregar jobs", j.error); setErro(erroAmigavel(j.error, "Não foi possível carregar os jobs. Tente de novo.")); setCarregando(false); return; }
      setJobs((j.data ?? []) as JobPainel[]);
      setHoras((h.data ?? []) as HoraDia[]);
      setEquipe(((eq.data ?? []) as { id: string; user_id: string | null; nome: string | null; jornada_horas_dia: number | null }[]).map((u) => ({ id: u.id, nome: u.nome || "Pessoa", userId: u.user_id, jornadaHorasDia: u.jornada_horas_dia })));
      setInativos(inat.count ?? 0);
      setCarregando(false);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  const hoje = hojeISO();
  const cob = useMemo(() => { const w = janelaDias(dias, hoje); return cobertura(equipe, horas, w.de, w.ate); }, [equipe, horas, dias, hoje]);
  const sem = useMemo(() => jobsSemHoras(jobs, hoje), [jobs, hoje]);
  const alertas = useMemo(() => alertasEstimado(jobs, hoje), [jobs, hoje]);
  const nome = (id: string | null) => equipe.find((p) => p.id === id || p.userId === id)?.nome ?? "—";
  const comApontamento = cob.filter((c) => !c.semApontar).length;

  // Filtro da lista "Jobs sem horas" (aud8: lista extensa sem filtro). O contador do título
  // continua mostrando o total real (sem.length); a lista exibida respeita busca + responsável.
  const respsSemHoras = useMemo(() => {
    const ids = Array.from(new Set(sem.map((j) => j.responsavel_id).filter((x): x is string => !!x)));
    return ids.map((id) => ({ id, nome: nome(id) })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [sem, equipe]);
  const semFiltrados = useMemo(() => {
    const q = buscaSem.trim().toLowerCase();
    return sem.filter((j) => {
      if (respSem && j.responsavel_id !== respSem) return false;
      if (!q) return true;
      const alvo = `${codigoPainel(j)} ${j.titulo ?? ""} ${j.numero ?? ""}`.toLowerCase();
      return alvo.includes(q);
    });
  }, [sem, buscaSem, respSem]);

  const campo: CSSProperties = { minHeight: 40, borderRadius: "var(--ps-raio-campo)", border: "1px solid var(--ps-borda)", paddingInline: 12, fontSize: "var(--ps-fs-sm)", color: "var(--ps-texto)", background: "var(--ps-superficie)" };

  return (
    <PaginaPremium
      titulo="Painel do gestor · Tempo"
      subtitulo="Quem está apontando, jobs sem horas e jobs perto de estourar o estimado."
      ajudaChave="pm.painel_gestor.tela"
    >
      {erro && <div style={{ marginBottom: "var(--ps-space-3)" }}><ErroAmigavel titulo="Não foi possível carregar os jobs" descricao={erro} /></div>}
      {carregando ? <p style={{ fontSize: "var(--ps-fs-sm)", color: TEXTM }}>Carregando…</p> : (
        <>
          <section style={cartao} data-testid="cobertura">
            <div className="flex flex-wrap items-center justify-between" style={{ marginBottom: 8, gap: "var(--ps-space-2)" }}>
              <h2 style={h2}>Cobertura de apontamento · {comApontamento} de {cob.length} pessoas<AjudaCampo chave="pm.painel_gestor.cobertura" rota={ROTA} /></h2>
              <div className="flex items-center" style={{ gap: 4 }}>
                {JANELAS.map((w) => {
                  const ativo = dias === w.d;
                  return (
                    <button key={w.d} type="button" onClick={() => setDias(w.d)}
                      style={{ minHeight: 40, borderRadius: "var(--ps-raio-campo)", border: `1px solid ${ativo ? "var(--ps-estrutura)" : "var(--ps-borda)"}`, paddingInline: 12, fontSize: "var(--ps-fs-xs)", background: ativo ? "var(--ps-estrutura)" : "transparent", color: ativo ? "var(--ps-contraste, var(--ps-fundo))" : "var(--ps-texto)", cursor: "pointer" }}>{w.l}</button>
                  );
                })}
                <AjudaCampo chave="pm.painel_gestor.filtro_janela" rota={ROTA} />
              </div>
            </div>
            {cob.length === 0 ? (
              <p style={{ fontSize: "var(--ps-fs-xs)", color: TEXTM }}>
                {inativos > 0 ? (
                  <>
                    {inativos === 1 ? "Há 1 pessoa na equipe, mas inativa" : `Há ${inativos} pessoas na equipe, mas inativas`}. Reative para medir a cobertura e calcular o custo.{" "}
                    <Link href="/dashboard/pm/equipe" style={{ color: "var(--ps-texto)", fontWeight: 700, textDecoration: "underline" }}>Reativar a equipe →</Link>
                  </>
                ) : (
                  <>
                    Sem equipe cadastrada.{" "}
                    <Link href="/dashboard/pm/equipe" style={{ color: "var(--ps-texto)", fontWeight: 700, textDecoration: "underline" }}>Cadastrar a equipe →</Link>
                  </>
                )}
              </p>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {cob.map((c) => (
                  <li key={c.id} className="flex items-center justify-between" style={{ gap: "var(--ps-space-2)", padding: "8px 0", fontSize: "var(--ps-fs-sm)", borderTop: "1px solid var(--ps-borda)" }}>
                    <span style={{ color: "var(--ps-texto)" }}>{c.nome}</span>
                    {c.semApontar ? (
                      <span style={{ flexShrink: 0, color: "var(--ps-vermelho)", fontWeight: 600 }}>sem apontamento</span>
                    ) : (
                      <span className="flex flex-col items-end" style={{ flexShrink: 0 }}>
                        {c.pctJornada != null && (
                          <span style={{ color: "var(--ps-texto)", fontWeight: 600 }}>{c.pctJornada.toLocaleString("pt-BR")}% da jornada</span>
                        )}
                        <span style={{ color: TEXTM, fontSize: "var(--ps-fs-xs)" }}>
                          {c.horas.toLocaleString("pt-BR")} h · {c.dias} dia(s)
                          {c.esperadoHoras != null && ` · meta ${c.esperadoHoras.toLocaleString("pt-BR")} h`}
                        </span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section style={cartao} data-testid="sem-horas">
            <h2 style={{ ...h2, marginBottom: 8 }}>Jobs em andamento sem horas ({sem.length})<AjudaCampo chave="pm.painel_gestor.sem_horas" rota={ROTA} /></h2>
            {sem.length === 0 ? <p style={{ fontSize: "var(--ps-fs-xs)", color: TEXTM }}>Todos os jobs em andamento têm horas.</p> : (
              <>
                <div className="flex flex-wrap items-center" style={{ marginBottom: 8, gap: "var(--ps-space-2)" }}>
                  <label className="sr-only" htmlFor="busca-sem-horas">Buscar job sem horas</label>
                  <input id="busca-sem-horas" type="search" value={buscaSem} onChange={(e) => setBuscaSem(e.target.value)} placeholder="Buscar por código ou título…" style={{ ...campo, flex: 1 }} />
                  <label className="sr-only" htmlFor="resp-sem-horas">Responsável</label>
                  <select id="resp-sem-horas" value={respSem} onChange={(e) => setRespSem(e.target.value)} style={{ ...campo, paddingInline: 8 }}>
                    <option value="">Todos os responsáveis</option>
                    {respsSemHoras.map((p) => (<option key={p.id} value={p.id}>{p.nome}</option>))}
                  </select>
                  {(buscaSem || respSem) && (
                    <button type="button" onClick={() => { setBuscaSem(""); setRespSem(""); }} style={{ minHeight: 40, borderRadius: "var(--ps-raio-campo)", border: "1px solid var(--ps-borda)", paddingInline: 12, fontSize: "var(--ps-fs-xs)", color: "var(--ps-texto)", background: "transparent", cursor: "pointer" }}>Limpar</button>
                  )}
                  <AjudaCampo chave="pm.painel_gestor.filtro_sem_horas" rota={ROTA} />
                </div>
                {semFiltrados.length === 0 ? (
                  <p style={{ fontSize: "var(--ps-fs-xs)", color: TEXTM }}>Nenhum job sem horas para esse filtro. <button type="button" onClick={() => { setBuscaSem(""); setRespSem(""); }} style={{ textDecoration: "underline", background: "none", border: "none", color: "var(--ps-texto)", cursor: "pointer" }}>Limpar filtro</button></p>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {semFiltrados.slice(0, 50).map((j) => (
                      <li key={j.id} className="flex items-center justify-between" style={{ gap: "var(--ps-space-2)", padding: "8px 0", fontSize: "var(--ps-fs-sm)", borderTop: "1px solid var(--ps-borda)" }}>
                        <Link href={`/dashboard/pm/painel-jobs?codigo=${encodeURIComponent(j.numero ?? "")}`} style={{ color: "var(--ps-texto)", textDecoration: "underline" }}>{codigoPainel(j)} · {j.titulo}</Link>
                        <span style={{ flexShrink: 0, color: TEXTM }}>{nome(j.responsavel_id)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {semFiltrados.length > 50 && <p style={{ marginTop: 8, fontSize: "var(--ps-fs-xs)", color: TEXTM }}>Mostrando os primeiros 50 de {semFiltrados.length}. Refine a busca para ver os demais.</p>}
              </>
            )}
          </section>
          <section style={cartao} data-testid="alerta-80">
            <h2 style={{ ...h2, marginBottom: 8 }}>Alerta de 80% do estimado ({alertas.length})<AjudaCampo chave="pm.painel_gestor.alerta_80" rota={ROTA} /></h2>
            {alertas.length === 0 ? <p style={{ fontSize: "var(--ps-fs-xs)", color: TEXTM }}>Nenhum job chegou a 80% do estimado.</p> : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {alertas.slice(0, 50).map((a) => (
                  <li key={a.job.id} className="flex items-center justify-between" style={{ gap: "var(--ps-space-2)", padding: "8px 0", fontSize: "var(--ps-fs-sm)", borderTop: "1px solid var(--ps-borda)" }}>
                    <span style={{ color: "var(--ps-texto)" }}>{codigoPainel(a.job)} · {a.job.titulo}</span>
                    <span style={{ flexShrink: 0, fontWeight: 600, color: a.estourou ? "var(--ps-vermelho)" : "var(--ps-destaque)" }}>{a.pct}% · {a.job.horas_realizadas}/{a.job.horas_estimadas} h</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </PaginaPremium>
  );
}
