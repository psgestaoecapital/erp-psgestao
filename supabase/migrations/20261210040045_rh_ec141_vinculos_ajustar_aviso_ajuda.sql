-- RH / EHS · eSocial · RADAR RD-107 · EC 141/2026 (fim da escala 6x1) · ajuda RD-95 do AVISO "Vínculos a ajustar"
-- Norma: EC 141/2026 + comunicado eSocial dos novos códigos tpJornada (NT S-1.3 nº 08/2026, 24/11/2026).
-- Textos do "?" do aviso e da ação "Ver quais" acrescentados na LISTA de funcionários (/dashboard/ehs/funcionarios).
-- O aviso lê fn_rh_vinculos_ajustar_resumo() e a lista lê fn_rh_vinculos_ajustar_listar() (ambas já na main, SECURITY
-- DEFINER escopadas por get_user_company_ids). Aditiva e idempotente. RD-100: sem nome de terceiro.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/ehs/funcionarios', 'ehs', 'publicado'
FROM (VALUES
 ('compliance.funcionarios.ec141_aviso', 'Vínculos', 'Vínculos a ajustar (EC 141/2026)',
  'Nada a preencher — é um aviso. O número conta os funcionários ativos das empresas em tela que precisam rever o Tipo de jornada (eSocial) antes do prazo: os que estão sem tipo de jornada definido e os que estão num código que deixa de ser aceito a partir de 16/12/2026.',
  'Avisa, num só lugar, quem ainda falta acertar por causa da EC 141/2026 (fim da escala 6x1): jornada máxima de 42h/semana e dois descansos semanais a partir de 16/12/2026. Serve de lista de pendências para gerar o S-2206 de cada vínculo no eSocial até 15/01/2027.',
  'Aparece "12 vínculos a ajustar": 9 ainda sem tipo de jornada e 3 num código que encerra em 15/12/2026.',
  'Ignorar o aviso e deixar vínculos sem o novo tpJornada: o S-2206 pode ser rejeitado pelo eSocial depois de 16/12/2026.',
  5),
 ('compliance.funcionarios.ec141_ver_lista', 'Vínculos', 'Ver quais vínculos ajustar',
  'Nada a preencher — é uma ação. Abre a lista de quem precisa de ajuste, com o tipo de jornada atual e o prazo do S-2206; cada linha leva ao cadastro do funcionário para definir o novo tipo de jornada.',
  'Serve para ir direto de cada pendência da EC 141/2026 ao cadastro onde o Tipo de jornada (eSocial) é definido, sem procurar o funcionário na lista.',
  'Clicar em "Ver quais" e depois em "Ajustar" na linha do funcionário sem tipo de jornada.',
  'Esperar a lista estar vazia para só então agir: o ideal é zerar as pendências antes de 16/12/2026.',
  6)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
