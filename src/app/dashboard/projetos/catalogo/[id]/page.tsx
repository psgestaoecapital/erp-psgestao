// src/app/dashboard/projetos/catalogo/[id]/page.tsx
// Editor visual de BOM com cálculo em tempo real (CPU + BDI)
// 2 colunas: 60% BOM editor + 40% resumo/preview sticky

"use client";

import { useCallback, useEffect, useMemo, useState, use } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Loader2,
  Save,
  AlertTriangle,
  CheckCircle2,
  Info,
  Package,
  HardHat,
  Wrench,
  ShieldCheck,
  Hammer,
  Settings2,
} from "lucide-react";
import { supabaseBrowser } from "@/lib/authFetch";
import { BomEditor, type BomLinha } from "@/components/projetos/BomEditor";
import { UNIDADES_MEDIDA } from "@/lib/projetos/unidades";
import { ComposicaoCpu } from "@/components/projetos/ComposicaoCpu";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CampoDecimal } from "@/components/comum/CampoDecimal";
import { ehUuid, erroAmigavel, MSG_ENDERECO_INVALIDO } from "@/lib/erroAmigavel";

const ROTA_AJUDA = "/dashboard/projetos/catalogo/[id]";

interface Servico {
  id: string;
  company_id: string;
  codigo: string | null;
  nome: string;
  descricao: string | null;
  especificacao_tecnica: string | null;
  norma_referencia: string | null;
  categoria: string | null;
  unidade: string | null;
  produtividade_unidade_dia: number | null;
  equipe_padrao: string | null;
  produtividade_pessoa: number | null;
  produtividade_base: "hora" | "dia" | null;
  jornada_horas_dia: number | null;
  equipe_pessoas: number | null;
  observacoes: string | null;
  ativo: boolean | null;
  is_publico: boolean | null;
  fork_from_publico_id: string | null;
  custo_unitario_total: number | null;
  custo_material: number | null;
  custo_mao_obra: number | null;
  custo_equipamento: number | null;
  custo_epi: number | null;
  custo_ferramentas: number | null;
  qtd_itens_bom: number | null;
}

interface ConfigBdi {
  bdi_total_pct: number | null;
  bdi_lucro_pct: number | null;
  margem_minima_pct: number | null;
  dias_uteis_mes?: number | null;
}

// Shape REAL devolvido por fn_projetos_servico_completo.preview (medido via MCP):
// { bdi_pct, custo_total, preco_venda, lucro_estimado }. O breakdown por componente
// (material/mão de obra/equipamento) NÃO vem aqui — vem do cache do próprio serviço.
interface Preview {
  custo_total: number | null;
  preco_venda: number | null;
  bdi_pct: number | null;
  lucro_estimado: number | null;
}

interface ValidacaoItem {
  severidade: "erro" | "alerta" | "info" | string;
  mensagem: string;
  campo?: string | null;
}

// A RPC devolve validacao como RESUMO de flags (não uma lista). Ex. real:
// { tem_material, tem_mao_obra, tem_produtividade, tem_custo_calculado, qtd_itens_bom }.
// Os avisos exibidos são DERIVADOS dessas flags (ver derivarValidacoes).
interface ValidacaoResumo {
  tem_material?: boolean;
  tem_mao_obra?: boolean;
  tem_produtividade?: boolean;
  tem_custo_calculado?: boolean;
  qtd_itens_bom?: number;
}

interface ServicoCompleto {
  servico: Servico;
  bom: BomLinha[];
  config: ConfigBdi | null;
  preview: Preview | null;
  // objeto de flags (o que a RPC realmente manda) OU lista pronta (defensivo,
  // caso a RPC evolua) — sempre normalizado por derivarValidacoes.
  validacao: ValidacaoResumo | ValidacaoItem[] | null;
}

// Transforma o resumo de flags em avisos legíveis. Nunca renderiza silêncio
// enganoso (RD-51): flag false vira aviso explícito; tudo ok vira lista vazia
// (ValidacaoCard mostra "Tudo certo"). Se um dia a RPC mandar a lista pronta,
// respeita a lista.
function derivarValidacoes(
  v: ValidacaoResumo | ValidacaoItem[] | null,
): ValidacaoItem[] {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  const itens: ValidacaoItem[] = [];
  // Composição flexível (CEO 18/11): o serviço pode ter um único tipo (só material, só MO, só equipamento/EPI).
  // Falta de um tipo é só informação, não alerta — não há obrigação de ter material + mão de obra juntos.
  if (v.tem_material === false)
    itens.push({ severidade: "info", mensagem: "Sem material na composição (ok se o serviço é só mão de obra, equipamento ou EPI)." });
  if (v.tem_mao_obra === false)
    itens.push({ severidade: "info", mensagem: "Sem mão de obra na composição (ok se o serviço é só material ou equipamento)." });
  if (v.tem_produtividade === false)
    itens.push({ severidade: "info", mensagem: "Produtividade/dia não informada — afeta prazo, não o preço." });
  if (v.tem_custo_calculado === false)
    itens.push({ severidade: "erro", mensagem: "Custo ainda não calculado. Edite o BOM para recalcular." });
  if (!v.qtd_itens_bom)
    itens.push({ severidade: "alerta", mensagem: "Nenhum item no BOM ainda." });
  return itens;
}

function fmtBRL(v: number | null | undefined) {
  if (v === null || v === undefined) return "—";
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function pct(v: number | null | undefined) {
  if (v === null || v === undefined) return "—";
  return `${v.toFixed(2)}%`;
}

export default function ServicoEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();

  const [data, setData] = useState<ServicoCompleto | null>(null);
  const [loading, setLoading] = useState(true);
  const [recalculando, setRecalculando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Código de referência do erro de abertura (id da URL): ajuda o suporte a localizar o registro.
  const [refErro, setRefErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  // Sinal p/ a tabela CPU recarregar quando o BOM muda (a CPU lê de fn_servico_composicao_detalhe).
  const [cpuReload, setCpuReload] = useState(0);

  // Edição inline metadados (commit no blur)
  const [edits, setEdits] = useState<Partial<Servico>>({});
  const [salvandoMeta, setSalvandoMeta] = useState(false);

  const carregar = useCallback(
    async (opts?: { soft?: boolean }) => {
      if (!id) return;
      // id que não é uuid (ex.: o literal "[id]") nem vai ao banco: mensagem do usuário, não erro de Postgres.
      if (!ehUuid(id)) {
        setErro(MSG_ENDERECO_INVALIDO);
        setRefErro(String(id));
        setLoading(false);
        return;
      }
      if (opts?.soft) setRecalculando(true);
      else setLoading(true);
      setErro(null);
      setRefErro(null);
      try {
        const supabase = supabaseBrowser();
        const { data: rpcData, error } = await supabase.rpc(
          "fn_projetos_servico_completo",
          { p_servico_id: id }
        );
        if (error) throw error;

        // RPC pode devolver objeto único ou array; quando o serviço não existe ela devolve { error: '...' }.
        const raw = (Array.isArray(rpcData) ? rpcData[0] : rpcData) as
          | (Partial<ServicoCompleto> & { error?: string })
          | null;
        if (!raw || raw.error || !raw.servico) {
          // Serviço inexistente/removido (RPC é SECURITY DEFINER: se não voltou, o id não existe mais).
          // Mensagem específica — não é "sem acesso" genérico — e guarda o código de referência p/ o suporte.
          setRefErro(id);
          throw { code: "P0001", message: "Este serviço não existe mais ou foi removido do catálogo. Volte à lista e abra um serviço atual." };
        }
        setData(raw as ServicoCompleto);
      } catch (e) {
        setErro(erroAmigavel(e, "Não foi possível carregar o serviço. Tente de novo."));
      } finally {
        setLoading(false);
        setRecalculando(false);
      }
    },
    [id]
  );

  useEffect(() => {
    carregar();
  }, [carregar]);

  const servico = data?.servico ?? null;
  const bom = data?.bom ?? [];
  const config = data?.config ?? null;
  const preview = data?.preview ?? null;
  // RPC manda validacao como OBJETO de flags — derivamos a lista de avisos.
  // (era `data?.validacao ?? []`, que deixava o objeto passar e quebrava no .map)
  const validacaoItens = useMemo(
    () => derivarValidacoes(data?.validacao ?? null),
    [data?.validacao],
  );

  // Breakdown por componente vem do cache do serviço (o preview traz só o total).
  const custoMaterial = servico?.custo_material ?? 0;
  const custoMaoObra = servico?.custo_mao_obra ?? 0;
  const custoEquipamento = servico?.custo_equipamento ?? 0;
  const custoEpi = servico?.custo_epi ?? 0;
  const custoFerramentas = servico?.custo_ferramentas ?? 0;
  const custoTotal =
    preview?.custo_total ??
    servico?.custo_unitario_total ??
    custoMaterial + custoMaoObra + custoEquipamento + custoEpi + custoFerramentas;

  // BDI autoritativo = o que a RPC calculou (preview.bdi_pct). Só cai pro config
  // se o preview faltar — nunca troca por um número de outra fonte em silêncio (RD-51).
  const bdiPct = preview?.bdi_pct ?? config?.bdi_total_pct ?? 0;
  const precoVenda = preview?.preco_venda ?? custoTotal * (1 + (bdiPct ?? 0) / 100);
  const margemMinima = config?.margem_minima_pct ?? null;

  // Material na composição, mas custo R$ 0: os produtos/insumos não têm preço de custo cadastrado,
  // então o material não soma no custo total (chamado #11274 — "o custo só puxa da mão de obra").
  // Avisa em linguagem do usuário em vez de mostrar um total baixo em silêncio (RD-98).
  const validacaoResumo =
    data?.validacao && !Array.isArray(data.validacao) ? data.validacao : null;
  const materialSemCusto = (validacaoResumo?.tem_material ?? false) && custoMaterial === 0;

  function pctOf(v: number, total: number) {
    if (!total) return 0;
    return (v / total) * 100;
  }

  function handleEdit(key: keyof Servico, valor: any) {
    setEdits((prev) => ({ ...prev, [key]: valor }));
  }

  function valorAtual<K extends keyof Servico>(key: K): Servico[K] | undefined {
    if (key in edits) return edits[key] as Servico[K];
    return servico ? servico[key] : undefined;
  }

  async function salvarMetadados() {
    if (!servico) return;
    if (Object.keys(edits).length === 0) {
      setAviso("Nenhuma alteração para salvar");
      setTimeout(() => setAviso(null), 2000);
      return;
    }
    // Obrigatórios (NOT NULL no banco): validar ANTES de enviar e nunca mostrar erro cru de Postgres.
    const obrigatorios: { k: keyof Servico; msg: string }[] = [
      { k: "codigo", msg: "Informe o código do serviço." },
      { k: "nome", msg: "Informe o nome do serviço." },
      { k: "unidade", msg: "Informe a unidade de medida do serviço (m², m, un)." },
    ];
    for (const { k, msg } of obrigatorios) {
      if (k in edits && !String((edits as any)[k] ?? "").trim()) {
        setErro(msg);
        setTimeout(() => setErro(null), 5000);
        return;
      }
    }
    // Faixas válidas (CHECK no banco): jornada 0 < h ≤ 24 e base de produção por 'dia'/'hora'.
    // Validar ANTES de enviar evita o 23514 cru ("algum valor está fora do permitido. confira os
    // campos") — chamado #11035 (Tryo): ao editar o serviço duplicado, jornada/produção fora da
    // faixa mostrava erro sem dizer QUAL campo corrigir (RD-98: erro em linguagem do usuário).
    if ("jornada_horas_dia" in edits) {
      const j = (edits as any).jornada_horas_dia;
      const jn = j === "" || j === null || j === undefined ? NaN : Number(j);
      if (!Number.isFinite(jn) || jn <= 0 || jn > 24) {
        setErro("Informe a jornada entre 0 e 24 horas por dia (ex.: 8).");
        setTimeout(() => setErro(null), 5000);
        return;
      }
    }
    if ("produtividade_base" in edits) {
      const b = String((edits as any).produtividade_base ?? "");
      if (b !== "dia" && b !== "hora") {
        setErro("A produção deve ser por dia ou por hora.");
        setTimeout(() => setErro(null), 5000);
        return;
      }
    }
    setSalvandoMeta(true);
    setErro(null);
    try {
      const supabase = supabaseBrowser();
      // Sanitizar valores numéricos
      const payload: Record<string, any> = { ...edits };
      if ("produtividade_unidade_dia" in payload) {
        const v = payload.produtividade_unidade_dia;
        payload.produtividade_unidade_dia =
          v === "" || v === null || v === undefined ? null : Number(v);
      }
      const { error } = await supabase
        .from("projetos_servicos")
        .update(payload)
        .eq("id", servico.id);
      if (error) throw error;
      setEdits({});
      setAviso("Alterações salvas");
      setTimeout(() => setAviso(null), 3000);
      await carregar({ soft: true });
    } catch (e: any) {
      // Nunca expor mensagem crua do banco (RD-51): traduzir para linguagem do usuário.
      // Lê message + details (o nome da constraint costuma vir em details) para identificar o motivo real.
      const raw = `${String(e?.message ?? "")} ${String(e?.details ?? "")}`;
      const code = String(e?.code ?? "");
      // Código duplicado por empresa (índice único projetos_servicos_codigo_unico). Caminho do chamado #11470:
      // duplicar serviço gera código "-COPIA"; ao editar o código para um já existente, o UPDATE cai em 23505 e
      // antes mostrava só "Não foi possível salvar", sem dizer o porquê (RD-98: erro em linguagem do usuário).
      const codigoDuplicado =
        /projetos_servicos_codigo_unico/i.test(raw) ||
        (code === "23505" && /duplicate key|já existe|chave duplicada/i.test(raw));
      // 23514 (check) / 23502 na jornada: traduzir o constraint cru para linguagem do usuário,
      // apontando o campo exato (chamado #11035 · RD-98). Antes caía no genérico "Não foi possível".
      const jornadaFora =
        /projetos_servicos_jornada_check/i.test(raw) ||
        (code === "23502" && /jornada_horas_dia/i.test(raw));
      const baseFora = /produtividade_base_check/i.test(raw);
      setErro(
        codigoDuplicado
          ? "Já existe um serviço com esse código nesta empresa. Troque o código e salve de novo."
          : jornadaFora
            ? "Informe a jornada entre 0 e 24 horas por dia (ex.: 8)."
            : baseFora
              ? "A produção deve ser por dia ou por hora."
              : /unidade/i.test(raw)
                ? "Informe a unidade de medida do serviço (m², m, un)."
                : /violates not-null|null value in column/i.test(raw)
                  ? "Preencha os campos obrigatórios: código, nome e unidade."
                  : "Não foi possível salvar. Tente novamente.",
      );
    } finally {
      setSalvandoMeta(false);
    }
  }

  if (loading) {
    return (
      <main className="mx-auto max-w-7xl px-6 py-20 text-center">
        <Loader2 className="mx-auto animate-spin text-[#C8941A]" size={28} />
        <p className="mt-3 text-sm text-[#3D2314]/60">Carregando serviço…</p>
      </main>
    );
  }

  if (erro && !servico) {
    return (
      <main className="mx-auto max-w-3xl px-6 py-20">
        <div
          data-testid="catalogo-servico-erro"
          className="mx-auto max-w-md rounded-2xl border border-[#3D2314]/10 bg-white p-8 text-center shadow-sm"
        >
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#C8941A]/10 text-[#C8941A]">
            <AlertTriangle size={22} />
          </div>
          <h1
            className="mb-2 text-[#3D2314]"
            style={{ fontFamily: "Fraunces, Georgia, serif", fontSize: 20, fontWeight: 400 }}
          >
            Não foi possível abrir este serviço
          </h1>
          <p className="mb-4 text-sm leading-relaxed text-[#3D2314]/60">{erro}</p>
          {refErro && (
            <p
              data-testid="catalogo-servico-erro-ref"
              className="mb-6 font-mono text-xs text-[#3D2314]/40"
            >
              Código de referência: {refErro}
            </p>
          )}
          <button
            onClick={() => router.push("/dashboard/projetos/catalogo")}
            data-testid="catalogo-servico-erro-voltar"
            className="inline-flex items-center gap-2 rounded-lg bg-[#3D2314] px-5 py-2.5 text-sm font-medium text-[#FAF7F2] hover:bg-[#3D2314]/90"
          >
            <ArrowLeft size={14} /> Voltar ao catálogo
          </button>
        </div>
      </main>
    );
  }

  if (!servico) return null;

  const dirty = Object.keys(edits).length > 0;
  const isFork = !!servico.fork_from_publico_id;

  return (
    <main className="mx-auto max-w-7xl px-6 py-6">
      {/* Top bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={() => router.push("/dashboard/projetos/catalogo")}
          className="inline-flex items-center gap-2 text-sm text-[#3D2314]/60 hover:text-[#3D2314]"
        >
          <ArrowLeft size={14} /> Voltar ao catálogo
        </button>
        <div className="flex items-center gap-2">
          {recalculando && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C8941A]/15 px-3 py-1 text-xs font-medium uppercase tracking-wider text-[#C8941A]">
              <Loader2 size={12} className="animate-spin" />
              Recalculando…
            </span>
          )}
          <button
            onClick={salvarMetadados}
            disabled={!dirty || salvandoMeta}
            className="inline-flex items-center gap-2 rounded-lg bg-[#3D2314] px-4 py-2 text-sm font-medium text-[#FAF7F2] hover:bg-[#3D2314]/90 disabled:opacity-40"
          >
            {salvandoMeta ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Salvar
          </button>
        </div>
      </div>

      {erro && (
        <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{erro}</div>
      )}
      {aviso && (
        <div className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          ✓ {aviso}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Coluna Esquerda: Header + BOM (60%) */}
        <div className="lg:col-span-3">
          {/* Header editável */}
          <div className="mb-5 rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
            <h1 className="mb-2 text-xl font-medium text-[#3D2314] sm:text-2xl" style={{ fontFamily: "ui-serif,Georgia,serif" }}>
              {servico.nome || "Serviço sem nome"}
              {servico.codigo && (
                <span className="ml-2 align-middle font-mono text-sm font-normal text-[#3D2314]/50">{servico.codigo}</span>
              )}
            </h1>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {isFork && (
                <span className="rounded-full bg-[#3D2314]/8 px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#3D2314]/60">
                  biblioteca
                </span>
              )}
              {servico.ativo === false && (
                <span className="rounded-full bg-[#3D2314]/8 px-2 py-0.5 text-[10px] uppercase tracking-wider text-[#3D2314]/60">
                  inativo
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div data-ajuda="projetos.catalogo.servico.codigo">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Código
                  <AjudaCampo chave="projetos.catalogo.servico.codigo" rota={ROTA_AJUDA} />
                </label>
                <input
                  type="text"
                  value={(valorAtual("codigo") as string) ?? ""}
                  onChange={(e) => handleEdit("codigo", e.target.value)}
                  placeholder="SERV-001"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              <div data-ajuda="projetos.catalogo.servico.nome" className="md:col-span-2">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Nome do serviço
                  <AjudaCampo chave="projetos.catalogo.servico.nome" rota={ROTA_AJUDA} />
                </label>
                <input
                  type="text"
                  value={(valorAtual("nome") as string) ?? ""}
                  onChange={(e) => handleEdit("nome", e.target.value)}
                  placeholder="Ex: Forro de gesso liso 12mm"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-sm font-medium !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
              <div data-ajuda="projetos.catalogo.servico.categoria">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Categoria
                  <AjudaCampo chave="projetos.catalogo.servico.categoria" rota={ROTA_AJUDA} />
                </label>
                <input
                  type="text"
                  value={(valorAtual("categoria") as string) ?? ""}
                  onChange={(e) => handleEdit("categoria", e.target.value)}
                  placeholder="Forros"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              <div data-ajuda="projetos.catalogo.servico.unidade">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Unidade
                  <AjudaCampo chave="projetos.catalogo.servico.unidade" rota={ROTA_AJUDA} />
                </label>
                {/* CEO 26/11: oferece o catálogo universal de unidades (qualquer ramo); segue aceitando texto livre */}
                <input
                  type="text"
                  list="unidades-medida-hub"
                  value={(valorAtual("unidade") as string) ?? ""}
                  onChange={(e) => handleEdit("unidade", e.target.value)}
                  placeholder="m², m³, m, ponto, kg, un…"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
                <datalist id="unidades-medida-hub">
                  {UNIDADES_MEDIDA.map((u) => (<option key={u.value} value={u.value}>{u.label}</option>))}
                </datalist>
              </div>
              <div data-ajuda="projetos.catalogo.servico.produtividade">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Produtividade /dia
                  <AjudaCampo chave="projetos.catalogo.servico.produtividade" rota={ROTA_AJUDA} />
                  {/* F2 (CEO 03/12, Tryo): produtividade no valor padrão (8) ou não informada é premissa
                      a confirmar — o CPU calculado sobre ela ainda não é confiável. Selo "a confirmar" (amarelo). */}
                  {(valorAtual("produtividade_unidade_dia") == null ||
                    Number(valorAtual("produtividade_unidade_dia")) === 8) && (
                    <span
                      className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium normal-case text-amber-700"
                      title="Produtividade no valor padrão (8) ou não informada — confirme a produção real antes de usar no custo da mão de obra."
                    >
                      a confirmar
                    </span>
                  )}
                </label>
                <CampoDecimal
                  step="0.01"
                  value={valorAtual("produtividade_unidade_dia") as number | null}
                  onChange={(n) => handleEdit("produtividade_unidade_dia", n)}
                  placeholder="20"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-right font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              <div data-ajuda="projetos.catalogo.servico.equipe">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Equipe padrão
                  <AjudaCampo chave="projetos.catalogo.servico.equipe" rota={ROTA_AJUDA} />
                </label>
                <input
                  type="text"
                  value={(valorAtual("equipe_padrao") as string) ?? ""}
                  onChange={(e) => handleEdit("equipe_padrao", e.target.value)}
                  placeholder="1 oficial + 1 ajudante"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              {/* Mão de obra por pessoa (CEO 26/11): produção por pessoa × nº pessoas (o sistema multiplica) */}
              <div data-ajuda="projetos.catalogo.servico.produtividade_pessoa">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Produção por pessoa
                  <AjudaCampo chave="projetos.catalogo.servico.produtividade_pessoa" rota={ROTA_AJUDA} />
                </label>
                <CampoDecimal
                  step="0.01"
                  value={valorAtual("produtividade_pessoa") as number | null}
                  onChange={(n) => handleEdit("produtividade_pessoa", n)}
                  placeholder="3"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-right font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              <div data-ajuda="projetos.catalogo.servico.produtividade_base">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Por hora ou dia
                  <AjudaCampo chave="projetos.catalogo.servico.produtividade_base" rota={ROTA_AJUDA} />
                </label>
                <select
                  value={(valorAtual("produtividade_base") as string) ?? "dia"}
                  onChange={(e) => handleEdit("produtividade_base", e.target.value)}
                  aria-label="Produção por pessoa é por hora ou por dia"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-sm !text-[#3D2314] focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                >
                  <option value="dia">por dia</option>
                  <option value="hora">por hora</option>
                </select>
              </div>
              <div data-ajuda="projetos.catalogo.servico.equipe_pessoas">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Nº de pessoas
                  <AjudaCampo chave="projetos.catalogo.servico.equipe_pessoas" rota={ROTA_AJUDA} />
                </label>
                <CampoDecimal
                  step="0.5"
                  value={valorAtual("equipe_pessoas") as number | null}
                  onChange={(n) => handleEdit("equipe_pessoas", n)}
                  placeholder="8"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-right font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
              <div data-ajuda="projetos.catalogo.servico.jornada_horas_dia">
                <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                  Jornada (h/dia)
                  <AjudaCampo chave="projetos.catalogo.servico.jornada_horas_dia" rota={ROTA_AJUDA} />
                </label>
                <CampoDecimal
                  step="0.5"
                  value={valorAtual("jornada_horas_dia") as number | null}
                  onChange={(n) => handleEdit("jornada_horas_dia", n)}
                  placeholder="8"
                  className="w-full rounded-lg !border !border-[#3D2314]/12 !bg-white px-3 py-2 text-right font-mono text-sm !text-[#3D2314] placeholder:!text-[#3D2314]/40 focus:!border-[#C8941A] focus:outline-none focus:ring-2 focus:ring-[#C8941A]/20 transition-colors"
                />
              </div>
            </div>

            <div data-ajuda="projetos.catalogo.servico.descricao" className="mt-3">
              <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                Descrição
                <AjudaCampo chave="projetos.catalogo.servico.descricao" rota={ROTA_AJUDA} />
              </label>
              <textarea
                value={(valorAtual("descricao") as string) ?? ""}
                onChange={(e) => handleEdit("descricao", e.target.value)}
                rows={2}
                placeholder="Detalhes do serviço, especificações técnicas, condições…"
                className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm focus:border-[#C8941A] focus:outline-none"
              />
            </div>

            {/* Memorial descritivo (§315 C-2): "como" (especificação técnica) e "norma". O "o que" é a
                descrição acima e o "material" é a composição (BOM) abaixo. */}
            <div data-ajuda="projetos.catalogo.servico.especificacao_tecnica" className="mt-3">
              <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                Especificação técnica
                <AjudaCampo chave="projetos.catalogo.servico.especificacao_tecnica" rota={ROTA_AJUDA} />
              </label>
              <textarea
                value={(valorAtual("especificacao_tecnica") as string) ?? ""}
                onChange={(e) => handleEdit("especificacao_tecnica", e.target.value)}
                rows={3}
                placeholder="Como o serviço é executado: método, sequência, materiais e cuidados técnicos…"
                className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm focus:border-[#C8941A] focus:outline-none"
              />
            </div>

            <div data-ajuda="projetos.catalogo.servico.norma_referencia" className="mt-3">
              <label className="mb-1 flex items-center text-xs uppercase tracking-wider text-[#3D2314]/60">
                Norma de referência
                <AjudaCampo chave="projetos.catalogo.servico.norma_referencia" rota={ROTA_AJUDA} />
              </label>
              <input
                type="text"
                value={(valorAtual("norma_referencia") as string) ?? ""}
                onChange={(e) => handleEdit("norma_referencia", e.target.value)}
                placeholder="Ex.: ABNT NBR 13753; ABNT NBR 15575"
                className="w-full rounded-lg border border-[#3D2314]/12 bg-white px-3 py-2 text-sm focus:border-[#C8941A] focus:outline-none"
              />
            </div>
          </div>

          {/* BOM */}
          <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2
                className="text-base font-medium text-[#3D2314]"
                style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
              >
                Composição (BOM)
              </h2>
              <p className="text-xs text-[#3D2314]/60">
                Material · Mão de obra · Equipamento
              </p>
            </div>
            <BomEditor
              servicoId={servico.id}
              companyId={servico.company_id}
              bom={bom}
              onChange={() => { carregar({ soft: true }); setCpuReload((n) => n + 1); }}
              produtividade={servico.produtividade_unidade_dia}
              equipePadrao={servico.equipe_padrao}
              unidadeServico={servico.unidade}
              diasUteisMes={config?.dias_uteis_mes ?? 22}
              produtividadePessoa={servico.produtividade_pessoa}
              produtividadeBase={servico.produtividade_base}
              equipePessoas={servico.equipe_pessoas}
              jornadaHorasDia={servico.jornada_horas_dia}
              onProdutividadeServico={async (v) => {
                // #catalogo-calculo-salvo: os inputs do card já ficam POR LINHA no BOM (via fn_bom_item_calculo_salvar).
                // Este update é só o ESPELHO LEGADO no serviço — e agora com checagem de erro, nunca silencioso (causa #1).
                if (!servico) return;
                const supabase = supabaseBrowser();
                const { error } = await supabase.from("projetos_servicos").update({
                  produtividade_pessoa: v.produtividade_pessoa,
                  produtividade_base: v.produtividade_base,
                  equipe_pessoas: v.equipe_pessoas,
                  jornada_horas_dia: v.jornada_horas_dia,
                }).eq("id", servico.id);
                if (error) { setErro(erroAmigavel(error, "Não foi possível espelhar a produtividade no serviço.")); return; }
                await carregar({ soft: true });
              }}
            />
          </div>
        </div>

        {/* Coluna Direita: Resumo sticky (40%) */}
        <aside className="lg:col-span-2">
          <div className="sticky top-6 space-y-4">
            {/* Composição de Custo */}
            <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
              <h3
                className="mb-3 text-sm font-medium uppercase tracking-wider text-[#3D2314]/60"
                style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
              >
                Composição de Custo
              </h3>
              <div className="space-y-2">
                <LinhaComposicao
                  icon={Package}
                  cor="emerald"
                  label="Material"
                  valor={custoMaterial}
                  pct={pctOf(custoMaterial, custoTotal)}
                  chave="projetos.catalogo.cpu.custo_material"
                />
                <LinhaComposicao
                  icon={HardHat}
                  cor="blue"
                  label="Mão de obra"
                  valor={custoMaoObra}
                  pct={pctOf(custoMaoObra, custoTotal)}
                  chave="projetos.catalogo.cpu.custo_mao_obra"
                />
                <LinhaComposicao
                  icon={Wrench}
                  cor="purple"
                  label="Equipamento"
                  valor={custoEquipamento}
                  pct={pctOf(custoEquipamento, custoTotal)}
                  chave="projetos.catalogo.cpu.custo_equipamento"
                />
                <LinhaComposicao
                  icon={ShieldCheck}
                  cor="amber"
                  label="EPI"
                  valor={custoEpi}
                  pct={pctOf(custoEpi, custoTotal)}
                  chave="projetos.catalogo.cpu.custo_epi"
                />
                <LinhaComposicao
                  icon={Hammer}
                  cor="slate"
                  label="Ferramentas"
                  valor={custoFerramentas}
                  pct={pctOf(custoFerramentas, custoTotal)}
                  chave="projetos.catalogo.cpu.custo_ferramentas"
                />
              </div>
              <div className="mt-3 border-t border-[#3D2314]/8 pt-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-[#3D2314]">
                    Custo unitário
                    <AjudaCampo chave="projetos.catalogo.cpu.custo_total" rota={ROTA_AJUDA} />
                  </span>
                  <span className="font-mono text-base font-medium text-[#3D2314]">
                    {fmtBRL(custoTotal)}
                  </span>
                </div>
                {servico.unidade && (
                  <p className="mt-0.5 text-right text-xs text-[#3D2314]/60">
                    por {servico.unidade}
                  </p>
                )}
                {materialSemCusto && (
                  <p className="mt-3 rounded-lg bg-yellow-50 px-3 py-2 text-xs text-yellow-800">
                    Há material na composição, mas o custo dele está R$ 0,00 — por isso o custo total só
                    soma a mão de obra. Cadastre o preço de custo dos produtos/insumos usados para o
                    material entrar na conta.
                  </p>
                )}
              </div>
            </div>

            {/* Preço de Venda */}
            <div className="rounded-2xl border border-[#C8941A]/30 bg-gradient-to-br from-white to-[#C8941A]/5 p-5 shadow-sm">
              <h3
                className="mb-3 text-sm font-medium uppercase tracking-wider text-[#3D2314]/60"
                style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
              >
                Preço de Venda
              </h3>
              <div className="space-y-1.5 text-sm">
                <div className="flex items-center justify-between text-[#3D2314]/70">
                  <span className="inline-flex items-center gap-1">
                    Custo
                    <AjudaCampo chave="projetos.catalogo.cpu.custo_total" rota={ROTA_AJUDA} />
                  </span>
                  <span className="font-mono">{fmtBRL(custoTotal)}</span>
                </div>
                <div className="flex items-center justify-between text-[#3D2314]/70">
                  <span className="inline-flex items-center gap-1">
                    BDI aplicado
                    <AjudaCampo chave="projetos.catalogo.cpu.bdi" rota={ROTA_AJUDA} />
                  </span>
                  <span className="font-mono">{pct(bdiPct)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => router.push("/dashboard/projetos/configuracoes?aba=precificacao")}
                  className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-[#C8941A] hover:text-[#9c7214] hover:underline"
                  title="Onde o BDI é definido: Projetos · Configurações · Precificação"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Configurar BDI (Precificação)
                </button>
              </div>
              <div className="mt-3 border-t border-[#C8941A]/20 pt-3">
                <div className="flex items-baseline justify-between">
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-[#3D2314]">
                    Preço final
                    <AjudaCampo chave="projetos.catalogo.cpu.preco_venda" rota={ROTA_AJUDA} />
                  </span>
                  <span
                    className="font-mono text-2xl font-medium text-[#3D2314]"
                    style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
                  >
                    {fmtBRL(precoVenda)}
                  </span>
                </div>
                {servico.unidade && (
                  <p className="mt-0.5 text-right text-xs text-[#3D2314]/60">
                    por {servico.unidade}
                  </p>
                )}
              </div>
              {margemMinima != null && bdiPct != null && bdiPct < margemMinima && (
                <p className="mt-3 rounded-lg bg-yellow-50 px-3 py-2 text-xs text-yellow-800">
                  BDI ({pct(bdiPct)}) abaixo da margem mínima ({pct(margemMinima)})
                </p>
              )}
            </div>

            {/* Validações */}
            <ValidacaoCard itens={validacaoItens} />
          </div>
        </aside>
      </div>

      {/* Composição de Preço Unitário (CPU) completa — padrão de mercado, genérica */}
      <ComposicaoCpu servicoId={servico.id} companyId={servico.company_id} reloadKey={cpuReload} rotaAjuda={ROTA_AJUDA} />
    </main>
  );
}

function LinhaComposicao({
  icon: Icon,
  cor,
  label,
  valor,
  pct,
  chave,
}: {
  icon: typeof Package;
  cor: "emerald" | "blue" | "purple" | "amber" | "slate";
  label: string;
  valor: number;
  pct: number;
  chave?: string;
}) {
  const corChip =
    cor === "emerald"
      ? "bg-emerald-50 text-emerald-700"
      : cor === "blue"
        ? "bg-blue-50 text-blue-700"
        : cor === "purple"
          ? "bg-purple-50 text-purple-700"
          : cor === "amber"
            ? "bg-amber-50 text-amber-700"
            : "bg-slate-100 text-slate-700";
  const corBarra =
    cor === "emerald"
      ? "bg-emerald-500"
      : cor === "blue"
        ? "bg-blue-500"
        : cor === "purple"
          ? "bg-purple-500"
          : cor === "amber"
            ? "bg-amber-500"
            : "bg-slate-500";
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="inline-flex items-center gap-2 text-[#3D2314]/80">
          <span
            className={`inline-flex h-6 w-6 items-center justify-center rounded-full ${corChip}`}
          >
            <Icon size={12} />
          </span>
          {label}
          {chave && <AjudaCampo chave={chave} rota={ROTA_AJUDA} />}
        </span>
        <span className="font-mono text-[#3D2314]">{fmtBRL(valor)}</span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#3D2314]/8">
          <div
            className={`h-full ${corBarra}`}
            style={{ width: `${Math.min(100, pct).toFixed(1)}%` }}
          />
        </div>
        <span className="w-12 text-right text-xs text-[#3D2314]/50">
          {pct.toFixed(1)}%
        </span>
      </div>
    </div>
  );
}

function ValidacaoCard({ itens }: { itens: ValidacaoItem[] }) {
  if (!itens || itens.length === 0) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 shadow-sm">
        <div className="flex items-start gap-2">
          <CheckCircle2 size={18} className="mt-0.5 text-emerald-600" />
          <div>
            <h3 className="text-sm font-medium text-emerald-900">Tudo certo</h3>
            <p className="mt-0.5 text-xs text-emerald-800/80">
              Nenhum problema detectado neste serviço.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[#3D2314]/8 bg-white p-5 shadow-sm">
      <h3
        className="mb-3 text-sm font-medium uppercase tracking-wider text-[#3D2314]/60"
        style={{ fontFamily: "var(--ps-font-body)", fontStyle: "normal" }}
      >
        Validações
      </h3>
      <ul className="space-y-2">
        {itens.map((item, idx) => {
          const sev = (item.severidade || "info").toLowerCase();
          const Icon =
            sev === "erro" ? AlertTriangle : sev === "alerta" ? AlertTriangle : Info;
          const cor =
            sev === "erro"
              ? "text-red-600 bg-red-50"
              : sev === "alerta"
                ? "text-yellow-700 bg-yellow-50"
                : "text-blue-700 bg-blue-50";
          return (
            <li
              key={idx}
              className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${cor}`}
            >
              <Icon size={14} className="mt-0.5 shrink-0" />
              <span>{item.mensagem}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
