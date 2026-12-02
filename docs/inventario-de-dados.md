# Inventário de dados pessoais

Este é o registro de operações exigido pela LGPD (art. 37). Atualizar na
mesma tarefa que cria ou muda um dado. Estado: em produção no schema `sancocore`
(fechamento da v1 em 02/12/2026).

| Dado | De quem | Para quê | Onde fica | Quem mais recebe | Retenção | Como sai | Base legal |
|---|---|---|---|---|---|---|---|
| E-mail, senha (hash do Supabase Auth) | Conta | Login | `auth.users`, Supabase `sa-east-1` | — | Enquanto a conta existir | Anonimização (Etapa 3) | Execução de contrato |
| Nome (opcional) | Conta | Exibição na comunidade | `profiles.nome` | — | Enquanto a conta existir | Apagado na anonimização | Execução de contrato |
| Pedidos (quantidade de passes, valor, status) | Comprador | Venda e conciliação | `pedidos` | San Checkout / Asaas | 5 anos (fiscal) | Desvinculado da pessoa na anonimização | Obrigação legal |
| Extrato de passes | Membro | Saldo e nível | `passes_ledger` | — | 5 anos (fiscal) | Mesmo que pedidos | Obrigação legal |
| Produtos da vitrine (título, descrição, link) | Membro | Divulgação | `produtos_comunidade` | Público, quando aprovado | Até o Membro remover | Apagado com a conta | Execução de contrato |
| IP e user-agent de login | Conta | Segurança e Marco Civil (6 meses) | Logs do Supabase Auth | — | **A definir:** o Marco Civil exige 6 meses e o log do Supabase não garante isso sozinho | — | Obrigação legal |
| Nome e e-mail do comprador, enviados ao Checkout no `GET /pedido` | Comprador | Pré-preencher a tela de pagamento | Lidos de `profiles`/`auth.users`, não copiados | San Checkout / Asaas | Conforme o Checkout | — | Execução de contrato |
| Arrependimentos (pedido, data, resultado do estorno) | Comprador | Direito de arrependimento (CDC art. 49) e prova de que foi atendido | `arrependimentos` | San Checkout (o pedido de estorno) | 5 anos, como o pedido | Mesmo que pedidos | Obrigação legal |
| Eventos do Checkout (payload do webhook) | Comprador | Idempotência e auditoria de pagamento | `webhook_eventos` | — | 5 anos (fiscal) | Mesmo que pedidos | Obrigação legal |
| E-mail transacional (confirmação e estorno) | Comprador | Confirmação da compra (Decreto 7.962) e aviso de estorno | Enviado pelo Resend; o Core guarda só a data de envio (`pedidos.email_*_em`) | Resend | Conforme o Resend | — | Execução de contrato |
| Pedidos do titular (exportação, exclusão) | Conta | Registro de requerimentos (LGPD art. 18) | `solicitacoes_titular` | — | 5 anos | Fica, ligado ao id anonimizado | Obrigação legal |
| Mensagens de contato (nome, e-mail, assunto, mensagem) | Qualquer pessoa | Responder o contato | `mensagens_contato` (+ item em `escalonamentos`) | — | Até o atendimento; apagadas na exclusão da conta (logada ou mesmo e-mail) | Apagadas na exclusão | Procedimentos preliminares / execução de contrato |
| Versão dos Termos aceita | Comprador | Prova do aceite | `pedidos.termos_versao` | — | 5 anos, como o pedido | Mesmo que pedidos | Execução de contrato |
| Convites de equipe (e-mail, papel) | Equipe | Conceder papel no primeiro login | `convites_equipe` | — | Até ser usado ou removido; apagado na exclusão da conta | Apagado | Legítimo interesse |
| Arquivos do acervo (PDF/EPUB) | Equipe | Conteúdo para Membros | Storage, bucket privado `sancocore-acervo` | — | Enquanto o conteúdo existir | Remoção pelo admin | — (não é dado pessoal) |
| CPF, telefone, endereço | Comprador | Cobrança | **Só no San Checkout / Asaas**; este projeto não guarda | Asaas | Conforme o Checkout | — | Execução de contrato |

## Subprocessadores

| Quem | Para quê | Região | Transferência internacional? |
|---|---|---|---|
| Supabase (AWS) | Banco, Auth, Storage, funções | São Paulo (`sa-east-1`) | Não |
| Cloudflare | Hospedagem do site, DNS, Access | Global | Sim: logs de acesso |
| San Checkout / Asaas | Pagamento | Brasil | Não |
| Resend | E-mail transacional | EUA | **Sim**: e-mail, nome e resumo da compra. Consta na Política v1.0 |
| jsDelivr (CDN do supabase-js) | Biblioteca do site | Global | Sim: o navegador do visitante baixa o arquivo (IP e user-agent) |
| Google Fonts | Fontes do site | Global | Sim: o navegador do visitante baixa as fontes (IP e user-agent) |
| Anthropic (API da Claude) | Rotinas do Cláudio (Etapa 4) | EUA | **Sim**, quando o agente processa a mensagem ou a conta do membro. Consta na Política v1.0 |
