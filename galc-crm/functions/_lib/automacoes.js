// automacoes.js — Motor de automações do Galc CRM
// Roda em Cloudflare Pages Functions (Workers runtime): só Web APIs, sem Node.
//
// INTERFACE DO BANCO ASSUMIDA (cliente `db` injetado, criado por outro agente):
//   db.select(tabela, { colunas, filtros, ordem, limite, offset }) -> { dados, total }
//   db.inserir(tabela, objeto)                                     -> linha inserida
//   db.atualizar(tabela, filtros, objeto)                          -> linhas atualizadas
//   db.excluir(tabela, filtros)
//   db.upsert(tabela, objeto, { conflito })
// Este arquivo usa SOMENTE db.select / db.inserir / db.atualizar, sempre com
// filtros objeto simples de igualdade ({ coluna: valor }). Buscas mais
// complexas são feitas buscando e filtrando em JS, de forma defensiva.
//
// TABELAS USADAS (schema do projeto):
//   automacoes_regras(id, nome, gatilho, condicoes jsonb, acoes jsonb array, ativa)
//   automacoes_execucoes(regra_id, gatilho, contexto, resultado, status, erro)
//   tarefas(id, titulo, descricao, lead_id, negocio_id, prazo, prioridade, status)
//   atividades(tipo, titulo, descricao, lead_id, negocio_id, autor)
//   tags(id, nome unique, cor), lead_tags(lead_id, tag_id)
//   leads(id, telefone, nome_exibicao, origem, status, ultimo_contato_em, criado_em)
//
// VALORES ASSUMIDOS (texto livre no banco; ajustar aqui se o schema travar):
//   tarefas.status = 'pendente' | tarefas.prioridade padrão = 'media'
//   atividades.autor = 'automacao'
//   atividades.tipo = 'automacao' | 'mensagem_preparada'
//   automacoes_execucoes.status = 'sucesso' | 'erro' | 'ignorado'
//
// GATILHOS: lead_criado, negocio_movido, negocio_ganho, negocio_perdido,
//           mensagem_recebida, tarefa_vencida, lead_sem_contato
//
// REGRA DE OURO: executarAutomacoes NUNCA lança para fora. Automação quebrada
// não pode derrubar o webhook nem a ação principal do CRM. Todo resultado
// (sucesso, erro ou ignorado) é gravado em automacoes_execucoes e devolvido
// como [{ regra_id, status, detalhe }].
//
// Este arquivo NÃO importa whatsapp.js (evita ciclo). A ação
// 'preparar_whatsapp' nunca envia nada: só registra a mensagem pronta para
// envio manual. Nunca simular envio.

const CAMPOS_LEAD_PERMITIDOS = ['status', 'nome_exibicao', 'origem'];

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

// condicoes/acoes podem vir como objeto/array (jsonb) ou, defensivamente,
// como string JSON. Normaliza sem lançar.
function normalizarJson(valor, padrao) {
  if (valor === null || valor === undefined) return padrao;
  if (typeof valor === 'string') {
    try {
      return JSON.parse(valor);
    } catch {
      return padrao;
    }
  }
  return valor;
}

// Busca um campo no contexto: caminho com ponto ("lead.status"), campo direto
// e, por conveniência, dentro de contexto.lead / contexto.negocio.
function valorDoContexto(contexto, campo) {
  if (!contexto || typeof contexto !== 'object') return undefined;
  if (campo.includes('.')) {
    let atual = contexto;
    for (const parte of campo.split('.')) {
      if (atual === null || typeof atual !== 'object') return undefined;
      atual = atual[parte];
    }
    return atual;
  }
  if (contexto[campo] !== undefined) return contexto[campo];
  if (contexto.lead && contexto.lead[campo] !== undefined) return contexto.lead[campo];
  if (contexto.negocio && contexto.negocio[campo] !== undefined) return contexto.negocio[campo];
  return undefined;
}

function idDoLead(contexto) {
  return contexto?.lead_id ?? contexto?.lead?.id ?? null;
}

function idDoNegocio(contexto) {
  return contexto?.negocio_id ?? contexto?.negocio?.id ?? null;
}

// Substitui {nome}, {empresa}, {titulo} e {telefone} a partir do contexto.
// Placeholder sem valor vira texto vazio (nunca vaza "{nome}" para o cliente).
export function substituirPlaceholders(texto, contexto = {}) {
  if (typeof texto !== 'string') return texto ?? '';
  const valores = {
    nome:
      contexto.nome ??
      contexto.lead?.nome_exibicao ??
      contexto.lead?.nome ??
      '',
    empresa:
      contexto.empresa ??
      contexto.lead?.empresa ??
      contexto.negocio?.empresa ??
      '',
    titulo: contexto.titulo ?? contexto.negocio?.titulo ?? '',
    telefone: contexto.telefone ?? contexto.lead?.telefone ?? '',
  };
  return texto.replace(/\{(nome|empresa|titulo|telefone)\}/g, (_, chave) =>
    String(valores[chave] ?? ''),
  );
}

// Grava a execução sem nunca lançar: se a gravação falhar, só loga.
// contexto/resultado vão como objeto (jsonb); se o banco recusar, tenta
// como texto JSON — defensivo enquanto o tipo exato da coluna não é nosso.
async function gravarExecucao(db, { regraId, gatilho, contexto, status, detalhe, erro }) {
  const base = {
    regra_id: regraId,
    gatilho,
    status,
    erro: erro ? String(erro).slice(0, 1000) : null,
  };
  const contextoLimpo = sanitizarContexto(contexto);
  try {
    await db.inserir('automacoes_execucoes', {
      ...base,
      contexto: contextoLimpo,
      resultado: { detalhe },
    });
  } catch {
    try {
      await db.inserir('automacoes_execucoes', {
        ...base,
        contexto: JSON.stringify(contextoLimpo),
        resultado: JSON.stringify({ detalhe }),
      });
    } catch (e) {
      console.error('[automacoes] falha ao gravar execução:', e?.message || e);
    }
  }
}

// Contexto gravável: só dados serializáveis, sem funções e sem explodir de
// tamanho no banco.
function sanitizarContexto(contexto) {
  try {
    const texto = JSON.stringify(contexto ?? {});
    if (texto.length > 8000) return { truncado: true, resumo: texto.slice(0, 8000) };
    return JSON.parse(texto);
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------------------
// Condições
// ---------------------------------------------------------------------------

/**
 * Avalia as condições de uma regra contra o contexto do gatilho.
 * condicoes: objeto campo -> valor esperado. {} / null = sempre executa.
 * - Igualdade simples: { status: 'novo' }
 * - Lista = "um destes": { origem: ['whatsapp', 'site'] }
 * - Campo pode ser caminho com ponto: { 'lead.status': 'novo' }
 * Exportada para teste.
 */
export function avaliarCondicoes(condicoes, contexto = {}) {
  const cond = normalizarJson(condicoes, {});
  if (!cond || typeof cond !== 'object' || Array.isArray(cond)) return true;
  const entradas = Object.entries(cond);
  if (entradas.length === 0) return true;
  for (const [campo, esperado] of entradas) {
    const atual = valorDoContexto(contexto, campo);
    if (Array.isArray(esperado)) {
      if (!esperado.some((item) => item === atual)) return false;
    } else if (atual !== esperado) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------

async function acaoCriarTarefa(db, acao, contexto) {
  const titulo = substituirPlaceholders(acao.titulo || 'Tarefa da automação', contexto);
  const prazoHoras = Number(acao.prazo_horas);
  const prazo =
    Number.isFinite(prazoHoras) && prazoHoras > 0
      ? new Date(Date.now() + prazoHoras * 60 * 60 * 1000).toISOString()
      : null;
  await db.inserir('tarefas', {
    titulo,
    descricao: acao.descricao ? substituirPlaceholders(acao.descricao, contexto) : null,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    prazo,
    prioridade: acao.prioridade || 'media',
    status: 'pendente',
  });
  return `tarefa criada: "${titulo}"`;
}

async function acaoRegistrarAtividade(db, acao, contexto) {
  const titulo = substituirPlaceholders(acao.titulo || 'Automação executada', contexto);
  await db.inserir('atividades', {
    tipo: 'automacao',
    titulo,
    descricao: acao.descricao ? substituirPlaceholders(acao.descricao, contexto) : null,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    autor: 'automacao',
  });
  return `atividade registrada: "${titulo}"`;
}

async function acaoAdicionarTag(db, acao, contexto) {
  const nomeTag = String(acao.tag || acao.tag_nome || '').trim();
  if (!nomeTag) throw new Error('ação adicionar_tag sem nome da tag');
  const leadId = idDoLead(contexto);
  if (!leadId) throw new Error('ação adicionar_tag sem lead no contexto');

  const { dados } = await db.select('tags', { filtros: { nome: nomeTag }, limite: 1 });
  let tag = dados?.[0];
  if (!tag) {
    tag = await db.inserir('tags', { nome: nomeTag, cor: acao.cor || '#64748b' });
  }
  try {
    await db.inserir('lead_tags', { lead_id: leadId, tag_id: tag.id });
  } catch (e) {
    // Lead já tinha a tag (chave composta duplicada): não é erro da regra.
    const msg = String(e?.message || e).toLowerCase();
    if (!msg.includes('duplicate') && !msg.includes('unique') && !msg.includes('23505')) {
      throw e;
    }
    return `tag "${nomeTag}" já estava no lead`;
  }
  return `tag "${nomeTag}" adicionada ao lead`;
}

async function acaoAtualizarLead(db, acao, contexto) {
  const leadId = idDoLead(contexto);
  if (!leadId) throw new Error('ação atualizar_lead sem lead no contexto');
  const camposBrutos = normalizarJson(acao.campos, {});
  const campos = {};
  for (const campo of CAMPOS_LEAD_PERMITIDOS) {
    if (camposBrutos[campo] !== undefined) campos[campo] = camposBrutos[campo];
  }
  if (Object.keys(campos).length === 0) {
    throw new Error(
      `ação atualizar_lead sem campos permitidos (permitidos: ${CAMPOS_LEAD_PERMITIDOS.join(', ')})`,
    );
  }
  await db.atualizar('leads', { id: leadId }, campos);
  return `lead atualizado: ${Object.entries(campos).map(([k, v]) => `${k}=${v}`).join(', ')}`;
}

// NÃO envia WhatsApp. Só deixa a mensagem pronta registrada na linha do
// tempo do lead, para o Guilherme revisar e enviar manualmente.
async function acaoPrepararWhatsapp(db, acao, contexto) {
  const texto = substituirPlaceholders(acao.texto || '', contexto);
  if (!texto.trim()) throw new Error('ação preparar_whatsapp sem texto');
  await db.inserir('atividades', {
    tipo: 'mensagem_preparada',
    titulo: 'Mensagem preparada (aguardando envio manual)',
    descricao: texto,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    autor: 'automacao',
  });
  return 'mensagem de WhatsApp preparada (aguardando envio manual)';
}

const EXECUTORES = {
  criar_tarefa: acaoCriarTarefa,
  registrar_atividade: acaoRegistrarAtividade,
  adicionar_tag: acaoAdicionarTag,
  atualizar_lead: acaoAtualizarLead,
  preparar_whatsapp: acaoPrepararWhatsapp,
};

// ---------------------------------------------------------------------------
// Motor
// ---------------------------------------------------------------------------

/**
 * Executa todas as regras ativas de um gatilho.
 *
 * @param {object} db        cliente injetado (interface no topo do arquivo)
 * @param {string} gatilho   lead_criado | negocio_movido | negocio_ganho |
 *                           negocio_perdido | mensagem_recebida |
 *                           tarefa_vencida | lead_sem_contato
 * @param {object} contexto  dados do evento; ex.: { lead_id, lead, nome,
 *                           empresa, titulo, negocio_id, negocio, ... }.
 *                           Usado nas condições e nos placeholders
 *                           {nome} {empresa} {titulo} {telefone}.
 * @returns {Promise<Array<{regra_id, status, detalhe}>>}
 *          status: 'sucesso' | 'erro' | 'ignorado'. Nunca lança.
 */
export async function executarAutomacoes(db, gatilho, contexto = {}) {
  const resultados = [];
  let regras = [];
  try {
    const { dados } = await db.select('automacoes_regras', {
      filtros: { gatilho, ativa: true },
    });
    regras = dados || [];
  } catch (e) {
    // Defensivo: se o filtro booleano não for aceito pelo cliente, busca
    // pelo gatilho e filtra ativa em JS.
    try {
      const { dados } = await db.select('automacoes_regras', { filtros: { gatilho } });
      regras = (dados || []).filter((r) => r.ativa === true || r.ativa === 'true');
    } catch (e2) {
      console.error('[automacoes] falha ao buscar regras:', e2?.message || e2);
      return resultados;
    }
  }

  for (const regra of regras) {
    const regraId = regra.id;

    if (!avaliarCondicoes(regra.condicoes, contexto)) {
      const detalhe = 'condições não atendidas';
      resultados.push({ regra_id: regraId, status: 'ignorado', detalhe });
      await gravarExecucao(db, {
        regraId, gatilho, contexto, status: 'ignorado', detalhe, erro: null,
      });
      continue;
    }

    const acoes = normalizarJson(regra.acoes, []);
    const detalhes = [];
    const erros = [];

    if (!Array.isArray(acoes) || acoes.length === 0) {
      erros.push('regra sem ações');
    } else {
      for (const acao of acoes) {
        const executor = EXECUTORES[acao?.tipo];
        if (!executor) {
          erros.push(`ação desconhecida: ${acao?.tipo ?? '(sem tipo)'}`);
          continue;
        }
        try {
          detalhes.push(await executor(db, acao, contexto));
        } catch (e) {
          erros.push(`${acao.tipo}: ${e?.message || e}`);
        }
      }
    }

    const status = erros.length > 0 ? 'erro' : 'sucesso';
    const detalhe = [...detalhes, ...erros.map((e) => `ERRO ${e}`)].join('; ') || 'sem ações';
    resultados.push({ regra_id: regraId, status, detalhe });
    await gravarExecucao(db, {
      regraId,
      gatilho,
      contexto,
      status,
      detalhe,
      erro: erros.length > 0 ? erros.join('; ') : null,
    });
  }

  return resultados;
}
