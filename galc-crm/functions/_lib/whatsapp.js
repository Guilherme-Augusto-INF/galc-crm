// whatsapp.js — WhatsApp Business (Meta Cloud API) do Galc CRM
// Roda em Cloudflare Pages Functions (Workers runtime): fetch + WebCrypto,
// sem nenhuma dependência de Node.
//
// INTERFACE DO BANCO ASSUMIDA (cliente `db` injetado, criado por outro agente):
//   db.select(tabela, { colunas, filtros, ordem, limite, offset }) -> { dados, total }
//   db.inserir(tabela, objeto)                                     -> linha inserida
//   db.atualizar(tabela, filtros, objeto)                          -> linhas atualizadas
//   db.excluir(tabela, filtros)
//   db.upsert(tabela, objeto, { conflito })
// Este arquivo usa SOMENTE db.select / db.inserir / db.atualizar, sempre com
// filtros objeto simples de igualdade ({ coluna: valor }). Qualquer busca
// mais complexa é feita buscando e filtrando em JS, de forma defensiva.
//
// TABELAS USADAS (schema do projeto):
//   leads(id, telefone unique, nome_exibicao, origem, status,
//         ultimo_contato_em, criado_em)
//   conversas(id, lead_id unique, status, nao_lidas, ultima_mensagem_em,
//             ultima_mensagem_texto, ultima_mensagem_cliente_em)
//   mensagens(id, lead_id, conversa_id, direcao, texto,
//             whatsapp_message_id unique, tipo, status, midia_url, erro,
//             template_nome, criado_em)
//
// VALORES ASSUMIDOS (texto livre no banco; ajustar aqui se o schema travar):
//   mensagens.direcao = 'entrada' | 'saida'
//   mensagens.tipo    = 'texto' | 'imagem' | 'audio' | 'documento' |
//                       'video' | 'interativo' | 'botao' | 'template' | 'outro'
//   mensagens.status  = 'recebido' (entrada) | 'enviado' | 'entregue' |
//                       'lido' | 'falhou'
//   conversas.status  = 'aberta'
//   leads.status inicial de lead vindo do WhatsApp = 'novo'
//   leads.origem      = 'whatsapp'
//   mensagens.midia_url de mídia recebida = 'media_id:<id da Meta>' — NÃO é
//   uma URL aberta: baixar a mídia exige GET autenticado na Graph API
//   (ver docs/whatsapp-meta.md). Guardamos o id anotado para não perder a
//   referência nem fingir que é link público.
//
// VARIÁVEIS DE AMBIENTE (Cloudflare Pages > Settings > Variables):
//   WHATSAPP_TOKEN            token de acesso (permanente, via System User)
//   WHATSAPP_PHONE_NUMBER_ID  id do número na Meta (não é o telefone)
//   WHATSAPP_VERIFY_TOKEN     senha que VOCÊ inventa, p/ validar o webhook
//   WHATSAPP_APP_SECRET       segredo do app, p/ conferir a assinatura
// Nenhum valor de segredo é logado, retornado ou incluído em erro.
//
// ERROS DE ENVIO são lançados como objeto { status, codigo, mensagem }
// para o backend traduzir em resposta HTTP. Falha da Meta no envio NÃO
// lança: a mensagem é gravada com status 'falhou' + erro e retornada,
// para a tela mostrar o que aconteceu (contrato definido na tarefa).

import { executarAutomacoes } from './automacoes.js';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';
const JANELA_24H_MS = 24 * 60 * 60 * 1000;
const VARS_WHATSAPP = [
  'WHATSAPP_TOKEN',
  'WHATSAPP_PHONE_NUMBER_ID',
  'WHATSAPP_VERIFY_TOKEN',
  'WHATSAPP_APP_SECRET',
];

// ---------------------------------------------------------------------------
// Status / janela / assinatura
// ---------------------------------------------------------------------------

/**
 * Diz se o WhatsApp está conectado, sem nunca expor valores de segredo.
 * Conectado = token + phone number id presentes (o mínimo para enviar).
 * Verify token e app secret são do webhook: faltarem não impede enviar,
 * mas aparecem em `faltando` e no detalhe.
 */
export function statusWhatsApp(env = {}) {
  const faltando = VARS_WHATSAPP.filter((nome) => !String(env[nome] || '').trim());
  const conectado = Boolean(
    String(env.WHATSAPP_TOKEN || '').trim() &&
      String(env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
  );
  let detalhe;
  if (conectado && faltando.length === 0) {
    detalhe = 'WhatsApp conectado: envio e webhook configurados.';
  } else if (conectado) {
    detalhe =
      `WhatsApp pode enviar (token e número ok), mas falta configurar: ` +
      `${faltando.join(', ')} — sem isso o webhook não recebe/valida mensagens.`;
  } else {
    detalhe =
      `WhatsApp não conectado. Falta configurar na Cloudflare: ` +
      `${faltando.join(', ')}. Veja docs/whatsapp-meta.md.`;
  }
  return { conectado, detalhe, faltando };
}

/**
 * Janela de atendimento de 24h da Meta: texto livre só pode ser enviado
 * até 24h depois da última mensagem DO CLIENTE. Fora disso, só template
 * aprovado. Exportada para teste.
 */
export function dentroDaJanela24h(ultimaMensagemClienteEm, agora = new Date()) {
  if (!ultimaMensagemClienteEm) return false;
  const ultima = new Date(ultimaMensagemClienteEm).getTime();
  const referencia = (agora instanceof Date ? agora : new Date(agora)).getTime();
  if (!Number.isFinite(ultima) || !Number.isFinite(referencia)) return false;
  if (ultima > referencia) return true; // relógio adiantado: acabou de chegar
  return referencia - ultima < JANELA_24H_MS;
}

/**
 * Confere a assinatura do webhook da Meta: header
 * 'x-hub-signature-256: sha256=<hex do HMAC-SHA256 do corpo cru>'.
 * Comparação em tempo constante. Exportada para teste.
 * Retorna false para qualquer entrada malformada — nunca lança.
 */
export async function verificarAssinatura(corpoTexto, assinaturaHeader, appSecret) {
  try {
    if (!appSecret || !assinaturaHeader || typeof corpoTexto !== 'string') return false;
    const recebido = String(assinaturaHeader).trim().replace(/^sha256=/i, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(recebido)) return false;

    const encoder = new TextEncoder();
    const chave = await crypto.subtle.importKey(
      'raw',
      encoder.encode(appSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const assinatura = await crypto.subtle.sign('HMAC', chave, encoder.encode(corpoTexto));
    const esperado = [...new Uint8Array(assinatura)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    // Comparação timing-safe: percorre tudo, sem sair no primeiro erro.
    let diferenca = esperado.length ^ recebido.length;
    for (let i = 0; i < esperado.length; i++) {
      diferenca |= esperado.charCodeAt(i) ^ (recebido.charCodeAt(i) || 0);
    }
    return diferenca === 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function erroHttp(status, codigo, mensagem) {
  return { status, codigo, mensagem };
}

function somenteDigitos(valor) {
  return String(valor || '').replace(/\D/g, '');
}

function truncar(texto, max = 200) {
  const t = String(texto || '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

async function buscarUm(db, tabela, filtros) {
  const { dados } = await db.select(tabela, { filtros, limite: 1 });
  return dados?.[0] || null;
}

async function buscarOuCriarConversa(db, leadId) {
  const existente = await buscarUm(db, 'conversas', { lead_id: leadId });
  if (existente) return existente;
  return db.inserir('conversas', { lead_id: leadId, status: 'aberta', nao_lidas: 0 });
}

// Extrai texto exibível, tipo normalizado e media id de uma mensagem da Meta.
function interpretarMensagem(msg) {
  const tipoMeta = msg?.type || 'unknown';
  switch (tipoMeta) {
    case 'text':
      return { tipo: 'texto', texto: msg.text?.body || '', mediaId: null };
    case 'image':
      return { tipo: 'imagem', texto: msg.image?.caption || '[imagem]', mediaId: msg.image?.id || null };
    case 'audio':
      return { tipo: 'audio', texto: '[áudio]', mediaId: msg.audio?.id || null };
    case 'document':
      return {
        tipo: 'documento',
        texto: msg.document?.caption || msg.document?.filename || '[documento]',
        mediaId: msg.document?.id || null,
      };
    case 'video':
      return { tipo: 'video', texto: msg.video?.caption || '[vídeo]', mediaId: msg.video?.id || null };
    case 'sticker':
      return { tipo: 'imagem', texto: '[figurinha]', mediaId: msg.sticker?.id || null };
    case 'interactive': {
      const titulo =
        msg.interactive?.button_reply?.title ||
        msg.interactive?.list_reply?.title ||
        '[resposta interativa]';
      return { tipo: 'interativo', texto: titulo, mediaId: null };
    }
    case 'button':
      return { tipo: 'botao', texto: msg.button?.text || '[botão]', mediaId: null };
    case 'location':
      return { tipo: 'outro', texto: '[localização]', mediaId: null };
    case 'contacts':
      return { tipo: 'outro', texto: '[contato]', mediaId: null };
    case 'reaction':
      return { tipo: 'outro', texto: msg.reaction?.emoji || '[reação]', mediaId: null };
    default:
      return { tipo: 'outro', texto: `[${tipoMeta}]`, mediaId: null };
  }
}

const STATUS_META_PARA_CRM = {
  sent: 'enviado',
  delivered: 'entregue',
  read: 'lido',
  failed: 'falhou',
};

// ---------------------------------------------------------------------------
// Webhook — verificação (GET)
// ---------------------------------------------------------------------------

/**
 * Handshake do webhook: a Meta chama GET com hub.mode=subscribe,
 * hub.verify_token (a senha que você cadastrou nos dois lados) e
 * hub.challenge (um número para devolvermos como prova).
 */
export function tratarWebhookGet(request, env = {}, db) {
  const url = new URL(request.url);
  const modo = url.searchParams.get('hub.mode');
  const tokenRecebido = url.searchParams.get('hub.verify_token');
  const desafio = url.searchParams.get('hub.challenge');
  const tokenEsperado = String(env.WHATSAPP_VERIFY_TOKEN || '');

  if (modo === 'subscribe' && tokenEsperado && tokenRecebido === tokenEsperado && desafio) {
    return new Response(desafio, {
      status: 200,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  return new Response('Verificação do webhook recusada.', { status: 403 });
}

// ---------------------------------------------------------------------------
// Webhook — recebimento (POST)
// ---------------------------------------------------------------------------

async function processarMensagemRecebida(db, msg, nomesPorTelefone) {
  const wamid = msg?.id || null;
  const telefone = somenteDigitos(msg?.from);
  if (!telefone) return 'ignorada-sem-telefone';

  // Idempotência: a Meta reenvia o webhook se demorarmos; a mesma mensagem
  // (mesmo whatsapp_message_id) nunca entra duas vezes nem conta 2x não lida.
  if (wamid) {
    const jaExiste = await buscarUm(db, 'mensagens', { whatsapp_message_id: wamid });
    if (jaExiste) return 'duplicada';
  }

  const nomeContato = nomesPorTelefone.get(telefone) || null;
  const { tipo, texto, mediaId } = interpretarMensagem(msg);
  const quando = msg?.timestamp
    ? new Date(Number(msg.timestamp) * 1000)
    : new Date();
  const quandoIso = Number.isFinite(quando.getTime()) ? quando.toISOString() : new Date().toISOString();

  // Lead: cria na primeira conversa; completa o nome quando a Meta manda.
  let lead = await buscarUm(db, 'leads', { telefone });
  if (!lead) {
    lead = await db.inserir('leads', {
      telefone,
      nome_exibicao: nomeContato || telefone,
      origem: 'whatsapp',
      status: 'novo',
      ultimo_contato_em: quandoIso,
    });
  } else {
    const atualizacao = { ultimo_contato_em: quandoIso };
    if (nomeContato && (!lead.nome_exibicao || lead.nome_exibicao === telefone)) {
      atualizacao.nome_exibicao = nomeContato;
    }
    await db.atualizar('leads', { id: lead.id }, atualizacao);
    lead = { ...lead, ...atualizacao };
  }

  const conversa = await buscarOuCriarConversa(db, lead.id);

  await db.inserir('mensagens', {
    lead_id: lead.id,
    conversa_id: conversa.id,
    direcao: 'entrada',
    texto,
    whatsapp_message_id: wamid,
    tipo,
    status: 'recebido',
    midia_url: mediaId ? `media_id:${mediaId}` : null,
    criado_em: quandoIso,
  });

  await db.atualizar('conversas', { id: conversa.id }, {
    status: 'aberta',
    nao_lidas: (Number(conversa.nao_lidas) || 0) + 1,
    ultima_mensagem_em: quandoIso,
    ultima_mensagem_texto: truncar(texto),
    ultima_mensagem_cliente_em: quandoIso,
  });

  // Automação de mensagem recebida. executarAutomacoes nunca lança, mas o
  // try protege o webhook de qualquer surpresa futura.
  try {
    await executarAutomacoes(db, 'mensagem_recebida', {
      lead_id: lead.id,
      lead: { id: lead.id, nome_exibicao: lead.nome_exibicao, telefone },
      nome: lead.nome_exibicao,
      telefone,
      texto,
      tipo,
    });
  } catch (e) {
    console.error('[whatsapp] automação mensagem_recebida falhou:', e?.message || e);
  }

  return 'processada';
}

async function processarStatus(db, statusMeta) {
  const wamid = statusMeta?.id;
  const novoStatus = STATUS_META_PARA_CRM[statusMeta?.status];
  if (!wamid || !novoStatus) return 'ignorado';
  const mensagem = await buscarUm(db, 'mensagens', { whatsapp_message_id: wamid });
  if (!mensagem) return 'sem-mensagem';

  const atualizacao = { status: novoStatus };
  if (novoStatus === 'falhou') {
    const erroMeta = statusMeta.errors?.[0];
    atualizacao.erro = erroMeta
      ? truncar(
          [erroMeta.code, erroMeta.title, erroMeta.message].filter(Boolean).join(' — '),
          500,
        )
      : 'Falha no envio (sem detalhe da Meta).';
  }
  await db.atualizar('mensagens', { id: mensagem.id }, atualizacao);
  return 'atualizado';
}

/**
 * Recebe eventos da Meta: mensagens novas e mudanças de status.
 * Responde 200 mesmo com erro interno de processamento (senão a Meta
 * reenvia sem parar). Exceções: assinatura inválida = 401, JSON
 * inválido = 400.
 */
export async function tratarWebhookPost(request, env = {}, db) {
  const corpoTexto = await request.text();

  if (String(env.WHATSAPP_APP_SECRET || '').trim()) {
    const assinatura = request.headers.get('x-hub-signature-256');
    const valida = await verificarAssinatura(corpoTexto, assinatura, env.WHATSAPP_APP_SECRET);
    if (!valida) {
      return Response.json(
        { ok: false, erro: 'Assinatura do webhook inválida.' },
        { status: 401 },
      );
    }
  }

  let payload;
  try {
    payload = JSON.parse(corpoTexto);
  } catch {
    return Response.json({ ok: false, erro: 'JSON inválido.' }, { status: 400 });
  }

  const resumo = { mensagens: 0, duplicadas: 0, status: 0, erros: 0 };
  try {
    for (const entry of payload?.entry || []) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};

        const nomesPorTelefone = new Map();
        for (const contato of value.contacts || []) {
          const tel = somenteDigitos(contato?.wa_id);
          if (tel && contato?.profile?.name) nomesPorTelefone.set(tel, contato.profile.name);
        }

        for (const msg of value.messages || []) {
          try {
            const resultado = await processarMensagemRecebida(db, msg, nomesPorTelefone);
            if (resultado === 'processada') resumo.mensagens += 1;
            else if (resultado === 'duplicada') resumo.duplicadas += 1;
          } catch (e) {
            resumo.erros += 1;
            console.error('[whatsapp] erro ao processar mensagem recebida:', e?.message || e);
          }
        }

        for (const statusMeta of value.statuses || []) {
          try {
            const resultado = await processarStatus(db, statusMeta);
            if (resultado === 'atualizado') resumo.status += 1;
          } catch (e) {
            resumo.erros += 1;
            console.error('[whatsapp] erro ao processar status:', e?.message || e);
          }
        }
      }
    }
  } catch (e) {
    // Estrutura inesperada do payload: loga (sem segredo) e ainda responde
    // 200 para a Meta não ficar reenviando o mesmo evento para sempre.
    console.error('[whatsapp] erro inesperado no webhook:', e?.message || e);
    resumo.erros += 1;
  }

  return Response.json({ ok: true, ...resumo }, { status: 200 });
}

// ---------------------------------------------------------------------------
// Envio
// ---------------------------------------------------------------------------

function exigirCredenciais(env) {
  const { conectado } = statusWhatsApp(env);
  if (!conectado) {
    throw erroHttp(
      503,
      'whatsapp_nao_conectado',
      'WhatsApp ainda não conectado: configure WHATSAPP_TOKEN e ' +
        'WHATSAPP_PHONE_NUMBER_ID na Cloudflare (passo a passo em docs/whatsapp-meta.md).',
    );
  }
}

async function buscarLeadParaEnvio(db, leadId) {
  if (!leadId) throw erroHttp(400, 'lead_obrigatorio', 'Informe o lead para enviar a mensagem.');
  const lead = await buscarUm(db, 'leads', { id: leadId });
  if (!lead) throw erroHttp(404, 'lead_nao_encontrado', 'Lead não encontrado.');
  if (!somenteDigitos(lead.telefone)) {
    throw erroHttp(422, 'lead_sem_telefone', 'Este lead não tem telefone válido para WhatsApp.');
  }
  return lead;
}

// Chama a Graph API e grava a mensagem de saída (enviado ou falhou).
// Retorna a linha gravada em qualquer caso de resposta/falha da Meta.
async function enviarEGravar(env, db, { lead, conversa, corpoGraph, textoGravado, tipo, templateNome }) {
  let wamid = null;
  let erroEnvio = null;
  try {
    const resposta = await fetch(
      `${GRAPH_BASE}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(corpoGraph),
      },
    );
    const dados = await resposta.json().catch(() => ({}));
    if (resposta.ok && dados?.messages?.[0]?.id) {
      wamid = dados.messages[0].id;
    } else {
      const erroMeta = dados?.error;
      erroEnvio = erroMeta
        ? truncar(
            [erroMeta.code, erroMeta.message].filter(Boolean).join(' — '),
            500,
          )
        : `Meta respondeu HTTP ${resposta.status} sem detalhe.`;
    }
  } catch (e) {
    erroEnvio = truncar(`Falha de rede ao chamar a Meta: ${e?.message || e}`, 500);
  }

  const agoraIso = new Date().toISOString();
  let mensagem;
  try {
    mensagem = await db.inserir('mensagens', {
      lead_id: lead.id,
      conversa_id: conversa.id,
      direcao: 'saida',
      texto: textoGravado,
      whatsapp_message_id: wamid,
      tipo,
      status: erroEnvio ? 'falhou' : 'enviado',
      erro: erroEnvio,
      template_nome: templateNome || null,
      criado_em: agoraIso,
    });
  } catch (e) {
    // whatsapp_message_id duplicado (reenvio nosso): devolve a já gravada.
    if (wamid) {
      const existente = await buscarUm(db, 'mensagens', { whatsapp_message_id: wamid });
      if (existente) return existente;
    }
    throw e;
  }

  try {
    await db.atualizar('conversas', { id: conversa.id }, {
      ultima_mensagem_em: agoraIso,
      ultima_mensagem_texto: truncar(textoGravado),
    });
  } catch (e) {
    console.error('[whatsapp] falha ao atualizar conversa após envio:', e?.message || e);
  }

  return mensagem;
}

/**
 * Envia texto livre. Só dentro da janela de 24h (última mensagem do
 * cliente). Fora dela lança { status: 409, codigo: 'fora_janela_24h' }.
 * Sem credenciais lança { status: 503, codigo: 'whatsapp_nao_conectado' }.
 * Retorna a mensagem gravada (status 'enviado' ou 'falhou' + erro).
 */
export async function enviarTexto(env, db, { leadId, texto } = {}) {
  exigirCredenciais(env);
  const textoLimpo = String(texto || '').trim();
  if (!textoLimpo) {
    throw erroHttp(400, 'texto_vazio', 'Escreva a mensagem antes de enviar.');
  }
  const lead = await buscarLeadParaEnvio(db, leadId);
  const conversa = await buscarUm(db, 'conversas', { lead_id: lead.id });

  if (!conversa || !dentroDaJanela24h(conversa.ultima_mensagem_cliente_em)) {
    throw erroHttp(
      409,
      'fora_janela_24h',
      'Fora da janela de 24h: o cliente não manda mensagem há mais de 24 horas, ' +
        'então a Meta só aceita template aprovado. Envie um template para reabrir a conversa.',
    );
  }

  return enviarEGravar(env, db, {
    lead,
    conversa,
    tipo: 'texto',
    textoGravado: textoLimpo,
    corpoGraph: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: somenteDigitos(lead.telefone),
      type: 'text',
      text: { body: textoLimpo, preview_url: false },
    },
  });
}

/**
 * Envia template aprovado (sem exigência de janela de 24h — é assim que
 * se reabre conversa). parametros preenchem {{1}}, {{2}}... do corpo do
 * template, na ordem. Retorna a mensagem gravada (tipo 'template').
 */
export async function enviarTemplate(env, db, { leadId, template, parametros = [] } = {}) {
  exigirCredenciais(env);
  const nomeTemplate = String(template || '').trim();
  if (!nomeTemplate) {
    throw erroHttp(400, 'template_obrigatorio', 'Informe o nome do template aprovado.');
  }
  const lead = await buscarLeadParaEnvio(db, leadId);
  const conversa = await buscarOuCriarConversa(db, lead.id);
  const params = (Array.isArray(parametros) ? parametros : []).map((p) => String(p));

  const corpoTemplate = {
    name: nomeTemplate,
    language: { code: 'pt_BR' },
  };
  if (params.length > 0) {
    corpoTemplate.components = [
      {
        type: 'body',
        parameters: params.map((textoParam) => ({ type: 'text', text: textoParam })),
      },
    ];
  }

  const textoGravado =
    `[template] ${nomeTemplate}` + (params.length ? ` (${params.join(' · ')})` : '');

  return enviarEGravar(env, db, {
    lead,
    conversa,
    tipo: 'template',
    templateNome: nomeTemplate,
    textoGravado,
    corpoGraph: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: somenteDigitos(lead.telefone),
      type: 'template',
      template: corpoTemplate,
    },
  });
}
