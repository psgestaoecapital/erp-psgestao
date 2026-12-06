// Orçamento (CEO 24/11; Eng. Chefe 04/12) — PDF REAL da proposta (arquivo .pdf que o usuário baixa).
// Gera a partir dos MESMOS dados da proposta pública (hash_publico, service-role como a rota pública).
// O desenho do PDF fica em src/lib/orcamento/propostaPdf.ts (função pura, sem banco): texto quebrado pela
// largura real da fonte (nunca corte por nº de caracteres), Apresentação + itens + totais (desconto visível)
// + condições comerciais + Observações, na mesma ordem do link público.
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { gerarPropostaPdf, type LogoBytes, type EmpresaPdf, type ClientePdf, type GestoraPdf } from "@/lib/orcamento/propostaPdf";

const HASH_RE = /^[a-f0-9]{16,64}$/i;

async function baixarLogo(url: string | null | undefined): Promise<LogoBytes> {
  if (!url) return null;
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    const ct = (r.headers.get("content-type") || "").toLowerCase();
    return { bytes, tipo: ct.includes("png") ? "png" : ct.includes("jpeg") || ct.includes("jpg") ? "jpg" : "?" };
  } catch { return null; }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ hash: string }> }) {
  const { hash } = await ctx.params;
  if (!HASH_RE.test(hash)) return NextResponse.json({ erro: "Link inválido" }, { status: 400 });

  const { data: orc } = await supabaseAdmin.from("erp_orcamentos").select("*").eq("hash_publico", hash).maybeSingle();
  if (!orc) return NextResponse.json({ erro: "Proposta não encontrada" }, { status: 404 });
  const { data: itens } = await supabaseAdmin.from("erp_orcamentos_itens").select("*").eq("orcamento_id", orc.id).is("excluido_em", null).order("ordem");
  const { data: empData } = await supabaseAdmin.from("companies")
    .select("razao_social, nome_fantasia, cnpj, inscricao_estadual, inscricao_municipal, ie_isento, logradouro, numero, bairro, cidade, uf_fiscal, cep, endereco, logo_url")
    .eq("id", orc.company_id).maybeSingle();
  // cliente completo (endereço/IE/contato); cai no snapshot do orçamento quando não há cadastro ligado.
  const { data: cliData } = orc.cliente_id
    ? await supabaseAdmin.from("erp_clientes")
        .select("razao_social, nome_fantasia, cnpj_cpf, inscricao_municipal, logradouro, numero, bairro, cidade, uf, cep, endereco, email, telefone, celular")
        .eq("id", orc.cliente_id).maybeSingle()
    : { data: null };
  // gestora da obra (cadastro de cliente) — só o nome + CNPJ.
  const { data: gestData } = orc.gestora_cadastro_id
    ? await supabaseAdmin.from("erp_clientes").select("razao_social, nome_fantasia, cnpj_cpf").eq("id", orc.gestora_cadastro_id).maybeSingle()
    : { data: null };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const emp = empData as Record<string, any> | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cli = cliData as Record<string, any> | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gest = gestData as Record<string, any> | null;

  const empresa: EmpresaPdf | null = emp ? { ...emp, uf: emp.uf_fiscal ?? null } : null;
  const cliente: ClientePdf | null = (cli || orc.cliente_nome)
    ? {
        razao_social: cli?.razao_social ?? null,
        nome: cli?.nome_fantasia ?? orc.cliente_nome ?? null,
        cnpj_cpf: cli?.cnpj_cpf ?? orc.cliente_cnpj ?? null,
        inscricao_municipal: cli?.inscricao_municipal ?? null,
        logradouro: cli?.logradouro ?? null, numero: cli?.numero ?? null, bairro: cli?.bairro ?? null,
        cidade: cli?.cidade ?? null, uf: cli?.uf ?? null, cep: cli?.cep ?? null, endereco: cli?.endereco ?? null,
        email: cli?.email ?? orc.cliente_email ?? null,
        telefone: cli?.telefone ?? cli?.celular ?? orc.cliente_telefone ?? null,
      }
    : null;
  const gestoraInfo: GestoraPdf | null = (gest || orc.gestora_nome)
    ? { nome: gest?.razao_social ?? gest?.nome_fantasia ?? orc.gestora_nome ?? null, cnpj: gest?.cnpj_cpf ?? null }
    : null;

  const [prestadora, gestoraLogo, clienteLogo] = await Promise.all([
    baixarLogo(emp?.logo_url), baixarLogo(orc.gestora_logo_url), baixarLogo(orc.cliente_logo_url),
  ]);
  const bytes = await gerarPropostaPdf({
    orc, itens: itens || [], empresa, cliente, gestora: gestoraInfo,
    logos: { prestadora, gestora: gestoraLogo, cliente: clienteLogo },
  });

  const nomeArq = `proposta-${(orc.numero || "orcamento").toString().replace(/[^\w.-]+/g, "_")}.pdf`;
  return new NextResponse(bytes as BodyInit, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${nomeArq}"`,
      "Cache-Control": "no-store",
    },
  });
}
