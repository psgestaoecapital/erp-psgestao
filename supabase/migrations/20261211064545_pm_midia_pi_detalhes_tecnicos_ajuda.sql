-- P&M · tela 101/102 · req c8ae0127 + 2a8b05d7 (blueprint_tela_requisito)
-- "Mídia simplificada: assistente em linguagem simples + campos técnicos RECOLHIDOS."
--
-- Fatia SÓ-TELA (Mídia/PI, /dashboard/pm/midia): os campos técnicos do PI (veículo, praça, formato,
-- período, valores, cliente/campanha/job, observações) passam a ficar numa seção "Detalhes técnicos"
-- recolhível — fechada por padrão no PI novo (o assistente já cobre o básico, então não duplica
-- veículo/praça/formato/período/valor logo abaixo do assistente) e aberta ao editar um PI existente.
-- Esta migration só semeia a chave de ajuda "?" (RD-95) do cabeçalho da seção. Nenhuma regra nova,
-- nenhum dado de cliente alterado. ADITIVO/idempotente.
-- RD-52: arquivo em supabase/migrations + PR (faixa desenvolvedor_5_g :45-:54, acima da main).

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o_que, v.para_que, v.exemplo, v.erro, v.ordem, v.rota, 'pm', 'publicado'
FROM (VALUES
 ('pm.midia.pi.detalhes_tecnicos', 'Mídia (PI)',
  'Detalhes técnicos',
  'Nada a preencher no cabeçalho — toque para abrir ou fechar a seção com os campos técnicos do PI.',
  'Reúne os campos técnicos do pedido de inserção (veículo, praça, formato, período, valores, cliente, campanha, job e observações). No PI novo a seção começa fechada porque o assistente de mídia acima já preenche o básico por você; abra se quiser revisar ou completar algum campo. Ao editar um PI que já existe, a seção já abre aberta para você ver tudo.',
  'Num PI novo rápido: responda o assistente e salve — os detalhes técnicos ficam preenchidos sem você abrir a seção. Para informar desconto, comissão ou vincular a uma campanha, toque em "Detalhes técnicos" para abrir.',
  'Procurar os campos técnicos e não achar: eles ficam dentro de "Detalhes técnicos" (fechada por padrão no PI novo). Toque no cabeçalho para abrir.',
  2, '/dashboard/pm/midia')
) AS v(chave, grupo, rotulo, o_que, para_que, exemplo, erro, ordem, rota)
WHERE EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'erp_ajuda_campo')
ON CONFLICT (chave) DO NOTHING;
