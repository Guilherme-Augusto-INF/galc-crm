# Automações do Galc CRM

Automação aqui é regra simples e previsível: **quando acontece um gatilho,
se as condições baterem, executa uma lista de ações**. Nada de robô
"inteligente" decidindo sozinho — você escreve a regra, o CRM executa e
registra tudo o que fez.

Cada execução (sucesso, erro ou regra ignorada pelas condições) fica gravada
em `automacoes_execucoes`, então dá para auditar depois: qual regra rodou,
com qual contexto e o que aconteceu.

> **Limite importante:** automação **nunca envia WhatsApp sozinha**. A ação
> `preparar_whatsapp` só deixa a mensagem pronta na linha do tempo do lead,
> aguardando você revisar e enviar manualmente. Envio automático disfarçado
> de "enviado" não existe neste CRM.

---

## Gatilhos

| Gatilho | Quando dispara | Contexto típico |
|---|---|---|
| `lead_criado` | Lead novo entra no CRM (manual, site, WhatsApp...) | `lead_id`, `lead`, `nome`, `telefone`, `origem` |
| `negocio_movido` | Negócio muda de etapa no pipeline | `negocio_id`, `negocio`, `titulo`, `lead_id`, `etapa` |
| `negocio_ganho` | Negócio é marcado como ganho | idem |
| `negocio_perdido` | Negócio é marcado como perdido | idem |
| `mensagem_recebida` | Cliente manda WhatsApp (webhook da Meta) | `lead_id`, `lead`, `nome`, `telefone`, `texto`, `tipo` |
| `tarefa_vencida` | Tarefa passa do prazo sem concluir | `lead_id`, `titulo` |
| `lead_sem_contato` | Lead fica X dias sem contato | `lead_id`, `lead`, `nome` |

`mensagem_recebida` já dispara direto do webhook do WhatsApp. Os demais
gatilhos são disparados pelo backend nas ações correspondentes (criar lead,
mover negócio etc.). `tarefa_vencida` e `lead_sem_contato` dependem de uma
verificação periódica — ver "Execução agendada" no fim.

## Condições

`condicoes` é um objeto JSON **campo → valor esperado**, comparado com o
contexto do gatilho:

```json
{ "origem": "whatsapp" }
```

- `{}` (ou vazio) = a regra roda **sempre** que o gatilho dispara.
- Vários campos = **todos** precisam bater (E lógico).
- Lista de valores = **um destes** serve (OU dentro do campo):

```json
{ "origem": ["whatsapp", "site"] }
```

- Campo com ponto navega no contexto:

```json
{ "lead.status": "novo" }
```

- Sem campo aninhado, o motor também procura dentro de `lead` e `negocio`
  do contexto. Ex.: `{ "status": "novo" }` acha `lead.status`.

Se as condições não baterem, a regra é registrada como **ignorada** e nenhuma
ação roda.

## Ações

`acoes` é uma lista (array) executada **na ordem**. Se uma ação falhar, as
seguintes ainda tentam rodar, e a execução fica marcada como `erro` com o
detalhe de cada passo.

### `criar_tarefa`

```json
{
  "tipo": "criar_tarefa",
  "titulo": "Responder {nome} no WhatsApp",
  "descricao": "Lead novo vindo do WhatsApp",
  "prazo_horas": 2,
  "prioridade": "alta"
}
```

- `prazo_horas`: prazo = agora + X horas. Sem ele, tarefa sem prazo.
- `prioridade`: `baixa` | `media` | `alta` (padrão `media`).
- A tarefa nasce `pendente`, ligada ao lead/negócio do contexto.

### `registrar_atividade`

```json
{ "tipo": "registrar_atividade", "titulo": "Lead entrou pelo site" }
```

Grava na linha do tempo do lead/negócio (autor `automacao`).

### `adicionar_tag`

```json
{ "tipo": "adicionar_tag", "tag": "whatsapp" }
```

Cria a tag se ela ainda não existir e liga ao lead. Se o lead já tiver a
tag, não duplica nem dá erro. `cor` é opcional (hex, ex.: `"#22c55e"`).

### `atualizar_lead`

```json
{ "tipo": "atualizar_lead", "campos": { "status": "em_contato" } }
```

Campos permitidos por segurança: `status`, `nome_exibicao`, `origem`.
Qualquer outro campo é recusado (automação não reescreve telefone, por
exemplo).

### `preparar_whatsapp`

```json
{
  "tipo": "preparar_whatsapp",
  "texto": "Olá, {nome}! Aqui é da Galc Sites. Vi que você chamou a gente — como posso ajudar?"
}
```

**Não envia.** Registra a atividade "Mensagem preparada (aguardando envio
manual)" com o texto pronto, para você revisar e enviar pela inbox. Lembre
da janela de 24h: texto livre só dentro dela; fora, template aprovado
(ver `docs/whatsapp-meta.md`).

## Placeholders nos textos

Em `titulo`, `descricao` e `texto` das ações:

| Placeholder | Vem de |
|---|---|
| `{nome}` | nome do lead |
| `{empresa}` | empresa do lead/negócio |
| `{titulo}` | título do negócio (ou da tarefa) |
| `{telefone}` | telefone do lead |

Placeholder sem valor no contexto vira texto vazio — nunca sobra `{nome}`
literal numa mensagem para o cliente.

## Exemplos de regras (seed)

Estes são os exemplos pensados para a Galc. São **sugestões de cadastro** na
tabela `automacoes_regras` (pela tela de automações ou seed do banco) — o
motor só executa o que estiver cadastrado e `ativa = true`.

### 1. Lead novo do WhatsApp: tarefa rápida + tag + mensagem preparada

```json
{
  "nome": "Lead WhatsApp — primeiro atendimento",
  "gatilho": "lead_criado",
  "condicoes": { "origem": "whatsapp" },
  "acoes": [
    { "tipo": "adicionar_tag", "tag": "whatsapp" },
    {
      "tipo": "criar_tarefa",
      "titulo": "Responder {nome} no WhatsApp",
      "descricao": "Primeiro contato: responder em até 2h para não esfriar",
      "prazo_horas": 2,
      "prioridade": "alta"
    },
    {
      "tipo": "preparar_whatsapp",
      "texto": "Olá, {nome}! Aqui é da Galc Sites. Como posso te ajudar com o site do seu negócio?"
    }
  ],
  "ativa": true
}
```

### 2. Mensagem recebida: registrar na linha do tempo

```json
{
  "nome": "Mensagem recebida — registrar",
  "gatilho": "mensagem_recebida",
  "condicoes": {},
  "acoes": [
    { "tipo": "registrar_atividade", "titulo": "Cliente mandou mensagem no WhatsApp" }
  ],
  "ativa": true
}
```

### 3. Negócio ganho: tarefa de onboarding

```json
{
  "nome": "Negócio ganho — onboarding",
  "gatilho": "negocio_ganho",
  "condicoes": {},
  "acoes": [
    { "tipo": "atualizar_lead", "campos": { "status": "cliente" } },
    {
      "tipo": "criar_tarefa",
      "titulo": "Onboarding de {nome}: coletar conteúdo do site",
      "descricao": "Pedir logo, textos, fotos e dados do negócio ({titulo})",
      "prazo_horas": 24,
      "prioridade": "alta"
    },
    { "tipo": "adicionar_tag", "tag": "cliente" }
  ],
  "ativa": true
}
```

### 4. Negócio perdido: registrar e etiquetar para retorno futuro

```json
{
  "nome": "Negócio perdido — retorno em 30 dias",
  "gatilho": "negocio_perdido",
  "condicoes": {},
  "acoes": [
    { "tipo": "adicionar_tag", "tag": "perdido-retornar" },
    {
      "tipo": "criar_tarefa",
      "titulo": "Retomar contato com {nome} ({titulo})",
      "prazo_horas": 720,
      "prioridade": "baixa"
    }
  ],
  "ativa": true
}
```

### 5. Lead sem contato: lembrete + mensagem preparada

```json
{
  "nome": "Lead sem contato — reativar",
  "gatilho": "lead_sem_contato",
  "condicoes": { "status": "novo" },
  "acoes": [
    {
      "tipo": "criar_tarefa",
      "titulo": "Lead {nome} está sem contato — chamar hoje",
      "prazo_horas": 4,
      "prioridade": "media"
    },
    {
      "tipo": "preparar_whatsapp",
      "texto": "Oi, {nome}! Passando para saber se ainda faz sentido conversarmos sobre o site. Posso te mandar os detalhes por aqui?"
    }
  ],
  "ativa": true
}
```

> Atenção no exemplo 5: se passarem mais de 24h da última mensagem do
> cliente, a mensagem preparada em texto livre **não pode** ser enviada —
> nesse caso, envie um template aprovado e use a mensagem preparada como
> roteiro da conversa depois que ele responder.

## Como o motor se comporta (garantias)

- **Nunca derruba a ação principal.** Se uma regra quebrar, o webhook/lead/
  negócio continua normalmente; o erro fica registrado na execução.
- **Tudo é registrado** em `automacoes_execucoes`: regra, gatilho, contexto,
  resultado (`sucesso` / `erro` / `ignorado`) e mensagem de erro.
- **Regra desativada** (`ativa = false`) não roda nem gera execução.
- **Ação desconhecida** numa regra marca a execução como `erro` e as demais
  ações da mesma regra ainda tentam rodar.

## Execução manual e agendada

- **Manual/evento:** os gatilhos de evento (`lead_criado`, `negocio_*`,
  `mensagem_recebida`) disparam na hora, dentro da própria requisição que
  causou o evento.
- **Agendada (futuro, ainda não ativa):** `tarefa_vencida` e
  `lead_sem_contato` precisam de alguém olhando o relógio. O desenho previsto
  é um **Cron Trigger da Cloudflare** (Worker agendado, ex.: a cada hora) que:
  1. busca tarefas `pendente` com prazo vencido e dispara `tarefa_vencida`
     uma vez por tarefa (marcando que já avisou, para não repetir);
  2. busca leads sem contato há X dias e dispara `lead_sem_contato`.
  
  Isso está **documentado como plano**, não como recurso ativo: enquanto o
  Cron Trigger não for criado e publicado, esses dois gatilhos só rodam se
  forem disparados manualmente pelo backend. Não conte com aviso automático
  de tarefa vencida até essa etapa existir e ser testada.
