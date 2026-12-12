-- RD-95: o seletor de "Empresa" (grupo multiempresa) da tela de Meio ambiente ganha "?" próprio.
-- Tela: /dashboard/ehs/meio-ambiente. Aditiva e idempotente (ON CONFLICT (chave) DO UPDATE).
-- Antes o "?" reusava a chave "atividade" (texto errado para um seletor de empresa).
-- Apenas ajuda de campo (texto de interface); NÃO altera regra/cálculo de aspectos ambientais.

INSERT INTO public.erp_ajuda_campo
  (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('ehs.meio_ambiente.empresa',
   '/dashboard/ehs/meio-ambiente',
   'Meio ambiente',
   'Empresa',
   'Escolha de qual empresa do seu grupo você quer ver e lançar os aspectos ambientais. Aparece só quando você tem mais de uma empresa.',
   'Separa os aspectos ambientais por empresa: a lista, o resumo e o cadastro passam a valer para a empresa escolhida aqui.',
   'Ex.: com matriz e filial no mesmo grupo, selecione a filial para ver só os aspectos dela.',
   'Lançar um aspecto na empresa errada: confira a empresa selecionada aqui antes de incluir ou editar.',
   'compliance', 1, 'publicado')
ON CONFLICT (chave) DO UPDATE SET
  rota=EXCLUDED.rota, grupo=EXCLUDED.grupo, rotulo=EXCLUDED.rotulo,
  o_que_preencher=EXCLUDED.o_que_preencher, para_que_serve=EXCLUDED.para_que_serve,
  exemplo=EXCLUDED.exemplo, erro_comum=EXCLUDED.erro_comum, vertical=EXCLUDED.vertical,
  ordem=EXCLUDED.ordem, status=EXCLUDED.status;
