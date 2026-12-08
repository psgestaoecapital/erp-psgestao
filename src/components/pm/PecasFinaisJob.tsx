"use client";
// P&M · Acervo de peças finais por job (PRIORIDADE 08/12 · fatia 08-B).
// Mostra, no job aberto da Pauta, a lista de peças FINAIS aprovadas do job, com versões (v1, v2, v3… sem apagar as
// anteriores), a data, quem aprovou e o link de nuvem como FONTE (abre o arquivo). Leitura por
// fn_agency_pecas_job_listar, que valida a empresa do usuário no banco (SECURITY DEFINER). Só acrescenta ao job
// aberto; a página /dashboard/pm/biblioteca (fatia 08-C) reúne as peças finais de TODOS os jobs, com filtro por cliente.
// O bloco tem o "?" (RD-95); estilo alinhado ao bloco "Etapas do job" ao lado.
//
// Conferência da peça por IMAGEM (PRIORIDADE 11/12 · fatia 2c): quando o job tem cliente e empresa, cada peça com link
// de nuvem ganha o botão "Conferir imagem" — a IA de visão (rota /api/pm/conferir-imagem) olha a arte e devolve a LISTA
// do que conferir (logo do cliente presente? cores dentro da paleta do kit?), SEM bloquear: a pessoa decide. A imagem
// não é guardada — usa o próprio link de nuvem da peça. Custo só quando usado, dentro do teto de IA da empresa.

import { useCallback, useEffect, useState } from "react";
import { Archive, FileCheck2, ExternalLink, Sparkles } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { authFetch } from "@/lib/authFetch";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { registrarSessaoIA } from "@/lib/pm/registrarSessaoIA";
import { erroAmigavel } from "@/lib/erroAmigavel";
import type { ApontamentoImagem } from "@/lib/pm/conferePecaImagem";

type Peca = {
  id: string;
  versao: number;
  titulo: string;
  descricao: string;
  link_nuvem: string | null;
  arquivo_nome: string;
  aprovado_por: string;
  aprovado_em: string | null;
  feita_com_ia: boolean;
};
type Resp = { ok?: boolean; pecas?: Peca[]; erro?: string };
// resultado da conferência por imagem, por peça
type Conf = { carregando?: boolean; feito?: boolean; apontamentos?: ApontamentoImagem[]; aviso?: string; erro?: string };

const cartao = "rounded-xl border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_10%,transparent)] bg-gradient-to-b from-white to-[#FAF7F2] p-3";

const dataBR = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

// só oferecemos a conferência por imagem para links que são imagem (a visão precisa de uma imagem)
const ehImagem = (url: string | null) => !!url && /\.(png|jpe?g|webp|gif|bmp|svg)(\?|#|$)/i.test(url);

export function PecasFinaisJob({ jobId, clienteId, companyId }: { jobId: string; clienteId?: string | null; companyId?: string | null }) {
  const [pecas, setPecas] = useState<Peca[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [conf, setConf] = useState<Record<string, Conf>>({});

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("fn_agency_pecas_job_listar", { p_job_id: jobId });
    const r = data as Resp | null;
    if (error || !r?.ok) {
      setErro(r?.erro || erroAmigavel(error, "Não foi possível carregar as peças finais."));
      setPecas([]);
      return;
    }
    setErro(null);
    setPecas(r.pecas ?? []);
  }, [jobId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega as peças quando o job abre
  useEffect(() => { void carregar(); }, [carregar]);

  // tela 134 (req 06426fda): marca/desmarca a peça como "feita com IA" (RPC guardada valida a empresa no banco).
  const marcarIA = useCallback(async (peca: Peca) => {
    const novo = !peca.feita_com_ia;
    setPecas((ps) => (ps ?? []).map((p) => (p.id === peca.id ? { ...p, feita_com_ia: novo } : p))); // reflete na hora
    const { data, error } = await supabase.rpc("fn_agency_peca_final_marcar_ia", { p_peca_id: peca.id, p_feita_com_ia: novo });
    const r = data as { ok?: boolean } | null;
    if (error || !r?.ok) {
      setPecas((ps) => (ps ?? []).map((p) => (p.id === peca.id ? { ...p, feita_com_ia: !novo } : p))); // desfaz se o banco recusar
      setErro(erroAmigavel(error, "Não foi possível salvar a marcação de IA desta peça. Tente de novo."));
    }
  }, []);

  const conferirImagem = useCallback(async (peca: Peca) => {
    if (!clienteId || !companyId || !peca.link_nuvem) return;
    // Início da sessão de IA de conferência (a9d6ca83): vira hora do job ao concluir. jobId sempre existe aqui.
    const inicio = new Date().toISOString();
    setConf((c) => ({ ...c, [peca.id]: { carregando: true } }));
    try {
      const res = await authFetch("/api/pm/conferir-imagem", {
        method: "POST",
        body: JSON.stringify({ companyId, clienteId, imagemUrl: peca.link_nuvem }),
      });
      const d = await res.json() as { ok?: boolean; apontamentos?: ApontamentoImagem[]; erro?: string; aviso?: string };
      if (!res.ok || d.ok === false) {
        setConf((c) => ({ ...c, [peca.id]: d.aviso ? { aviso: d.aviso } : { erro: d.erro || "Não consegui conferir a imagem agora." } }));
        return;
      }
      setConf((c) => ({ ...c, [peca.id]: { feito: true, apontamentos: d.apontamentos ?? [] } }));
      // registra o tempo da conferência por imagem no job (fire-and-forget, nunca atrapalha; só quando há job/empresa)
      if (companyId && jobId) void registrarSessaoIA({ companyId, jobId, tipo: "conferencia", inicioEm: inicio, fimEm: new Date().toISOString() });
    } catch {
      setConf((c) => ({ ...c, [peca.id]: { erro: "Falha ao conferir a imagem. Tente de novo." } }));
    }
  }, [clienteId, companyId, jobId]);

  if (pecas === null) return null; // carregando: não pisca o bloco

  const podeConferir = !!clienteId && !!companyId;

  return (
    <div className={`${cartao} mt-3`} data-testid="job-pecas-finais">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-[color:var(--ps-estrutura,#3D2314)]">
        <Archive size={15} /> Peças finais
        <AjudaCampo chave="pm.pauta.pecas_finais" />
      </div>

      {erro && <p className="mb-2 text-[12px] text-[#791F1F]">{erro}</p>}

      {pecas.length === 0 ? (
        <p className="text-[12.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_65%,transparent)]">
          Nenhuma peça final neste job ainda. Quando uma arte for aprovada, ela entra aqui como v1; a próxima vira
          v2, v3… sem apagar as anteriores.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {pecas.map((p) => {
            const c = conf[p.id];
            return (
            <li
              key={p.id}
              className="flex flex-col gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_8%,transparent)] bg-white px-2.5 py-1.5"
              data-testid={`peca-final-${p.id}`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-md bg-[#1F6B3B]/12 px-1.5 py-0.5 text-[11px] font-semibold text-[#1F6B3B]">
                  <FileCheck2 size={12} /> v{p.versao}
                </span>
                <span className="text-[12.5px] font-medium text-[color:var(--ps-estrutura,#3D2314)]">{p.titulo}</span>
                {p.descricao && <span className="text-[11.5px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]">{p.descricao}</span>}
                <span className="text-[11px] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_45%,transparent)]">
                  {p.aprovado_por ? `aprovou ${p.aprovado_por} · ` : ""}{dataBR(p.aprovado_em)}
                </span>
                {/* tela 134 (req 06426fda): marcar se a peça foi feita com IA */}
                <span className="inline-flex items-center" data-ajuda="pm.pauta.peca_feita_ia">
                  <button
                    type="button"
                    onClick={() => void marcarIA(p)}
                    aria-pressed={p.feita_com_ia}
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                      p.feita_com_ia
                        ? "border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_55%,transparent)] bg-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_14%,transparent)] text-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_90%,#000)]"
                        : "border-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_15%,transparent)] text-[color-mix(in_srgb,var(--ps-estrutura,#3D2314)_55%,transparent)]"
                    }`}
                    data-testid={`peca-final-ia-${p.id}`}
                  >
                    <Sparkles size={11} /> {p.feita_com_ia ? "Feita com IA" : "Sem IA"}
                  </button>
                  <AjudaCampo chave="pm.pauta.peca_feita_ia" />
                </span>
                <span className="ml-auto inline-flex items-center gap-2">
                  {podeConferir && ehImagem(p.link_nuvem) && (
                    <span className="inline-flex items-center" data-ajuda="pm.pauta.conferir_imagem">
                      <button
                        type="button"
                        onClick={() => void conferirImagem(p)}
                        disabled={c?.carregando}
                        className="inline-flex items-center gap-1 rounded-md border border-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_40%,transparent)] px-1.5 py-0.5 text-[11.5px] font-medium text-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_90%,#000)] disabled:opacity-50"
                        data-testid={`peca-final-conferir-${p.id}`}
                      >
                        <Sparkles size={12} /> {c?.carregando ? "Conferindo…" : "Conferir imagem"}
                      </button>
                      <AjudaCampo chave="pm.pauta.conferir_imagem" />
                    </span>
                  )}
                  {p.link_nuvem && (
                    <a
                      href={p.link_nuvem}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_90%,#000)] underline-offset-2 hover:underline"
                      data-testid={`peca-final-link-${p.id}`}
                    >
                      <ExternalLink size={12} /> {p.arquivo_nome || "Abrir peça"}
                    </a>
                  )}
                </span>
              </div>

              {c && !c.carregando && (
                <div className="text-[11.5px]" data-testid={`peca-final-conferencia-${p.id}`}>
                  {c.erro && <span className="text-[#791F1F]">{c.erro}</span>}
                  {c.aviso && <span className="text-[color-mix(in_srgb,var(--ps-destaque,#C8941A)_75%,#000)]">{c.aviso}</span>}
                  {c.feito && (c.apontamentos?.length
                    ? (
                      <ul className="flex flex-col gap-0.5 rounded-md bg-[#FFF8E7] px-2 py-1 text-[#6B4A0E]">
                        {c.apontamentos.map((a, i) => (
                          <li key={i} className="flex items-start gap-1">
                            <span aria-hidden>•</span>
                            <span>{a.mensagem}{a.cor ? ` (${a.cor})` : ""}</span>
                          </li>
                        ))}
                      </ul>
                    )
                    : <span className="text-[#1F6B3B]">Nada a corrigir: logo e cores dentro do kit; nenhuma pessoa a autorizar.</span>)}
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
