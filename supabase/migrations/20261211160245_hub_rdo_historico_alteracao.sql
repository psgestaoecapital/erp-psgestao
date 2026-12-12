-- Hub · Obras · tela 321 (Diário de Obra / RDO) · req 47fbe3a2
-- "Data da execução separada da data de registro (aceita registro retroativo),
--  com histórico de alteração."
--
-- A tela já separa execução (projetos_obra_rdo.data) do registro (criado_em) e
-- aceita data retroativa (fn_obra_rdo_salvar barra só data futura). O que faltava
-- para o requisito é o HISTÓRICO DE ALTERAÇÃO: quando um diário já lançado é
-- editado (a RPC faz UPDATE na linha do mesmo os_id+data), guardar o que mudou e
-- os valores anteriores, com quem alterou e quando.
--
-- Esta migration é ADITIVA e NÃO reescreve a fn_obra_rdo_salvar: o histórico é
-- capturado por um trigger AFTER UPDATE no projetos_obra_rdo. Diário em obra é
-- dado da vertical Hub (não é núcleo financeiro): não toca dinheiro, fiscal nem
-- cadastro compartilhado.

-- 1) Tabela de histórico (append-only; uma linha por edição com campos alterados)
CREATE TABLE IF NOT EXISTS public.projetos_obra_rdo_historico (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rdo_id             uuid NOT NULL REFERENCES public.projetos_obra_rdo(id) ON DELETE CASCADE,
  company_id         uuid NOT NULL,
  alterado_em        timestamptz NOT NULL DEFAULT now(),
  alterado_por       uuid,
  campos_alterados   text[] NOT NULL,
  valores_anteriores jsonb  NOT NULL DEFAULT '{}'::jsonb
);

COMMENT ON TABLE public.projetos_obra_rdo_historico IS
  'Histórico de alteração do diário de obra (RDO) — tela 321 req 47fbe3a2. Append-only: cada edição de um RDO existente grava os campos que mudaram e seus valores anteriores.';

CREATE INDEX IF NOT EXISTS idx_rdo_historico_rdo
  ON public.projetos_obra_rdo_historico (rdo_id, alterado_em DESC);
CREATE INDEX IF NOT EXISTS idx_rdo_historico_company
  ON public.projetos_obra_rdo_historico (company_id, alterado_em DESC);

-- 2) RLS por empresa (espelha a policy de leitura do projetos_obra_rdo)
ALTER TABLE public.projetos_obra_rdo_historico ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.projetos_obra_rdo_historico FROM anon, PUBLIC;
REVOKE ALL ON public.projetos_obra_rdo_historico FROM authenticated;
GRANT SELECT ON public.projetos_obra_rdo_historico TO authenticated;

DROP POLICY IF EXISTS projetos_obra_rdo_historico_ler ON public.projetos_obra_rdo_historico;
CREATE POLICY projetos_obra_rdo_historico_ler
  ON public.projetos_obra_rdo_historico
  FOR SELECT TO authenticated
  USING (is_admin() OR (company_id IN (SELECT get_user_company_ids())));
-- Sem policy de INSERT/UPDATE/DELETE: só o trigger (SECURITY DEFINER, dono da
-- tabela) grava; o usuário final nunca escreve direto no histórico.

-- 3) Trigger: grava histórico quando um RDO já existente é EDITADO
CREATE OR REPLACE FUNCTION public.fn_obra_rdo_historico_registrar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_campos text[] := '{}';
  v_old jsonb := '{}'::jsonb;
BEGIN
  -- Só registra edição de conteúdo de diário vivo (exclusão lógica é tratada à parte).
  IF OLD.data IS DISTINCT FROM NEW.data THEN
    v_campos := v_campos || 'data';
    v_old := v_old || jsonb_build_object('data', OLD.data);
  END IF;
  IF OLD.clima IS DISTINCT FROM NEW.clima THEN
    v_campos := v_campos || 'clima';
    v_old := v_old || jsonb_build_object('clima', OLD.clima);
  END IF;
  IF OLD.praticavel IS DISTINCT FROM NEW.praticavel THEN
    v_campos := v_campos || 'praticavel';
    v_old := v_old || jsonb_build_object('praticavel', OLD.praticavel);
  END IF;
  IF OLD.efetivo IS DISTINCT FROM NEW.efetivo THEN
    v_campos := v_campos || 'efetivo';
    v_old := v_old || jsonb_build_object('efetivo', OLD.efetivo);
  END IF;
  IF OLD.atividades IS DISTINCT FROM NEW.atividades THEN
    v_campos := v_campos || 'atividades';
    v_old := v_old || jsonb_build_object('atividades', OLD.atividades);
  END IF;
  IF OLD.ocorrencias IS DISTINCT FROM NEW.ocorrencias THEN
    v_campos := v_campos || 'ocorrencias';
    v_old := v_old || jsonb_build_object('ocorrencias', OLD.ocorrencias);
  END IF;
  IF OLD.quantidade_executada IS DISTINCT FROM NEW.quantidade_executada THEN
    v_campos := v_campos || 'quantidade_executada';
    v_old := v_old || jsonb_build_object('quantidade_executada', OLD.quantidade_executada);
  END IF;
  IF OLD.fotos IS DISTINCT FROM NEW.fotos THEN
    v_campos := v_campos || 'fotos';
    v_old := v_old || jsonb_build_object('fotos', to_jsonb(OLD.fotos));
  END IF;

  IF cardinality(v_campos) = 0 THEN
    RETURN NEW;  -- nada de conteúdo mudou (ex.: só atualizado_em) → não gera ruído
  END IF;

  INSERT INTO public.projetos_obra_rdo_historico
    (rdo_id, company_id, alterado_por, campos_alterados, valores_anteriores)
  VALUES (NEW.id, NEW.company_id, auth.uid(), v_campos, v_old);

  RETURN NEW;
END $function$;

-- Função de gatilho SECURITY DEFINER: fecha a chamada direta por anon (RD-94/segurança;
-- gatilho só dispara pelo UPDATE no projetos_obra_rdo, nunca por RPC do cliente).
REVOKE ALL ON FUNCTION public.fn_obra_rdo_historico_registrar() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_obra_rdo_historico ON public.projetos_obra_rdo;
CREATE TRIGGER trg_obra_rdo_historico
  AFTER UPDATE ON public.projetos_obra_rdo
  FOR EACH ROW
  WHEN (NEW.excluido_em IS NULL)  -- exclusão lógica (seta excluido_em) não entra no histórico de edição
  EXECUTE FUNCTION public.fn_obra_rdo_historico_registrar();
