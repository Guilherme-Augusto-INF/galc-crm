// Galc CRM — API única (Cloudflare Pages Function).
//
// Todas as rotas /api/* passam por aqui. Acesso ao banco só via service role
// (functions/_lib/supabase.js); a chave poderosa nunca vai ao navegador.
// Autenticação: Supabase Auth com proxy no backend (functions/_lib/auth.js):
// os tokens ficam em cookies HttpOnly e só o OWNER_EMAIL entra.
//
// Rotas públicas (sem sessão): POST /api/auth/login, POST /api/auth/logout
// (revoga/limpa os cookies), POST /api/auth/recuperar (resposta genérica),
// GET /api/auth/config (URL + chave pública, p/ a página de redefinir senha)
// e GET/POST /api/whatsapp/webhook (a Meta chama; a verificação do webhook
// é responsabilidade de _lib/whatsapp.js).
//
// Envs necessárias: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// SUPABASE_PUBLISHABLE_KEY, OWNER_EMAIL (+ as do WhatsApp, ver whatsapp.js).
// Faltando env → 503 { erro: 'configuracao_pendente' } sem vazar valor.

import { criarCliente, ErroSupabase } from '../_lib/supabase.js';
import {
  autenticar,
  entrarComSenha,
  sair,
  pedirRecuperacao,
  lerCookies,
  montarCookiesSessao,
  limparCookiesSessao,
  ehDono,
} from '../_lib/auth.js';
import { json, erro, ErroHttp, lerJson, paginacao, ipDoPedido, HEADERS_SEGURANCA } from '../_lib/http.js';
import { validarCampos, exigirUuid, ehUuid, ehEmail, limparTermoBusca, normalizarTelefone } from '../_lib/validacao.js';
import { gerarCsv, parseCsv } from '../_lib/csv.js';
import {
  statusWhatsApp,
  tratarWebhookGet,
  tratarWebhookPost,
  enviarTexto,
  enviarTemplate,
} from '../_lib/whatsapp.js';
import { executarAutomacoes } from '../_lib/automacoes.js';

// ---------------------------------------------------------------------------
// Configuração dos recursos CRUD genéricos
// ---------------------------------------------------------------------------
// campos: whitelist + validação. busca: colunas do ?q=. filtros: query params
// aceitos como igualdade. ordem: colunas aceitas em ?order=.

const TEXTO = (extra = {}) => ({ tipo: 'texto', ...extra });
const STATUS_LEAD = ['novo', 'contatado', 'qualificado', 'cliente', 'perdido', 'inativo'];

const RECURSOS = {
  leads: {
    tabela: 'leads',
    rotulo: 'Lead',
    campos: {
      nome_exibicao: TEXTO({ obrigatorio: true, max: 200 }),
      telefone: { tipo: 'telefone', obrigatorio: true },
      email: { tipo: 'email' },
      empresa: TEXTO({ max: 200 }),
      empresa_id: { tipo: 'uuid' },
      endereco: TEXTO({ max: 500 }),
      area_atuacao: TEXTO({ max: 200 }),
      interlocutor: TEXTO({ max: 200 }),
      dono_responsavel: TEXTO({ max: 200 }),
      eh_decisor: { tipo: 'booleano' },
      orcamento: TEXTO({ max: 200 }),
      orcamento_valor: { tipo: 'numero', min: 0 },
      maquete: TEXTO({ max: 200 }),
      origem: TEXTO({ max: 100 }),
      status: { tipo: 'texto', enum: STATUS_LEAD, padrao: 'novo' },
      responsavel: TEXTO({ max: 200 }),
      ultimo_contato_em: { tipo: 'data' },
      observacoes: TEXTO({ max: 5000 }),
      opt_in: { tipo: 'booleano' },
      camada: { tipo: 'inteiro', min: 0 },
      score: { tipo: 'inteiro', min: 0 },
      bot_pausado: { tipo: 'booleano' },
      precisa_atencao: { tipo: 'booleano' },
    },
    busca: ['nome_exibicao', 'telefone', 'email', 'empresa'],
    filtros: ['status', 'origem', 'responsavel', 'empresa_id', 'camada', 'precisa_atencao', 'bot_pausado'],
    ordem: ['criado_em', 'atualizado_em', 'nome_exibicao', 'score', 'ultimo_contato_em'],
    softDelete: 'excluido_em',
  },
  empresas: {
    tabela: 'empresas',
    rotulo: 'Empresa',
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      telefone: { tipo: 'telefone' },
      email: { tipo: 'email' },
      site: TEXTO({ max: 500 }),
      endereco: TEXTO({ max: 500 }),
      area_atuacao: TEXTO({ max: 200 }),
      observacoes: TEXTO({ max: 5000 }),
    },
    busca: ['nome', 'telefone', 'email', 'area_atuacao'],
    filtros: ['area_atuacao'],
    ordem: ['criado_em', 'atualizado_em', 'nome'],
  },
  negocios: {
    tabela: 'negocios',
    rotulo: 'Negócio',
    campos: {
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      lead_id: { tipo: 'uuid' },
      empresa_id: { tipo: 'uuid' },
      pipeline_id: { tipo: 'uuid' },
      etapa_id: { tipo: 'uuid' },
      valor: { tipo: 'numero', min: 0 },
      previsao_fechamento: { tipo: 'data' },
      origem: TEXTO({ max: 100 }),
      responsavel: TEXTO({ max: 200 }),
      motivo_perda: TEXTO({ max: 1000 }),
      observacoes: TEXTO({ max: 5000 }),
    },
    busca: ['titulo', 'origem', 'responsavel'],
    filtros: ['etapa_id', 'pipeline_id', 'lead_id', 'empresa_id', 'origem', 'responsavel'],
    ordem: ['criado_em', 'atualizado_em', 'valor', 'previsao_fechamento', 'titulo'],
  },
  pipelines: {
    tabela: 'pipelines',
    rotulo: 'Pipeline',
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      padrao: { tipo: 'booleano' },
    },
    busca: ['nome'],
    filtros: ['padrao'],
    ordem: ['criado_em', 'nome'],
  },
  etapas: {
    tabela: 'pipeline_etapas',
    rotulo: 'Etapa',
    campos: {
      pipeline_id: { tipo: 'uuid', obrigatorio: true },
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      ordem: { tipo: 'inteiro', obrigatorio: true, min: 0 },
      cor: TEXTO({ max: 30 }),
      tipo: { tipo: 'texto', enum: ['aberta', 'ganho', 'perdido'], padrao: 'aberta' },
    },
    busca: ['nome'],
    filtros: ['pipeline_id', 'tipo'],
    ordem: ['ordem', 'criado_em', 'nome'],
    ordemPadrao: { coluna: 'ordem', ascendente: true },
  },
  tarefas: {
    tabela: 'tarefas',
    rotulo: 'Tarefa',
    campos: {
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      descricao: TEXTO({ max: 5000 }),
      lead_id: { tipo: 'uuid' },
      negocio_id: { tipo: 'uuid' },
      prazo: { tipo: 'data' },
      prioridade: { tipo: 'texto', enum: ['baixa', 'media', 'alta', 'urgente'], padrao: 'media' },
      status: { tipo: 'texto', enum: ['pendente', 'concluida', 'cancelada'], padrao: 'pendente' },
      responsavel: TEXTO({ max: 200 }),
    },
    busca: ['titulo', 'descricao', 'responsavel'],
    filtros: ['status', 'prioridade', 'lead_id', 'negocio_id', 'responsavel'],
    ordem: ['criado_em', 'atualizado_em', 'prazo', 'prioridade'],
  },
  atividades: {
    tabela: 'atividades',
    rotulo: 'Atividade',
    campos: {
      tipo: TEXTO({ max: 50, padrao: 'nota' }),
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      descricao: TEXTO({ max: 5000 }),
      lead_id: { tipo: 'uuid' },
      negocio_id: { tipo: 'uuid' },
      autor: TEXTO({ max: 200 }),
    },
    busca: ['titulo', 'descricao'],
    filtros: ['tipo', 'lead_id', 'negocio_id'],
    ordem: ['criado_em'],
  },
  notas: {
    tabela: 'notas',
    rotulo: 'Nota',
    campos: {
      texto: TEXTO({ obrigatorio: true, max: 10000 }),
      lead_id: { tipo: 'uuid' },
      negocio_id: { tipo: 'uuid' },
      autor: TEXTO({ max: 200 }),
    },
    busca: ['texto'],
    filtros: ['lead_id', 'negocio_id'],
    ordem: ['criado_em', 'atualizado_em'],
  },
  tags: {
    tabela: 'tags',
    rotulo: 'Tag',
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 100 }),
      cor: TEXTO({ max: 30 }),
    },
    busca: ['nome'],
    filtros: [],
    ordem: ['criado_em', 'nome'],
  },
  automacoes: {
    tabela: 'automacoes_regras',
    rotulo: 'Automação',
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      descricao: TEXTO({ max: 2000 }),
      gatilho: TEXTO({ obrigatorio: true, max: 100 }),
      condicoes: { tipo: 'json', padrao: {} },
      acoes: { tipo: 'json', padrao: [] },
      ativa: { tipo: 'booleano', padrao: true },
    },
    busca: ['nome', 'descricao', 'gatilho'],
    filtros: ['gatilho', 'ativa'],
    ordem: ['criado_em', 'atualizado_em', 'nome'],
  },
  'respostas-rapidas': {
    tabela: 'respostas_rapidas',
    rotulo: 'Resposta rápida',
    campos: {
      atalho: TEXTO({ obrigatorio: true, max: 100 }),
      categoria: TEXTO({ max: 100 }),
      gatilho: TEXTO({ max: 200 }),
      texto: TEXTO({ obrigatorio: true, max: 5000 }),
      variaveis: { tipo: 'json', padrao: [] },
      ativa: { tipo: 'booleano', padrao: true },
    },
    busca: ['atalho', 'categoria', 'texto'],
    filtros: ['categoria', 'ativa'],
    ordem: ['criado_em', 'atualizado_em', 'atalho'],
  },
  'whatsapp-templates': {
    tabela: 'whatsapp_templates',
    rotulo: 'Template de WhatsApp',
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      idioma: TEXTO({ max: 20, padrao: 'pt_BR' }),
      categoria: TEXTO({ max: 100 }),
      corpo: TEXTO({ max: 5000 }),
      parametros: { tipo: 'json', padrao: [] },
      ativo: { tipo: 'booleano', padrao: true },
    },
    busca: ['nome', 'categoria', 'corpo'],
    filtros: ['categoria', 'ativo', 'idioma'],
    ordem: ['criado_em', 'atualizado_em', 'nome'],
  },
};

const CHAVES_CONFIGURACAO = ['perfil', 'preferencias', 'precos_base', 'ia'];
const ENVS_OBRIGATORIAS = [
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_PUBLISHABLE_KEY',
  'OWNER_EMAIL',
];

// ---------------------------------------------------------------------------
// Helpers internos
// ---------------------------------------------------------------------------

function envsFaltando(env, nomes = ENVS_OBRIGATORIAS) {
  return nomes.filter((nome) => !env?.[nome] || String(env[nome]).trim() === '');
}

function respostaConfigPendente(faltando) {
  return json(
    {
      erro: 'configuracao_pendente',
      detalhe: `Faltam variáveis de ambiente no Cloudflare Pages: ${faltando.join(', ')}.`,
      mensagem: 'A configuração do servidor ainda não foi concluída.',
    },
    503,
  );
}

// Audit e atividade são best-effort: se falharem, o fluxo principal continua.
async function registrarAudit(db, { acao, entidade, entidadeId = null, detalhes = {}, autor = null, ip = null }) {
  try {
    await db.insert('audit_logs', {
      acao,
      entidade,
      entidade_id: entidadeId === null ? null : String(entidadeId),
      detalhes,
      autor,
      ip,
    });
  } catch {
    /* best-effort */
  }
}

async function registrarAtividade(db, { tipo = 'sistema', titulo, descricao = null, leadId = null, negocioId = null, autor = null }) {
  try {
    await db.insert('atividades', {
      tipo,
      titulo,
      descricao,
      lead_id: leadId,
      negocio_id: negocioId,
      autor,
    });
  } catch {
    /* best-effort */
  }
}

// Automações também são best-effort na rota: erro de regra não derruba o CRUD.
async function dispararAutomacoes(db, gatilho, contexto) {
  try {
    return await executarAutomacoes(db, gatilho, contexto);
  } catch {
    return [];
  }
}

function filtroIgualdade(campo, valorBruto, especificacao) {
  const tipo = especificacao?.[campo]?.tipo;
  if (tipo === 'booleano') {
    if (['true', '1'].includes(valorBruto)) return { coluna: campo, operador: 'eq', valor: true };
    if (['false', '0'].includes(valorBruto)) return { coluna: campo, operador: 'eq', valor: false };
    throw new ErroHttp(400, 'filtro_invalido', `O filtro "${campo}" precisa ser true ou false.`);
  }
  if (tipo === 'uuid' || campo.endsWith('_id')) exigirUuid(valorBruto, `filtro ${campo}`);
  if (tipo === 'inteiro' || tipo === 'numero') {
    const numero = Number(valorBruto);
    if (!Number.isFinite(numero)) {
      throw new ErroHttp(400, 'filtro_invalido', `O filtro "${campo}" precisa ser um número.`);
    }
    return { coluna: campo, operador: 'eq', valor: numero };
  }
  return { coluna: campo, operador: 'eq', valor: valorBruto };
}

function montarFiltrosLista(recurso, url) {
  const filtros = [];
  if (recurso.softDelete) {
    filtros.push({ coluna: recurso.softDelete, operador: 'is', valor: null });
  }
  for (const campo of recurso.filtros) {
    const valor = url.searchParams.get(campo);
    if (valor !== null && valor !== '') filtros.push(filtroIgualdade(campo, valor, recurso.campos));
  }
  const termo = limparTermoBusca(url.searchParams.get('q') ?? '');
  if (termo && recurso.busca.length > 0) {
    filtros.push({ or: recurso.busca.map((c) => `${c}.ilike.*${termo}*`).join(',') });
  }
  return filtros;
}

function montarOrdem(recurso, url) {
  const coluna = url.searchParams.get('order');
  const direcao = (url.searchParams.get('dir') ?? '').toLowerCase();
  if (coluna && recurso.ordem.includes(coluna)) {
    return { coluna, ascendente: direcao === 'asc' };
  }
  if (recurso.ordemPadrao) return recurso.ordemPadrao;
  return { coluna: 'criado_em', ascendente: false };
}

async function buscarPorId(db, recurso, id) {
  exigirUuid(id);
  const filtros = [{ coluna: 'id', operador: 'eq', valor: id }];
  if (recurso.softDelete) filtros.push({ coluna: recurso.softDelete, operador: 'is', valor: null });
  const linha = await db.um(recurso.tabela, { filtros });
  if (!linha) throw new ErroHttp(404, 'nao_encontrado', `${recurso.rotulo} não encontrado(a).`);
  return linha;
}

// ---------------------------------------------------------------------------
// CRUD genérico
// ---------------------------------------------------------------------------

async function listarRecurso(db, recurso, url) {
  const { pagina, limite, offset } = paginacao(url);
  const { dados, total } = await db.select(recurso.tabela, {
    filtros: montarFiltrosLista(recurso, url),
    ordem: montarOrdem(recurso, url),
    limite,
    offset,
    contar: true,
  });
  return json({ dados, total: total ?? dados.length, pagina, limite });
}

async function criarRecurso(db, nomeRecurso, recurso, corpo, ctx) {
  const dados = validarCampos(corpo, recurso.campos);

  if (nomeRecurso === 'leads') await garantirLeadSemDuplicidade(db, dados);
  if (nomeRecurso === 'tarefas' && dados.status === 'concluida') {
    dados.concluida_em = new Date().toISOString();
  }

  const [criado] = await db.insert(recurso.tabela, dados);
  await registrarAudit(db, {
    acao: 'criar',
    entidade: recurso.tabela,
    entidadeId: criado?.id,
    detalhes: { campos: Object.keys(dados) },
    autor: ctx.email,
    ip: ctx.ip,
  });

  if (nomeRecurso === 'leads' && criado) {
    await registrarAtividade(db, {
      tipo: 'lead_criado',
      titulo: `Lead criado: ${criado.nome_exibicao}`,
      leadId: criado.id,
      autor: ctx.email,
    });
    await dispararAutomacoes(db, 'lead_criado', {
      lead_id: criado.id,
      nome: criado.nome_exibicao,
      telefone: criado.telefone,
      origem: criado.origem,
    });
  }

  return json(criado, 201);
}

async function atualizarRecurso(db, nomeRecurso, recurso, id, corpo, ctx) {
  const atual = await buscarPorId(db, recurso, id);
  const dados = validarCampos(corpo, recurso.campos, { parcial: true });
  if (Object.keys(dados).length === 0) {
    throw new ErroHttp(400, 'sem_campos', 'Nenhum campo válido para atualizar foi enviado.');
  }
  if (nomeRecurso === 'leads') await garantirLeadSemDuplicidade(db, dados, id);
  if (nomeRecurso === 'tarefas' && dados.status !== undefined) {
    dados.concluida_em = dados.status === 'concluida' ? (atual.concluida_em ?? new Date().toISOString()) : null;
  }

  const [atualizado] = await db.update(recurso.tabela, [{ coluna: 'id', operador: 'eq', valor: id }], dados);
  await registrarAudit(db, {
    acao: 'editar',
    entidade: recurso.tabela,
    entidadeId: id,
    detalhes: { campos: Object.keys(dados) },
    autor: ctx.email,
    ip: ctx.ip,
  });
  return json(atualizado ?? { ...atual, ...dados });
}

async function excluirRecurso(db, recurso, id, ctx) {
  await buscarPorId(db, recurso, id);
  if (recurso.softDelete) {
    await db.update(
      recurso.tabela,
      [{ coluna: 'id', operador: 'eq', valor: id }],
      { [recurso.softDelete]: new Date().toISOString() },
    );
  } else {
    await db.delete(recurso.tabela, [{ coluna: 'id', operador: 'eq', valor: id }]);
  }
  await registrarAudit(db, {
    acao: 'excluir',
    entidade: recurso.tabela,
    entidadeId: id,
    detalhes: { soft: Boolean(recurso.softDelete) },
    autor: ctx.email,
    ip: ctx.ip,
  });
  return json({ ok: true, id });
}

// Telefone e e-mail de lead são únicos: 409 com mensagem clara em vez de
// deixar o erro cru do banco chegar no frontend.
async function garantirLeadSemDuplicidade(db, dados, ignorarId = null) {
  const checagens = [];
  if (dados.telefone) checagens.push(['telefone', dados.telefone, 'telefone']);
  if (dados.email) checagens.push(['email', dados.email, 'e-mail']);
  for (const [coluna, valor, rotulo] of checagens) {
    const filtros = [{ coluna, operador: coluna === 'email' ? 'ilike' : 'eq', valor }];
    if (ignorarId) filtros.push({ coluna: 'id', operador: 'neq', valor: ignorarId });
    const existente = await db.um('leads', { select: 'id', filtros });
    if (existente) {
      throw new ErroHttp(409, 'duplicado', `Já existe um lead com esse ${rotulo}.`);
    }
  }
}

// ---------------------------------------------------------------------------
// Rotas especiais
// ---------------------------------------------------------------------------

async function dashboard(db) {
  const agora = new Date();
  const seteDiasAtras = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const naoExcluido = { coluna: 'excluido_em', operador: 'is', valor: null };

  const [
    totalLeads,
    leadsNovos,
    ganhos,
    perdidos,
    tarefasPendentes,
    followUpsAtrasados,
    etapas,
    negociosAbertosLinhas,
    origensLinhas,
    atividadesRecentes,
  ] = await Promise.all([
    db.contar('leads', [naoExcluido]),
    db.contar('leads', [naoExcluido, { coluna: 'criado_em', operador: 'gte', valor: seteDiasAtras }]),
    db.contar('negocios', [{ coluna: 'ganho_em', operador: 'not.is', valor: null }]),
    db.contar('negocios', [{ coluna: 'perdido_em', operador: 'not.is', valor: null }]),
    db.contar('tarefas', [{ coluna: 'status', operador: 'eq', valor: 'pendente' }]),
    db.contar('tarefas', [
      { coluna: 'status', operador: 'eq', valor: 'pendente' },
      { coluna: 'prazo', operador: 'lt', valor: agora.toISOString() },
    ]),
    db.select('pipeline_etapas', { ordem: { coluna: 'ordem', ascendente: true }, limite: 200 }),
    // Somas (valor do pipeline / por etapa) precisam das linhas abertas.
    // CRM de uma pessoa: teto alto e documentado; contagens acima são exatas.
    db.select('negocios', {
      select: 'id,etapa_id,valor',
      filtros: [
        { coluna: 'ganho_em', operador: 'is', valor: null },
        { coluna: 'perdido_em', operador: 'is', valor: null },
      ],
      limite: 5000,
    }),
    db.select('leads', { select: 'origem', filtros: [naoExcluido], limite: 5000 }),
    db.select('atividades', { ordem: { coluna: 'criado_em', ascendente: false }, limite: 10 }),
  ]);

  const abertos = negociosAbertosLinhas.dados;
  const valorPipeline = abertos.reduce((soma, n) => soma + (Number(n.valor) || 0), 0);

  const porEtapa = new Map();
  for (const etapa of etapas.dados) {
    porEtapa.set(etapa.id, { etapa: etapa.nome, etapa_id: etapa.id, tipo: etapa.tipo, quantidade: 0, valor: 0 });
  }
  for (const negocio of abertos) {
    const balde = porEtapa.get(negocio.etapa_id);
    if (balde) {
      balde.quantidade += 1;
      balde.valor += Number(negocio.valor) || 0;
    }
  }

  const porOrigem = new Map();
  for (const lead of origensLinhas.dados) {
    const origem = lead.origem?.trim() || 'sem origem';
    porOrigem.set(origem, (porOrigem.get(origem) ?? 0) + 1);
  }

  const fechados = ganhos + perdidos;
  return json({
    totalLeads,
    leadsNovos,
    negociosAbertos: abertos.length,
    ganhos,
    perdidos,
    valorPipeline,
    taxaConversao: fechados > 0 ? Math.round((ganhos / fechados) * 1000) / 10 : 0,
    tarefasPendentes,
    followUpsAtrasados,
    atividadesRecentes: atividadesRecentes.dados,
    pipelinePorEtapa: [...porEtapa.values()],
    leadsPorOrigem: [...porOrigem.entries()]
      .map(([origem, quantidade]) => ({ origem, quantidade }))
      .sort((a, b) => b.quantidade - a.quantidade),
  });
}

async function exportarLeads(db) {
  const { dados } = await db.select('leads', {
    filtros: [{ coluna: 'excluido_em', operador: 'is', valor: null }],
    ordem: { coluna: 'criado_em', ascendente: false },
    limite: 5000,
  });
  const csv = gerarCsv(
    [
      { chave: 'nome_exibicao', rotulo: 'nome' },
      { chave: 'telefone', rotulo: 'telefone' },
      { chave: 'email', rotulo: 'email' },
      { chave: 'empresa', rotulo: 'empresa' },
      { chave: 'origem', rotulo: 'origem' },
      { chave: 'status', rotulo: 'status' },
      { chave: 'endereco', rotulo: 'endereco' },
      { chave: 'area_atuacao', rotulo: 'area_atuacao' },
      { chave: 'observacoes', rotulo: 'observacoes' },
      { chave: 'criado_em', rotulo: 'criado_em' },
    ],
    dados,
  );
  return new Response(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="leads-galc-crm.csv"',
      ...HEADERS_SEGURANCA,
    },
  });
}

const ALIASES_IMPORTACAO = {
  nome: 'nome_exibicao',
  nome_exibicao: 'nome_exibicao',
  name: 'nome_exibicao',
  telefone: 'telefone',
  whatsapp: 'telefone',
  celular: 'telefone',
  phone: 'telefone',
  email: 'email',
  'e-mail': 'email',
  empresa: 'empresa',
  origem: 'origem',
  endereco: 'endereco',
  area_atuacao: 'area_atuacao',
  area: 'area_atuacao',
  observacoes: 'observacoes',
  obs: 'observacoes',
};

function normalizarCabecalho(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '_');
}

async function importarLeads(db, corpo, ctx) {
  if (typeof corpo.csv !== 'string' || !corpo.csv.trim()) {
    throw new ErroHttp(400, 'csv_ausente', 'Envie o conteúdo do CSV no campo "csv".');
  }
  if (corpo.csv.length > 2 * 1024 * 1024) {
    throw new ErroHttp(413, 'corpo_muito_grande', 'O CSV passou de 2 MB.');
  }
  const { linhas } = parseCsv(corpo.csv);
  if (linhas.length === 0) {
    throw new ErroHttp(400, 'csv_vazio', 'O CSV não tem linhas de dados (só o cabeçalho ou está vazio).');
  }
  if (linhas.length > 2000) {
    throw new ErroHttp(400, 'csv_grande', 'Importe no máximo 2.000 leads por vez.');
  }

  // Duplicados: contra o banco e dentro do próprio arquivo.
  const { dados: existentes } = await db.select('leads', {
    select: 'telefone,email',
    limite: 5000,
  });
  const telefonesVistos = new Set(existentes.map((l) => normalizarTelefone(l.telefone)));
  const emailsVistos = new Set(existentes.map((l) => l.email?.toLowerCase()).filter(Boolean));

  let importados = 0;
  let ignorados = 0;
  const erros = [];

  for (let i = 0; i < linhas.length; i++) {
    const bruto = {};
    for (const [cabecalho, valor] of Object.entries(linhas[i])) {
      const campo = ALIASES_IMPORTACAO[normalizarCabecalho(cabecalho)];
      if (campo && valor !== '') bruto[campo] = valor;
    }
    try {
      const dados = validarCampos(bruto, RECURSOS.leads.campos);
      if (telefonesVistos.has(dados.telefone) || (dados.email && emailsVistos.has(dados.email))) {
        ignorados++;
        continue;
      }
      await db.insert('leads', dados);
      telefonesVistos.add(dados.telefone);
      if (dados.email) emailsVistos.add(dados.email);
      importados++;
    } catch (e) {
      if (e instanceof ErroSupabase && e.ehDuplicidade) {
        ignorados++;
      } else if (erros.length < 50) {
        erros.push({ linha: i + 2, mensagem: e.message ?? 'Erro ao importar a linha.' });
      }
    }
  }

  await registrarAudit(db, {
    acao: 'importar',
    entidade: 'leads',
    detalhes: { importados, ignorados, erros: erros.length },
    autor: ctx.email,
    ip: ctx.ip,
  });
  // Importação em massa não dispara automação lead_criado por lead (evita
  // inundar de tarefas); a criação individual dispara normalmente.
  return json({ importados, ignorados, erros });
}

async function moverNegocio(db, id, corpo, ctx) {
  exigirUuid(id);
  const etapaId = exigirUuid(corpo.etapa_id, 'etapa_id');
  const negocio = await buscarPorId(db, RECURSOS.negocios, id);
  const etapa = await db.um('pipeline_etapas', { filtros: [{ coluna: 'id', operador: 'eq', valor: etapaId }] });
  if (!etapa) throw new ErroHttp(404, 'nao_encontrado', 'Etapa não encontrada.');

  const agora = new Date().toISOString();
  const mudancas = {
    etapa_id: etapa.id,
    pipeline_id: etapa.pipeline_id,
    ganho_em: etapa.tipo === 'ganho' ? (negocio.ganho_em ?? agora) : null,
    perdido_em: etapa.tipo === 'perdido' ? (negocio.perdido_em ?? agora) : null,
  };
  if (typeof corpo.motivo_perda === 'string' && corpo.motivo_perda.trim()) {
    mudancas.motivo_perda = corpo.motivo_perda.trim().slice(0, 1000);
  }

  const [atualizado] = await db.update('negocios', [{ coluna: 'id', operador: 'eq', valor: id }], mudancas);

  await registrarAtividade(db, {
    tipo: 'negocio_movido',
    titulo: `Negócio "${negocio.titulo}" movido para ${etapa.nome}`,
    leadId: negocio.lead_id,
    negocioId: id,
    autor: ctx.email,
  });
  await registrarAudit(db, {
    acao: 'mover',
    entidade: 'negocios',
    entidadeId: id,
    detalhes: { de_etapa_id: negocio.etapa_id, para_etapa_id: etapa.id, etapa_nome: etapa.nome, tipo: etapa.tipo },
    autor: ctx.email,
    ip: ctx.ip,
  });

  const contexto = {
    negocio_id: id,
    lead_id: negocio.lead_id,
    titulo: negocio.titulo,
    etapa_id: etapa.id,
    etapa_nome: etapa.nome,
    tipo_etapa: etapa.tipo,
    valor: negocio.valor,
  };
  await dispararAutomacoes(db, 'negocio_movido', contexto);
  if (etapa.tipo === 'ganho') await dispararAutomacoes(db, 'negocio_ganho', contexto);
  if (etapa.tipo === 'perdido') await dispararAutomacoes(db, 'negocio_perdido', contexto);

  return json(atualizado ?? { ...negocio, ...mudancas });
}

async function listarConversas(db, url) {
  const { pagina, limite, offset } = paginacao(url);
  const filtros = [];
  const status = url.searchParams.get('status');
  if (status) {
    if (!['aberta', 'pendente', 'fechada'].includes(status)) {
      throw new ErroHttp(400, 'filtro_invalido', 'O filtro "status" precisa ser aberta, pendente ou fechada.');
    }
    filtros.push({ coluna: 'status', operador: 'eq', valor: status });
  }

  const termo = limparTermoBusca(url.searchParams.get('q') ?? '');
  if (termo) {
    // Busca pelo nome/telefone do lead (ids) ou pelo texto da última mensagem.
    const { dados: leads } = await db.select('leads', {
      select: 'id',
      filtros: [{ or: `nome_exibicao.ilike.*${termo}*,telefone.ilike.*${termo}*,empresa.ilike.*${termo}*` }],
      limite: 100,
    });
    const partes = [`ultima_mensagem_texto.ilike.*${termo}*`];
    if (leads.length > 0) {
      partes.unshift(`lead_id.in.(${leads.map((l) => `"${l.id}"`).join(',')})`);
    }
    filtros.push({ or: partes.join(',') });
  }

  const { dados, total } = await db.select('conversas', {
    select: '*,leads(id,nome_exibicao,telefone,empresa)',
    filtros,
    ordem: { coluna: 'ultima_mensagem_em', ascendente: false },
    limite,
    offset,
    contar: true,
  });
  return json({ dados, total: total ?? dados.length, pagina, limite });
}

async function buscarConversa(db, id) {
  exigirUuid(id, 'id da conversa');
  const conversa = await db.um('conversas', {
    select: '*,leads(id,nome_exibicao,telefone,empresa)',
    filtros: [{ coluna: 'id', operador: 'eq', valor: id }],
  });
  if (!conversa) throw new ErroHttp(404, 'nao_encontrado', 'Conversa não encontrada.');
  return conversa;
}

async function executarAutomacoesManual(db, corpo, ctx) {
  const gatilho = corpo.gatilho;
  if (!['tarefa_vencida', 'lead_sem_contato'].includes(gatilho)) {
    throw new ErroHttp(
      400,
      'gatilho_invalido',
      'Execução manual aceita apenas os gatilhos "tarefa_vencida" e "lead_sem_contato".',
    );
  }

  const agora = new Date();
  let contextos = [];

  if (gatilho === 'tarefa_vencida') {
    const { dados } = await db.select('tarefas', {
      filtros: [
        { coluna: 'status', operador: 'eq', valor: 'pendente' },
        { coluna: 'prazo', operador: 'lt', valor: agora.toISOString() },
      ],
      ordem: { coluna: 'prazo', ascendente: true },
      limite: 200,
    });
    contextos = dados.map((t) => ({
      tarefa_id: t.id,
      titulo: t.titulo,
      lead_id: t.lead_id,
      negocio_id: t.negocio_id,
      prazo: t.prazo,
      prioridade: t.prioridade,
    }));
  } else {
    // lead_sem_contato: nunca contatado ou último contato há 7+ dias,
    // fora os estados finais (cliente/perdido/inativo) e excluídos.
    const limite = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { dados } = await db.select('leads', {
      select: 'id,nome_exibicao,telefone,status,ultimo_contato_em,criado_em',
      filtros: [
        { coluna: 'excluido_em', operador: 'is', valor: null },
        { coluna: 'status', operador: 'not.in', valor: ['cliente', 'perdido', 'inativo'] },
        { or: `ultimo_contato_em.is.null,ultimo_contato_em.lt.${limite}` },
      ],
      ordem: { coluna: 'criado_em', ascendente: true },
      limite: 200,
    });
    contextos = dados.map((l) => ({
      lead_id: l.id,
      nome: l.nome_exibicao,
      telefone: l.telefone,
      status: l.status,
      ultimo_contato_em: l.ultimo_contato_em,
    }));
  }

  const execucoes = [];
  for (const contexto of contextos) {
    const resultado = await dispararAutomacoes(db, gatilho, contexto);
    execucoes.push(...(Array.isArray(resultado) ? resultado : []));
  }

  await registrarAudit(db, {
    acao: 'executar_automacoes',
    entidade: 'automacoes_regras',
    detalhes: { gatilho, processados: contextos.length, execucoes: execucoes.length },
    autor: ctx.email,
    ip: ctx.ip,
  });
  return json({ gatilho, processados: contextos.length, execucoes });
}

async function buscaGlobal(db, url) {
  const termo = limparTermoBusca(url.searchParams.get('q') ?? '');
  if (termo.length < 2) return json({ leads: [], empresas: [], negocios: [] });
  const [leads, empresas, negocios] = await Promise.all([
    db.select('leads', {
      select: 'id,nome_exibicao,telefone,email,empresa,status',
      filtros: [
        { coluna: 'excluido_em', operador: 'is', valor: null },
        { or: `nome_exibicao.ilike.*${termo}*,telefone.ilike.*${termo}*,email.ilike.*${termo}*,empresa.ilike.*${termo}*` },
      ],
      limite: 5,
    }),
    db.select('empresas', {
      select: 'id,nome,telefone,email,area_atuacao',
      filtros: [{ or: `nome.ilike.*${termo}*,telefone.ilike.*${termo}*,email.ilike.*${termo}*` }],
      limite: 5,
    }),
    db.select('negocios', {
      select: 'id,titulo,valor,etapa_id,lead_id',
      filtros: [{ or: `titulo.ilike.*${termo}*` }],
      limite: 5,
    }),
  ]);
  return json({ leads: leads.dados, empresas: empresas.dados, negocios: negocios.dados });
}

// ---------------------------------------------------------------------------
// Autenticação
// ---------------------------------------------------------------------------

async function login(request, env, db) {
  const corpo = await lerJson(request, 16 * 1024);
  const email = String(corpo.email ?? '').trim().toLowerCase();
  const senha = String(corpo.password ?? corpo.senha ?? '');
  const ip = ipDoPedido(request);

  if (!ehEmail(email) || !senha) {
    throw new ErroHttp(400, 'dados_invalidos', 'Informe e-mail e senha.');
  }

  // Rate-limit: mais de 5 falhas em 15 minutos para o mesmo e-mail + IP → 429.
  const quinzeMinAtras = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const falhas = await db.contar('login_tentativas', [
    { coluna: 'email', operador: 'eq', valor: email },
    { coluna: 'ip', operador: 'eq', valor: ip },
    { coluna: 'sucesso', operador: 'eq', valor: false },
    { coluna: 'criado_em', operador: 'gte', valor: quinzeMinAtras },
  ]);
  if (falhas > 5) {
    return erro(429, 'muitas_tentativas', 'Muitas tentativas de login. Aguarde 15 minutos e tente de novo.', {
      'Retry-After': '900',
    });
  }

  // Quem confere a senha é o Supabase Auth. Sessão de outro usuário que
  // não o dono é revogada e tratada como falha (resposta genérica, sem
  // vazar se o e-mail existe).
  const sessao = await entrarComSenha(env, email, senha);
  const sucesso = Boolean(sessao) && ehDono(env, sessao.user?.email);
  if (sessao && !sucesso) await sair(env, sessao.access_token);

  try {
    await db.insert('login_tentativas', { email, ip, sucesso });
  } catch {
    /* registro da tentativa é best-effort */
  }

  if (!sucesso) {
    return erro(401, 'credenciais_invalidas', 'E-mail ou senha incorretos.');
  }

  await registrarAudit(db, { acao: 'login', entidade: 'auth', autor: email, ip });
  const resposta = json({ ok: true, email });
  for (const cookie of montarCookiesSessao(sessao)) {
    resposta.headers.append('Set-Cookie', cookie);
  }
  return resposta;
}

// Recuperação de senha: resposta SEMPRE genérica (não vaza se o e-mail
// existe). Só pede o e-mail ao Supabase se for o do dono. O limite de
// envios é do próprio Supabase Auth.
async function recuperarSenha(request, env) {
  const corpo = await lerJson(request, 16 * 1024);
  const email = String(corpo.email ?? '').trim().toLowerCase();
  if (ehEmail(email) && ehDono(env, email)) {
    const origem = new URL(request.url).origin;
    await pedirRecuperacao(env, email, `${origem}/redefinir-senha.html`);
  }
  return json({
    ok: true,
    mensagem: 'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.',
  });
}

// ---------------------------------------------------------------------------
// Roteador principal
// ---------------------------------------------------------------------------

// estado.cookies: Set-Cookie novos gerados no caminho (refresh da sessão);
// o onRequest anexa todos na resposta final, seja ela qual for.
export async function onRequest(context) {
  const estado = { cookies: [] };
  const resposta = await despachar(context, estado);
  for (const cookie of estado.cookies) {
    resposta.headers.append('Set-Cookie', cookie);
  }
  return resposta;
}

async function despachar(context, estado) {
  const { request, env } = context;
  const url = new URL(request.url);
  const metodo = request.method.toUpperCase();
  // /api/leads/123 → ['leads', '123']
  const partes = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);

  try {
    // Webhook do WhatsApp: público (a Meta chama), só precisa do banco.
    if (partes[0] === 'whatsapp' && partes[1] === 'webhook' && partes.length === 2) {
      const faltando = envsFaltando(env, ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
      if (faltando.length > 0) return respostaConfigPendente(faltando);
      const db = criarCliente(env);
      const resposta =
        metodo === 'GET'
          ? await tratarWebhookGet(request, env, db)
          : metodo === 'POST'
            ? await tratarWebhookPost(request, env, db)
            : null;
      if (!resposta) return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
      return resposta instanceof Response ? resposta : json(resposta);
    }

    // Logout revoga a sessão no Supabase (best-effort) e limpa os cookies:
    // funciona mesmo com a sessão já expirada ou ausente.
    if (partes.join('/') === 'auth/logout' && metodo === 'POST') {
      const { access } = lerCookies(request);
      if (access && !envsFaltando(env, ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']).length) {
        await sair(env, access);
      }
      const resposta = json({ ok: true });
      for (const cookie of limparCookiesSessao()) {
        resposta.headers.append('Set-Cookie', cookie);
      }
      return resposta;
    }

    // Config pública para a página de redefinir senha falar com o Auth.
    // A publishable key é pública por desenho (o banco está com RLS travado
    // e o cadastro público desligado); a service key nunca sai daqui.
    if (partes.join('/') === 'auth/config' && metodo === 'GET') {
      const faltandoConfig = envsFaltando(env, ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']);
      if (faltandoConfig.length > 0) return respostaConfigPendente(faltandoConfig);
      return json({
        supabaseUrl: String(env.SUPABASE_URL).replace(/\/+$/, ''),
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
      });
    }

    const faltando = envsFaltando(env);
    if (faltando.length > 0) return respostaConfigPendente(faltando);
    const db = criarCliente(env);
    const ip = ipDoPedido(request);

    if (partes.join('/') === 'auth/login') {
      if (metodo !== 'POST') return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
      return await login(request, env, db);
    }

    if (partes.join('/') === 'auth/recuperar') {
      if (metodo !== 'POST') return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
      return await recuperarSenha(request, env);
    }

    // Daqui para baixo, tudo exige sessão válida do dono. Se o access
    // expirou e o refresh renovou, os cookies novos vão na resposta.
    const sessao = await autenticar(request, env);
    if (!sessao) return erro(401, 'nao_autenticado', 'Sessão expirada ou ausente. Faça login novamente.');
    estado.cookies = sessao.cookies;
    const ctx = { email: sessao.email, ip };

    if (partes.join('/') === 'auth/me' && metodo === 'GET') {
      return json({ email: sessao.email });
    }

    if (partes[0] === 'dashboard' && partes.length === 1 && metodo === 'GET') {
      return await dashboard(db);
    }

    if (partes[0] === 'busca' && partes.length === 1 && metodo === 'GET') {
      return await buscaGlobal(db, url);
    }

    // Configurações (chaves whitelist) e bot_config.
    if (partes[0] === 'configuracoes' && partes.length === 1) {
      if (metodo === 'GET') {
        const { dados } = await db.select('configuracoes', { limite: 50 });
        const saida = {};
        for (const linha of dados) {
          if (CHAVES_CONFIGURACAO.includes(linha.chave)) saida[linha.chave] = linha.valor;
        }
        return json(saida);
      }
      if (metodo === 'PATCH') {
        const corpo = await lerJson(request);
        const linhas = [];
        for (const [chave, valor] of Object.entries(corpo)) {
          if (!CHAVES_CONFIGURACAO.includes(chave)) {
            throw new ErroHttp(400, 'chave_invalida', `A configuração "${chave}" não é permitida.`);
          }
          if (valor === null || typeof valor !== 'object' || Array.isArray(valor)) {
            throw new ErroHttp(400, 'dados_invalidos', `A configuração "${chave}" precisa ser um objeto.`);
          }
          linhas.push({ chave, valor });
        }
        if (linhas.length === 0) throw new ErroHttp(400, 'sem_campos', 'Nenhuma configuração enviada.');
        await db.upsert('configuracoes', linhas, { onConflict: 'chave' });
        await registrarAudit(db, {
          acao: 'editar',
          entidade: 'configuracoes',
          detalhes: { chaves: linhas.map((l) => l.chave) },
          autor: ctx.email,
          ip,
        });
        const { dados } = await db.select('configuracoes', { limite: 50 });
        const saida = {};
        for (const linha of dados) {
          if (CHAVES_CONFIGURACAO.includes(linha.chave)) saida[linha.chave] = linha.valor;
        }
        return json(saida);
      }
      return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
    }

    if (partes[0] === 'bot-config' && partes.length === 1) {
      if (metodo === 'GET') {
        const linha = await db.um('bot_config', { filtros: [{ coluna: 'id', operador: 'eq', valor: 1 }] });
        return json({ config: linha?.config ?? {}, atualizado_em: linha?.atualizado_em ?? null });
      }
      if (metodo === 'PATCH') {
        const corpo = await lerJson(request);
        const mudancas = corpo.config && typeof corpo.config === 'object' ? corpo.config : corpo;
        if (mudancas === null || typeof mudancas !== 'object' || Array.isArray(mudancas)) {
          throw new ErroHttp(400, 'dados_invalidos', 'Envie um objeto com as configurações do bot.');
        }
        const atual = await db.um('bot_config', { filtros: [{ coluna: 'id', operador: 'eq', valor: 1 }] });
        const config = { ...(atual?.config ?? {}), ...mudancas };
        const [salvo] = await db.upsert('bot_config', { id: 1, config }, { onConflict: 'id' });
        await registrarAudit(db, {
          acao: 'editar',
          entidade: 'bot_config',
          entidadeId: 1,
          detalhes: { campos: Object.keys(mudancas) },
          autor: ctx.email,
          ip,
        });
        return json({ config: salvo?.config ?? config, atualizado_em: salvo?.atualizado_em ?? null });
      }
      return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
    }

    // WhatsApp (status e envio de template; webhook já tratado acima).
    if (partes[0] === 'whatsapp' && partes[1] === 'status' && partes.length === 2 && metodo === 'GET') {
      const status = await statusWhatsApp(env);
      return status instanceof Response ? status : json(status);
    }
    if (partes[0] === 'whatsapp' && partes[1] === 'enviar-template' && partes.length === 2 && metodo === 'POST') {
      const corpo = await lerJson(request);
      const leadId = exigirUuid(corpo.lead_id, 'lead_id');
      if (typeof corpo.template !== 'string' || !corpo.template.trim()) {
        throw new ErroHttp(400, 'campo_obrigatorio', 'Informe o nome do template.');
      }
      const parametros = corpo.parametros ?? [];
      if (!Array.isArray(parametros)) {
        throw new ErroHttp(400, 'dados_invalidos', 'Os parâmetros do template precisam ser uma lista, na ordem de {{1}}, {{2}}...');
      }
      const resultado = await enviarTemplate(env, db, {
        leadId,
        template: corpo.template.trim(),
        parametros,
      });
      return resultado instanceof Response ? resultado : json(resultado ?? { ok: true });
    }

    // Conversas / inbox.
    if (partes[0] === 'conversas') {
      if (partes.length === 1 && metodo === 'GET') return await listarConversas(db, url);
      if (partes.length === 3) {
        const [, id, acao] = partes;
        if (acao === 'mensagens' && metodo === 'GET') {
          await buscarConversa(db, id);
          const { pagina, limite, offset } = paginacao(url, 50);
          const { dados, total } = await db.select('mensagens', {
            filtros: [{ coluna: 'conversa_id', operador: 'eq', valor: id }],
            ordem: { coluna: 'criado_em', ascendente: true },
            limite,
            offset,
            contar: true,
          });
          return json({ dados, total: total ?? dados.length, pagina, limite });
        }
        if (acao === 'lida' && metodo === 'POST') {
          await buscarConversa(db, id);
          const [atualizada] = await db.update(
            'conversas',
            [{ coluna: 'id', operador: 'eq', valor: id }],
            { nao_lidas: 0 },
          );
          return json(atualizada ?? { id, nao_lidas: 0 });
        }
        if (acao === 'responder' && metodo === 'POST') {
          const conversa = await buscarConversa(db, id);
          const corpo = await lerJson(request);
          const texto = typeof corpo.texto === 'string' ? corpo.texto.trim() : '';
          if (!texto) throw new ErroHttp(400, 'campo_obrigatorio', 'Escreva a mensagem antes de enviar.');
          if (texto.length > 4096) {
            throw new ErroHttp(400, 'texto_longo', 'A mensagem passou de 4.096 caracteres.');
          }
          const resultado = await enviarTexto(env, db, { leadId: conversa.lead_id, texto });
          // Responder conta como contato e zera as não lidas da conversa.
          const agora = new Date().toISOString();
          await db
            .update('conversas', [{ coluna: 'id', operador: 'eq', valor: id }], { nao_lidas: 0 })
            .catch(() => {});
          await db
            .update('leads', [{ coluna: 'id', operador: 'eq', valor: conversa.lead_id }], {
              ultimo_contato_em: agora,
            })
            .catch(() => {});
          return resultado instanceof Response ? resultado : json(resultado ?? { ok: true });
        }
      }
      return erro(404, 'rota_nao_encontrada', 'Rota de conversas não encontrada.');
    }

    // Especiais que colidiriam com /:id dos recursos genéricos.
    if (partes[0] === 'leads' && partes[1] === 'export' && partes.length === 2 && metodo === 'GET') {
      return await exportarLeads(db);
    }
    if (partes[0] === 'leads' && partes[1] === 'import' && partes.length === 2 && metodo === 'POST') {
      const corpo = await lerJson(request, 3 * 1024 * 1024);
      return await importarLeads(db, corpo, ctx);
    }
    if (partes[0] === 'tarefas' && partes[1] === 'atrasadas' && partes.length === 2 && metodo === 'GET') {
      const { pagina, limite, offset } = paginacao(url);
      const { dados, total } = await db.select('tarefas', {
        filtros: [
          { coluna: 'status', operador: 'eq', valor: 'pendente' },
          { coluna: 'prazo', operador: 'lt', valor: new Date().toISOString() },
        ],
        ordem: { coluna: 'prazo', ascendente: true },
        limite,
        offset,
        contar: true,
      });
      return json({ dados, total: total ?? dados.length, pagina, limite });
    }
    if (partes[0] === 'automacoes' && partes[1] === 'execucoes' && partes.length === 2 && metodo === 'GET') {
      const { pagina, limite, offset } = paginacao(url);
      const filtros = [];
      const gatilho = url.searchParams.get('gatilho');
      if (gatilho) filtros.push({ coluna: 'gatilho', operador: 'eq', valor: gatilho });
      const status = url.searchParams.get('status');
      if (status) filtros.push({ coluna: 'status', operador: 'eq', valor: status });
      const { dados, total } = await db.select('automacoes_execucoes', {
        filtros,
        ordem: { coluna: 'criado_em', ascendente: false },
        limite,
        offset,
        contar: true,
      });
      return json({ dados, total: total ?? dados.length, pagina, limite });
    }
    if (partes[0] === 'automacoes' && partes[1] === 'executar' && partes.length === 2 && metodo === 'POST') {
      const corpo = await lerJson(request, 16 * 1024);
      return await executarAutomacoesManual(db, corpo, ctx);
    }
    if (partes[0] === 'negocios' && partes.length === 3 && partes[2] === 'mover' && metodo === 'POST') {
      const corpo = await lerJson(request, 16 * 1024);
      return await moverNegocio(db, partes[1], corpo, ctx);
    }

    // Tags do lead: listar, associar (por tag_id ou nome novo) e remover.
    if (partes[0] === 'leads' && partes.length === 3 && partes[2] === 'tags') {
      const leadId = partes[1];
      if (!ehUuid(leadId)) return erro(400, 'id_invalido', 'Identificador inválido.');
      const listarTagsLead = async () => {
        const { dados } = await db.select('lead_tags', {
          colunas: 'tag_id,tags(id,nome,cor)',
          filtros: [{ coluna: 'lead_id', operador: 'eq', valor: leadId }],
          limite: 100,
        });
        return dados.map((d) => d.tags).filter(Boolean);
      };
      if (metodo === 'GET') return json({ dados: await listarTagsLead() });
      if (metodo === 'POST') {
        const corpo = await lerJson(request, 16 * 1024);
        let tagId = corpo?.tag_id;
        if (!tagId && typeof corpo?.nome === 'string' && corpo.nome.trim()) {
          const nome = corpo.nome.trim().slice(0, 60);
          const existente = await db.um('tags', { filtros: [{ coluna: 'nome', operador: 'eq', valor: nome }] });
          tagId = existente?.id || (await db.inserir('tags', { nome, cor: corpo.cor || '#22d3ee' }))?.id;
        }
        if (!ehUuid(tagId)) return erro(400, 'tag_invalida', 'Informe tag_id válido ou nome da tag.');
        await db.upsert('lead_tags', [{ lead_id: leadId, tag_id: tagId }], { onConflict: 'lead_id,tag_id' });
        return json({ dados: await listarTagsLead() }, 201);
      }
      if (metodo === 'DELETE') {
        const tagId = url.searchParams.get('tag_id');
        if (!ehUuid(tagId)) return erro(400, 'tag_invalida', 'Informe ?tag_id= válido.');
        await db.delete('lead_tags', [
          { coluna: 'lead_id', operador: 'eq', valor: leadId },
          { coluna: 'tag_id', operador: 'eq', valor: tagId },
        ]);
        return json({ dados: await listarTagsLead() });
      }
      return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
    }

    // CRUD genérico: /api/<recurso> e /api/<recurso>/:id
    const nomeRecurso = partes[0];
    const recurso = RECURSOS[nomeRecurso];
    if (recurso && partes.length <= 2) {
      if (partes.length === 1) {
        if (metodo === 'GET') return await listarRecurso(db, recurso, url);
        if (metodo === 'POST') {
          const corpo = await lerJson(request);
          return await criarRecurso(db, nomeRecurso, recurso, corpo, ctx);
        }
        return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
      }
      const id = partes[1];
      if (metodo === 'GET') return json(await buscarPorId(db, recurso, id));
      if (metodo === 'PATCH') {
        const corpo = await lerJson(request);
        return await atualizarRecurso(db, nomeRecurso, recurso, id, corpo, ctx);
      }
      if (metodo === 'DELETE') return await excluirRecurso(db, recurso, id, ctx);
      return erro(405, 'metodo_nao_permitido', 'Método não permitido nesta rota.');
    }

    return erro(404, 'rota_nao_encontrada', 'Rota não encontrada.');
  } catch (e) {
    if (e instanceof ErroHttp) return erro(e.status, e.codigo, e.message);
    if (e instanceof ErroSupabase) {
      if (e.ehDuplicidade) {
        return erro(409, 'duplicado', 'Já existe um registro com esse valor único (telefone, e-mail, nome ou atalho).');
      }
      if (e.ehViolacaoFk) {
        return erro(400, 'referencia_invalida', 'Um dos registros ligados (lead, empresa, etapa...) não existe.');
      }
      if (e.ehCheck) return erro(400, 'valor_invalido', 'Algum valor enviado não é aceito para esse campo.');
      if (e.codigo === 'configuracao_pendente') return respostaConfigPendente(envsFaltando(env));
      // Banco fora do ar / erro inesperado: genérico, sem detalhe interno.
      return erro(502, 'erro_banco', 'O banco de dados não respondeu como esperado. Tente de novo em instantes.');
    }
    // Erros das libs de WhatsApp/automações podem trazer status+codigo próprios.
    if (e && typeof e === 'object' && Number.isInteger(e.status) && typeof e.codigo === 'string') {
      return erro(e.status, e.codigo, e.message ?? 'Erro ao processar a solicitação.');
    }
    return erro(500, 'erro_interno', 'Erro interno inesperado. Tente de novo em instantes.');
  }
}
