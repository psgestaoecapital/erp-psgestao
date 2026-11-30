"use client";
// P&M · Acervo de peças finais por job (PRIORIDADE 08/12 · fatia 08-B).
// Mostra, no job aberto da Pauta, a lista de peças FINAIS aprovadas do job, com versões (v1, v2, v3… sem apagar as
// anteriores), a data, quem aprovou e o link de nuvem como FONTE (abre o arquivo). Leitura por
// fn_agency_pecas_job_listar, que valida a empresa do usuário no banco (SECURITY DEFINER). Só acrescenta ao job
// aberto; a página /dashboard/pm/biblioteca (fatia 08-C) reúne as peças finais de TODOS os jobs, com filtro por cliente.
// O bloco tem o "?" (RD-95); estilo alinhado ao bloco "Etapas do job" ao lado.

import { useCallback, useEffect, useState } from "react";
import { Archive, FileCheck2, ExternalLink } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";

type Peca = {
  id: string;
  versao: number;
  titulo: string;
  descricao: string;
  link_nuvem: string | null;
  arquivo_nome: string;
  aprovado_por: string;
  aprovado_em: string | null;
};
type Resp = { ok?: boolean; pecas?: Peca[]; erro?: string };

const cartao = "rounded-xl border border-[#3D2314]/10 bg-gradient-to-b from-white to-[#FAF7F2] p-3";

const dataBR = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

export function PecasFinaisJob({ jobId }: { jobId: string }) {
  const [pecas, setPecas] = useState<Peca[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.rpc("fn_agency_pecas_job_listar", { p_job_id: jobId });
    const r = data as Resp | null;
    if (error || !r?.ok) {
      setErro(error?.message || r?.erro || "Não foi possível carregar as peças finais.");
      setPecas([]);
      return;
    }
    setErro(null);
    setPecas(r.pecas ?? []);
  }, [jobId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- carrega as peças quando o job abre
  useEffect(() => { void carregar(); }, [carregar]);

  if (pecas === null) return null; // carregando: não pisca o bloco

  return (
    <div className={`${cartao} mt-3`} data-testid="job-pecas-finais">
      <div className="mb-2 flex items-center gap-1.5 text-[13px] font-medium text-[#3D2314]">
        <Archive size={15} /> Peças finais
        <AjudaCampo chave="pm.pauta.pecas_finais" />
      </div>

      {erro && <p className="mb-2 text-[12px] text-[#791F1F]">{erro}</p>}

      {pecas.length === 0 ? (
        <p className="text-[12.5px] text-[#3D2314]/65">
          Nenhuma peça final neste job ainda. Quando uma arte for aprovada, ela entra aqui como v1; a próxima vira
          v2, v3… sem apagar as anteriores.
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {pecas.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[#3D2314]/8 bg-white px-2.5 py-1.5"
              data-testid={`peca-final-${p.id}`}
            >
              <span className="inline-flex items-center gap-1 rounded-md bg-[#1F6B3B]/12 px-1.5 py-0.5 text-[11px] font-semibold text-[#1F6B3B]">
                <FileCheck2 size={12} /> v{p.versao}
              </span>
              <span className="text-[12.5px] font-medium text-[#3D2314]">{p.titulo}</span>
              {p.descricao && <span className="text-[11.5px] text-[#3D2314]/55">{p.descricao}</span>}
              <span className="text-[11px] text-[#3D2314]/45">
                {p.aprovado_por ? `aprovou ${p.aprovado_por} · ` : ""}{dataBR(p.aprovado_em)}
              </span>
              {p.link_nuvem && (
                <a
                  href={p.link_nuvem}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium text-[#8A6A12] underline-offset-2 hover:underline"
                  data-testid={`peca-final-link-${p.id}`}
                >
                  <ExternalLink size={12} /> {p.arquivo_nome || "Abrir peça"}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
