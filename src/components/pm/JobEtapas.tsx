"use client";
// P&M · tela 135 "Tempo medido sem clique" (CEO 25/11, go-live da agência piloto).
// Slice de FRONT: mostra, no job aberto da Pauta, as etapas que o job herdou do modelo
// do serviço (fn_agency_job_etapas_listar instancia sozinho na 1ª leitura) e deixa a
// pessoa mudar a situação de cada etapa. A troca de situação carimba entrada/saída por
// CALENDÁRIO no banco (fn_agency_job_etapa_situacao) — é a base do tempo medido sem clique.
// O modelo de etapas por serviço se configura na tela de Serviços (Catálogo).
// Tudo via RPC com guarda de empresa; cada bloco tem o "?" (RD-95).

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, PlayCircle, RotateCcw, Clock, ListChecks, Workflow } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/lib/erroAmigavel";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

type Etapa = {
  id: string;
  nome: string;
  descricao: string | null;
  ordem: number;
  medir_tempo: boolean;
  situacao: "nao_iniciada" | "em_andamento" | "concluida";
  iniciada_em: string | null;
  concluida_em: string | null;
};
type Resp = { ok?: boolean; etapas?: Etapa[]; erro?: string; mensagem?: string };
// Modelo de processo reutilizável = serviço que tem etapas-modelo (req 3fb74697, fatia 3b).
type Modelo = { id: string; nome: string; qtd_etapas: number };

const cartao = "rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] bg-gradient-to-b from-white to-[#FAF7F2] p-3";
const btn =
  "inline-flex items-center gap-1 rounded-lg border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] bg-white px-2.5 py-1.5 text-[12px] font-medium text-[color:var(--ps-estrutura,#3D2314)] hover:bg-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_5%,transparent)] disabled:opacity-40";

const SITUACAO: Record<Etapa["situacao"], { rotulo: string; cor: string }> = {
  nao_iniciada: { rotulo: "Não iniciada", cor: "bg-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_8%,transparent)] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_70%,transparent)]" },
  em_andamento: { rotulo: "Em andamento", cor: "bg-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_15%,transparent)] text-[#8A6A12]" },
  concluida: { rotulo: "Concluída", cor: "bg-[#1F6B3B]/12 text-[#1F6B3B]" },
};

const dataHora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";

// duração de calendário entre entrada e saída (ou até agora, se ainda em andamento)
function duracao(ini: string | null, fim: string | null): string | null {
  if (!ini) return null;
  const ms = (fim ? new Date(fim).getTime() : Date.now()) - new Date(ini).getTime();
  if (ms < 0) return null;
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

export function JobEtapas({ empresa, jobId }: { empresa: string; jobId: string }) {
  const [etapas, setEtapas] = useState<Etapa[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [modelos, setModelos] = useState<Modelo[]>([]);
  const [modeloSel, setModeloSel] = useState("");
  const [aplicando, setAplicando] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("fn_agency_job_etapas_listar", { p_company_id: empresa, p_job_id: jobId });
    const r = data as Resp | null;
    if (error || !r?.ok) {
      // CEO 01/12: nunca a mensagem crua do banco — prefere o texto da nossa RPC, senão erroAmigavel.
      setErro(r?.mensagem || erroAmigavel(error, r?.erro || "Não foi possível carregar as etapas."));
      setEtapas([]);
      return;
    }
    setErro(null);
    setEtapas(r.etapas ?? []);
  }, [empresa, jobId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega as etapas quando o job abre
  useEffect(() => { void carregar(); }, [carregar]);

  // Modelos de processo disponíveis (serviços com etapas-modelo) — para aplicar a um job sem etapas.
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const { data } = await supabase.rpc("fn_agency_processo_modelos_listar", { p_company_id: empresa });
      const r = data as { ok?: boolean; modelos?: Modelo[] } | null;
      if (vivo && r?.ok) setModelos(r.modelos ?? []);
    })();
    return () => { vivo = false; };
  }, [empresa]);

  async function aplicarModelo() {
    if (!modeloSel) return;
    setAplicando(true);
    const { data, error } = await supabase.rpc("fn_agency_job_etapas_aplicar_modelo", {
      p_company_id: empresa, p_job_id: jobId, p_servico_id: modeloSel,
    });
    setAplicando(false);
    const r = data as { ok?: boolean; mensagem?: string; erro?: string } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || erroAmigavel(error, r?.erro || "Não foi possível aplicar o modelo de processo.")); return; }
    setErro(null);
    setModeloSel("");
    void carregar();
  }

  async function mudar(etapaId: string, situacao: Etapa["situacao"]) {
    setOcupado(etapaId);
    const { data, error } = await supabase.rpc("fn_agency_job_etapa_situacao", {
      p_company_id: empresa, p_etapa_id: etapaId, p_situacao: situacao,
    });
    setOcupado(null);
    const r = data as { ok?: boolean; mensagem?: string; erro?: string } | null;
    if (error || !r?.ok) { setErro(r?.mensagem || erroAmigavel(error, r?.erro || "Não foi possível mudar a etapa.")); return; }
    setErro(null);
    void carregar();
  }

  if (etapas === null) return null; // carregando: não pisca o bloco

  return (
    <div className={`${cartao} mt-3`} data-testid="job-etapas">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-[color:var(--ps-estrutura,#3D2314)]">
        <ListChecks size={15} /> Etapas do job
        <AjudaCampo chave="pm.pauta.job_etapas" />
      </div>

      {erro && <p className="mb-2 text-[12px] text-[#791F1F]">{erro}</p>}

      {etapas.length === 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-[12.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_65%,transparent)]">
            Este job ainda não tem etapas. Você pode aplicar um modelo de processo (as etapas de um serviço já
            cadastrado) ou definir as etapas do serviço no{" "}
            <Link href="/dashboard/pm/servicos" className="font-medium text-[#8A6A12] underline-offset-2 hover:underline">
              Catálogo de Serviços
            </Link>{" "}
            — depois todo job desse serviço nasce com elas e mede o tempo sozinho.
          </p>
          {modelos.length > 0 && (
            <div className="flex flex-wrap items-center gap-2" data-testid="job-etapas-aplicar-modelo">
              <label className="inline-flex items-center gap-1 text-[12px] text-[color:var(--ps-estrutura,#3D2314)]">
                <Workflow size={14} /> Aplicar modelo de processo
                <AjudaCampo chave="pm.pauta.job_etapas_modelo" />
                <select
                  className={`${btn} ml-1`}
                  value={modeloSel}
                  onChange={(ev) => setModeloSel(ev.target.value)}
                  aria-label="Modelo de processo"
                >
                  <option value="">Escolha um modelo…</option>
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>{m.nome} ({m.qtd_etapas} {m.qtd_etapas === 1 ? "etapa" : "etapas"})</option>
                  ))}
                </select>
              </label>
              <button
                className={btn}
                disabled={!modeloSel || aplicando}
                onClick={() => void aplicarModelo()}
                data-testid="job-etapas-aplicar-btn"
              >
                <CheckCircle2 size={13} /> Aplicar
              </button>
              <AjudaCampo chave="pm.pauta.job_etapas_aplicar" />
            </div>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {etapas.map((e) => {
            const st = SITUACAO[e.situacao];
            const dur = e.situacao !== "nao_iniciada" ? duracao(e.iniciada_em, e.concluida_em) : null;
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_8%,transparent)] bg-white px-2.5 py-1.5">
                <span className="text-[12.5px] font-medium text-[color:var(--ps-estrutura,#3D2314)]">{e.nome}</span>
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${st.cor}`}>{st.rotulo}</span>
                {e.medir_tempo && dur && (
                  <span className="inline-flex items-center gap-1 text-[11.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]">
                    <Clock size={12} /> {dur}
                    {e.situacao === "em_andamento" ? " (em curso)" : ""}
                  </span>
                )}
                {e.iniciada_em && (
                  <span className="text-[11px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_45%,transparent)]">
                    início {dataHora(e.iniciada_em)}{e.concluida_em ? ` · fim ${dataHora(e.concluida_em)}` : ""}
                  </span>
                )}
                <span className="ml-auto flex items-center gap-1">
                  {e.situacao === "nao_iniciada" && (
                    <button className={btn} disabled={ocupado === e.id} onClick={() => void mudar(e.id, "em_andamento")} data-testid={`etapa-iniciar-${e.id}`}>
                      <PlayCircle size={13} /> Iniciar
                    </button>
                  )}
                  {e.situacao === "em_andamento" && (
                    <button className={btn} disabled={ocupado === e.id} onClick={() => void mudar(e.id, "concluida")} data-testid={`etapa-concluir-${e.id}`}>
                      <CheckCircle2 size={13} /> Concluir
                    </button>
                  )}
                  {e.situacao === "concluida" && (
                    <button className={btn} disabled={ocupado === e.id} onClick={() => void mudar(e.id, "em_andamento")} data-testid={`etapa-reabrir-${e.id}`}>
                      <RotateCcw size={13} /> Reabrir
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
