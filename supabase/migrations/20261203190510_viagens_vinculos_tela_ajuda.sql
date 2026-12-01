-- Viagens amarradas · PR2 (tela). Banco de apoio:
--  (1) nit da revisão da #7239: as 2 tabelas novas não precisam de INSERT/UPDATE/DELETE para o authenticated
--      — a escrita é só pelas RPCs SECURITY DEFINER (fn_viagem_participantes_salvar, fn__frota_km_registrar);
--      a leitura continua pela policy de SELECT. Tiramos o grant de escrita (mantém SELECT). service_role segue com tudo.
--  (2) ajuda RD-95 ("?") de todo campo novo da tela de viagens.
-- Tudo aditivo/idempotente. Nenhuma função ou view muda.

BEGIN;

-- (1) nit #7239 — escrita só pela RPC
REVOKE INSERT, UPDATE, DELETE ON public.erp_viagem_participante FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.erp_hub_frota_km_evento FROM authenticated;

-- (2) ajuda RD-95 dos campos novos
INSERT INTO public.erp_ajuda_campo (chave, rota, grupo, rotulo, o_que_preencher, para_que_serve, exemplo, erro_comum, vertical, ordem, status)
VALUES
  ('projetos.viagem.quem_vai', '/dashboard/projetos/viagens', 'Quem vai', 'Quem vai',
   'As pessoas e/ou equipes que vão na viagem. Escolha pela aba Pessoas (um a um) ou Equipes (puxa os integrantes).',
   'Deixa registrado quem viajou — e de quem é o acerto, quando a pessoa é a responsável.',
   'Pessoas: João, Maria · Equipe: Montagem A', 'Esquecer o responsável: o acerto fica sem dono.', 'hub_construcao', 1, 'publicado'),
  ('projetos.viagem.quem_vai_pessoa', '/dashboard/projetos/viagens', 'Quem vai', 'Pessoa (Mão de obra)',
   'Escolha uma pessoa do cadastro de Mão de obra. Pode adicionar quantas forem.',
   'Monta a lista de quem viajou, sem digitar nome à mão (puxa do cadastro).',
   'João Carlos da Silva', 'Digitar um nome que não está no cadastro: não dá para vincular.', 'hub_construcao', 2, 'publicado'),
  ('projetos.viagem.quem_vai_equipe', '/dashboard/projetos/viagens', 'Quem vai', 'Equipe',
   'Escolha uma equipe já cadastrada; os integrantes dela entram como participantes da viagem.',
   'Agiliza quando o time inteiro viaja — não precisa marcar pessoa por pessoa.',
   'Equipe de Montagem A', 'Escolher uma equipe vazia: ninguém é adicionado.', 'hub_construcao', 3, 'publicado'),
  ('projetos.viagem.responsavel', '/dashboard/projetos/viagens', 'Quem vai', 'Responsável pelo acerto',
   'Marque quem responde pelo adiantamento e pelo acerto da viagem (uma pessoa).',
   'É o favorecido do reembolso e de quem se cobra o saldo a devolver.',
   'João Carlos da Silva', 'Marcar mais de um responsável: o acerto fica ambíguo.', 'hub_construcao', 4, 'publicado'),
  ('projetos.viagem.motorista', '/dashboard/projetos/viagens', 'Quem vai', 'Motorista',
   'Marque quem dirigiu (uma pessoa). Opcional.',
   'O relatório de rodagem (km por motorista) usa essa marcação.',
   'Maria de Souza', 'Deixar sem motorista quando há veículo: a rodagem sai por colaborador, não por quem dirigiu.', 'hub_construcao', 5, 'publicado'),
  ('projetos.viagem.veiculo', '/dashboard/projetos/viagens', 'Nova viagem', 'Veículo',
   'Escolha o veículo da Frota (placa · modelo). Se não for da frota, marque "veículo de terceiro/particular" e informe a placa.',
   'Liga a viagem ao veículo: o abastecimento aparece na Frota e o km atualiza o hodômetro do veículo.',
   'ABC1D23 · Hilux', 'Escolher o veículo errado: o abastecimento e o km vão para outro carro.', 'hub_construcao', 6, 'publicado'),
  ('projetos.viagem.veiculo_terceiro', '/dashboard/projetos/viagens', 'Nova viagem', 'Veículo de terceiro/particular',
   'Use quando o veículo não é da Frota (carro particular, alugado, de terceiro). Informe só a placa.',
   'Permite registrar a viagem sem cadastrar o carro na Frota — e não mistura o km com a frota própria.',
   'Carro particular do João', 'Marcar terceiro e ainda assim escolher um da frota: vale o da frota.', 'hub_construcao', 7, 'publicado'),
  ('projetos.viagem.lancar_despesa', '/dashboard/projetos/viagens', 'Viagem aberta', 'Lançar despesa',
   'Abre o formulário de lançamento (despesa ou abastecimento) já no topo da viagem.',
   'Atalho para lançar o cupom sem rolar a tela até o fim.',
   'Pedágio R$ 12,00', 'Lançar despesa na viagem errada: confira o número da viagem no topo.', 'hub_construcao', 8, 'publicado'),
  ('projetos.viagem.ver_na_frota', '/dashboard/projetos/viagens', 'Viagem aberta', 'Ver na Frota',
   'Abre a ficha do veículo na Frota, com as viagens e os abastecimentos dele.',
   'Leva ao veículo sem sair procurando — o mesmo carro desta viagem.',
   '—', 'Esperar ver aqui o histórico do veículo: ele fica na ficha da Frota (este link).', 'hub_construcao', 9, 'publicado'),
  ('projetos.viagem.ge_criar_parceiro', '/dashboard/projetos/viagens', 'Viagem aberta', 'Cadastrar o parceiro do responsável',
   'O responsável ainda não é parceiro (favorecido) no financeiro. Confirme para criar com nome e CPF e seguir com o lançamento no GE.',
   'O reembolso precisa de um favorecido cadastrado para sair como conta a pagar nominal.',
   'João Carlos da Silva · CPF 000.000.000-00', 'Criar um parceiro repetido: confira se já não existe pelo CPF antes de confirmar.', 'hub_construcao', 10, 'publicado'),
  ('projetos.frota.viagens_do_veiculo', '/dashboard/projetos/frota', 'Custos', 'Viagens do veículo',
   'A lista das viagens feitas com este veículo e os abastecimentos de cada uma (origem "viagem Nº").',
   'Mostra de onde vêm o km e o combustível do veículo — rastreável até a viagem que gerou.',
   'Viagem 12 · 15/11 · 2 abastecimentos', 'Procurar aqui um gasto que não é de viagem: esses ficam na lista de custos abaixo.', 'hub_construcao', 11, 'publicado')
ON CONFLICT (chave) DO NOTHING;
-- O "?" do integrante da equipe já usa a chave existente projetos.mao_obra.equipes.membro_pessoa
-- (rota /dashboard/projetos/mao-obra); não cadastramos chave nova para isso.

COMMIT;

-- (3) Mão de obra › Equipes: o integrante escolhido da lista de pessoas passa a gravar o funcionario_id
--     (a viagem por equipe puxa as pessoas certas). Só acrescenta a coluna ao INSERT; resto idêntico ao corpo vivo.
CREATE OR REPLACE FUNCTION public.fn_projetos_equipe_salvar(p_company_id uuid, p_equipe jsonb, p_membros jsonb DEFAULT '[]'::jsonb, p_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_interno  boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
  v_id       uuid := p_id;
  v_nome     text := nullif(btrim(coalesce(p_equipe->>'nome', '')), '');
  v_desc     text := nullif(btrim(coalesce(p_equipe->>'descricao', '')), '');
  v_ajustado boolean;
  v_medio    numeric;
  v_qtd      integer;
BEGIN
  IF NOT (v_interno OR is_admin() OR p_company_id IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;
  IF v_nome IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'erro', 'nome_obrigatorio');
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.projetos_equipe (company_id, nome, descricao, created_by)
    VALUES (p_company_id, v_nome, v_desc, auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.projetos_equipe
       SET nome = v_nome, descricao = v_desc, updated_at = now()
     WHERE id = v_id AND company_id = p_company_id;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('ok', false, 'erro', 'equipe_nao_encontrada');
    END IF;
  END IF;

  DELETE FROM public.projetos_equipe_membro WHERE equipe_id = v_id;
  INSERT INTO public.projetos_equipe_membro (equipe_id, company_id, nome_pessoa, funcionario_id, funcao_mao_obra_id, funcao_nome, custo_hora, ordem)
  SELECT v_id,
         p_company_id,
         nullif(btrim(coalesce(m->>'nome_pessoa', '')), ''),
         (SELECT f.id FROM public.compliance_funcionarios f
           WHERE f.id = nullif(m->>'funcionario_id', '')::uuid AND f.company_id = p_company_id),
         (SELECT mo.id FROM public.projetos_mao_obra mo
           WHERE mo.id = nullif(m->>'funcao_mao_obra_id', '')::uuid AND mo.company_id = p_company_id),
         nullif(btrim(coalesce(m->>'funcao_nome', '')), ''),
         round(coalesce((m->>'custo_hora')::numeric, 0), 2),
         (ord - 1)::integer
    FROM jsonb_array_elements(coalesce(p_membros, '[]'::jsonb)) WITH ORDINALITY AS t(m, ord)
   WHERE coalesce((m->>'custo_hora')::numeric, 0) > 0;

  SELECT round(avg(custo_hora), 2), count(*) INTO v_medio, v_qtd
    FROM public.projetos_equipe_membro WHERE equipe_id = v_id;

  SELECT ajustado INTO v_ajustado FROM public.projetos_equipe WHERE id = v_id;

  UPDATE public.projetos_equipe
     SET custo_medio_hora   = v_medio,
         qtd_pessoas        = coalesce(v_qtd, 0),
         custo_hora_efetivo = CASE WHEN v_ajustado THEN custo_hora_efetivo ELSE v_medio END,
         updated_at         = now()
   WHERE id = v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'custo_medio_hora', v_medio, 'qtd_pessoas', coalesce(v_qtd, 0));
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_projetos_equipe_salvar(uuid, jsonb, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_equipe_salvar(uuid, jsonb, jsonb, uuid) TO authenticated, service_role;

-- (4) a listagem das equipes passa a trazer o funcionario_id de cada integrante, para a tela recarregar o membro
--     JÁ ligado à pessoa (sem isso, ao reabrir a equipe o integrante voltava "manual" e o salvar apagava o vínculo).
--     Só acrescenta a chave funcionario_id ao jsonb do membro; resto idêntico ao corpo vivo.
CREATE OR REPLACE FUNCTION public.fn_projetos_equipe_listar(p_company_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_interno boolean := coalesce(current_setting('request.jwt.claims', true), '') = '';
  v_out     jsonb;
BEGIN
  IF NOT (v_interno OR is_admin() OR p_company_id IN (SELECT get_user_company_ids())) THEN
    RAISE EXCEPTION 'sem acesso a esta empresa' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.ativo DESC, lower(e.nome)), '[]'::jsonb) INTO v_out
  FROM (
    SELECT eq.id, eq.nome, eq.descricao, eq.custo_medio_hora, eq.custo_hora_efetivo,
           eq.qtd_pessoas, eq.ajustado, eq.ativo,
           coalesce((
             SELECT jsonb_agg(jsonb_build_object(
                      'id', m.id,
                      'nome_pessoa', m.nome_pessoa,
                      'funcionario_id', m.funcionario_id,
                      'funcao_mao_obra_id', m.funcao_mao_obra_id,
                      'funcao_nome', coalesce(m.funcao_nome, mo.funcao),
                      'custo_hora', m.custo_hora,
                      'ordem', m.ordem
                    ) ORDER BY m.ordem, m.created_at)
             FROM public.projetos_equipe_membro m
             LEFT JOIN public.projetos_mao_obra mo ON mo.id = m.funcao_mao_obra_id
             WHERE m.equipe_id = eq.id
           ), '[]'::jsonb) AS membros
    FROM public.projetos_equipe eq
    WHERE eq.company_id = p_company_id
  ) e;

  RETURN jsonb_build_object('ok', true, 'equipes', v_out);
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_projetos_equipe_listar(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_projetos_equipe_listar(uuid) TO authenticated, service_role;
