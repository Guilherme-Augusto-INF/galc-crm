// Cliente PostgREST mínimo para o Supabase, feito para Cloudflare Pages Functions.
//
// - Usa fetch injetável (testável sem rede): criarCliente(env, fetchImpl).
// - Autentica com SUPABASE_SERVICE_ROLE_KEY: chave legada (JWT) vai em
//   apikey + Authorization Bearer; chave nova sb_secret_ vai SÓ em apikey
//   (não é JWT; em Bearer o Supabase rejeita com "Invalid JWT").
//   Essa chave NUNCA pode ir para o frontend; só vive nas envs da Function.
// - Erros viram ErroSupabase tipado (status HTTP, código do PostgREST, mensagem),
//   sem vazar a chave nem stack para o cliente final (quem trata decide o que expor).
//
// Formato dos filtros (dois jeitos aceitos, para as libs do projeto falarem
// a mesma língua):
//   1) array de { coluna, operador, valor } — operador: 'eq' | 'neq' | 'gt' |
//      'gte' | 'lt' | 'lte' | 'like' | 'ilike' | 'is' | 'in' | 'not.is' etc.,
//      ou { or: 'col.ilike.*x*,outra.ilike.*x*' } para busca textual;
//   2) objeto simples de igualdade { coluna: valor } (valor null vira IS NULL).
// Métodos em inglês (insert/update/delete) e apelidos em português
// (inserir/atualizar/excluir) usados por whatsapp.js e automacoes.js:
//   inserir(tabela, objeto)            -> linha inserida (objeto)
//   atualizar(tabela, filtros, objeto) -> linhas atualizadas (array)
//   select(tabela, { colunas|select, filtros, ordem, limite, offset, contar })
//     -> { dados, total }; ordem aceita { coluna, ascendente } ou 'coluna.desc'.

export class ErroSupabase extends Error {
  constructor(mensagem, { status = 0, codigo = null, detalhes = null } = {}) {
    super(mensagem);
    this.name = 'ErroSupabase';
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }

  // Violação de unique/FK/check do Postgres (códigos SQLSTATE via PostgREST).
  get ehDuplicidade() {
    return this.codigo === '23505';
  }
  get ehViolacaoFk() {
    return this.codigo === '23503';
  }
  get ehCheck() {
    return this.codigo === '23514';
  }
}

// Normaliza filtros objeto { coluna: valor } para o formato array interno.
export function normalizarFiltros(filtros) {
  if (!filtros) return [];
  if (Array.isArray(filtros)) return filtros;
  return Object.entries(filtros).map(([coluna, valor]) =>
    valor === null
      ? { coluna, operador: 'is', valor: null }
      : { coluna, operador: 'eq', valor },
  );
}

function montarQuery({ select = '*', colunas = null, filtros = [], ordem = null, limite = null, offset = null } = {}) {
  const params = new URLSearchParams();
  params.set('select', colunas ?? select);
  for (const f of normalizarFiltros(filtros)) {
    if (!f) continue;
    if (f.or) {
      params.append('or', `(${f.or})`);
      continue;
    }
    const { coluna, operador = 'eq', valor } = f;
    if (operador === 'is') {
      params.append(coluna, `is.${valor === null ? 'null' : String(valor)}`);
    } else if (operador === 'in') {
      const lista = (Array.isArray(valor) ? valor : [valor])
        .map((v) => `"${String(v).replaceAll('"', '')}"`)
        .join(',');
      params.append(coluna, `in.(${lista})`);
    } else {
      params.append(coluna, `${operador}.${valor}`);
    }
  }
  if (typeof ordem === 'string' && ordem) {
    params.set('order', ordem);
  } else if (ordem?.coluna) {
    const ascendente = ordem.ascendente ?? ordem.direcao === 'asc';
    params.set('order', `${ordem.coluna}.${ascendente ? 'asc' : 'desc'}.nullslast`);
  }
  if (limite !== null && limite !== undefined) params.set('limit', String(limite));
  if (offset !== null && offset !== undefined && offset > 0) params.set('offset', String(offset));
  return params.toString();
}

export function criarCliente(env, fetchImpl = fetch) {
  const base = String(env?.SUPABASE_URL ?? '').replace(/\/+$/, '');
  const chave = env?.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!base || !chave) {
    throw new ErroSupabase('Configuração do Supabase ausente (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).', {
      codigo: 'configuracao_pendente',
    });
  }

  async function requisitar(metodo, caminho, { corpo = undefined, prefer = null } = {}) {
    const headers = {
      apikey: chave,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    // Chave nova (sb_secret_/sb_publishable_) não é JWT: só no apikey.
    // Chave legada service_role (JWT) precisa também do Authorization Bearer,
    // é dele que o PostgREST tira o papel que ignora o RLS.
    if (!String(chave).startsWith('sb_')) {
      headers.Authorization = `Bearer ${chave}`;
    }
    if (prefer) headers.Prefer = prefer;

    let resposta;
    try {
      resposta = await fetchImpl(`${base}/rest/v1/${caminho}`, {
        method: metodo,
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
      });
    } catch (e) {
      throw new ErroSupabase(`Falha de rede ao falar com o banco: ${e?.message ?? 'erro desconhecido'}`, {
        codigo: 'rede',
      });
    }

    const texto = await resposta.text().catch(() => '');
    let dados = null;
    if (texto) {
      try {
        dados = JSON.parse(texto);
      } catch {
        dados = null;
      }
    }

    if (!resposta.ok) {
      throw new ErroSupabase(dados?.message ?? `Banco respondeu ${resposta.status}.`, {
        status: resposta.status,
        codigo: dados?.code ?? null,
        detalhes: dados?.details ?? dados?.hint ?? null,
      });
    }

    // Total exato vem no Content-Range quando pedimos Prefer: count=exact.
    let total = null;
    const faixa = resposta.headers?.get?.('content-range');
    if (faixa && faixa.includes('/')) {
      const bruto = faixa.split('/')[1];
      total = bruto === '*' ? null : Number.parseInt(bruto, 10);
      if (Number.isNaN(total)) total = null;
    }
    return { dados, total, status: resposta.status };
  }

  return {
    // SELECT com contagem opcional. Retorna { dados: [...], total }.
    async select(tabela, opcoes = {}) {
      const { contar = false, ...resto } = opcoes;
      const caminho = `${tabela}?${montarQuery(resto)}`;
      const { dados, total } = await requisitar('GET', caminho, {
        prefer: contar ? 'count=exact' : null,
      });
      return { dados: Array.isArray(dados) ? dados : [], total };
    },

    // Primeira linha ou null (sem erro quando não existe).
    async um(tabela, opcoes = {}) {
      const { dados } = await this.select(tabela, { ...opcoes, limite: 1 });
      return dados[0] ?? null;
    },

    // Só a contagem exata (Prefer count=exact + limit=0).
    async contar(tabela, filtros = []) {
      const caminho = `${tabela}?${montarQuery({ select: 'id', filtros, limite: 0 })}`;
      const { total } = await requisitar('GET', caminho, { prefer: 'count=exact' });
      return total ?? 0;
    },

    // INSERT de um objeto ou array. Retorna as linhas criadas.
    async insert(tabela, linhas) {
      const { dados } = await requisitar('POST', tabela, {
        corpo: linhas,
        prefer: 'return=representation',
      });
      return Array.isArray(dados) ? dados : [];
    },

    // UPDATE com filtros obrigatórios (nunca atualiza a tabela inteira sem querer).
    async update(tabela, filtros, mudancas) {
      if (normalizarFiltros(filtros).length === 0) {
        throw new ErroSupabase('Update sem filtro recusado.', { codigo: 'sem_filtro' });
      }
      const caminho = `${tabela}?${montarQuery({ filtros })}`;
      const { dados } = await requisitar('PATCH', caminho, {
        corpo: mudancas,
        prefer: 'return=representation',
      });
      return Array.isArray(dados) ? dados : [];
    },

    // DELETE com filtros obrigatórios. Retorna as linhas apagadas.
    async delete(tabela, filtros) {
      if (normalizarFiltros(filtros).length === 0) {
        throw new ErroSupabase('Delete sem filtro recusado.', { codigo: 'sem_filtro' });
      }
      const caminho = `${tabela}?${montarQuery({ filtros })}`;
      const { dados } = await requisitar('DELETE', caminho, {
        prefer: 'return=representation',
      });
      return Array.isArray(dados) ? dados : [];
    },

    // UPSERT (insert ou update em conflito). onConflict/conflito = coluna(s)
    // da PK/unique que define o conflito.
    async upsert(tabela, linhas, { onConflict = null, conflito = null } = {}) {
      const alvo = onConflict ?? conflito;
      const caminho = alvo ? `${tabela}?on_conflict=${encodeURIComponent(alvo)}` : tabela;
      const { dados } = await requisitar('POST', caminho, {
        corpo: linhas,
        prefer: 'return=representation,resolution=merge-duplicates',
      });
      return Array.isArray(dados) ? dados : [];
    },

    // --- Apelidos em português (interface assumida por whatsapp.js e
    // automacoes.js): inserir devolve a LINHA (objeto), não o array.
    async inserir(tabela, objeto) {
      const linhas = await this.insert(tabela, objeto);
      return linhas[0] ?? null;
    },
    async atualizar(tabela, filtros, mudancas) {
      return this.update(tabela, filtros, mudancas);
    },
    async excluir(tabela, filtros) {
      return this.delete(tabela, filtros);
    },
  };
}
