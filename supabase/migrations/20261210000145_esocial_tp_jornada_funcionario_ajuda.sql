-- RH / Folha · eSocial · RADAR RD-107 · EC 141/2026 (fim da escala 6x1) · ajuda RD-95 do seletor de tpJornada (fatia 3 · tela)
-- Norma: EC 141/2026 + NT eSocial S-1.3 nº 08/2026 (24/11/2026). Texto do "?" do campo "Tipo de jornada (eSocial)"
-- acrescentado no cadastro do funcionário (/dashboard/ehs/funcionarios/[id], seção Contrato). Aditiva e idempotente.
-- Usa fn_esocial_tp_jornada_listar e fn_rh_funcionario_jornada_obter/_definir (já na main). RD-100: sem terceiro.

INSERT INTO public.erp_ajuda_campo (chave, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, ordem, rota, vertical, status)
SELECT v.chave, v.grupo, v.rotulo, v.o, v.p, v.e, v.x, v.ordem, '/dashboard/ehs/funcionarios/[id]', 'ehs', 'publicado'
FROM (VALUES
 ('compliance.funcionario.tp_jornada', 'Contrato', 'Tipo de jornada (eSocial)',
  'Escolha o código do tipo de jornada do vínculo, conforme o eSocial (campo tpJornada, grupo horContratual dos eventos S-2200/S-2206). A lista traz a descrição oficial de cada código; a escolha é da empresa — o sistema só informa.',
  'Alimenta os eventos do eSocial e sinaliza quais vínculos precisam ser revistos pela EC 141/2026 (fim da escala 6x1): a partir de 16/12/2026 os códigos 3, 4, 5 e 6 deixam de ser aceitos; os novos 13 a 19 passam a valer em 01/12/2026.',
  'Turno 12x36 → código 2. Dois descansos semanais em dias fixos fora do domingo → código 18 (novo, EC 141/2026).',
  'Deixar num código que encerra em 15/12/2026 (3, 4, 5 ou 6) sem informar o novo tpJornada no S-2206 até 15/01/2027. O aviso em amarelo na tela mostra quando isso acontece.',
  25)
) AS v(chave, grupo, rotulo, o, p, e, x, ordem)
ON CONFLICT (chave) DO NOTHING;
