-- Reavaliacao do Blueprint da Revenda — tela 101 (20 atritos de mercado · resposta PS).
-- O placar estava SEM NENHUMA cobertura: os 20 requisitos (todos "diferencial") com status_baseline
-- 'ausente' e sem nenhuma linha em blueprint_tela_cobertura. Esta migration SO grava
-- blueprint_tela_cobertura (aditiva e idempotente), reavaliada pelo CODIGO VIVO do modulo revenda (RD-38),
-- sem alterar requisito, sem tocar em status_baseline e sem tocar em dado de cliente. Referencia os
-- requisitos apenas pelo id (RD-100: nenhum nome de sistema de terceiros reintroduzido no arquivo).
--
-- Leitura ao vivo (12/2026), por rota/RPC/migration:
--  Modulo /dashboard/revenda/* com design unico (paleta C, AjudaCampo, erroAmigavel/codigoAmigavel,
--  RPCs fonte unica RD-65). Resultado: 10 atendido, 9 parcial, 1 ausente.
--
-- Placar: atendido = capacidade claramente implementada; parcial = existe mas incompleta; ausente = nao ha.

INSERT INTO blueprint_tela_cobertura (requisito_id, status, evidencia)
SELECT v.rid::uuid, v.st, v.ev
FROM (VALUES
  -- ===== ATENDIDO (10) =====
  ('89061d40-8af0-4895-b95f-acc3bccd41bd', 'atendido',
   'Avaliar antes, identificar o dono depois: veiculo criado so por chassi (placa opcional) no patio; vistoria abre so com veiculo_id, sem cliente (revenda/veiculo/[id]/vistoria/page.tsx l.123-173); cliente_nome opcional na negociacao (fn_veic_negociacao_simular/salvar). A avaliacao nunca exige cliente.'),
  ('9e390ce2-80bf-47e6-920c-4c30a66e0a6a', 'atendido',
   'Obrigatorio so o que a operacao exige: entrada rapida no patio pede so o chassi (ficha avisa "sem custo de aquisicao" sem bloquear, revenda/veiculo/[id]/page.tsx l.482); nota/venda exigem mais via v_veic_patio.fiscais_faltantes e checklist de entrega em fn_veic_venda_entregar; perfil fiscal por operacao na migration 20261123201230_revenda_perfil_operacao_pis_cofins.sql.'),
  ('db14742b-6326-4c1a-80b6-645cda121f1d', 'atendido',
   'Fluxo unico de consignacao (entrada, venda e repasse juntos): migrations 20261204191230_revenda_consignacao_fase2.sql e 20261204230130_revenda_negociacao_consignacao_venda.sql — uma veic_negociacao tipo consignacao com entrada e retorno (fn_veic_consignacao_salvar); repasse ao dono por comissao NFS-e LC116 10.05 (20261205190030_nfse_comissao_consignacao.sql; emitirComissao em revenda/veiculo/[id]/page.tsx l.411). Ponta a ponta.'),
  ('d78bcca1-aedb-43f4-935b-e7bbdae0c073', 'atendido',
   'Ficha unica por secoes (nao abas) com resumo de lucro no topo: revenda/veiculo/[id]/page.tsx e uma pagina com secoes empilhadas (Dados, Fotos, Anuncio, CRLV, Negociacao, Composicao, Interessados, Vistoria, Preparacao, Precificacao, Custos); resumo no topo em ContaDoCarroFaixa (l.474) + cards Custo acumulado / Preco minimo (l.487-504).'),
  ('fe9be47b-3806-41bf-9462-6f77fec0028b', 'atendido',
   'Design system unico, layout consistente, sem erro 500 cru: todas as paginas da revenda usam a mesma paleta C, o AjudaCampo (RD-95), o wrapper erroAmigavel/codigoAmigavel e RPCs fonte unica (RD-65); erros chegam como aviso amigavel (ex. revenda/vendas/page.tsx msgAmigavel), nao 500 bruto.'),
  ('3e071dc0-a1ac-4608-86f6-825a89386249', 'atendido',
   'Venda e operacao da loja (fora do Financeiro); o dinheiro vira evento para a GE: negociacao e vendas vivem em /dashboard/revenda/*, nao no menu Financeiro; fn_veic_negociacao_fechar -> fn_veic_venda_registrar gera titulo erp_receber na GE; revenda/vendas/page.tsx mostra "Titulos no financeiro (GE)" com link para /dashboard/financeiro/receber (l.411-430).'),
  ('8a63ea70-5faf-4181-9869-64c79a9d0db3', 'atendido',
   'Precificacao limpa com "?" (custo total, preco, preco minimo, margem; impostos/comissoes): revenda/veiculo/[id]/precificacao/page.tsx tem os blocos custo total, encargos da venda (impostos/comissao/garantia), piso sem margem, preco minimo por margem, preco/margem/teto; AjudaCampo "?" nos campos; fonte unica fn_veic_precificacao_obter.'),
  ('446dac06-d607-42f1-ab83-5f92cbd3c2c6', 'atendido',
   'Preparacao comeca ja; pericia e pendencia, nao trava: vistoria e pendencia (badge "sem vistoria", painel sem_vistoria), nunca bloqueia entrada/venda; precificacao tolera ("sem vistoria — o piso ignora a preparacao"); revenda/preparacao/page.tsx abre OS direto via fn_veic_preparacao_abrir.'),
  ('39103513-33d6-41cf-b181-2fc94dae9e4c', 'atendido',
   'Simulacao de financiamento dentro da negociacao: revenda/negociacao/[id]/page.tsx usa veic_banco_parceiro com retorno_pct, calcula "Retorno previsto (% x financiado)" com botao aplicar (l.154-168, 233-243) e campos entrada/financiado/parcelas; fn_veic_negociacao_simular devolve o que se recebe do banco.'),
  ('8c3cc362-0bb2-4fea-8025-6acfbc09ac45', 'atendido',
   'Titulos curtos com veiculo e negociacao ligados (clicaveis): revenda/negociacao/[id]/page.tsx tem no cabecalho o nome do veiculo + links "Ficha do carro", "Ver no patio", "Ver a venda" (l.200-210, 329); cards de negociacao/vendas e linhas do painel/patio levam a ficha.'),
  -- ===== PARCIAL (9) =====
  ('88696cdc-2ca0-4ca9-bbc9-1dad33565ba6', 'parcial',
   'Vistoria pelo celular, sem papel, com foto: revenda/veiculo/[id]/vistoria/page.tsx e mobile e paperless (salva item a item por fn_insp_responder, sem localStorage), captura de foto capture="environment" (~l.422) e barra de progresso. FALTA: o fluxo e linear/guiado (uma regiao e uma pergunta por vez, l.3-6), nao "na ordem que o avaliador quiser", e nao ha entrada por voz.'),
  ('5fb2b691-b05c-4247-8d8b-cbf3a9fdad73', 'parcial',
   'Card do CRM: CRM integrado (fn_veic_oportunidade_abrir, erp_crm_oportunidade), interessados como badge no card do patio e em InteressadosBloco (revenda/veiculo/[id]/page.tsx l.1752-1792). FALTA: os itens da lista nao abrem o card do CRM no clique — so ha link de WhatsApp (l.1783).'),
  ('df6b0a4d-8f9d-4342-8914-bcdbd61de27b', 'parcial',
   'Tela central de regras de comissao: revenda/config/page.tsx bloco "Regras de comissao do vendedor" (l.471-512, fn_veic_comissao_regras_obter/_salvar) com varias regras por tipo de atendimento e base (fipe/fixo/preco/lucro), uma marcada usar_na_precificacao. FALTA: nao ha simulador dedicado — o impacto so aparece de forma indireta nos encargos da precificacao.'),
  ('bbe80b03-8355-4d00-a2de-9a6072d4bcd4', 'parcial',
   'Uma garantia com vencimento e aviso: revenda/garantia/page.tsx tem registro unico por venda (fn_veic_garantia_listar/_registrar/_acionar), acionamento reusa OS de preparacao, sinistro por modelo e provisao opcional. FALTA: guarda prazo em MESES (sem data de vencimento explicita) e nao ha alerta proativo de garantia vencendo no painel.'),
  ('1b28aa70-97e6-46df-b251-b7656170e8a8', 'parcial',
   'Escolha unica de modelo, resto preenche sozinho: catalogo de modelo por empresa (revenda/completar/page.tsx, fn_veic_modelo_listar — "2o modelo herda do 1o") e leitura de CRLV por IA preenche placa/renavam/chassi/marca/modelo/ano/cor/combustivel (api/revenda/crlv-ler/route.ts); escolha unica (sem duplo pick). FALTA: nao ha consulta por placa e a faixa FIPE/mercado esta travada (D7, "FIPE bloqueada" na precificacao).'),
  ('b837d398-36c6-467c-aeb4-a73e0ea8cc56', 'parcial',
   'Negociacao aprovada corrigivel com historico; so valor pede nova aprovacao: campos editaveis enquanto estado=aberta; fn_veic_negociacao_fechar barra fechamento quando alcada=exige_aprovacao e aprovado_em IS NULL (20260921280000_revenda_r5a_negociacao.sql l.135). FALTA: fn_veic_negociacao_aprovar so carimba aprovado_em e ele PERSISTE — mudar valor depois NAO invalida a aprovacao (nao forca re-aprovacao); e a edicao da negociacao nao guarda historico (a linha e sobrescrita).'),
  ('0756b66c-2305-4eee-a458-23ab7bf995ee', 'parcial',
   'Preco minimo por margem + faixa de mercado no sistema: preco minimo por margem desejada existe (preco_minimo/margem_alvo_pct); mercado interno em "Giro e mercado do modelo", "Mesmo modelo no patio" e estatisticas (fn_veic_precificacao_cenarios, fn_veic_modelo_estatisticas). FALTA: a faixa de mercado EXTERNA (FIPE) esta travada (D7) — a faixa hoje e so o proprio historico/estoque.'),
  ('95c31e8b-db30-41cd-b1f6-fc7832dd1ca7', 'parcial',
   'Status simples + pendencias ao lado: ha status em_preparacao/disponivel/reservado/vendido/entregue (+devolvido) e lista de pendencias ao lado (painel clicavel revenda/page.tsx l.86-93; filtros/badges de completude no patio). FALTA: nao existe o status "Em avaliacao" (ausente em SIT).'),
  ('6ab12e85-0451-4e71-8554-61e964dd08a8', 'parcial',
   'Troca entra como "em avaliacao" e o valor se ajusta ao fechar: o veiculo de troca entra no estoque pelo valor da avaliacao (20260902210000_revenda_o3a_venda_rpcs.sql §1 "valor_aquisicao = valor_AVALIACAO"; 20260908010000_revenda_crm.sql). FALTA: nao ha estado proprio "em avaliacao" (ausente em SIT) nem mecanismo que reajuste o valor de estoque quando uma avaliacao/vistoria posterior fecha — o valor fica fixo na entrada.'),
  -- ===== AUSENTE (1) =====
  ('4ddbb972-2e35-4a09-bcb8-964acb4df381', 'ausente',
   'Extrato/DRE abrindo ja com mes e conta principal, DRE ao vivo: NAO existe tela de extrato/DRE dentro do modulo revenda. O unico DRE em migrations e especifico de outra vertical (20261204151010_ind_dre_fato_dre1.sql); financeiro/extrato e area separada da GE, nao exposta aqui.')
) AS v(rid, st, ev)
WHERE NOT EXISTS (
  SELECT 1 FROM blueprint_tela_cobertura c
  WHERE c.requisito_id = v.rid::uuid AND c.evidencia = v.ev
);
