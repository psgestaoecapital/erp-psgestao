// src/app/dashboard/projetos/frota/page.tsx
// Hub · Controle de frota (chamado #5166, FC/FCR; evolução #5175). Uma tela só (RD-99): cards da frota com os alertas de
// manutenção, custo e documentos; cadastro do veículo com o plano preventivo (a cada quantos km) e os dados extras na
// mesma tela; dentro do veículo, as abas Custos, Documentos (IPVA, seguro, licenciamento) e Manutenções.
// SPEC v2 · PR-F1 "Frota que se alimenta sozinha": o km atual anda sozinho (rastreador, hodômetro dos abastecimentos,
// viagens, manutenções ou o km informado na Tabela — RPC fn_hub_frota_indicadores devolve km_fonte/km_atualizado_em);
// os custos chegam da fonte do financeiro da empresa (fn_frota_importar_despesas); manutenção por item (checklist).
// Semáforo (verde/amarelo/vermelho), ficha em % e custo por km calculados no banco. Anexos no bucket privado frota-anexos.
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useCompanyIds } from "@/lib/useCompanyIds";
import { AjudaCampo } from "@/components/ajuda/AjudaCampo";
import { CampoMoeda } from "@/components/comum/CampoMoeda";
import { numeroParaMoeda } from "@/lib/moeda-mascara";
import { RelatoriosFrota } from "@/components/frota/RelatoriosFrota";
import { TabelaFrota } from "@/components/frota/TabelaFrota";
import { SugestoesPlaca } from "@/components/frota/SugestoesPlaca";
import { USOS, avisoKmInformado } from "@/components/frota/frota-comum";
import { AvisoRepousoMotorista2141 } from "@/components/frota/AvisoRepousoMotorista2141";
import { erroAmigavel, ErroUsuario } from "@/lib/erroAmigavel";

const ROTA = "/dashboard/projetos/frota";
const BUCKET_ANEXOS = "frota-anexos";
const ANEXO_MAX = 10 * 1024 * 1024;
const ANEXO_TIPOS = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
const ESP = "#3D2314", BRANCO = "#FFFFFF", BD = "#E7DED3", TXM = "#6B5D4F", BG = "#F7F3EC";
const COR = { vermelho: "#B91C1C", amarelo: "#B45309", verde: "#166534", sem_plano: "#8A7D6E", sem_doc: "#8A7D6E" } as const;
const FUNDO = { vermelho: "#FEE2E2", amarelo: "#FEF3C7", verde: "#DCFCE7", sem_plano: "#EFEAE2", sem_doc: "#EFEAE2" } as const;
const ROTULO = { vermelho: "Vencida", amarelo: "Perto", verde: "Em dia", sem_plano: "Sem plano", sem_doc: "Sem documento" } as const;
const TIPOS = [["carro", "Carro"], ["caminhonete", "Caminhonete"], ["caminhao", "Caminhão"], ["moto", "Moto"]] as const;
const COMBUSTIVEIS = ["Diesel", "Gasolina", "Flex", "Etanol", "Elétrico"];
const CAMBIOS = ["Manual", "Automático"];
const CATEGORIAS = [
  ["manutencao", "Manutenção"], ["pneu", "Pneu"], ["combustivel", "Combustível"], ["ipva", "IPVA"],
  ["licenciamento", "Licenciamento"], ["seguro", "Seguro"], ["multa", "Multa"], ["documentacao", "Documentação"], ["outro", "Outro"],
] as const;
const TIPOS_DOC = [
  ["ipva", "IPVA"], ["seguro", "Seguro"], ["licenciamento", "Licenciamento"], ["tacografo", "Tacógrafo (aferição)"],
  ["licenca_sanitaria", "Licença sanitária"], ["antt", "ANTT (RNTRC)"], ["outro", "Outro"],
] as const;
// SPEC v2 1.2: um item por linha do plano (vários por veículo). Texto livre continua aceito.
const SUGESTOES = [
  "Revisão", "Revisão de garantia", "Óleo do motor", "Óleo da caixa", "Óleo do diferencial", "Filtro de óleo", "Filtro de combustível", "Filtro de ar",
  "Pneus", "Freios", "Correia", "Arrefecimento", "Equipamento de frio",
];
// O "?" da especificação dos 3 óleos usa os textos já semeados no chamado #11433; os demais, o texto geral.
const AJUDA_ESPEC: Record<string, string> = {
  "óleo do motor": "projetos.frota.oleo_motor", "óleo da caixa": "projetos.frota.oleo_cambio", "óleo do diferencial": "projetos.frota.oleo_diferencial",
};
const chaveEspec = (tipo: string) => AJUDA_ESPEC[tipo.trim().toLowerCase()] ?? "projetos.frota.especificacao";
const FONTE_KM: Record<string, string> = {
  rastreador: "rastreador", abastecimento: "abastecimento", viagem: "viagem", manutencao: "manutenção", informado: "informado", inicial: "km inicial",
};

type Status = keyof typeof COR;
type Plano = {
  id: string; tipo: string; intervalo_km: number | null; ultimo_km: number; proxima_km: number | null; km_para_proxima: number | null;
  status: "verde" | "amarelo" | "vermelho"; especificacao: string | null; intervalo_dias: number | null; ultimo_data: string | null;
  proxima_data: string | null; dias_para_proxima: number | null;
};
type FichaItem = { chave: string; rotulo: string; ok: boolean };
type Doc = { id: string; tipo: string; vencimento: string; valor: number | null; anexo_path: string | null; dias: number; status: Status };
type Veiculo = {
  id: string; placa: string; modelo: string | null; marca: string | null; ano: number | null; tipo: string;
  km_atual: number; km_percorrido: number; litros: number; consumo_km_l: number | null;
  custo_manutencao: number; custo_combustivel: number; custo_total: number; custo_por_km: number | null;
  status_geral: Status; vencidos: number; amarelos: number; planos: Plano[];
  status_docs: Status; docs_vencidos: number; docs_amarelos: number; documentos: Doc[];
  km_fonte: string; km_atualizado_em: string | null; km_informado: number | null; km_informado_em: string | null;
  combustivel: string | null; capacidade_kg: number | null; valor_aquisicao: number | null; data_entrada: string | null;
  vida_util_anos: number | null; valor_residual: number | null; uso: string | null;
  financiamento_parcela: number | null; financiamento_fim: string | null;
  ficha_pct: number | null; ficha: FichaItem[];
};
type Resumo = {
  total_veiculos: number; veiculos_vencidos: number; consumo_medio_frota: number | null;
  documentos_vencidos: number; custo_total_frota: number; custo_por_km_frota: number | null;
  custo_sem_veiculo: number; custos_sugeridos: number; placas_sugeridas: number; fonte_custos: "ge" | "atak";
};
type Registro = {
  id: string; tipo: string; data: string; km_na_manutencao: number; valor: number | null; fornecedor: string | null; descricao: string | null;
  anexo_path: string | null; especificacao: string | null; litros: number | null;
};
type Custo = {
  id: string; categoria: string; descricao: string | null; valor: number; fornecedor_nome: string | null; data_custo: string;
  documento: string | null; anexo_path: string | null; entra_base_fiscal: boolean;
  litros: number | null; hodometro: number | null; origem: string; ref_externa: string | null;
};
type Form = { placa: string; modelo: string; marca: string; ano: string; tipo: string; km_inicial: string; chassi: string; renavam: string; observacao: string };
type Extra = {
  versao: string; cor: string; combustivel: string; cambio: string; potencia_cv: string; lugares: string; ncm: string;
  valor_aquisicao: string; data_entrada: string; fornecedor_nome: string; crlv_path: string; tem_manual: boolean; tem_chave_reserva: boolean;
  // Logística (épico FRIOESTE PR-2): capacidade de carga e base da depreciação, usados no motor de custo da logística.
  capacidade_kg: string; vida_util_anos: string; valor_residual: string;
  // SPEC v2 1.5: só campos que alimentam um número
  uso: string; financiamento_parcela: string; financiamento_fim: string;
};
type PlanoForm = { id?: string; tipo: string; intervalo_km: string; intervalo_dias: string; ultimo_km: string; ultimo_data: string; especificacao: string };
type CustoForm = {
  categoria: string; valor: string; data_custo: string; descricao: string; fornecedor_nome: string; documento: string; entra_base_fiscal: boolean;
  litros: string; hodometro: string;
};
type DocForm = { tipo: string; vencimento: string; valor: string };

const FORM_VAZIO: Form = { placa: "", modelo: "", marca: "", ano: "", tipo: "carro", km_inicial: "", chassi: "", renavam: "", observacao: "" };
const EXTRA_VAZIO: Extra = {
  versao: "", cor: "", combustivel: "", cambio: "", potencia_cv: "", lugares: "", ncm: "", valor_aquisicao: "", data_entrada: "",
  fornecedor_nome: "", crlv_path: "", tem_manual: false, tem_chave_reserva: false,
  capacidade_kg: "", vida_util_anos: "", valor_residual: "",
  uso: "", financiamento_parcela: "", financiamento_fim: "",
};
const PLANO_VAZIO: PlanoForm = { tipo: "", intervalo_km: "", intervalo_dias: "", ultimo_km: "", ultimo_data: "", especificacao: "" };
const CUSTO_VAZIO: CustoForm = { categoria: "manutencao", valor: "", data_custo: "", descricao: "", fornecedor_nome: "", documento: "", entra_base_fiscal: false, litros: "", hodometro: "" };
const DOC_VAZIO: DocForm = { tipo: "ipva", vencimento: "", valor: "" };

const num = (n: number | null | undefined) => (n == null ? "—" : Math.round(Number(n)).toLocaleString("pt-BR"));
const kmL = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km/l`);
const moeda = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
const dataBR = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
// Quanto falta para o item do plano: km e/ou dias (vence pelo que vier primeiro).
function faltaPlano(p: Plano): string {
  const partes: string[] = [];
  if (p.km_para_proxima != null) partes.push(p.km_para_proxima <= 0 ? `passou ${num(-p.km_para_proxima)} km` : `faltam ${num(p.km_para_proxima)} km`);
  if (p.dias_para_proxima != null) partes.push(p.dias_para_proxima <= 0 ? `venceu há ${-p.dias_para_proxima} dia(s)` : `${p.dias_para_proxima} dia(s)`);
  return partes.join(" · ") || "—";
}
// Valor digitado em reais ("1.250,00") vira o decimal que o banco aceita ("1250.00").
// #6874: aceita o campo mascarado (R$) — tira "R$"/espaços antes de normalizar milhar/decimal BR.
const decimal = (s: string) => { const t = (s ?? "").replace(/[^\d,.-]/g, ""); return t ? t.replace(/\./g, "").replace(",", ".") : ""; };

// Placa normalizada igual à do banco (fn_hub_frota_veiculo_salvar: tira o que não é letra/número, maiúsculas).
const normalizarPlaca = (s: string) => (s ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

// Ano aceita "2022", "2022/2022" ou "2022/2023" (fabricação/modelo, padrão brasileiro). Guarda o ano MODELO
// (o 2º quando houver). Valida 1950–2100 e ensina ANTES de chamar o banco — assim o usuário nunca vê o erro
// cru 22P02. Ano é opcional (vazio = sem ano).
function parseAnoModelo(bruto: string): { ano: string; erro: string | null } {
  const t = (bruto ?? "").trim();
  if (!t) return { ano: "", erro: null };
  const partes = t.split("/").map((p) => p.trim()).filter(Boolean);
  if (partes.length > 2 || partes.some((p) => !/^\d{4}$/.test(p)))
    return { ano: "", erro: "Informe o ano com 4 dígitos. Ex.: 2022 ou 2022/2023 (fabricação/modelo)." };
  const modelo = Number(partes[partes.length - 1]);
  if (modelo < 1950 || modelo > 2100)
    return { ano: "", erro: "O ano do veículo deve estar entre 1950 e 2100. Confira o número digitado." };
  return { ano: String(modelo), erro: null };
}

async function enviarAnexo(companyId: string, pasta: string, arquivo: File): Promise<string> {
  if (!ANEXO_TIPOS.includes(arquivo.type)) throw new ErroUsuario("O anexo precisa ser PDF, JPG, PNG ou WEBP.");
  if (arquivo.size > ANEXO_MAX) throw new ErroUsuario("O anexo passa de 10 MB.");
  const nome = arquivo.name.replace(/[^A-Za-z0-9._-]/g, "_");
  const path = `${companyId}/${pasta}/${Date.now()}-${nome}`;
  const { error } = await supabase.storage.from(BUCKET_ANEXOS).upload(path, arquivo, { contentType: arquivo.type, upsert: false });
  if (error) throw error;
  return path;
}

// RD-106: sem window.alert cru do navegador. Falha ao gerar o link vira ErroUsuario, que o
// chamador mostra no bloco de erro da própria tela (erroAmigavel).
async function abrirAnexo(path: string) {
  const { data, error } = await supabase.storage.from(BUCKET_ANEXOS).createSignedUrl(path, 3600);
  if (error || !data) throw new ErroUsuario("Não foi possível abrir o anexo. Tente de novo.");
  window.open(data.signedUrl, "_blank", "noopener");
}

type Aba = "dados" | "custos" | "documentos" | "manutencoes";
// item da ficha → aba do veículo onde se preenche
const ABA_DA_FICHA: Record<string, Aba> = { km: "dados", plano: "dados", ipva: "documentos", licenciamento: "documentos", seguro: "documentos", valor_vida: "dados", capacidade: "dados" };

export default function FrotaPage() {
  const { sel, companies } = useCompanyIds();
  const companyId = sel && !sel.startsWith("group_") && sel !== "consolidado" ? sel : null;
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [excluidos, setExcluidos] = useState<{ id: string; placa: string; modelo: string | null; excluido_em: string }[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | "novo" | null>(null);
  // ficha em %: tocar no que falta abre o veículo já na aba certa
  const [abaInicial, setAbaInicial] = useState<Aba>("dados");
  const [mostrarExcluidos, setMostrarExcluidos] = useState(false);
  const [visao, setVisao] = useState<"frota" | "tabela" | "relatorios">("frota");
  const [buscando, setBuscando] = useState(false);
  const [msgBusca, setMsgBusca] = useState<string | null>(null);
  const abrir = (id: string, aba: Aba = "dados") => { setAbaInicial(aba); setAberto(id); };

  // 1.3: traz agora os custos da fonte do financeiro da empresa (a mesma busca que roda todo dia de manhã)
  async function buscarCustos() {
    if (!companyId) return;
    setBuscando(true); setMsgBusca(null);
    const { data, error } = await supabase.rpc("fn_frota_importar_despesas", { p_company_id: companyId, p_de: null, p_ate: null });
    setBuscando(false);
    if (error) { setMsgBusca(erroAmigavel(error)); return; }
    const r = data as { novos: number; atualizados: number };
    setMsgBusca(r.novos > 0 ? `${r.novos} custo(s) novo(s) trazido(s).` : "Nenhum custo novo na fonte.");
    void carregar();
  }

  const carregar = useCallback(async () => {
    if (!companyId) return;
    const { data, error } = await supabase.rpc("fn_hub_frota_indicadores", { p_company_id: companyId, p_veiculo_id: null });
    if (error) { setErro(erroAmigavel(error)); return; }
    setErro(null);
    const d = data as { resumo: Resumo; veiculos: Veiculo[] };
    setResumo(d.resumo); setVeiculos(d.veiculos ?? []);
    const { data: ex } = await supabase.from("erp_hub_frota_veiculo").select("id, placa, modelo, excluido_em")
      .eq("company_id", companyId).not("excluido_em", "is", null).order("excluido_em", { ascending: false });
    setExcluidos((ex ?? []) as typeof excluidos);
  }, [companyId]);

  useEffect(() => { void carregar(); }, [carregar]);

  // Link "Ver na Frota" da tela de Viagens (?veiculo=<id>): abre o veículo direto na aba Custos, uma vez.
  const [deepLinkFeito, setDeepLinkFeito] = useState(false);
  useEffect(() => {
    if (deepLinkFeito || veiculos.length === 0) return;
    const id = new URLSearchParams(window.location.search).get("veiculo");
    if (id && veiculos.some((v) => v.id === id)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- abre o veículo do deep-link uma vez, quando a lista carrega
      setAbaInicial("custos"); setAberto(id);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- marca o deep-link como consumido (só na 1ª vez)
    setDeepLinkFeito(true);
  }, [veiculos, deepLinkFeito]);

  const nomeEmpresa = companies.find((c) => c.id === companyId)?.nome_fantasia ?? "";
  const veic = useMemo(() => veiculos.find((v) => v.id === aberto) ?? null, [veiculos, aberto]);

  // Sem empresa escolhida (modo consolidado/grupo) a tela mostrava só um texto solto, sem título (h1). O h1
  // só existia depois de escolher a empresa. Agora o título vem sempre e o estado vazio orienta (RD-95/RD-98).
  if (!companyId) return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" style={{ color: ESP, background: BG }}>
      <h1 className="text-xl font-semibold">Controle de frota</h1>
      <div className="rounded-lg border p-6 text-sm" style={{ borderColor: BD, background: BRANCO, color: TXM }} data-testid="frota-sem-empresa">
        Escolha uma empresa específica no seletor do topo para ver a frota. No modo consolidado ou de grupo, a frota é apurada por empresa.
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" style={{ color: ESP, background: BG }}>
      <AvisoRepousoMotorista2141 />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Controle de frota</h1>
          <div className="flex flex-wrap items-center gap-1 text-xs" style={{ color: TXM }}>
            <span>{nomeEmpresa} · o km anda sozinho (rastreador, abastecimentos ou km informado)</span>
            {resumo && (
              <span className="inline-flex items-center" data-testid="frota-fonte-custos">
                · Custos vindos de: <b className="ml-1">{resumo.fonte_custos === "atak" ? "ERP de origem (ATAK)" : "Gestão Empresarial"}</b>
                <AjudaCampo chave="projetos.frota.fonte_custos" rota={ROTA} />
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1 rounded-lg border p-1" style={{ borderColor: BD }}>
            {(["frota", "tabela", "relatorios"] as const).map((v) => (
              <button key={v} data-testid={`frota-visao-${v}`} onClick={() => setVisao(v)} className="rounded-md px-3 py-1 text-sm"
                style={{ background: visao === v ? ESP : "transparent", color: visao === v ? BRANCO : ESP }}>
                {({ frota: "Frota", tabela: "Tabela", relatorios: "Relatórios" })[v]}
              </button>
            ))}
            <AjudaCampo chave="projetos.frota.visao_tabela" rota={ROTA} />
          </div>
          <div className="flex items-center gap-1">
            <button data-testid="frota-buscar-custos" onClick={buscarCustos} disabled={buscando} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50"
              style={{ borderColor: BD, color: ESP }}>{buscando ? "Buscando…" : "Buscar custos agora"}</button>
            <AjudaCampo chave="projetos.frota.buscar_custos" rota={ROTA} />
          </div>
          {/* Rastreabilidade do km/consumo: a frota não digita km nem litros — eles vêm das viagens. */}
          <div className="flex items-center gap-1">
            <a href="/dashboard/projetos/viagens" className="rounded-lg border px-3 py-2 text-sm font-medium"
              style={{ borderColor: BD, color: ESP }}>Ver viagens →</a>
            <AjudaCampo chave="projetos.frota.ver_viagens" rota={ROTA} />
          </div>
          {visao === "frota" && (
            <button data-testid="frota-novo-veiculo" onClick={() => setAberto("novo")}
              className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: ESP }}>
              + Novo veículo
            </button>
          )}
        </div>
      </div>

      {erro && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</div>}
      {msgBusca && <div className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{msgBusca}</div>}

      {/* 1.3: placa da nota parecida com a de um veículo — a pessoa confirma uma vez por placa */}
      {(resumo?.placas_sugeridas ?? 0) > 0 && <SugestoesPlaca companyId={companyId} veiculos={veiculos} onFeito={carregar} />}

      {visao === "relatorios" && <RelatoriosFrota companyId={companyId} veiculos={veiculos} />}
      {visao === "tabela" && <TabelaFrota companyId={companyId} veiculos={veiculos} onSalvo={carregar} onAbrir={(id) => abrir(id)} />}

      {visao === "frota" && (
      <>
      {/* indicadores do topo */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Indicador titulo="Veículos" valor={resumo?.total_veiculos ?? 0} chave="projetos.frota.placa" />
        <Indicador titulo="Manutenção vencida" valor={resumo?.veiculos_vencidos ?? 0} cor={COR.vermelho} chave="projetos.frota.alerta" />
        <Indicador titulo="Documentos vencidos" valor={resumo?.documentos_vencidos ?? 0} cor={COR.vermelho} chave="projetos.frota.doc_vencimento" />
        <Indicador titulo="Custo total da frota" valor={moeda(resumo?.custo_total_frota ?? 0)} chave="projetos.frota.custo_total" />
        <Indicador titulo="Custo por km" valor={resumo?.custo_por_km_frota != null ? `${moeda(resumo.custo_por_km_frota)}/km` : "—"} chave="projetos.frota.custo_km" />
        <Indicador titulo="Consumo médio da frota" valor={kmL(resumo?.consumo_medio_frota ?? null)} chave="projetos.frota.consumo" />
      </div>
      {(resumo?.custo_sem_veiculo ?? 0) > 0 && (
        <div className="flex items-center gap-1 text-xs" style={{ color: TXM }}>
          Inclui {moeda(resumo?.custo_sem_veiculo)} de custos da frota sem veículo (nota sem placa).
          <AjudaCampo chave="projetos.frota.custos_sem_veiculo" rota={ROTA} />
        </div>
      )}

      {/* cards: vermelhos primeiro (o banco já ordena) */}
      {veiculos.length === 0 && !erro && (
        <div className="rounded-xl border p-6 text-center text-sm" style={{ borderColor: BD, background: BRANCO, color: TXM }}>
          Nenhum veículo cadastrado. Use “Novo veículo” e já deixe o plano de manutenção.
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {veiculos.map((v) => (
          <div key={v.id} role="button" tabIndex={0} onClick={() => abrir(v.id)} onKeyDown={(e) => { if (e.key === "Enter") abrir(v.id); }}
            className="cursor-pointer rounded-xl border p-4 text-left"
            style={{ borderColor: v.status_geral === "vermelho" || v.status_docs === "vermelho" ? COR.vermelho : BD, background: BRANCO }}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-mono text-base font-bold">{v.placa}</div>
                <div className="text-xs" style={{ color: TXM }}>{[v.marca, v.modelo].filter(Boolean).join(" ") || "sem modelo"}</div>
              </div>
              <span className="flex flex-col items-end rounded px-2 py-0.5 text-[12px] font-semibold" style={{ background: FUNDO[v.status_geral], color: COR[v.status_geral] }}>
                <span className="text-[12px] font-bold uppercase opacity-70">Manutenção</span>
                {ROTULO[v.status_geral]}
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
              <div><span style={{ color: TXM }} className="inline-flex items-center">Km atual<AjudaCampo chave="projetos.frota.km_atual" rota={ROTA} /></span><div className="font-semibold">{num(v.km_atual)}</div>
                <div className="inline-flex items-center text-[12px]" style={{ color: TXM }} data-testid="frota-km-fonte">
                  {FONTE_KM[v.km_fonte] ?? v.km_fonte}{v.km_atualizado_em ? ` · ${dataBR(v.km_atualizado_em)}` : ""}
                  <AjudaCampo chave="projetos.frota.km_fonte" rota={ROTA} />
                </div>
              </div>
              <div><span style={{ color: TXM }} className="inline-flex items-center">Consumo<AjudaCampo chave="projetos.frota.consumo" rota={ROTA} /></span><div className="font-semibold">{kmL(v.consumo_km_l)}</div></div>
              <div><span style={{ color: TXM }} className="inline-flex items-center">Custo/km<AjudaCampo chave="projetos.frota.custo_km" rota={ROTA} /></span><div className="font-semibold">{v.custo_por_km != null ? moeda(v.custo_por_km) : "—"}</div></div>
            </div>
            <div className="mt-3 space-y-1">
              {v.planos.length === 0 && <div className="text-xs" style={{ color: TXM }}>Sem plano preventivo</div>}
              {v.planos.slice(0, 3).map((p) => (
                <div key={p.id} className="flex items-center justify-between rounded-md px-2 py-1 text-xs"
                  style={{ background: FUNDO[p.status] }}>
                  <span>{p.tipo}</span>
                  <b style={{ color: COR[p.status] }}>{faltaPlano(p)}</b>
                </div>
              ))}
              {v.status_docs !== "sem_doc" && (
                <div className="flex items-center justify-between rounded-md px-2 py-1 text-xs" style={{ background: FUNDO[v.status_docs] }}>
                  <span>Documentos</span>
                  <b style={{ color: COR[v.status_docs] }}>{ROTULO[v.status_docs]}</b>
                </div>
              )}
            </div>
            {/* 1.4 ficha em %: o que falta para os alertas e o custo funcionarem; tocar no item abre o campo */}
            {v.ficha_pct != null && v.ficha_pct < 100 && (
              <div className="mt-3 rounded-md p-2 text-[12px]" style={{ background: BG }} onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-1 font-semibold">Ficha {v.ficha_pct}%<AjudaCampo chave="projetos.frota.ficha" rota={ROTA} /></div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {v.ficha.filter((f) => !f.ok).map((f) => (
                    <button key={f.chave} type="button" onClick={() => abrir(v.id, ABA_DA_FICHA[f.chave] ?? "dados")}
                      className="rounded-full border px-2 py-0.5" style={{ borderColor: BD, color: ESP }}>+ {f.rotulo}</button>
                  ))}
                </div>
              </div>
            )}
            {/* Sinaliza no 1º paint que o card abre o detalhe completo do veículo. */}
            <div className="mt-3 border-t pt-2 text-[12px] font-medium" style={{ borderColor: BD, color: ESP }}>
              Toque para custos, documentos e manutenções →
            </div>
          </div>
        ))}
      </div>

      {excluidos.length > 0 && (
        <div>
          <button onClick={() => setMostrarExcluidos((x) => !x)} className="text-xs underline" style={{ color: TXM }}>
            {mostrarExcluidos ? "Ocultar" : "Ver"} veículos excluídos ({excluidos.length})
          </button>
          {mostrarExcluidos && (
            <div className="mt-2 space-y-2">
              {excluidos.map((x) => (
                <ExcluidoLinha key={x.id} x={x} companyId={companyId} onFeito={carregar} />
              ))}
            </div>
          )}
        </div>
      )}

      </>
      )}

      {aberto === "novo" && (
        <PainelVeiculo key="novo" companyId={companyId} veic={null} veiculos={veiculos} abaInicial="dados" onAbrir={(id) => abrir(id)} onFechar={() => setAberto(null)} onSalvo={carregar} />
      )}
      {veic && (
        <PainelVeiculo key={veic.id} companyId={companyId} veic={veic} veiculos={veiculos} abaInicial={abaInicial} onAbrir={(id) => abrir(id)} onFechar={() => setAberto(null)} onSalvo={carregar} />
      )}
    </div>
  );
}

function Indicador({ titulo, valor, cor, chave }: { titulo: string; valor: number | string; cor?: string; chave: string }) {
  return (
    <div className="rounded-xl border p-3" style={{ borderColor: BD, background: BRANCO }}>
      <div className="flex items-center gap-1 text-[12px] font-semibold uppercase" style={{ color: TXM }}>
        {titulo} <AjudaCampo chave={chave} rota={ROTA} />
      </div>
      <div className="mt-1 text-xl font-bold" style={{ color: cor ?? ESP }}>{valor}</div>
    </div>
  );
}

function ExcluidoLinha({ x, companyId, onFeito }: { x: { id: string; placa: string; modelo: string | null }; companyId: string; onFeito: () => void }) {
  const [erro, setErro] = useState<string | null>(null);
  async function restaurar() {
    const { error } = await supabase.rpc("fn_hub_frota_veiculo_restaurar", { p_id: x.id, p_motivo: "restaurado pela tela" });
    if (error) { setErro(erroAmigavel(error)); return; }
    onFeito();
  }
  return (
    <div className="flex items-center justify-between rounded-lg border p-2 text-xs" style={{ borderColor: BD, background: BRANCO }} data-company={companyId}>
      <span>{x.placa} · {x.modelo ?? "sem modelo"}</span>
      <button onClick={restaurar} className="rounded border px-2 py-1" style={{ borderColor: ESP }}>Restaurar</button>
      {erro && <span role="alert" className="text-red-700">{erro}</span>}
    </div>
  );
}

function PainelVeiculo({ companyId, veic, veiculos, abaInicial, onAbrir, onFechar, onSalvo }: {
  companyId: string; veic: Veiculo | null; veiculos: Veiculo[]; abaInicial: Aba; onAbrir: (id: string) => void; onFechar: () => void; onSalvo: () => void;
}) {
  const [f, setF] = useState<Form>(() => (veic ? { ...FORM_VAZIO, placa: veic.placa, modelo: veic.modelo ?? "", marca: veic.marca ?? "", ano: veic.ano ? String(veic.ano) : "", tipo: veic.tipo, km_inicial: "" } : FORM_VAZIO));
  const [x, setX] = useState<Extra>(EXTRA_VAZIO);
  const [crlvArquivo, setCrlvArquivo] = useState<File | null>(null);
  const [planos, setPlanos] = useState<PlanoForm[]>(() => (veic?.planos ?? []).map((p) => ({
    id: p.id, tipo: p.tipo, intervalo_km: p.intervalo_km == null ? "" : String(p.intervalo_km), intervalo_dias: p.intervalo_dias == null ? "" : String(p.intervalo_dias),
    ultimo_km: String(p.ultimo_km ?? ""), ultimo_data: p.ultimo_data ?? "", especificacao: p.especificacao ?? "",
  })));
  const [novoPlano, setNovoPlano] = useState<PlanoForm>(PLANO_VAZIO);
  // 1.1: km de hoje (painel do veículo) — para quem não tem rastreador, faz os alertas voltarem a andar
  const [kmInformado, setKmInformado] = useState("");
  // km de hoje fora do esperado (menor que o atual ou > 5.000 km acima): só grava depois de a pessoa confirmar
  const [kmAviso, setKmAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [dupId, setDupId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [aba, setAba] = useState<Aba>(veic ? abaInicial : "dados");
  const vid = veic?.id;

  // dados extras (não vêm no indicador): lidos da linha do veículo ao abrir
  useEffect(() => {
    if (!vid) return;
    void (async () => {
      const { data } = await supabase.from("erp_hub_frota_veiculo")
        .select("versao, cor, combustivel, cambio, potencia_cv, lugares, ncm, valor_aquisicao, data_entrada, fornecedor_nome, crlv_path, tem_manual, tem_chave_reserva, capacidade_kg, vida_util_anos, valor_residual, uso, financiamento_parcela, financiamento_fim")
        .eq("id", vid).maybeSingle();
      const r = data as Record<string, string | number | boolean | null> | null;
      if (!r) return;
      const s = (k: string) => (r[k] == null ? "" : String(r[k]));
      setX({
        versao: s("versao"), cor: s("cor"), combustivel: s("combustivel"), cambio: s("cambio"), potencia_cv: s("potencia_cv"),
        lugares: s("lugares"), ncm: s("ncm"), valor_aquisicao: r.valor_aquisicao == null ? "" : numeroParaMoeda(Number(r.valor_aquisicao)), data_entrada: s("data_entrada"),
        fornecedor_nome: s("fornecedor_nome"), crlv_path: s("crlv_path"), tem_manual: r.tem_manual === true, tem_chave_reserva: r.tem_chave_reserva === true,
        capacidade_kg: s("capacidade_kg"), vida_util_anos: s("vida_util_anos"), valor_residual: r.valor_residual == null ? "" : numeroParaMoeda(Number(r.valor_residual)),
        uso: s("uso"), financiamento_parcela: r.financiamento_parcela == null ? "" : numeroParaMoeda(Number(r.financiamento_parcela)),
        financiamento_fim: s("financiamento_fim"),
      });
    })();
  }, [vid]);

  async function salvarVeiculo(crlv: string | null): Promise<string | null> {
    const a = parseAnoModelo(f.ano);
    if (a.erro) { setDupId(null); setErro(a.erro); return null; }
    const { data, error } = await supabase.rpc("fn_hub_frota_veiculo_salvar", {
      p_company_id: companyId, p_id: veic?.id ?? null,
      p_dados: {
        placa: f.placa, modelo: f.modelo, marca: f.marca, ano: a.ano, tipo: f.tipo, km_inicial: f.km_inicial,
        chassi: f.chassi, renavam: f.renavam, observacao: f.observacao,
        ...x, valor_aquisicao: decimal(x.valor_aquisicao), valor_residual: decimal(x.valor_residual), crlv_path: crlv ?? x.crlv_path,
        financiamento_parcela: decimal(x.financiamento_parcela),
        // só manda o km informado quando a pessoa digitou (senão o banco mantém o que já tem)
        ...(kmInformado.trim() ? { km_informado: kmInformado.replace(/\D/g, "") } : {}),
      },
    });
    if (error) {
      // Placa repetida (índice único ux_hub_frota_veiculo_placa): em vez de "já existe um registro",
      // diz QUAL placa e oferece abrir o veículo já cadastrado para atualizar o km lá.
      if ((error as { code?: string })?.code === "23505") {
        const norm = normalizarPlaca(f.placa);
        const ja = veiculos.find((v) => normalizarPlaca(v.placa) === norm && v.id !== veic?.id);
        setDupId(ja?.id ?? null);
        setErro(`A placa ${norm} já está cadastrada na frota desta empresa.`);
        return null;
      }
      setDupId(null); setErro(erroAmigavel(error)); return null;
    }
    return data as string;
  }

  async function salvarTudo(kmConfirmado?: string) {
    setErro(null); setDupId(null); setMsg(null);
    const kmDig = kmInformado.replace(/\D/g, "");
    if (veic && kmDig && kmDig !== kmConfirmado) {
      const aviso = avisoKmInformado(Number(kmDig), veic.km_atual);
      if (aviso) { setKmAviso(aviso); return; }
    }
    setKmAviso(null);
    // Antes de subir anexo e chamar o banco, avisa cedo quando a placa já existe (dá o link para abrir).
    if (!veic) {
      const norm = normalizarPlaca(f.placa);
      const ja = veiculos.find((v) => normalizarPlaca(v.placa) === norm);
      if (ja) { setDupId(ja.id); setErro(`A placa ${norm} já está cadastrada na frota desta empresa.`); return; }
    }
    let crlv: string | null = null;
    try {
      if (crlvArquivo) crlv = await enviarAnexo(companyId, veic ? `frota/${veic.id}` : "frota/cadastro", crlvArquivo);
    } catch (e) { setErro(erroAmigavel(e)); return; }
    const id = await salvarVeiculo(crlv);
    if (!id) return;
    const pendentes = [...planos, ...(novoPlano.tipo.trim() ? [novoPlano] : [])];
    for (const p of pendentes) {
      if (!p.tipo.trim() || (!p.intervalo_km && !p.intervalo_dias)) continue;
      const { error } = await supabase.rpc("fn_hub_frota_manutencao_plano_salvar_v2", {
        p_veiculo_id: id,
        p_dados: {
          id: p.id ?? null, tipo: p.tipo, intervalo_km: p.intervalo_km, intervalo_dias: p.intervalo_dias,
          ultimo_km: p.ultimo_km, ultimo_data: p.ultimo_data, especificacao: p.especificacao,
        },
      });
      if (error) { setErro(erroAmigavel(error)); return; }
    }
    setMsg("Salvo.");
    setCrlvArquivo(null);
    setKmInformado("");
    setNovoPlano(PLANO_VAZIO);
    onSalvo();
    if (!veic) onFechar();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onFechar}>
      <div className="h-full w-full max-w-xl overflow-y-auto p-5" style={{ background: BRANCO }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{veic ? `Veículo ${veic.placa}` : "Novo veículo"}</h2>
          <button onClick={onFechar} className="text-sm underline" style={{ color: TXM }}>Fechar</button>
        </div>

        {veic && (
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {(["dados", "custos", "documentos", "manutencoes"] as const).map((a) => (
              <button key={a} onClick={() => setAba(a)} className="rounded-full px-3 py-1"
                style={{ background: aba === a ? ESP : BD, color: aba === a ? BRANCO : ESP }}>
                {({ dados: "Dados e plano", custos: "Custos", documentos: "Documentos", manutencoes: "Manutenções" })[a]}
              </button>
            ))}
          </div>
        )}

        {erro && (
          <div role="alert" className="mt-3 rounded bg-red-50 p-2 text-sm text-red-700">
            {erro}
            {dupId && (
              <button type="button" onClick={() => onAbrir(dupId)} className="ml-2 font-semibold underline">
                Abrir o veículo já cadastrado →
              </button>
            )}
          </div>
        )}
        {msg && <div className="mt-3 rounded bg-green-50 p-2 text-sm text-green-700">{msg}</div>}

        {aba === "dados" && (
          <div className="mt-4 space-y-4">
            <Secao titulo="Veículo">
              <Campo rotulo="Placa"><AjudaCampo chave="projetos.frota.placa" rota={ROTA} /><input aria-label="Placa" className={inp} value={f.placa} onChange={(e) => setF({ ...f, placa: e.target.value })} placeholder="DEM1A01" /></Campo>
              <Campo rotulo="Modelo"><AjudaCampo chave="projetos.frota.modelo" rota={ROTA} /><input aria-label="Modelo" className={inp} value={f.modelo} onChange={(e) => setF({ ...f, modelo: e.target.value })} /></Campo>
              <Campo rotulo="Marca"><AjudaCampo chave="projetos.frota.marca" rota={ROTA} /><input aria-label="Marca" className={inp} value={f.marca} onChange={(e) => setF({ ...f, marca: e.target.value })} /></Campo>
              <Campo rotulo="Ano"><AjudaCampo chave="projetos.frota.ano" rota={ROTA} /><input aria-label="Ano" inputMode="numeric" className={inp} value={f.ano} onChange={(e) => setF({ ...f, ano: e.target.value })} placeholder="2022 ou 2022/2023" /></Campo>
              <Campo rotulo="Tipo"><AjudaCampo chave="projetos.frota.tipo" rota={ROTA} />
                <select aria-label="Tipo" className={inp} value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
                  {TIPOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                </select>
              </Campo>
              {!veic && <Campo rotulo="Km inicial"><AjudaCampo chave="projetos.frota.km_inicial" rota={ROTA} /><input aria-label="Km inicial" inputMode="numeric" className={inp} value={f.km_inicial} onChange={(e) => setF({ ...f, km_inicial: e.target.value })} /></Campo>}
              {veic && (
                <Campo rotulo={`Km de hoje (atual: ${num(veic.km_atual)} · ${FONTE_KM[veic.km_fonte] ?? veic.km_fonte}${veic.km_atualizado_em ? ` em ${dataBR(veic.km_atualizado_em)}` : ""})`}>
                  <AjudaCampo chave="projetos.frota.km_informado" rota={ROTA} />
                  <input aria-label="Km informado" data-testid="frota-km-informado" inputMode="numeric" className={inp} value={kmInformado}
                    onChange={(e) => { setKmInformado(e.target.value); setKmAviso(null); }} placeholder="km do painel do veículo" />
                  {kmAviso && (
                    <div className="mt-1 rounded-lg border p-2 text-xs" data-testid="frota-km-confirmar" style={{ borderColor: "#F59E0B", background: "#FFFBEB", color: "#92400E" }}>
                      {kmAviso}
                      <div className="mt-1 flex gap-2">
                        <button type="button" className="rounded px-2 py-1 font-semibold text-white" style={{ background: "#B45309" }}
                          onClick={() => void salvarTudo(kmInformado.replace(/\D/g, ""))}>Sim, gravar este km</button>
                        <button type="button" className="rounded border px-2 py-1" style={{ borderColor: "#F59E0B" }}
                          onClick={() => { setKmInformado(""); setKmAviso(null); }}>Corrigir</button>
                      </div>
                    </div>
                  )}
                </Campo>
              )}
              <Campo rotulo="Chassi (opcional)"><AjudaCampo chave="projetos.frota.chassi" rota={ROTA} /><input aria-label="Chassi" className={inp} value={f.chassi} onChange={(e) => setF({ ...f, chassi: e.target.value })} /></Campo>
              <Campo rotulo="RENAVAM (opcional)"><AjudaCampo chave="projetos.frota.renavam" rota={ROTA} /><input aria-label="RENAVAM" className={inp} value={f.renavam} onChange={(e) => setF({ ...f, renavam: e.target.value })} /></Campo>
            </Secao>

            <details className="rounded-lg border p-3" style={{ borderColor: BD }}>
              <summary className="cursor-pointer text-sm font-semibold">Mais dados do veículo</summary>
              <div className="mt-3 space-y-4">
                <Secao titulo="Ficha técnica">
                  <Campo rotulo="Versão"><AjudaCampo chave="projetos.frota.versao" rota={ROTA} /><input aria-label="Versão" className={inp} value={x.versao} onChange={(e) => setX({ ...x, versao: e.target.value })} /></Campo>
                  <Campo rotulo="Cor"><AjudaCampo chave="projetos.frota.cor" rota={ROTA} /><input aria-label="Cor" className={inp} value={x.cor} onChange={(e) => setX({ ...x, cor: e.target.value })} /></Campo>
                  <Campo rotulo="Combustível"><AjudaCampo chave="projetos.frota.combustivel" rota={ROTA} />
                    <select aria-label="Combustível" className={inp} value={x.combustivel} onChange={(e) => setX({ ...x, combustivel: e.target.value })}>
                      <option value="">—</option>
                      {COMBUSTIVEIS.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Câmbio"><AjudaCampo chave="projetos.frota.cambio" rota={ROTA} />
                    <select aria-label="Câmbio" className={inp} value={x.cambio} onChange={(e) => setX({ ...x, cambio: e.target.value })}>
                      <option value="">—</option>
                      {CAMBIOS.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Potência (cv)"><AjudaCampo chave="projetos.frota.potencia" rota={ROTA} /><input aria-label="Potência (cv)" inputMode="numeric" className={inp} value={x.potencia_cv} onChange={(e) => setX({ ...x, potencia_cv: e.target.value })} /></Campo>
                  <Campo rotulo="Lugares"><AjudaCampo chave="projetos.frota.lugares" rota={ROTA} /><input aria-label="Lugares" inputMode="numeric" className={inp} value={x.lugares} onChange={(e) => setX({ ...x, lugares: e.target.value })} /></Campo>
                  <Campo rotulo="NCM"><AjudaCampo chave="projetos.frota.ncm" rota={ROTA} /><input aria-label="NCM" className={inp} value={x.ncm} onChange={(e) => setX({ ...x, ncm: e.target.value })} /></Campo>
                </Secao>
                <Secao titulo="Compra e entrada">
                  <Campo rotulo="Valor de aquisição"><AjudaCampo chave="projetos.frota.valor_aquisicao" rota={ROTA} /><CampoMoeda testId="frota-valor-aquisicao" className={inp} value={x.valor_aquisicao} onChange={(v) => setX({ ...x, valor_aquisicao: v })} placeholder="R$ 0,00" /></Campo>
                  <Campo rotulo="Data de entrada na frota"><AjudaCampo chave="projetos.frota.data_entrada" rota={ROTA} /><input aria-label="Data de entrada na frota" type="date" className={inp} value={x.data_entrada} onChange={(e) => setX({ ...x, data_entrada: e.target.value })} /></Campo>
                  <Campo rotulo="Fornecedor do veículo"><AjudaCampo chave="projetos.frota.fornecedor_veiculo" rota={ROTA} /><input aria-label="Fornecedor do veículo" className={inp} value={x.fornecedor_nome} onChange={(e) => setX({ ...x, fornecedor_nome: e.target.value })} /></Campo>
                  <Campo rotulo="CRLV (arquivo)"><AjudaCampo chave="projetos.frota.crlv" rota={ROTA} />
                    <input aria-label="CRLV (arquivo)" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-xs" onChange={(e) => setCrlvArquivo(e.target.files?.[0] ?? null)} />
                    {x.crlv_path && !crlvArquivo && <button type="button" onClick={async () => { try { await abrirAnexo(x.crlv_path) } catch (e) { setErro(erroAmigavel(e)) } }} className="mt-1 w-fit text-[12px] underline" style={{ color: ESP }}>Abrir CRLV anexado</button>}
                  </Campo>
                </Secao>
                <Secao titulo="Logística e custo">
                  <Campo rotulo="Capacidade de carga (kg)"><AjudaCampo chave="projetos.frota.capacidade_kg" rota={ROTA} /><input aria-label="Capacidade de carga (kg)" inputMode="numeric" className={inp} value={x.capacidade_kg} onChange={(e) => setX({ ...x, capacidade_kg: e.target.value })} placeholder="ex.: 12000" /></Campo>
                  <Campo rotulo="Vida útil (anos)"><AjudaCampo chave="projetos.frota.vida_util_anos" rota={ROTA} /><input aria-label="Vida útil (anos)" inputMode="numeric" className={inp} value={x.vida_util_anos} onChange={(e) => setX({ ...x, vida_util_anos: e.target.value })} placeholder="ex.: 10" /></Campo>
                  <Campo rotulo="Valor residual"><AjudaCampo chave="projetos.frota.valor_residual" rota={ROTA} /><CampoMoeda testId="frota-valor-residual" className={inp} value={x.valor_residual} onChange={(v) => setX({ ...x, valor_residual: v })} placeholder="R$ 0,00" /></Campo>
                  <Campo rotulo="Uso do veículo"><AjudaCampo chave="projetos.frota.uso" rota={ROTA} />
                    <select aria-label="Uso do veículo" className={inp} value={x.uso} onChange={(e) => setX({ ...x, uso: e.target.value })}>
                      <option value="">—</option>
                      {USOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
                    </select>
                  </Campo>
                  <Campo rotulo="Parcela do financiamento"><AjudaCampo chave="projetos.frota.financiamento_parcela" rota={ROTA} /><CampoMoeda testId="frota-fin-parcela" className={inp} value={x.financiamento_parcela} onChange={(v) => setX({ ...x, financiamento_parcela: v })} placeholder="R$ 0,00 (vazio = à vista)" /></Campo>
                  <Campo rotulo="Fim do financiamento"><AjudaCampo chave="projetos.frota.financiamento_fim" rota={ROTA} /><input aria-label="Fim do financiamento" type="date" className={inp} value={x.financiamento_fim} onChange={(e) => setX({ ...x, financiamento_fim: e.target.value })} /></Campo>
                </Secao>
                <div className="flex flex-wrap gap-4 text-xs">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={x.tem_manual} onChange={(e) => setX({ ...x, tem_manual: e.target.checked })} />
                    <span>Tem manual</span>
                    <AjudaCampo chave="projetos.frota.manual" rota={ROTA} />
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={x.tem_chave_reserva} onChange={(e) => setX({ ...x, tem_chave_reserva: e.target.checked })} />
                    <span>Tem chave reserva</span>
                    <AjudaCampo chave="projetos.frota.chave_reserva" rota={ROTA} />
                  </label>
                </div>
              </div>
            </details>

            <Secao titulo="Plano preventivo (por item: a cada quantos km ou dias)">
              {planos.map((p, i) => (
                <div key={p.id ?? i} className="sm:col-span-2">
                  <LinhaPlano p={p} onChange={(np) => setPlanos(planos.map((y, j) => (j === i ? np : y)))} />
                  {p.id && <ExcluirPlano id={p.id} tipo={p.tipo} onFeito={() => { setPlanos(planos.filter((y) => y.id !== p.id)); onSalvo(); }} />}
                </div>
              ))}
              <div className="rounded-lg border border-dashed p-3 sm:col-span-2" style={{ borderColor: BD }}>
                <div className="mb-2 text-xs font-semibold" style={{ color: TXM }}>Adicionar item ao plano</div>
                <LinhaPlano p={novoPlano} sugestoes onChange={setNovoPlano} />
              </div>
              {veic && <div className="text-[12px] sm:col-span-2" style={{ color: TXM }}>Quando você registra uma manutenção feita (aba Manutenções), o contador daquele item recomeça daquele km e daquela data.</div>}
            </Secao>

            <div className="flex flex-wrap gap-2">
              <button onClick={() => void salvarTudo()} className="rounded-lg px-4 py-2 text-sm font-semibold text-white" style={{ background: ESP }}>Salvar</button>
              {veic && <ExcluirVeiculo id={veic.id} onFeito={() => { onSalvo(); onFechar(); }} />}
            </div>
          </div>
        )}

        {aba === "custos" && veic && <><ViagensDoVeiculo companyId={companyId} veiculo={veic} /><AbaCustos companyId={companyId} veiculo={veic} /></>}
        {aba === "documentos" && veic && <AbaDocumentos companyId={companyId} veiculo={veic} onFeito={onSalvo} />}
        {aba === "manutencoes" && veic && <AbaManutencoes companyId={companyId} veiculo={veic} />}
      </div>
    </div>
  );
}

const inp = "w-full rounded-lg border px-3 py-2 text-sm";

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{titulo}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </section>
  );
}

// O "?" (AjudaCampo) é filho explícito de cada Campo: o gate RD-95 confere o uso, não o componente.
function Campo({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <label className="block text-xs">
      <span className="mb-1 block font-semibold" style={{ color: TXM }}>{rotulo}</span>
      {children}
    </label>
  );
}

function LinhaPlano({ p, onChange, sugestoes }: { p: PlanoForm; onChange: (p: PlanoForm) => void; sugestoes?: boolean }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <Campo rotulo="Item"><AjudaCampo chave="projetos.frota.tipo_manutencao" rota={ROTA} />
        <input aria-label="Tipo de manutenção" list={sugestoes ? "frota-tipos" : undefined} className={inp} value={p.tipo} onChange={(e) => onChange({ ...p, tipo: e.target.value })} placeholder="ex.: Óleo do motor" />
        {sugestoes && <datalist id="frota-tipos">{SUGESTOES.map((s) => <option key={s} value={s} />)}</datalist>}
      </Campo>
      <Campo rotulo="Especificação"><AjudaCampo chave={chaveEspec(p.tipo)} rota={ROTA} />
        <input aria-label="Especificação" className={inp} value={p.especificacao} onChange={(e) => onChange({ ...p, especificacao: e.target.value })} placeholder="ex.: 15W40 sintético" />
      </Campo>
      <Campo rotulo="A cada quantos km"><AjudaCampo chave="projetos.frota.intervalo_km" rota={ROTA} />
        <input aria-label="A cada quantos km" inputMode="numeric" className={inp} value={p.intervalo_km} onChange={(e) => onChange({ ...p, intervalo_km: e.target.value })} />
      </Campo>
      <Campo rotulo="Ou a cada quantos dias"><AjudaCampo chave="projetos.frota.intervalo_dias" rota={ROTA} />
        <input aria-label="A cada quantos dias" inputMode="numeric" className={inp} value={p.intervalo_dias} onChange={(e) => onChange({ ...p, intervalo_dias: e.target.value })} placeholder="opcional" />
      </Campo>
      <Campo rotulo="Última vez (km)"><AjudaCampo chave="projetos.frota.ultimo_km" rota={ROTA} />
        <input aria-label="Última vez (km)" inputMode="numeric" className={inp} value={p.ultimo_km} onChange={(e) => onChange({ ...p, ultimo_km: e.target.value })} />
      </Campo>
      <Campo rotulo="Última vez (data)"><AjudaCampo chave="projetos.frota.ultimo_data" rota={ROTA} />
        <input aria-label="Última vez (data)" type="date" className={inp} value={p.ultimo_data} onChange={(e) => onChange({ ...p, ultimo_data: e.target.value })} />
      </Campo>
    </div>
  );
}

function ExcluirPlano({ id, tipo, onFeito }: { id: string; tipo: string; onFeito: () => void }) {
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [busy, setBusy] = useState(false);
  async function excluir(motivo: string) {
    setBusy(true); setErro(null);
    const { error } = await supabase.rpc("fn_hub_frota_manutencao_plano_excluir", { p_id: id, p_motivo: motivo });
    setBusy(false);
    if (error) { setErro(erroAmigavel(error)); return; }
    setConfirmando(false);
    onFeito();
  }
  return (
    <div className="mt-1 flex items-center gap-1 text-[12px]">
      <button type="button" onClick={() => setConfirmando(true)} className="underline" style={{ color: TXM }}>Tirar do plano</button>
      <AjudaCampo chave="projetos.frota.plano_excluir" rota={ROTA} />
      {erro && <span role="alert" className="text-red-700">{erro}</span>}
      {confirmando && (
        <MotivoExclusaoModal
          titulo={`Tirar "${tipo}" do plano?`}
          descricao="O tipo de manutenção sai do plano deste veículo. Fica registrado quem tirou e quando."
          confirmarLabel="Tirar do plano"
          busy={busy}
          onVoltar={() => setConfirmando(false)}
          onConfirmar={(m) => void excluir(m)}
        />
      )}
    </div>
  );
}

function ExcluirVeiculo({ id, onFeito }: { id: string; onFeito: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  async function excluir() {
    const { error } = await supabase.rpc("fn_hub_frota_veiculo_excluir", { p_id: id, p_motivo: motivo });
    if (error) { setErro(erroAmigavel(error)); return; }
    onFeito();
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1 text-xs">
        <input aria-label="Motivo da exclusão" placeholder="Motivo (ex.: vendido)" className="rounded-lg border px-2 py-2 text-sm" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        <AjudaCampo chave="projetos.frota.motivo_exclusao" rota={ROTA} />
      </label>
      <button onClick={excluir} className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: COR.vermelho, color: COR.vermelho }}>Excluir veículo</button>
      {erro && <span role="alert" className="text-xs text-red-700">{erro}</span>}
    </div>
  );
}

// RD-106: a confirmação com motivo (antes window.prompt do navegador) vai pelo modal do padrão PS.
// Reutilizado nas exclusões de plano, custo, documento e manutenção desta tela.
function MotivoExclusaoModal({ titulo, descricao, confirmarLabel, busy, onVoltar, onConfirmar }: {
  titulo: string; descricao?: string; confirmarLabel: string; busy?: boolean;
  onVoltar: () => void; onConfirmar: (motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState("");
  const pode = motivo.trim().length > 0 && !busy;
  return (
    <div onClick={() => { if (!busy) onVoltar(); }} style={{ position: "fixed", inset: 0, background: "rgba(61,35,20,0.45)", zIndex: 300, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} data-testid="frota-motivo-modal">
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ background: BRANCO, borderRadius: 14, width: "100%", maxWidth: 440, padding: 20, border: `1px solid ${BD}`, boxShadow: "0 20px 60px rgba(61,35,20,0.28)" }}>
        <div style={{ fontSize: 17, fontWeight: 700, color: ESP, marginBottom: descricao ? 8 : 12 }}>{titulo}</div>
        {descricao && <div style={{ fontSize: 13.5, color: TXM, lineHeight: 1.5, marginBottom: 12 }}>{descricao}</div>}
        <label style={{ display: "block", fontSize: 12.5, color: TXM }}>
          <span className="inline-flex items-center gap-1" style={{ marginBottom: 4 }}>Motivo da exclusão (fica registrado na auditoria) <AjudaCampo chave="projetos.frota.motivo_exclusao" rota={ROTA} /></span>
          <textarea autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} placeholder="Ex.: lançado em duplicidade" style={{ width: "100%", border: `1px solid ${BD}`, borderRadius: 8, padding: "8px 10px", fontSize: 13, color: ESP, boxSizing: "border-box", resize: "vertical" }} data-testid="frota-motivo-input" />
        </label>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 14 }}>
          <button type="button" onClick={onVoltar} disabled={busy} style={{ borderRadius: 8, border: `1px solid ${BD}`, background: "transparent", color: TXM, fontSize: 12.5, fontWeight: 700, padding: "7px 14px", cursor: busy ? "not-allowed" : "pointer" }} data-testid="frota-motivo-voltar">Voltar</button>
          <button type="button" onClick={() => onConfirmar(motivo.trim())} disabled={!pode} style={{ borderRadius: 8, border: "none", background: pode ? COR.vermelho : "#CBB9A6", color: "#fff", fontSize: 12.5, fontWeight: 700, padding: "7px 16px", cursor: pode ? "pointer" : "not-allowed" }} data-testid="frota-motivo-confirmar">{busy ? "Excluindo…" : confirmarLabel}</button>
        </div>
      </div>
    </div>
  );
}

// Viagens feitas com este veículo + os abastecimentos de cada uma (origem "viagem Nº") — PR2 CEO 01/12.
// Carrega por veiculo_id (vínculo da viagem com a Frota). Só leitura; a baixa/edição é na tela de Viagens.
function ViagensDoVeiculo({ companyId, veiculo }: { companyId: string; veiculo: Veiculo }) {
  type VG = { id: string; numero: number; colaborador_nome: string; periodo_inicio: string; periodo_fim: string; km_inicial: number | null; km_final: number | null };
  type AB = { data: string; litros: number | null; valor: number; fornecedor_nome: string };
  const [viagens, setViagens] = useState<VG[]>([]);
  const [abast, setAbast] = useState<Record<string, AB[]>>({});
  const [carregou, setCarregou] = useState(false);
  const d = (s: string) => (s ? s.split("-").reverse().join("/") : "");
  const brl = (n: number) => (n ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const vg = await supabase.from("erp_viagem").select("id,numero,colaborador_nome,periodo_inicio,periodo_fim,km_inicial,km_final").eq("company_id", companyId).eq("veiculo_id", veiculo.id).is("excluido_em", null).order("periodo_inicio", { ascending: false }).limit(100);
      const rows = (vg.data ?? []) as VG[];
      const la: Record<string, AB[]> = {};
      if (rows.length) {
        const l = await supabase.from("erp_viagem_lancamento").select("viagem_id,data,litros,valor,fornecedor_nome,tipo,tipo_despesa").in("viagem_id", rows.map((r) => r.id)).is("excluido_em", null);
        for (const x of (l.data ?? []) as { viagem_id: string; data: string; litros: number | null; valor: number; fornecedor_nome: string; tipo: string; tipo_despesa: string | null }[]) {
          if (x.tipo === "abastecimento" || x.tipo_despesa === "combustivel") (la[x.viagem_id] ??= []).push({ data: x.data, litros: x.litros, valor: Number(x.valor ?? 0), fornecedor_nome: x.fornecedor_nome });
        }
      }
      if (!vivo) return;
      setViagens(rows); setAbast(la); setCarregou(true);
    })();
    return () => { vivo = false; };
  }, [companyId, veiculo.id]);
  if (!carregou) return null;
  return (
    <div className="mb-3 rounded-xl border bg-white p-3 text-sm" style={{ borderColor: BD }}>
      <div className="mb-1 flex items-center text-xs font-medium opacity-70">Viagens do veículo<AjudaCampo chave="projetos.frota.viagens_do_veiculo" rota={ROTA} /></div>
      {viagens.length === 0 ? (
        <div className="text-xs opacity-60">Nenhuma viagem com este veículo ainda. As viagens ligadas a este veículo (e seus abastecimentos) aparecem aqui.</div>
      ) : (
        <ul className="space-y-1">{viagens.map((v) => {
          const km = v.km_inicial != null && v.km_final != null && v.km_final >= v.km_inicial ? v.km_final - v.km_inicial : null;
          const ab = abast[v.id] ?? [];
          return (
            <li key={v.id} className="rounded-lg border px-2 py-1" style={{ borderColor: BD }}>
              <div className="flex items-center justify-between gap-2"><span className="min-w-0 break-words"><b>Viagem {v.numero}</b> · {v.colaborador_nome}</span><span className="shrink-0 text-xs opacity-60">{d(v.periodo_inicio)}–{d(v.periodo_fim)}{km != null ? ` · ${km.toLocaleString("pt-BR")} km` : ""}</span></div>
              {ab.length > 0 && <ul className="mt-0.5 space-y-0.5 pl-2 text-xs opacity-80">{ab.map((a, i) => (
                <li key={i} className="flex items-baseline justify-between gap-2"><span className="min-w-0 break-words">abastecimento · {d(a.data)} · {a.fornecedor_nome}{a.litros ? ` · ${a.litros} L` : ""} <span className="opacity-60">· origem: viagem {v.numero}</span></span><span className="shrink-0 tabular-nums">{brl(a.valor)}</span></li>))}</ul>}
            </li>
          );
        })}</ul>
      )}
    </div>
  );
}

function AbaCustos({ companyId, veiculo }: { companyId: string; veiculo: Veiculo }) {
  const [lista, setLista] = useState<Custo[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [f, setF] = useState<CustoForm>(CUSTO_VAZIO);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [excluirId, setExcluirId] = useState<string | null>(null);
  const [excluindoBusy, setExcluindoBusy] = useState(false);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("erp_hub_frota_custo")
      .select("id, categoria, descricao, valor, fornecedor_nome, data_custo, documento, anexo_path, entra_base_fiscal, litros, hodometro, origem, ref_externa")
      .eq("veiculo_id", veiculo.id).eq("sugerido", false).is("excluido_em", null).order("data_custo", { ascending: false });
    if (error) { setErro(erroAmigavel(error)); return; }
    setLista((data ?? []) as Custo[]);
  }, [veiculo.id]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function registrar() {
    setErro(null); setEnviando(true);
    try {
      const anexo = arquivo ? await enviarAnexo(companyId, `frota/${veiculo.id}`, arquivo) : null;
      const { error } = await supabase.rpc("fn_hub_frota_custo_salvar", {
        p_company_id: companyId, p_id: null,
        p_dados: { veiculo_id: veiculo.id, ...f, valor: decimal(f.valor), anexo_path: anexo, litros: decimal(f.litros), hodometro: f.hodometro.replace(/\D/g, "") },
      });
      if (error) { setErro(erroAmigavel(error)); return; }
      setF(CUSTO_VAZIO); setArquivo(null);
      void carregar();
    } catch (e) {
      setErro(erroAmigavel(e));
    } finally {
      setEnviando(false);
    }
  }

  async function excluir(id: string, motivo: string) {
    setExcluindoBusy(true); setErro(null);
    const { error } = await supabase.rpc("fn_hub_frota_custo_excluir", { p_id: id, p_motivo: motivo });
    setExcluindoBusy(false);
    if (error) { setErro(erroAmigavel(error)); return; }
    setExcluirId(null);
    void carregar();
  }

  const total = lista.reduce((s, c) => s + Number(c.valor), 0);

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-xl border p-3" style={{ borderColor: BD }}>
        <div className="mb-2 text-sm font-semibold">Registrar custo</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Campo rotulo="Categoria"><AjudaCampo chave="projetos.frota.custo_categoria" rota={ROTA} />
            <select aria-label="Categoria" className={inp} value={f.categoria} onChange={(e) => setF({ ...f, categoria: e.target.value })}>
              {CATEGORIAS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Valor"><AjudaCampo chave="projetos.frota.custo_valor" rota={ROTA} /><CampoMoeda testId="frota-custo-valor" className={inp} value={f.valor} onChange={(v) => setF({ ...f, valor: v })} placeholder="R$ 0,00" /></Campo>
          <Campo rotulo="Data"><AjudaCampo chave="projetos.frota.custo_data" rota={ROTA} /><input aria-label="Data do custo" type="date" className={inp} value={f.data_custo} onChange={(e) => setF({ ...f, data_custo: e.target.value })} /></Campo>
          <Campo rotulo="Descrição (opcional)"><AjudaCampo chave="projetos.frota.custo_descricao" rota={ROTA} /><input aria-label="Descrição do custo" className={inp} value={f.descricao} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></Campo>
          <Campo rotulo="Fornecedor (opcional)"><AjudaCampo chave="projetos.frota.custo_fornecedor" rota={ROTA} /><input aria-label="Fornecedor do custo" className={inp} value={f.fornecedor_nome} onChange={(e) => setF({ ...f, fornecedor_nome: e.target.value })} /></Campo>
          <Campo rotulo="Nota ou recibo (opcional)"><AjudaCampo chave="projetos.frota.custo_documento" rota={ROTA} /><input aria-label="Número da nota" className={inp} value={f.documento} onChange={(e) => setF({ ...f, documento: e.target.value })} /></Campo>
          <Campo rotulo="Anexo (nota ou comprovante)"><AjudaCampo chave="projetos.frota.custo_anexo" rota={ROTA} />
            <input aria-label="Anexo do custo" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-xs" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
          </Campo>
          {f.categoria === "combustivel" && (
            <>
              <Campo rotulo="Litros"><AjudaCampo chave="projetos.frota.custo_litros" rota={ROTA} /><input aria-label="Litros" inputMode="decimal" className={inp} value={f.litros} onChange={(e) => setF({ ...f, litros: e.target.value })} placeholder="ex.: 180,5" /></Campo>
              <Campo rotulo="Km no abastecimento"><AjudaCampo chave="projetos.frota.custo_hodometro" rota={ROTA} /><input aria-label="Km no abastecimento" inputMode="numeric" className={inp} value={f.hodometro} onChange={(e) => setF({ ...f, hodometro: e.target.value })} placeholder="km do painel" /></Campo>
            </>
          )}
        </div>
        <label className="mt-3 flex items-center gap-2 text-xs">
          <input type="checkbox" checked={f.entra_base_fiscal} onChange={(e) => setF({ ...f, entra_base_fiscal: e.target.checked })} />
          <span>Entra na base fiscal</span>
          <AjudaCampo chave="projetos.frota.custo_base_fiscal" rota={ROTA} />
        </label>
        {erro && <div role="alert" className="mt-2 text-xs text-red-700">{erro}</div>}
        <button onClick={registrar} disabled={enviando} className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ background: ESP }}>
          {enviando ? "Salvando…" : "Registrar custo"}
        </button>
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between text-sm font-semibold">
          <span>Histórico de custos</span>
          <span data-testid="custos-total">Total {moeda(total)}</span>
        </div>
        {lista.length === 0 && <div className="text-xs" style={{ color: TXM }}>Nenhum custo registrado.</div>}
        <div className="space-y-2">
          {lista.map((c) => (
            <div key={c.id} className="flex items-start justify-between gap-2 rounded-lg border p-2 text-xs" style={{ borderColor: BD }}>
              <div>
                <div className="font-semibold">{CATEGORIAS.find(([v]) => v === c.categoria)?.[1] ?? c.categoria} · {dataBR(c.data_custo)} · {moeda(c.valor)}</div>
                <div style={{ color: TXM }}>
                  {[c.descricao, c.fornecedor_nome, c.documento ? `nº ${c.documento}` : null, c.entra_base_fiscal ? "base fiscal" : null,
                    c.litros != null ? `${Number(c.litros).toLocaleString("pt-BR")} L` : null, c.hodometro != null ? `${num(c.hodometro)} km` : null].filter(Boolean).join(" · ") || "sem detalhes"}
                </div>
                {c.origem !== "manual" && (
                  <div className="inline-flex items-center text-[12px]" style={{ color: TXM }}>
                    veio sozinho {c.origem === "atak" ? "do ERP de origem" : "da Gestão Empresarial"}
                    <AjudaCampo chave="projetos.frota.custo_origem" rota={ROTA} />
                  </div>
                )}
                {c.anexo_path && <button onClick={async () => { try { await abrirAnexo(c.anexo_path as string) } catch (e) { setErro(erroAmigavel(e)) } }} className="mt-1 underline" style={{ color: ESP }}>Abrir anexo</button>}
              </div>
              <button onClick={() => setExcluirId(c.id)} className="text-[12px] underline" style={{ color: TXM }}>Excluir</button>
            </div>
          ))}
        </div>
      </div>
      {excluirId && (
        <MotivoExclusaoModal
          titulo="Excluir este custo?"
          descricao="O custo sai do histórico e deixa de contar no total e no custo/km deste veículo. Fica registrado na auditoria."
          confirmarLabel="Excluir custo"
          busy={excluindoBusy}
          onVoltar={() => setExcluirId(null)}
          onConfirmar={(m) => { const id = excluirId; if (id) void excluir(id, m); }}
        />
      )}
    </div>
  );
}

function AbaDocumentos({ companyId, veiculo, onFeito }: { companyId: string; veiculo: Veiculo; onFeito: () => void }) {
  const [f, setF] = useState<DocForm>(DOC_VAZIO);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function registrar() {
    setErro(null); setEnviando(true);
    try {
      if (!f.vencimento) { setErro("Informe o vencimento do documento."); return; }
      const anexo = arquivo ? await enviarAnexo(companyId, `frota/${veiculo.id}`, arquivo) : null;
      const { error } = await supabase.rpc("fn_hub_frota_documento_salvar", {
        p_company_id: companyId, p_id: null,
        p_dados: { veiculo_id: veiculo.id, tipo: f.tipo, vencimento: f.vencimento, valor: decimal(f.valor), anexo_path: anexo },
      });
      if (error) { setErro(erroAmigavel(error)); return; }
      setF(DOC_VAZIO); setArquivo(null);
      onFeito();
    } catch (e) {
      setErro(erroAmigavel(e));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-xl border p-3" style={{ borderColor: BD }}>
        <div className="mb-2 text-sm font-semibold">Registrar documento com vencimento</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Campo rotulo="Tipo"><AjudaCampo chave="projetos.frota.doc_tipo" rota={ROTA} />
            <select aria-label="Tipo do documento" className={inp} value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}>
              {TIPOS_DOC.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Vencimento"><AjudaCampo chave="projetos.frota.doc_vencimento" rota={ROTA} /><input aria-label="Vencimento" type="date" className={inp} value={f.vencimento} onChange={(e) => setF({ ...f, vencimento: e.target.value })} /></Campo>
          <Campo rotulo="Valor (opcional)"><AjudaCampo chave="projetos.frota.doc_valor" rota={ROTA} /><CampoMoeda testId="frota-doc-valor" className={inp} value={f.valor} onChange={(v) => setF({ ...f, valor: v })} placeholder="R$ 0,00" /></Campo>
          <Campo rotulo="Anexo do documento"><AjudaCampo chave="projetos.frota.doc_anexo" rota={ROTA} />
            <input aria-label="Anexo do documento" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-xs" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
          </Campo>
        </div>
        {erro && <div role="alert" className="mt-2 text-xs text-red-700">{erro}</div>}
        <button onClick={registrar} disabled={enviando} className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ background: ESP }}>
          {enviando ? "Salvando…" : "Registrar documento"}
        </button>
      </div>

      <div>
        <div className="mb-2 text-sm font-semibold">Documentos</div>
        {veiculo.documentos.length === 0 && <div className="text-xs" style={{ color: TXM }}>Nenhum documento com vencimento.</div>}
        <div className="space-y-2">
          {veiculo.documentos.map((d) => (
            <LinhaDoc key={d.id} d={d} onFeito={onFeito} />
          ))}
        </div>
      </div>
    </div>
  );
}

function LinhaDoc({ d, onFeito }: { d: Doc; onFeito: () => void }) {
  const [renovando, setRenovando] = useState(false);
  const [novo, setNovo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const [excluindoBusy, setExcluindoBusy] = useState(false);
  const rotuloTipo = TIPOS_DOC.find(([v]) => v === d.tipo)?.[1] ?? d.tipo;

  async function renovar() {
    setErro(null);
    if (!novo) { setErro("Informe o novo vencimento."); return; }
    const { error } = await supabase.rpc("fn_hub_frota_documento_renovar", { p_id: d.id, p_vencimento: novo, p_valor: null, p_anexo: null });
    if (error) { setErro(erroAmigavel(error)); return; }
    setRenovando(false); setNovo("");
    onFeito();
  }

  async function excluir(motivo: string) {
    setExcluindoBusy(true); setErro(null);
    const { error } = await supabase.rpc("fn_hub_frota_documento_excluir", { p_id: d.id, p_motivo: motivo });
    setExcluindoBusy(false);
    if (error) { setErro(erroAmigavel(error)); return; }
    setConfirmando(false);
    onFeito();
  }

  return (
    <div className="rounded-lg border p-2 text-xs" style={{ borderColor: BD, background: FUNDO[d.status] }}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold">{rotuloTipo} · vence {dataBR(d.vencimento)}</div>
          <div style={{ color: COR[d.status] }}>
            {d.dias < 0 ? `vencido há ${Math.abs(d.dias)} dia(s)` : `faltam ${d.dias} dia(s)`}
            {d.valor != null ? ` · ${moeda(d.valor)}` : ""}
          </div>
          {d.anexo_path && <button onClick={() => abrirAnexo(d.anexo_path as string)} className="mt-1 underline" style={{ color: ESP }}>Abrir anexo</button>}
        </div>
        <div className="flex flex-col items-end gap-1">
          <button onClick={() => setRenovando((x) => !x)} className="underline" style={{ color: ESP }}>Renovar</button>
          <button onClick={() => setConfirmando(true)} className="underline" style={{ color: TXM }}>Excluir</button>
        </div>
      </div>
      {confirmando && (
        <MotivoExclusaoModal
          titulo={`Excluir ${rotuloTipo}?`}
          descricao="O documento sai da lista e deixa de contar no alerta de vencimento deste veículo. Fica registrado na auditoria."
          confirmarLabel="Excluir documento"
          busy={excluindoBusy}
          onVoltar={() => setConfirmando(false)}
          onConfirmar={(m) => void excluir(m)}
        />
      )}
      {renovando && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">
            <input aria-label="Novo vencimento" type="date" className="rounded-lg border px-2 py-1 text-xs" value={novo} onChange={(e) => setNovo(e.target.value)} />
            <AjudaCampo chave="projetos.frota.doc_renovar" rota={ROTA} />
          </label>
          <button onClick={renovar} className="rounded-lg px-3 py-1 text-xs font-semibold text-white" style={{ background: ESP }}>Confirmar renovação</button>
        </div>
      )}
      {erro && <div role="alert" className="mt-1 text-red-700">{erro}</div>}
    </div>
  );
}

// SPEC v2 1.2 (chamado #11433): os itens do plano do veículo viram um checklist — marca tudo o que foi feito na parada
// (ex.: óleo do motor + filtro + óleo da caixa + óleo do diferencial), cada um com especificação e litros opcionais.
// Cada item marcado vira um registro com o mesmo km e data e zera o alerta daquele item (RPC com itens[] numa transação).
type ItemForm = { tipo: string; marcado: boolean; especificacao: string; litros: string; valor: string };

function AbaManutencoes({ companyId, veiculo }: { companyId: string; veiculo: Veiculo }) {
  const [lista, setLista] = useState<Registro[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const itensDoPlano = (): ItemForm[] => veiculo.planos.map((p) => ({ tipo: p.tipo, marcado: false, especificacao: p.especificacao ?? "", litros: "", valor: "" }));
  const [itens, setItens] = useState<ItemForm[]>(itensDoPlano);
  const [outro, setOutro] = useState<ItemForm>({ tipo: "", marcado: true, especificacao: "", litros: "", valor: "" });
  const [r, setR] = useState({ data: "", km: veiculo.km_atual ? String(Math.round(veiculo.km_atual)) : "", valor: "", fornecedor: "", descricao: "" });
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [excluirId, setExcluirId] = useState<string | null>(null);
  const [excluindoBusy, setExcluindoBusy] = useState(false);

  const carregar = useCallback(async () => {
    const { data } = await supabase.from("erp_hub_frota_manutencao_registro")
      .select("id, tipo, data, km_na_manutencao, valor, fornecedor, descricao, anexo_path, especificacao, litros")
      .eq("veiculo_id", veiculo.id).is("excluido_em", null).order("data", { ascending: false });
    setLista((data ?? []) as Registro[]);
  }, [veiculo.id]);
  useEffect(() => { void carregar(); }, [carregar]);

  const marcados = [...itens.filter((i) => i.marcado), ...(outro.tipo.trim() ? [outro] : [])];

  async function registrar() {
    setErro(null); setMsg(null);
    if (marcados.length === 0) { setErro("Marque o que foi feito (ou escreva o item em “Outro item”)."); return; }
    if (!r.km.trim()) { setErro("Informe o km do veículo na hora da manutenção."); return; }
    setEnviando(true);
    try {
      const anexo = arquivo ? await enviarAnexo(companyId, `frota/${veiculo.id}`, arquivo) : null;
      const { error } = await supabase.rpc("fn_hub_frota_manutencao_registrar", {
        p_veiculo_id: veiculo.id,
        p_dados: {
          km: r.km.replace(/\D/g, ""), data: r.data, valor: decimal(r.valor), fornecedor: r.fornecedor, descricao: r.descricao, anexo_path: anexo,
          itens: marcados.map((i) => ({ tipo: i.tipo.trim(), especificacao: i.especificacao, litros: decimal(i.litros), valor: decimal(i.valor) })),
        },
      });
      if (error) { setErro(erroAmigavel(error)); return; }
      setMsg(`${marcados.length} item(ns) registrado(s). O alerta de cada um recomeça deste km.`);
      setItens(itensDoPlano().map((i) => ({ ...i, especificacao: marcados.find((m) => m.tipo === i.tipo)?.especificacao || i.especificacao })));
      setOutro({ tipo: "", marcado: true, especificacao: "", litros: "", valor: "" });
      setR({ ...r, data: "", valor: "", fornecedor: "", descricao: "" });
      setArquivo(null);
      void carregar();
    } catch (e) {
      setErro(erroAmigavel(e, "Não foi possível registrar a manutenção. Tente de novo."));
    } finally {
      setEnviando(false);
    }
  }

  async function excluir(id: string, motivo: string) {
    setExcluindoBusy(true); setErro(null);
    const { error } = await supabase.rpc("fn_hub_frota_manutencao_excluir", { p_registro_id: id, p_motivo: motivo });
    setExcluindoBusy(false);
    if (error) { setErro(erroAmigavel(error)); return; }
    setExcluirId(null);
    void carregar();
  }

  const setItem = (i: number, n: Partial<ItemForm>) => setItens(itens.map((x, j) => (j === i ? { ...x, ...n } : x)));
  const plano = (tipo: string) => veiculo.planos.find((p) => p.tipo === tipo);

  return (
    <div className="mt-4 space-y-4">
      <div className="rounded-xl border p-3" style={{ borderColor: BD }}>
        <div className="mb-2 text-sm font-semibold">Registrar manutenção feita</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Campo rotulo="Data"><AjudaCampo chave="projetos.frota.data_manutencao" rota={ROTA} /><input aria-label="Data" type="date" className={inp} value={r.data} onChange={(e) => setR({ ...r, data: e.target.value })} /></Campo>
          <Campo rotulo="Km na manutenção"><AjudaCampo chave="projetos.frota.km_manutencao" rota={ROTA} /><input aria-label="Km na manutenção" inputMode="numeric" className={inp} value={r.km} onChange={(e) => setR({ ...r, km: e.target.value })} /></Campo>
        </div>

        <div className="mt-3 space-y-2" data-testid="frota-checklist-itens">
          <div className="flex items-center gap-1 text-xs font-semibold" style={{ color: TXM }}>O que foi feito<AjudaCampo chave="projetos.frota.itens_manutencao" rota={ROTA} /></div>
          {itens.length === 0 && <div className="text-xs" style={{ color: TXM }}>Este veículo ainda não tem itens no plano — escreva o item em “Outro item” ou monte o plano na aba Dados e plano.</div>}
          {itens.map((it, i) => (
            <div key={it.tipo + i} className="rounded-lg border p-2" style={{ borderColor: it.marcado ? ESP : BD, background: it.marcado ? BG : BRANCO }}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" aria-label={`Feito: ${it.tipo}`} checked={it.marcado} onChange={(e) => setItem(i, { marcado: e.target.checked })} />
                <span className="font-semibold">{it.tipo}</span>
                {plano(it.tipo) && <span className="text-[12px]" style={{ color: COR[plano(it.tipo)!.status] }}>{faltaPlano(plano(it.tipo)!)}</span>}
                <AjudaCampo chave="projetos.frota.itens_manutencao" rota={ROTA} />
              </label>
              {it.marcado && (
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Campo rotulo="Especificação"><AjudaCampo chave={chaveEspec(it.tipo)} rota={ROTA} /><input aria-label={`Especificação ${it.tipo}`} className={inp} value={it.especificacao} onChange={(e) => setItem(i, { especificacao: e.target.value })} placeholder="ex.: 15W40 sintético" /></Campo>
                  <Campo rotulo="Litros (opcional)"><AjudaCampo chave="projetos.frota.litros_item" rota={ROTA} /><input aria-label={`Litros ${it.tipo}`} inputMode="decimal" className={inp} value={it.litros} onChange={(e) => setItem(i, { litros: e.target.value })} /></Campo>
                  <Campo rotulo="Valor do item (opcional)"><AjudaCampo chave="projetos.frota.valor_item" rota={ROTA} /><CampoMoeda testId={`frota-item-valor-${i}`} className={inp} value={it.valor} onChange={(v) => setItem(i, { valor: v })} placeholder="R$ 0,00" /></Campo>
                </div>
              )}
            </div>
          ))}
          <div className="rounded-lg border border-dashed p-2" style={{ borderColor: BD }}>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Campo rotulo="Outro item (opcional)"><AjudaCampo chave="projetos.frota.tipo_manutencao" rota={ROTA} />
                <input aria-label="Tipo da manutenção" list="frota-tipos-reg" className={inp} value={outro.tipo} onChange={(e) => setOutro({ ...outro, tipo: e.target.value })} placeholder="ex.: Filtro de ar" />
                <datalist id="frota-tipos-reg">{SUGESTOES.map((x) => <option key={x} value={x} />)}</datalist>
              </Campo>
              <Campo rotulo="Especificação"><AjudaCampo chave={chaveEspec(outro.tipo)} rota={ROTA} /><input aria-label="Especificação outro item" className={inp} value={outro.especificacao} onChange={(e) => setOutro({ ...outro, especificacao: e.target.value })} /></Campo>
              <Campo rotulo="Litros (opcional)"><AjudaCampo chave="projetos.frota.litros_item" rota={ROTA} /><input aria-label="Litros outro item" inputMode="decimal" className={inp} value={outro.litros} onChange={(e) => setOutro({ ...outro, litros: e.target.value })} /></Campo>
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Campo rotulo="Valor total (opcional)"><AjudaCampo chave="projetos.frota.valor" rota={ROTA} /><CampoMoeda testId="frota-manut-valor" className={inp} value={r.valor} onChange={(v) => setR({ ...r, valor: v })} placeholder="R$ 0,00" /></Campo>
          <Campo rotulo="Fornecedor (opcional)"><AjudaCampo chave="projetos.frota.fornecedor" rota={ROTA} /><input aria-label="Fornecedor" className={inp} value={r.fornecedor} onChange={(e) => setR({ ...r, fornecedor: e.target.value })} /></Campo>
          <Campo rotulo="Descrição (opcional)"><AjudaCampo chave="projetos.frota.descricao" rota={ROTA} /><input aria-label="Descrição" className={inp} value={r.descricao} onChange={(e) => setR({ ...r, descricao: e.target.value })} /></Campo>
          <Campo rotulo="Anexo (nota ou laudo)"><AjudaCampo chave="projetos.frota.manutencao_anexo" rota={ROTA} />
            <input aria-label="Anexo da manutenção" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="text-xs" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
          </Campo>
        </div>
        {erro && <div role="alert" className="mt-2 text-xs text-red-700">{erro}</div>}
        {msg && <div className="mt-2 text-xs text-green-700">{msg}</div>}
        <button data-testid="frota-registrar-manutencao" onClick={registrar} disabled={enviando} className="mt-3 rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" style={{ background: ESP }}>
          {enviando ? "Salvando…" : marcados.length > 1 ? `Registrar ${marcados.length} itens` : "Registrar"}
        </button>
      </div>

      <div>
        <div className="mb-2 text-sm font-semibold">Histórico</div>
        {lista.length === 0 && <div className="text-xs" style={{ color: TXM }}>Nenhuma manutenção registrada.</div>}
        <div className="space-y-2">
          {lista.map((x) => (
            <div key={x.id} className="flex items-start justify-between gap-2 rounded-lg border p-2 text-xs" style={{ borderColor: BD }}>
              <div>
                <div className="font-semibold">{x.tipo}{x.especificacao ? ` · ${x.especificacao}` : ""} · {dataBR(x.data)}</div>
                <div style={{ color: TXM }}>
                  {num(x.km_na_manutencao)} km{x.litros != null ? ` · ${Number(x.litros).toLocaleString("pt-BR")} L` : ""}{x.fornecedor ? ` · ${x.fornecedor}` : ""}{x.valor != null ? ` · ${moeda(x.valor)}` : ""}
                </div>
                {x.descricao && <div style={{ color: TXM }}>{x.descricao}</div>}
                {x.anexo_path && <button onClick={() => abrirAnexo(x.anexo_path as string)} className="mt-1 underline" style={{ color: ESP }}>Abrir anexo</button>}
              </div>
              <button onClick={() => setExcluirId(x.id)} className="text-[12px] underline" style={{ color: TXM }}>Excluir</button>
            </div>
          ))}
        </div>
      </div>
      {excluirId && (
        <MotivoExclusaoModal
          titulo="Excluir esta manutenção?"
          descricao="O registro sai do histórico de manutenções deste veículo. Fica registrado na auditoria."
          confirmarLabel="Excluir manutenção"
          busy={excluindoBusy}
          onVoltar={() => setExcluirId(null)}
          onConfirmar={(m) => { const id = excluirId; if (id) void excluir(id, m); }}
        />
      )}
    </div>
  );
}
