# WhatsApp no Galc CRM — passo a passo da Meta

Este guia liga o Galc CRM ao **WhatsApp Business oficial da Meta** (Cloud API).
É a API oficial: nada de automação não oficial, nada de risco de banir o número
por usar ferramenta proibida.

No fim você terá 4 variáveis configuradas na Cloudflare e o CRM recebendo e
enviando mensagens de verdade:

| Variável | O que é |
|---|---|
| `WHATSAPP_TOKEN` | Token de acesso permanente (a "chave" para enviar) |
| `WHATSAPP_PHONE_NUMBER_ID` | ID do número dentro da Meta (não é o telefone) |
| `WHATSAPP_VERIFY_TOKEN` | Senha que **você inventa**, para validar o webhook |
| `WHATSAPP_APP_SECRET` | Segredo do app, para conferir se o webhook é mesmo da Meta |

> **Regra de segurança:** token e app secret são senhas. Nunca cole em chat,
> nunca commite no Git, nunca mostre em print. Eles vivem só nas variáveis da
> Cloudflare. Se vazar, gere outro e troque a variável.

---

## Antes de começar

Você precisa de:

1. Uma conta no Facebook (para o Meta for Developers).
2. Um **número de telefone dedicado** para o WhatsApp Business da Galc.
   - Não pode ser um número que já usa o aplicativo WhatsApp comum/Business
     no celular — ao entrar na API, o número sai do aplicativo.
   - Pode ser um chip novo ou um número fixo que receba ligação/SMS para
     confirmar o código.
   - Dica: use um número só da Galc, separado do seu pessoal.
3. O Galc CRM publicado na Cloudflare Pages, com domínio/URL pública
   (o webhook precisa de uma URL HTTPS que a Meta consiga chamar).

Tempo estimado: 30–60 minutos na primeira vez, quase tudo esperando a Meta.

---

## Passo 1 — Criar o app na Meta

1. Acesse **developers.facebook.com** e entre com sua conta.
2. **Meus apps → Criar app**.
3. Caso de uso: escolha a opção de **WhatsApp** (pode aparecer como
   "Conectar-se com clientes pelo WhatsApp" ou similar).
4. Dê um nome ao app, ex.: `Galc CRM`. Confirme a criação.
5. Dentro do app, no menu de produtos, adicione **WhatsApp** (botão
   "Configurar" no cartão do WhatsApp).

## Passo 2 — Conta do WhatsApp Business e número

1. No painel do app, abra **WhatsApp → Configuração da API**
   (API Setup). Na primeira vez a Meta cria uma **conta do WhatsApp Business**
   (WABA) e um **número de teste** gratuito para você.
2. O número de teste serve para experimentar: ele só manda mensagem para
   até 5 números que você cadastrar como destinatários de teste.
3. Para uso real, em **WhatsApp → Configuração da API → Adicionar número de
   telefone**, cadastre o número dedicado da Galc:
   - Nome de exibição: o nome que o cliente vê (ex.: `Galc Sites`). A Meta
     aprova esse nome; use o nome real do negócio.
   - Confirme com o código que chega por SMS ou ligação.
4. Nessa mesma tela aparecem dois IDs importantes. Anote o
   **ID do número de telefone** (Phone number ID) — é um número comprido,
   diferente do telefone. Ele vira a variável `WHATSAPP_PHONE_NUMBER_ID`.

## Passo 3 — Token permanente (System User)

O token que aparece na tela de Configuração da API **expira em 24 horas**.
Para o CRM funcionar sempre, crie um token permanente:

1. Acesse **business.facebook.com → Configurações do negócio**
   (Business Settings). Se pedir, crie um portfólio comercial (Business
   Manager) para a Galc e vincule o app e a conta do WhatsApp a ele.
2. Em **Usuários → Usuários do sistema** (System Users), crie um usuário do
   sistema, ex.: `galc-crm`, com função de administrador (ou funcionário,
   desde que receba as permissões abaixo).
3. **Adicionar ativos** ao usuário do sistema: o app `Galc CRM` e a conta do
   WhatsApp Business, com controle total.
4. Clique em **Gerar novo token**, escolha o app e marque as permissões:
   - `whatsapp_business_messaging`
   - `whatsapp_business_management`
5. Copie o token gerado **na hora** (ele não aparece de novo). Esse é o
   `WHATSAPP_TOKEN`. Guarde direto na Cloudflare (passo 6), sem passar por
   arquivo nem chat.

## Passo 4 — App secret

1. No app, em **Configurações do app → Básico**, ache **Chave secreta do app**
   (App Secret) e clique em "Mostrar".
2. Esse valor é o `WHATSAPP_APP_SECRET`. Com ele, o CRM confere a assinatura
   de cada webhook e rejeita (401) qualquer chamada que não venha da Meta.

## Passo 5 — Webhook (receber mensagens)

Webhook é o endereço que a Meta chama quando chega mensagem ou muda o status
de uma enviada (entregue, lido etc.).

1. Invente uma senha qualquer, longa e aleatória — esse é o
   `WHATSAPP_VERIFY_TOKEN`. Você vai digitar o **mesmo valor** nos dois
   lados: na Cloudflare e na Meta. (Não é gerado pela Meta; é você quem cria.)
2. Configure as variáveis na Cloudflare **antes** de validar o webhook
   (passo 6) e faça um novo deploy, senão a Meta chama e o CRM ainda não
   conhece a senha.
3. No app da Meta: **WhatsApp → Configuração → Webhook → Editar**.
   - **URL de retorno de chamada (Callback URL):**
     `https://SEU-DOMINIO/api/whatsapp/webhook`
     (troque `SEU-DOMINIO` pelo domínio real do CRM na Cloudflare Pages)
   - **Token de verificação (Verify token):** a senha que você inventou.
   - Clique em **Verificar e salvar**. A Meta faz um GET de prova; o CRM
     responde com o desafio e a tela confirma.
4. Ainda no webhook, clique em **Gerenciar** (campos assinados) e assine o
   campo **`messages`**. É esse campo que traz mensagens recebidas e status
   de entrega/leitura. Sem assinar, nada chega.

### O que o CRM faz quando o webhook chega

- Confere a assinatura com o app secret (se configurado). Assinatura errada
  → responde 401 e ignora.
- Mensagem nova: cria o lead pelo telefone (com o nome do perfil), cria a
  conversa se não existir, grava a mensagem, soma +1 em "não lidas", atualiza
  a janela de 24h e dispara a automação `mensagem_recebida`.
- Reenvio da mesma mensagem (a Meta repete se demorar): é detectado pelo ID
  da mensagem e ignorado — não duplica nem conta não lida duas vezes.
- Status (enviado/entregue/lido/falhou): atualiza a mensagem correspondente
  na conversa.
- Erro interno de processamento: o CRM responde 200 mesmo assim, para a Meta
  não ficar reenviando o mesmo evento para sempre. O erro vai para o log.

## Passo 6 — Variáveis na Cloudflare

1. **Cloudflare → Pages → projeto do Galc CRM → Settings →
   Variables and secrets** (em versões novas: *Settings → Environment
   variables*).
2. Adicione as 4 variáveis na **Production** (e em Preview também, se for
   testar por lá):
   - `WHATSAPP_TOKEN` — token permanente do passo 3 *(marque como secret)*
   - `WHATSAPP_PHONE_NUMBER_ID` — ID do número do passo 2
   - `WHATSAPP_VERIFY_TOKEN` — senha inventada no passo 5 *(secret)*
   - `WHATSAPP_APP_SECRET` — chave secreta do passo 4 *(secret)*
3. Faça um **novo deploy** (variável nova só vale para deploy novo).
4. Confira no CRM: a tela de configurações/inbox mostra o status. Sem token
   ou sem phone number ID, o CRM diz "WhatsApp não conectado" e lista o que
   falta — ele nunca mostra os valores.

## Passo 7 — Templates (para falar fora da janela de 24h)

### A janela de 24 horas

Regra central da Meta: você só pode mandar **texto livre** até **24 horas
depois da última mensagem do cliente**. Passou disso, só pode mandar um
**template aprovado** — uma mensagem-modelo que a Meta revisou antes. Quando
o cliente responde ao template, a janela de 24h reabre e o texto livre volta.

O CRM respeita isso: tentar texto livre fora da janela retorna o erro
`fora_janela_24h` pedindo template, em vez de deixar a Meta recusar.

### Criar e aprovar um template

1. **business.facebook.com → Gerenciador do WhatsApp → Ferramentas de
   mensagem → Modelos de mensagem → Criar modelo**.
2. Categoria: **Utilidade** (utility) para avisos de atendimento/pedido;
   **Marketing** para divulgação. Marketing custa mais e tem regras mais
   duras — para reabrir conversa de cliente, utilidade costuma bastar.
3. Nome em minúsculas com underline, ex.: `retorno_atendimento`.
4. Idioma: **Português (BR)** — o CRM envia sempre `pt_BR`.
5. Corpo com variáveis `{{1}}`, `{{2}}` na ordem em que o CRM preenche:
   > Olá, {{1}}! Aqui é da Galc Sites. Posso te passar a proposta do seu
   > site por aqui?
6. Envie para análise. A aprovação costuma sair em minutos a algumas horas.
   Template recusado pode ser editado e reenviado; leia o motivo (geralmente
   texto promocional em categoria utilidade, ou variável sem exemplo).
7. No CRM, envie pelo nome exato do template + parâmetros na ordem
   (`{{1}}` = primeiro parâmetro, etc.).

## Custos e limites (resumo honesto)

- **Responder dentro da janela de 24h** (conversa iniciada pelo cliente) é a
  forma mais barata — a Meta cobra por conversa/janela, e conversas de
  serviço têm franquia gratuita mensal. Confira a tabela atual no site da
  Meta, porque preço muda.
- **Template de marketing** é o item mais caro por conversa; **utilidade**
  fica no meio. Mandar template para quem não pediu pode gerar bloqueio e
  denúncia, o que derruba a **classificação de qualidade** do número.
- **Limite de envio:** número novo começa podendo iniciar conversa com poucos
  clientes únicos por dia (ex.: 250) e sobe de nível (1 mil, 10 mil...) conforme
  uso e qualidade. Não tente "aquecer" com disparo em massa: é o caminho mais
  rápido para o número ser restringido.
- **Só mande mensagem para quem tem relação com a Galc** (pediu orçamento,
  é cliente, deixou o número). Além de regra da Meta, é o que mantém o número
  saudável.
- O número de teste da Meta é grátis, mas só fala com os números de teste
  cadastrados. Para cliente real, precisa do número dedicado do passo 2.

## Mídia recebida (imagem, áudio, documento...)

Quando o cliente manda mídia, o webhook traz só um **ID da mídia**, não o
arquivo. O CRM grava esse ID anotado em `midia_url` no formato
`media_id:<id>` e mostra `[imagem]`, `[áudio]` etc. (ou a legenda, se houver).
Baixar o arquivo de verdade exige uma chamada autenticada à Graph API
(`GET /v21.0/<media_id>` devolve uma URL temporária; depois baixa-se o
arquivo com o token) — fica como evolução futura, sem fingir que o ID é link.

## Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Webhook não verifica na Meta | Verify token diferente nos dois lados, URL errada, ou deploy sem as variáveis. Confira a URL `/api/whatsapp/webhook` e refaça o deploy. |
| Mensagem chega no celular, não no CRM | Campo `messages` não assinado no webhook, ou número ainda preso ao aplicativo WhatsApp. |
| CRM diz "não conectado" | Falta `WHATSAPP_TOKEN` ou `WHATSAPP_PHONE_NUMBER_ID` na Production, ou faltou redeploy. |
| Envio falha com erro de token | Token temporário de 24h expirou. Gere o permanente (passo 3). |
| Envio de texto recusado / `fora_janela_24h` | Passaram 24h da última mensagem do cliente. Envie um template aprovado. |
| Template recusado no envio | Nome/idioma diferentes do aprovado, ou número de parâmetros diferente das variáveis `{{n}}`. |
| Webhook responde 401 | `WHATSAPP_APP_SECRET` errado na Cloudflare (copiou de outro app). |

## Checklist final

- [ ] App criado com produto WhatsApp
- [ ] Número dedicado da Galc cadastrado e confirmado
- [ ] Token permanente de System User gerado
- [ ] 4 variáveis na Cloudflare (Production) + novo deploy
- [ ] Webhook verificado e campo `messages` assinado
- [ ] Pelo menos 1 template aprovado em pt_BR
- [ ] Teste real: mandar mensagem de outro celular para o número da Galc e
      ver o lead + conversa aparecerem no CRM; responder pelo CRM dentro da
      janela; conferir status entregue/lido
