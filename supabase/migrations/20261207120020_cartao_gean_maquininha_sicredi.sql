-- SPEC A (Jordana) · item 1 — cadastrar a maquininha SICREDI da Gean Auto Mecânica (Kgf Autocenter LTDA).
--
-- Aditivo, idempotente e GUARDADO à empresa. NÃO toca em título nem em baixa financeira: a correção das
-- vendas já pagas pelo Sicredi (item 2 da SPEC A) depende do RELATÓRIO DE VENDAS do Sicredi, que mapeia
-- cada comprovante → cliente → valor bruto → líquido → data. Provado no banco (RD-38): o extrato Sicredi em
-- conciliacao_movimento é ANÔNIMO (descrição "SICREDI CREDITO MASTER-<nsu>", sem cliente), seu id_externo é o
-- NSU do Sicredi, enquanto erp_receber.numero_documento guarda a OS interna ("OS20260069") — não há chave de
-- junção; e o valor do título é BRUTO vs. o valor LÍQUIDO do extrato (sem adq_taxa_valor importada). Parear
-- título↔extrato não é PROVÁVEL só com o banco; por isso o item 2 fica para quando o relatório for anexado, e
-- as vendas anteriores ao sistema seguem pendentes com observação (conforme a própria SPEC A).
--
-- O que esta migration faz: registra a maquininha SICREDI recebendo no MESMO banco Sicredi (a conta que a
-- maquininha CIELO já usa). Efeito colateral desejado na tela de venda (src/components/financeiro/
-- NovaReceitaForm.tsx): com DUAS maquininhas, o seletor "Adquirente (maquininha)" passa a deixar ESCOLHER —
-- hoje o formulário só auto-seleciona quando existe exatamente UMA (…if (lista.length === 1) setAdquirenteId…).
--
-- Alcance: só a empresa a462e13f (Gean). Nenhuma outra empresa é tocada. Grava dado de empresa REAL, então
-- PULA quando a empresa não existe (vagas do banco de testes não têm empresa real) — não quebra o db push.

DO $$
DECLARE
  v_company constant uuid := 'a462e13f-0f51-4c54-abe8-4474b591633b';   -- Gean Auto Mecânica / Kgf Autocenter LTDA
  -- conta Sicredi (banco 748, ag 00313, c/c 0000000992512) — id inline (não é empresa; só company_id entra na
  -- guarda de empresa real do gate check-migration-empresa-real-guarda).
  v_conta   uuid := 'd040ff66-3420-463f-8f6d-b655fc818484';
BEGIN
  -- Guarda de empresa real (gate check-migration-empresa-real-guarda): pula onde a empresa não existe.
  IF NOT EXISTS (SELECT 1 FROM companies WHERE id = v_company) THEN RETURN; END IF;

  -- Guarda (RD-38): a conta precisa existir e ser DESTA empresa — não se inventa vínculo bancário. Pula sem erro.
  IF NOT EXISTS (
    SELECT 1 FROM public.erp_banco_contas WHERE id = v_conta AND company_id = v_company
  ) THEN
    RAISE NOTICE 'SPEC A: conta Sicredi % não encontrada para a empresa % — maquininha não cadastrada', v_conta, v_company;
    RETURN;
  END IF;

  -- Idempotente: só cria se a Gean ainda não tiver uma maquininha SICREDI viva (re-rodar não duplica).
  IF NOT EXISTS (
    SELECT 1 FROM public.erp_cartao_adquirente
    WHERE company_id = v_company AND deleted_at IS NULL AND upper(btrim(nome)) = 'SICREDI'
  ) THEN
    INSERT INTO public.erp_cartao_adquirente (company_id, nome, conta_bancaria_id, ativo, observacao)
    VALUES (
      v_company,
      'SICREDI',
      v_conta,
      true,
      'Maquininha Sicredi · estabelecimentos 91975078 e 92288479 · recebe na conta Sicredi (748, ag 00313, '
      || 'c/c 0000000992512). Cadastrada pela SPEC A (Jordana). As taxas (MDR por bandeira/modalidade) devem '
      || 'ser cadastradas em Cartões / Adquirentes para a venda no cartão Sicredi calcular o líquido.'
    );
  END IF;
END $$;
