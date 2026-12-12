-- Agro · Pecuária · Rebanho (tela 1, req 33070a63)
-- "Cada animal tem ... quando comprado, peso e valor de entrada registrados."
-- Hoje erp_pec_animal guarda data_nascimento e peso_entrada_kg, mas NAO o valor de entrada
-- (custo de compra do animal). Esta migration e ADITIVA:
--   1) adiciona a coluna valor_entrada (numeric) em erp_pec_animal;
--   2) estende fn_pec_animal_salvar com o parametro opcional p_valor_entrada;
--   3) cadastra a ajuda "?" (RD-95) do campo.
-- A coluna fica sob a mesma RLS por company_id ja existente na tabela (custo da propria
-- empresa, isolado por tenant); nao ha grant para anon/PUBLIC na tabela.

-- 1) Coluna aditiva (idempotente)
ALTER TABLE public.erp_pec_animal
  ADD COLUMN IF NOT EXISTS valor_entrada numeric;

COMMENT ON COLUMN public.erp_pec_animal.valor_entrada IS
  'Valor de entrada do animal (custo de compra, em R$). Preenchido quando origem = comprado. Base do custo por arroba.';

-- 2) RPC: adiciona p_valor_entrada (opcional). A assinatura muda, entao precisa
--    DROP + CREATE da versao de 17 args (os chamadores passam por nome).
DROP FUNCTION IF EXISTS public.fn_pec_animal_salvar(uuid, uuid, text, text, text, text, date, text, date, numeric, uuid, uuid, text, uuid, text, text, uuid);

CREATE OR REPLACE FUNCTION public.fn_pec_animal_salvar(
  p_company_id uuid,
  p_propriedade_id uuid,
  p_identificacao text DEFAULT NULL::text,
  p_sexo text DEFAULT NULL::text,
  p_categoria text DEFAULT 'outro'::text,
  p_raca text DEFAULT NULL::text,
  p_data_nascimento date DEFAULT NULL::date,
  p_origem text DEFAULT 'nascido'::text,
  p_data_entrada date DEFAULT NULL::date,
  p_peso_entrada_kg numeric DEFAULT NULL::numeric,
  p_lote_id uuid DEFAULT NULL::uuid,
  p_area_atual_id uuid DEFAULT NULL::uuid,
  p_sisbov text DEFAULT NULL::text,
  p_mae_id uuid DEFAULT NULL::uuid,
  p_contraparte_nome text DEFAULT NULL::text,
  p_observacao text DEFAULT NULL::text,
  p_id uuid DEFAULT NULL::uuid,
  p_valor_entrada numeric DEFAULT NULL::numeric
)
RETURNS uuid
LANGUAGE plpgsql
AS $function$
DECLARE v_id uuid;
BEGIN
  IF p_id IS NULL THEN
    INSERT INTO erp_pec_animal(company_id,propriedade_id,identificacao,sexo,categoria,raca,data_nascimento,
      origem,data_entrada,peso_entrada_kg,lote_id,area_atual_id,sisbov,mae_id,contraparte_nome,observacao,valor_entrada,criado_por)
    VALUES (p_company_id,p_propriedade_id,p_identificacao,p_sexo,p_categoria,p_raca,p_data_nascimento,
      p_origem,COALESCE(p_data_entrada,CURRENT_DATE),p_peso_entrada_kg,p_lote_id,p_area_atual_id,p_sisbov,
      p_mae_id,p_contraparte_nome,p_observacao,p_valor_entrada,auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE erp_pec_animal SET identificacao=p_identificacao,sexo=p_sexo,categoria=p_categoria,raca=p_raca,
      data_nascimento=p_data_nascimento,origem=p_origem,data_entrada=COALESCE(p_data_entrada,data_entrada),
      peso_entrada_kg=p_peso_entrada_kg,lote_id=p_lote_id,area_atual_id=p_area_atual_id,sisbov=p_sisbov,
      mae_id=p_mae_id,contraparte_nome=p_contraparte_nome,observacao=p_observacao,
      valor_entrada=COALESCE(p_valor_entrada,valor_entrada)
    WHERE id=p_id AND company_id=p_company_id RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $function$;

-- O DROP + CREATE devolve o EXECUTE padrao para PUBLIC (inclui anon). Retira e concede so a authenticated.
REVOKE ALL ON FUNCTION public.fn_pec_animal_salvar(uuid,uuid,text,text,text,text,date,text,date,numeric,uuid,uuid,text,uuid,text,text,uuid,numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_pec_animal_salvar(uuid,uuid,text,text,text,text,date,text,date,numeric,uuid,uuid,text,uuid,text,text,uuid,numeric) TO authenticated;

-- 3) Ajuda "?" (RD-95)
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, versao, status)
VALUES (
  'agro.rebanho.valor_entrada',
  '/dashboard/agro/rebanho/cadastrar',
  'Animal',
  'Valor de entrada (R$)',
  'Quanto custou o animal na compra, em reais. Preencha quando a origem for Comprado; em animal nascido pode deixar em branco.',
  'E a base do custo do animal: entra no custo por arroba e no resultado do lote. Sem ele, o custo comeca sem o valor de compra.',
  '2.800,00',
  'Lancar o valor do lote inteiro em um unico animal: o campo e por cabeca.',
  'agro',
  8,
  1,
  'publicado'
)
ON CONFLICT (chave) DO NOTHING;
