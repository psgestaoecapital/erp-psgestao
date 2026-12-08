import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// Lazy init pra evitar erro de build se env var faltar
function getAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Credenciais Supabase não configuradas no servidor');
  return createClient(url, key, { auth: { persistSession: false } });
}

// GET: retorna dados do orçamento para exibir ao cliente
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ hash: string }> }
) {
  try {
    const { hash } = await context.params;
    if (!hash || hash.length < 8) {
      return NextResponse.json({ error: 'Hash inválido' }, { status: 400 });
    }

    const sbAdmin = getAdmin();

    const { data: orc, error } = await sbAdmin
      .from('erp_orcamentos')
      .select('*')
      .eq('hash_publico', hash)
      .maybeSingle();

    if (error || !orc) {
      return NextResponse.json({ error: 'Orçamento não encontrado' }, { status: 404 });
    }

    const { data: itens } = await sbAdmin
      .from('erp_orcamentos_itens')
      .select('*')
      .eq('orcamento_id', orc.id)
      .is('excluido_em', null) // item excluído (soft-delete) não aparece para o cliente — igual ao PDF
      .order('ordem');

    const { data: empresa } = await sbAdmin
      .from('companies')
      .select('razao_social, nome_fantasia, cnpj, cidade_estado, logo_url')
      .eq('id', orc.company_id)
      .maybeSingle();

    const now = new Date().toISOString();
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0] || req.headers.get('x-real-ip') || '';

    if (orc.status === 'enviado') {
      await sbAdmin.from('erp_orcamentos').update({
        status: 'visualizado',
        visualizado_em: now,
        visualizado_ip: ip,
        qtd_visualizacoes: (orc.qtd_visualizacoes || 0) + 1,
      }).eq('id', orc.id);

      await sbAdmin.from('erp_orcamento_historico').insert({
        orcamento_id: orc.id,
        company_id: orc.company_id,
        evento: 'visualizado',
        detalhe: 'Cliente abriu o orçamento pela primeira vez',
        ip_address: ip,
      });

      orc.status = 'visualizado';
      orc.qtd_visualizacoes = (orc.qtd_visualizacoes || 0) + 1;
    } else if (['visualizado', 'aprovado', 'recusado'].includes(orc.status)) {
      await sbAdmin.from('erp_orcamentos').update({
        qtd_visualizacoes: (orc.qtd_visualizacoes || 0) + 1,
      }).eq('id', orc.id);
    }

    const expirado = orc.data_validade && new Date(orc.data_validade) < new Date() &&
                     !['aprovado', 'recusado', 'convertido'].includes(orc.status);

    return NextResponse.json({
      orcamento: orc,
      itens: itens || [],
      empresa: empresa || { razao_social: 'Empresa', nome_fantasia: 'Empresa' },
      expirado,
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Erro interno' }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ hash: string }> }
) {
  try {
    const { hash } = await context.params;
    const body = await req.json();
    const { acao, nome_aprovador, comentario } = body;

    if (!['aprovar', 'recusar'].includes(acao)) {
      return NextResponse.json({ error: 'Ação inválida' }, { status: 400 });
    }

    const sbAdmin = getAdmin();

    const { data: orc } = await sbAdmin
      .from('erp_orcamentos')
      .select('id, company_id, status, numero, cliente_nome, total, data_validade')
      .eq('hash_publico', hash)
      .maybeSingle();

    if (!orc) {
      return NextResponse.json({ error: 'Orçamento não encontrado' }, { status: 404 });
    }

    if (['aprovado', 'recusado', 'convertido'].includes(orc.status)) {
      return NextResponse.json({ error: `Este orçamento já foi ${orc.status}` }, { status: 400 });
    }

    if (orc.data_validade && new Date(orc.data_validade) < new Date()) {
      return NextResponse.json({ error: 'Orçamento expirado' }, { status: 400 });
    }

    const now = new Date().toISOString();
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0] || req.headers.get('x-real-ip') || '';
    const novoStatus = acao === 'aprovar' ? 'aprovado' : 'recusado';

    const update: any = { status: novoStatus };
    if (acao === 'aprovar') update.data_aprovacao = now;
    if (acao === 'recusar') update.data_recusa = now;

    await sbAdmin.from('erp_orcamentos').update(update).eq('id', orc.id);

    await sbAdmin.from('erp_orcamento_historico').insert({
      orcamento_id: orc.id,
      company_id: orc.company_id,
      evento: acao === 'aprovar' ? 'aprovado_cliente' : 'recusado_cliente',
      detalhe: `${acao === 'aprovar' ? '✅ Aprovado' : '❌ Recusado'} por ${nome_aprovador || 'Cliente'}${comentario ? ' — ' + comentario : ''}`,
      usuario_nome: nome_aprovador || 'Cliente (público)',
      ip_address: ip,
      metadata: { acao, nome_aprovador, comentario, via: 'link_publico' },
    });

    // ELO aceite → Pedido: ao aprovar, gera o Pedido reusando o converter existente
    // (converter_orcamento_pedido — RD-26). Idempotente: só cria com pedido_id NULL, e o
    // guard de status no topo já bloqueia 2o aceite → nunca duplica Pedido. O Pedido nasce
    // com o company_id do orçamento (Pilar 2 — não vaza entre empresas).
    let pedido_id: string | null = null;
    let pedido_aviso: string | undefined;
    if (acao === 'aprovar') {
      const { data: pid, error: convErr } = await sbAdmin.rpc('converter_orcamento_pedido', {
        p_orcamento_id: orc.id,
        p_user_id: null,
      });
      if (convErr) {
        // O aceite do cliente VALE; a geração do Pedido fica pendente pra equipe concluir.
        pedido_aviso = 'Proposta aprovada. A geração do pedido será concluída pela equipe.';
        await sbAdmin.from('erp_orcamento_historico').insert({
          orcamento_id: orc.id,
          company_id: orc.company_id,
          evento: 'conversao_pendente',
          detalhe: `Aprovado pelo cliente, mas a conversão em pedido falhou: ${convErr.message}`,
          usuario_nome: 'sistema',
          ip_address: ip,
        });
      } else {
        pedido_id = (pid as string) ?? null; // converter já marcou o orçamento como 'convertido'
      }
    }

    return NextResponse.json({
      success: true,
      status: acao === 'aprovar' && pedido_id ? 'convertido' : novoStatus,
      pedido_id,
      aviso: pedido_aviso,
      message: acao === 'aprovar'
        ? 'Orçamento aprovado com sucesso!'
        : 'Orçamento recusado. Obrigado pelo retorno.'
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message || 'Erro interno' }, { status: 500 });
  }
}
