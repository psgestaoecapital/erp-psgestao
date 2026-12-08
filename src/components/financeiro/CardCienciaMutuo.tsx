"use client";
// Card de ciência legal OBRIGATÓRIO do empréstimo entre empresas do grupo (mútuo).
// Mostra o texto legal VIGENTE (erp_mutuo_texto_legal), versionado e com hash; o usuário
// só prossegue depois de marcar "Li e estou ciente". A ciência é gravada pela RPC
// (fn_mutuo_registrar / fn_mutuo_converter) com versão + hash + opção + user agent, para
// prova. O texto NUNCA é editado na tela — muda só por migration (nova versão).

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { ShieldCheck, X } from "lucide-react";

export type CienciaMutuo = {
  texto_legal_versao: number;
  texto_legal_hash: string;
  opcao: string;
  user_agent?: string;
};

type TextoLegal = { versao: number; titulo: string; corpo: string; hash: string };

export function CardCienciaMutuo({
  aberto,
  valor,
  onConfirmar,
  onCancelar,
}: {
  aberto: boolean;
  valor?: number;
  onConfirmar: (c: CienciaMutuo) => void;
  onCancelar: () => void;
}) {
  const [texto, setTexto] = useState<TextoLegal | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ciente, setCiente] = useState(false);

  useEffect(() => {
    if (!aberto) { setCiente(false); return; }
    let vivo = true;
    setCarregando(true);
    setErro(null);
    (async () => {
      const { data, error } = await supabase
        .from("erp_mutuo_texto_legal")
        .select("versao, titulo, corpo, hash")
        .eq("vigente", true)
        .order("versao", { ascending: false })
        .limit(1);
      if (!vivo) return;
      if (error || !data || data.length === 0) {
        setErro("Não foi possível carregar o aviso legal. Tente novamente.");
        setTexto(null);
      } else {
        setTexto(data[0] as TextoLegal);
      }
      setCarregando(false);
    })();
    return () => { vivo = false; };
  }, [aberto]);

  if (!aberto) return null;

  const confirmar = () => {
    if (!texto || !ciente) return;
    onConfirmar({
      texto_legal_versao: texto.versao,
      texto_legal_hash: texto.hash,
      opcao: "ciente_e_prosseguir",
      user_agent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Aviso legal do empréstimo entre empresas do grupo"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl sm:rounded-2xl">
        <div className="flex items-start gap-3 border-b border-stone-200 bg-amber-50 px-5 py-4">
          <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-stone-900">
              {texto?.titulo ?? "Antes de registrar o empréstimo entre empresas"}
            </h2>
            {typeof valor === "number" && (
              <p className="mt-0.5 text-sm text-stone-600">
                Valor: {valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onCancelar}
            aria-label="Fechar"
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {carregando && <p className="text-sm text-stone-500">Carregando aviso legal…</p>}
          {erro && <p className="text-sm text-red-600">{erro}</p>}
          {texto && (
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-stone-800">{texto.corpo}</div>
          )}
        </div>

        <div className="border-t border-stone-200 bg-white px-5 py-4">
          <label className="flex items-start gap-3 text-sm text-stone-800" data-ajuda="mutuo.ciencia">
            <input
              type="checkbox"
              data-testid="mutuo-ciente"
              checked={ciente}
              onChange={(e) => setCiente(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-stone-300 text-amber-700 focus:ring-amber-600"
            />
            <span>
              Li os pontos acima, vou confirmar com meu contador o que for aplicável (contrato, juros e IOF) e estou
              ciente para prosseguir.
            </span>
          </label>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancelar}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!ciente || !texto || carregando}
              onClick={confirmar}
              data-testid="mutuo-confirmar-ciencia"
              className="rounded-lg bg-amber-700 px-4 py-2 text-sm font-semibold text-white enabled:hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Estou ciente e quero registrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
