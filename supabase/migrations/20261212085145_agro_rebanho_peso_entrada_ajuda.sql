-- Agro · Rebanho · cadastro (requisito 33070a63): o cadastro avulso/folha de animal passa a capturar o
-- PESO DE ENTRADA (kg), que o fn_pec_animal_salvar já aceita em p_peso_entrada_kg (antes a tela mandava NULL).
-- Esta migration só semeia a ajuda "?" (RD-95) do campo novo. Aditiva, idempotente (WHERE NOT EXISTS),
-- catálogo global de ajuda (sem dado de empresa). Nenhuma estrutura alterada.

INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
SELECT 'agro.rebanho.peso_entrada', '/dashboard/agro/rebanho/cadastrar', 'Animal', 'Peso de entrada (kg)',
       'O peso do animal quando ele entrou na fazenda (na compra ou ao nascer). Pode deixar em branco se não pesou.',
       'É a base do ganho de peso: as pesagens seguintes são comparadas com este valor para calcular o GMD e o custo por arroba.',
       '320',
       'Deixar em branco em animal comprado faz o custo por arroba começar sem referência de peso de entrada.',
       'agro', 7, 'publicado'
WHERE NOT EXISTS (
  SELECT 1 FROM public.erp_ajuda_campo
  WHERE chave = 'agro.rebanho.peso_entrada' AND rota = '/dashboard/agro/rebanho/cadastrar'
);
