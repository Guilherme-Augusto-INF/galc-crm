// functions/_lib/supabase.js
class ErroSupabase extends Error {
  constructor(mensagem, { status = 0, codigo = null, detalhes = null } = {}) {
    super(mensagem);
    this.name = "ErroSupabase";
    this.status = status;
    this.codigo = codigo;
    this.detalhes = detalhes;
  }
  get ehDuplicidade() {
    return this.codigo === "23505";
  }
  get ehViolacaoFk() {
    return this.codigo === "23503";
  }
  get ehCheck() {
    return this.codigo === "23514";
  }
}
function normalizarFiltros(filtros) {
  if (!filtros)
    return [];
  if (Array.isArray(filtros))
    return filtros;
  return Object.entries(filtros).map(([coluna, valor]) => valor === null ? { coluna, operador: "is", valor: null } : { coluna, operador: "eq", valor });
}
function montarQuery({ select = "*", colunas = null, filtros = [], ordem = null, limite = null, offset = null } = {}) {
  const params = new URLSearchParams;
  params.set("select", colunas ?? select);
  for (const f of normalizarFiltros(filtros)) {
    if (!f)
      continue;
    if (f.or) {
      params.append("or", `(${f.or})`);
      continue;
    }
    const { coluna, operador = "eq", valor } = f;
    if (operador === "is") {
      params.append(coluna, `is.${valor === null ? "null" : String(valor)}`);
    } else if (operador === "in") {
      const lista = (Array.isArray(valor) ? valor : [valor]).map((v) => `"${String(v).replaceAll('"', "")}"`).join(",");
      params.append(coluna, `in.(${lista})`);
    } else {
      params.append(coluna, `${operador}.${valor}`);
    }
  }
  if (typeof ordem === "string" && ordem) {
    params.set("order", ordem);
  } else if (ordem?.coluna) {
    const ascendente = ordem.ascendente ?? ordem.direcao === "asc";
    params.set("order", `${ordem.coluna}.${ascendente ? "asc" : "desc"}.nullslast`);
  }
  if (limite !== null && limite !== undefined)
    params.set("limit", String(limite));
  if (offset !== null && offset !== undefined && offset > 0)
    params.set("offset", String(offset));
  return params.toString();
}
function criarCliente(env, fetchImpl = fetch) {
  const base = String(env?.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const chave = env?.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!base || !chave) {
    throw new ErroSupabase("Configuração do Supabase ausente (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY).", {
      codigo: "configuracao_pendente"
    });
  }
  async function requisitar(metodo, caminho, { corpo = undefined, prefer = null } = {}) {
    const headers = {
      apikey: chave,
      "Content-Type": "application/json",
      Accept: "application/json"
    };
    if (!String(chave).startsWith("sb_")) {
      headers.Authorization = `Bearer ${chave}`;
    }
    if (prefer)
      headers.Prefer = prefer;
    let resposta;
    try {
      resposta = await fetchImpl(`${base}/rest/v1/${caminho}`, {
        method: metodo,
        headers,
        body: corpo === undefined ? undefined : JSON.stringify(corpo)
      });
    } catch (e) {
      throw new ErroSupabase(`Falha de rede ao falar com o banco: ${e?.message ?? "erro desconhecido"}`, {
        codigo: "rede"
      });
    }
    const texto = await resposta.text().catch(() => "");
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
        detalhes: dados?.details ?? dados?.hint ?? null
      });
    }
    let total = null;
    const faixa = resposta.headers?.get?.("content-range");
    if (faixa && faixa.includes("/")) {
      const bruto = faixa.split("/")[1];
      total = bruto === "*" ? null : Number.parseInt(bruto, 10);
      if (Number.isNaN(total))
        total = null;
    }
    return { dados, total, status: resposta.status };
  }
  return {
    async select(tabela, opcoes = {}) {
      const { contar = false, ...resto } = opcoes;
      const caminho = `${tabela}?${montarQuery(resto)}`;
      const { dados, total } = await requisitar("GET", caminho, {
        prefer: contar ? "count=exact" : null
      });
      return { dados: Array.isArray(dados) ? dados : [], total };
    },
    async um(tabela, opcoes = {}) {
      const { dados } = await this.select(tabela, { ...opcoes, limite: 1 });
      return dados[0] ?? null;
    },
    async contar(tabela, filtros = []) {
      const caminho = `${tabela}?${montarQuery({ select: "id", filtros, limite: 0 })}`;
      const { total } = await requisitar("GET", caminho, { prefer: "count=exact" });
      return total ?? 0;
    },
    async insert(tabela, linhas) {
      const { dados } = await requisitar("POST", tabela, {
        corpo: linhas,
        prefer: "return=representation"
      });
      return Array.isArray(dados) ? dados : [];
    },
    async update(tabela, filtros, mudancas) {
      if (normalizarFiltros(filtros).length === 0) {
        throw new ErroSupabase("Update sem filtro recusado.", { codigo: "sem_filtro" });
      }
      const caminho = `${tabela}?${montarQuery({ filtros })}`;
      const { dados } = await requisitar("PATCH", caminho, {
        corpo: mudancas,
        prefer: "return=representation"
      });
      return Array.isArray(dados) ? dados : [];
    },
    async delete(tabela, filtros) {
      if (normalizarFiltros(filtros).length === 0) {
        throw new ErroSupabase("Delete sem filtro recusado.", { codigo: "sem_filtro" });
      }
      const caminho = `${tabela}?${montarQuery({ filtros })}`;
      const { dados } = await requisitar("DELETE", caminho, {
        prefer: "return=representation"
      });
      return Array.isArray(dados) ? dados : [];
    },
    async upsert(tabela, linhas, { onConflict = null, conflito = null } = {}) {
      const alvo = onConflict ?? conflito;
      const caminho = alvo ? `${tabela}?on_conflict=${encodeURIComponent(alvo)}` : tabela;
      const { dados } = await requisitar("POST", caminho, {
        corpo: linhas,
        prefer: "return=representation,resolution=merge-duplicates"
      });
      return Array.isArray(dados) ? dados : [];
    },
    async inserir(tabela, objeto) {
      const linhas = await this.insert(tabela, objeto);
      return linhas[0] ?? null;
    },
    async atualizar(tabela, filtros, mudancas) {
      return this.update(tabela, filtros, mudancas);
    },
    async excluir(tabela, filtros) {
      return this.delete(tabela, filtros);
    }
  };
}

// functions/_lib/http.js
var HEADERS_SEGURANCA = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store"
};
function json(dados, status = 200, headersExtras = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...HEADERS_SEGURANCA,
      ...headersExtras
    }
  });
}
function erro(status, codigo, mensagem, headersExtras = {}) {
  return json({ erro: codigo, mensagem }, status, headersExtras);
}

class ErroHttp extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem);
    this.name = "ErroHttp";
    this.status = status;
    this.codigo = codigo;
  }
}
async function lerJson(request, limiteBytes = 256 * 1024) {
  const texto = await request.text();
  if (new TextEncoder().encode(texto).length > limiteBytes) {
    throw new ErroHttp(413, "corpo_muito_grande", "O corpo da requisição passou do limite permitido.");
  }
  if (!texto.trim())
    return {};
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    throw new ErroHttp(400, "json_invalido", "O corpo da requisição não é um JSON válido.");
  }
  if (dados === null || typeof dados !== "object" || Array.isArray(dados)) {
    throw new ErroHttp(400, "json_invalido", "O corpo da requisição precisa ser um objeto JSON.");
  }
  return dados;
}
function paginacao(url, limitePadrao = 25) {
  const paginaBruta = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  const limiteBruto = Number.parseInt(url.searchParams.get("limit") ?? String(limitePadrao), 10);
  const pagina = Number.isInteger(paginaBruta) && paginaBruta > 0 ? paginaBruta : 1;
  const limite = Number.isInteger(limiteBruto) ? Math.min(100, Math.max(1, limiteBruto)) : limitePadrao;
  return { pagina, limite, offset: (pagina - 1) * limite };
}
function ipDoPedido(request) {
  return request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "desconhecido";
}

// functions/_lib/auth.js
var NOME_COOKIE_ACCESS = "galc_access";
var NOME_COOKIE_REFRESH = "galc_refresh";
var NOME_COOKIE_ANTIGO = "galc_sessao";
var DURACAO_REFRESH_SEGUNDOS = 30 * 24 * 60 * 60;
var TETO_ACCESS_SEGUNDOS = 3600;
function baseAuth(env) {
  return String(env?.SUPABASE_URL ?? "").replace(/\/+$/, "");
}
function headersAuth(env, extras = {}) {
  return {
    apikey: env?.SUPABASE_PUBLISHABLE_KEY ?? "",
    "Content-Type": "application/json",
    ...extras
  };
}
function erroAuthIndisponivel() {
  return new ErroHttp(502, "auth_indisponivel", "O serviço de autenticação não respondeu. Tente de novo em instantes.");
}
function emailDoDono(env) {
  return String(env?.OWNER_EMAIL ?? "").trim().toLowerCase();
}
function ehDono(env, email) {
  const dono = emailDoDono(env);
  return dono !== "" && String(email ?? "").trim().toLowerCase() === dono;
}
function lerCookies(request) {
  const cabecalho = request.headers.get("cookie") ?? "";
  const cookies = {};
  for (const parte of cabecalho.split(";")) {
    const [chave, ...resto] = parte.trim().split("=");
    if (chave)
      cookies[chave] = resto.join("=") || null;
  }
  return {
    access: cookies[NOME_COOKIE_ACCESS] ?? null,
    refresh: cookies[NOME_COOKIE_REFRESH] ?? null
  };
}
function cookie(nome, valor, maxAge) {
  return `${nome}=${valor}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function montarCookiesSessao(sessao) {
  const expiresIn = Number(sessao?.expires_in);
  const maxAgeAccess = Number.isFinite(expiresIn) && expiresIn > 0 ? Math.min(Math.floor(expiresIn), TETO_ACCESS_SEGUNDOS) : TETO_ACCESS_SEGUNDOS;
  return [
    cookie(NOME_COOKIE_ACCESS, sessao.access_token, maxAgeAccess),
    cookie(NOME_COOKIE_REFRESH, sessao.refresh_token, DURACAO_REFRESH_SEGUNDOS)
  ];
}
function limparCookiesSessao() {
  return [
    cookie(NOME_COOKIE_ACCESS, "", 0),
    cookie(NOME_COOKIE_REFRESH, "", 0),
    cookie(NOME_COOKIE_ANTIGO, "", 0)
  ];
}
async function pedirToken(env, grantType, corpo, fetchFn) {
  let resposta;
  try {
    resposta = await fetchFn(`${baseAuth(env)}/auth/v1/token?grant_type=${grantType}`, {
      method: "POST",
      headers: headersAuth(env),
      body: JSON.stringify(corpo)
    });
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500)
    throw erroAuthIndisponivel();
  if (!resposta.ok)
    return null;
  const sessao = await resposta.json().catch(() => null);
  if (!sessao?.access_token || !sessao?.refresh_token)
    throw erroAuthIndisponivel();
  return sessao;
}
async function entrarComSenha(env, email, senha, fetchFn = fetch) {
  return pedirToken(env, "password", { email, password: senha }, fetchFn);
}
async function renovarSessao(env, refreshToken, fetchFn = fetch) {
  return pedirToken(env, "refresh_token", { refresh_token: refreshToken }, fetchFn);
}
async function usuarioDoToken(env, accessToken, fetchFn = fetch) {
  let resposta;
  try {
    resposta = await fetchFn(`${baseAuth(env)}/auth/v1/user`, {
      method: "GET",
      headers: headersAuth(env, { Authorization: `Bearer ${accessToken}` })
    });
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500)
    throw erroAuthIndisponivel();
  if (!resposta.ok)
    return null;
  return resposta.json().catch(() => null);
}
async function sair(env, accessToken, fetchFn = fetch) {
  if (!accessToken)
    return;
  try {
    await fetchFn(`${baseAuth(env)}/auth/v1/logout`, {
      method: "POST",
      headers: headersAuth(env, { Authorization: `Bearer ${accessToken}` })
    });
  } catch {}
}
async function pedirRecuperacao(env, email, redirectTo, fetchFn = fetch) {
  let resposta;
  try {
    resposta = await fetchFn(`${baseAuth(env)}/auth/v1/recover?redirect_to=${encodeURIComponent(redirectTo)}`, {
      method: "POST",
      headers: headersAuth(env),
      body: JSON.stringify({ email })
    });
  } catch {
    throw erroAuthIndisponivel();
  }
  if (resposta.status >= 500)
    throw erroAuthIndisponivel();
  return true;
}
async function autenticar(request, env, fetchFn = fetch) {
  const { access, refresh } = lerCookies(request);
  if (access) {
    const usuario = await usuarioDoToken(env, access, fetchFn);
    if (usuario && ehDono(env, usuario.email)) {
      return { email: emailDoDono(env), cookies: [] };
    }
  }
  if (refresh) {
    const sessao = await renovarSessao(env, refresh, fetchFn);
    if (sessao) {
      if (ehDono(env, sessao.user?.email)) {
        return { email: emailDoDono(env), cookies: montarCookiesSessao(sessao) };
      }
      await sair(env, sessao.access_token, fetchFn);
    }
  }
  return null;
}

// functions/_lib/validacao.js
var RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
var RE_TELEFONE = /^\+?[\d\s()\-]{8,20}$/;
function ehUuid(valor) {
  return typeof valor === "string" && RE_UUID.test(valor);
}
function ehEmail(valor) {
  return typeof valor === "string" && valor.length <= 254 && RE_EMAIL.test(valor.trim());
}
function ehTelefone(valor) {
  if (typeof valor !== "string" || !RE_TELEFONE.test(valor.trim()))
    return false;
  const digitos = valor.replace(/\D/g, "");
  return digitos.length >= 8 && digitos.length <= 15;
}
function normalizarTelefone(valor) {
  const texto = String(valor ?? "").trim();
  const digitos = texto.replace(/\D/g, "");
  return texto.startsWith("+") ? `+${digitos}` : digitos;
}
function exigirUuid(valor, rotulo = "id") {
  if (!ehUuid(valor)) {
    throw new ErroHttp(400, "id_invalido", `O ${rotulo} informado não é um identificador válido.`);
  }
  return valor;
}
function validarCampos(dados, especificacao, { parcial = false } = {}) {
  if (dados === null || typeof dados !== "object" || Array.isArray(dados)) {
    throw new ErroHttp(400, "dados_invalidos", "Os dados enviados precisam ser um objeto.");
  }
  const saida = {};
  for (const [campo, regra] of Object.entries(especificacao)) {
    const presente = Object.prototype.hasOwnProperty.call(dados, campo);
    let valor = dados[campo];
    if (!presente || valor === undefined) {
      if (!parcial && regra.obrigatorio) {
        throw new ErroHttp(400, "campo_obrigatorio", `O campo "${campo}" é obrigatório.`);
      }
      if (!parcial && regra.padrao !== undefined)
        saida[campo] = regra.padrao;
      continue;
    }
    if (valor === null || typeof valor === "string" && valor.trim() === "" && regra.tipo !== "texto") {
      if (!parcial && regra.obrigatorio) {
        throw new ErroHttp(400, "campo_obrigatorio", `O campo "${campo}" é obrigatório.`);
      }
      saida[campo] = null;
      continue;
    }
    switch (regra.tipo) {
      case "texto": {
        if (typeof valor !== "string") {
          throw new ErroHttp(400, "tipo_invalido", `O campo "${campo}" precisa ser texto.`);
        }
        valor = valor.trim();
        const max = regra.max ?? 2000;
        if (valor.length > max) {
          throw new ErroHttp(400, "texto_longo", `O campo "${campo}" passou de ${max} caracteres.`);
        }
        if (!parcial && regra.obrigatorio && valor === "") {
          throw new ErroHttp(400, "campo_obrigatorio", `O campo "${campo}" é obrigatório.`);
        }
        if (valor === "" && !regra.obrigatorio)
          valor = null;
        break;
      }
      case "email": {
        if (!ehEmail(valor)) {
          throw new ErroHttp(400, "email_invalido", `O campo "${campo}" não é um e-mail válido.`);
        }
        valor = valor.trim().toLowerCase();
        break;
      }
      case "telefone": {
        if (!ehTelefone(valor)) {
          throw new ErroHttp(400, "telefone_invalido", `O campo "${campo}" não é um telefone válido.`);
        }
        valor = normalizarTelefone(valor);
        break;
      }
      case "uuid": {
        if (!ehUuid(valor)) {
          throw new ErroHttp(400, "id_invalido", `O campo "${campo}" não é um identificador válido.`);
        }
        break;
      }
      case "numero": {
        valor = typeof valor === "string" ? Number(valor.replace(",", ".")) : valor;
        if (typeof valor !== "number" || !Number.isFinite(valor)) {
          throw new ErroHttp(400, "tipo_invalido", `O campo "${campo}" precisa ser um número.`);
        }
        if (regra.min !== undefined && valor < regra.min) {
          throw new ErroHttp(400, "valor_fora_da_faixa", `O campo "${campo}" precisa ser no mínimo ${regra.min}.`);
        }
        break;
      }
      case "inteiro": {
        valor = typeof valor === "string" ? Number(valor) : valor;
        if (!Number.isInteger(valor)) {
          throw new ErroHttp(400, "tipo_invalido", `O campo "${campo}" precisa ser um número inteiro.`);
        }
        if (regra.min !== undefined && valor < regra.min) {
          throw new ErroHttp(400, "valor_fora_da_faixa", `O campo "${campo}" precisa ser no mínimo ${regra.min}.`);
        }
        break;
      }
      case "booleano": {
        if (typeof valor === "string") {
          if (["true", "1", "sim"].includes(valor.toLowerCase()))
            valor = true;
          else if (["false", "0", "nao", "não"].includes(valor.toLowerCase()))
            valor = false;
        }
        if (typeof valor !== "boolean") {
          throw new ErroHttp(400, "tipo_invalido", `O campo "${campo}" precisa ser verdadeiro ou falso.`);
        }
        break;
      }
      case "data": {
        if (typeof valor !== "string" || Number.isNaN(Date.parse(valor))) {
          throw new ErroHttp(400, "data_invalida", `O campo "${campo}" não é uma data válida.`);
        }
        valor = /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : new Date(valor).toISOString();
        break;
      }
      case "json": {
        if (typeof valor !== "object") {
          throw new ErroHttp(400, "tipo_invalido", `O campo "${campo}" precisa ser um objeto ou lista.`);
        }
        if (JSON.stringify(valor).length > 32768) {
          throw new ErroHttp(400, "texto_longo", `O campo "${campo}" está grande demais.`);
        }
        break;
      }
      default:
        break;
    }
    if (regra.enum && valor !== null && !regra.enum.includes(valor)) {
      throw new ErroHttp(400, "valor_invalido", `O campo "${campo}" precisa ser um destes: ${regra.enum.join(", ")}.`);
    }
    saida[campo] = valor;
  }
  return saida;
}
function limparTermoBusca(termo) {
  return String(termo ?? "").replace(/[,()*%\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
}

// functions/_lib/csv.js
function escaparCelula(valor) {
  if (valor === null || valor === undefined)
    return "";
  const texto = String(valor);
  if (/[",\r\n;]/.test(texto))
    return `"${texto.replaceAll('"', '""')}"`;
  return texto;
}
function gerarCsv(colunas, linhas) {
  const cabecalho = colunas.map((c) => escaparCelula(c.rotulo ?? c.chave)).join(",");
  const corpo = linhas.map((linha) => colunas.map((c) => escaparCelula(linha[c.chave])).join(","));
  return "\uFEFF" + [cabecalho, ...corpo].join(`\r
`) + `\r
`;
}
function dividirRegistros(texto, separador) {
  const registros = [];
  let registro = [];
  let celula = "";
  let dentroDeAspas = false;
  for (let i = 0;i < texto.length; i++) {
    const c = texto[i];
    if (dentroDeAspas) {
      if (c === '"') {
        if (texto[i + 1] === '"') {
          celula += '"';
          i++;
        } else {
          dentroDeAspas = false;
        }
      } else {
        celula += c;
      }
    } else if (c === '"') {
      dentroDeAspas = true;
    } else if (c === separador) {
      registro.push(celula);
      celula = "";
    } else if (c === `
` || c === "\r") {
      if (c === "\r" && texto[i + 1] === `
`)
        i++;
      registro.push(celula);
      celula = "";
      registros.push(registro);
      registro = [];
    } else {
      celula += c;
    }
  }
  if (celula !== "" || registro.length > 0) {
    registro.push(celula);
    registros.push(registro);
  }
  return registros.filter((r) => r.some((c) => c.trim() !== ""));
}
function parseCsv(textoBruto) {
  const texto = String(textoBruto ?? "").replace(/^\uFEFF/, "");
  if (!texto.trim())
    return { cabecalhos: [], linhas: [] };
  const primeiraLinha = texto.split(/\r?\n/, 1)[0] ?? "";
  const separador = (primeiraLinha.match(/;/g)?.length ?? 0) > (primeiraLinha.match(/,/g)?.length ?? 0) ? ";" : ",";
  const registros = dividirRegistros(texto, separador);
  if (registros.length === 0)
    return { cabecalhos: [], linhas: [] };
  const cabecalhos = registros[0].map((c) => c.trim());
  const linhas = registros.slice(1).map((registro) => {
    const objeto = {};
    cabecalhos.forEach((cabecalho, i) => {
      objeto[cabecalho] = (registro[i] ?? "").trim();
    });
    return objeto;
  });
  return { cabecalhos, linhas };
}

// functions/_lib/automacoes.js
var CAMPOS_LEAD_PERMITIDOS = ["status", "nome_exibicao", "origem"];
function normalizarJson(valor, padrao) {
  if (valor === null || valor === undefined)
    return padrao;
  if (typeof valor === "string") {
    try {
      return JSON.parse(valor);
    } catch {
      return padrao;
    }
  }
  return valor;
}
function valorDoContexto(contexto, campo) {
  if (!contexto || typeof contexto !== "object")
    return;
  if (campo.includes(".")) {
    let atual = contexto;
    for (const parte of campo.split(".")) {
      if (atual === null || typeof atual !== "object")
        return;
      atual = atual[parte];
    }
    return atual;
  }
  if (contexto[campo] !== undefined)
    return contexto[campo];
  if (contexto.lead && contexto.lead[campo] !== undefined)
    return contexto.lead[campo];
  if (contexto.negocio && contexto.negocio[campo] !== undefined)
    return contexto.negocio[campo];
  return;
}
function idDoLead(contexto) {
  return contexto?.lead_id ?? contexto?.lead?.id ?? null;
}
function idDoNegocio(contexto) {
  return contexto?.negocio_id ?? contexto?.negocio?.id ?? null;
}
function substituirPlaceholders(texto, contexto = {}) {
  if (typeof texto !== "string")
    return texto ?? "";
  const valores = {
    nome: contexto.nome ?? contexto.lead?.nome_exibicao ?? contexto.lead?.nome ?? "",
    empresa: contexto.empresa ?? contexto.lead?.empresa ?? contexto.negocio?.empresa ?? "",
    titulo: contexto.titulo ?? contexto.negocio?.titulo ?? "",
    telefone: contexto.telefone ?? contexto.lead?.telefone ?? ""
  };
  return texto.replace(/\{(nome|empresa|titulo|telefone)\}/g, (_, chave) => String(valores[chave] ?? ""));
}
async function gravarExecucao(db, { regraId, gatilho, contexto, status, detalhe, erro }) {
  const base = {
    regra_id: regraId,
    gatilho,
    status,
    erro: erro ? String(erro).slice(0, 1000) : null
  };
  const contextoLimpo = sanitizarContexto(contexto);
  try {
    await db.inserir("automacoes_execucoes", {
      ...base,
      contexto: contextoLimpo,
      resultado: { detalhe }
    });
  } catch {
    try {
      await db.inserir("automacoes_execucoes", {
        ...base,
        contexto: JSON.stringify(contextoLimpo),
        resultado: JSON.stringify({ detalhe })
      });
    } catch (e) {
      console.error("[automacoes] falha ao gravar execução:", e?.message || e);
    }
  }
}
function sanitizarContexto(contexto) {
  try {
    const texto = JSON.stringify(contexto ?? {});
    if (texto.length > 8000)
      return { truncado: true, resumo: texto.slice(0, 8000) };
    return JSON.parse(texto);
  } catch {
    return {};
  }
}
function avaliarCondicoes(condicoes, contexto = {}) {
  const cond = normalizarJson(condicoes, {});
  if (!cond || typeof cond !== "object" || Array.isArray(cond))
    return true;
  const entradas = Object.entries(cond);
  if (entradas.length === 0)
    return true;
  for (const [campo, esperado] of entradas) {
    const atual = valorDoContexto(contexto, campo);
    if (Array.isArray(esperado)) {
      if (!esperado.some((item) => item === atual))
        return false;
    } else if (atual !== esperado) {
      return false;
    }
  }
  return true;
}
async function acaoCriarTarefa(db, acao, contexto) {
  const titulo = substituirPlaceholders(acao.titulo || "Tarefa da automação", contexto);
  const prazoHoras = Number(acao.prazo_horas);
  const prazo = Number.isFinite(prazoHoras) && prazoHoras > 0 ? new Date(Date.now() + prazoHoras * 60 * 60 * 1000).toISOString() : null;
  await db.inserir("tarefas", {
    titulo,
    descricao: acao.descricao ? substituirPlaceholders(acao.descricao, contexto) : null,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    prazo,
    prioridade: acao.prioridade || "media",
    status: "pendente"
  });
  return `tarefa criada: "${titulo}"`;
}
async function acaoRegistrarAtividade(db, acao, contexto) {
  const titulo = substituirPlaceholders(acao.titulo || "Automação executada", contexto);
  await db.inserir("atividades", {
    tipo: "automacao",
    titulo,
    descricao: acao.descricao ? substituirPlaceholders(acao.descricao, contexto) : null,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    autor: "automacao"
  });
  return `atividade registrada: "${titulo}"`;
}
async function acaoAdicionarTag(db, acao, contexto) {
  const nomeTag = String(acao.tag || acao.tag_nome || "").trim();
  if (!nomeTag)
    throw new Error("ação adicionar_tag sem nome da tag");
  const leadId = idDoLead(contexto);
  if (!leadId)
    throw new Error("ação adicionar_tag sem lead no contexto");
  const { dados } = await db.select("tags", { filtros: { nome: nomeTag }, limite: 1 });
  let tag = dados?.[0];
  if (!tag) {
    tag = await db.inserir("tags", { nome: nomeTag, cor: acao.cor || "#64748b" });
  }
  try {
    await db.inserir("lead_tags", { lead_id: leadId, tag_id: tag.id });
  } catch (e) {
    const msg = String(e?.message || e).toLowerCase();
    if (!msg.includes("duplicate") && !msg.includes("unique") && !msg.includes("23505")) {
      throw e;
    }
    return `tag "${nomeTag}" já estava no lead`;
  }
  return `tag "${nomeTag}" adicionada ao lead`;
}
async function acaoAtualizarLead(db, acao, contexto) {
  const leadId = idDoLead(contexto);
  if (!leadId)
    throw new Error("ação atualizar_lead sem lead no contexto");
  const camposBrutos = normalizarJson(acao.campos, {});
  const campos = {};
  for (const campo of CAMPOS_LEAD_PERMITIDOS) {
    if (camposBrutos[campo] !== undefined)
      campos[campo] = camposBrutos[campo];
  }
  if (Object.keys(campos).length === 0) {
    throw new Error(`ação atualizar_lead sem campos permitidos (permitidos: ${CAMPOS_LEAD_PERMITIDOS.join(", ")})`);
  }
  await db.atualizar("leads", { id: leadId }, campos);
  return `lead atualizado: ${Object.entries(campos).map(([k, v]) => `${k}=${v}`).join(", ")}`;
}
async function acaoPrepararWhatsapp(db, acao, contexto) {
  const texto = substituirPlaceholders(acao.texto || "", contexto);
  if (!texto.trim())
    throw new Error("ação preparar_whatsapp sem texto");
  await db.inserir("atividades", {
    tipo: "mensagem_preparada",
    titulo: "Mensagem preparada (aguardando envio manual)",
    descricao: texto,
    lead_id: idDoLead(contexto),
    negocio_id: idDoNegocio(contexto),
    autor: "automacao"
  });
  return "mensagem de WhatsApp preparada (aguardando envio manual)";
}
var EXECUTORES = {
  criar_tarefa: acaoCriarTarefa,
  registrar_atividade: acaoRegistrarAtividade,
  adicionar_tag: acaoAdicionarTag,
  atualizar_lead: acaoAtualizarLead,
  preparar_whatsapp: acaoPrepararWhatsapp
};
async function executarAutomacoes(db, gatilho, contexto = {}) {
  const resultados = [];
  let regras = [];
  try {
    const { dados } = await db.select("automacoes_regras", {
      filtros: { gatilho, ativa: true }
    });
    regras = dados || [];
  } catch (e) {
    try {
      const { dados } = await db.select("automacoes_regras", { filtros: { gatilho } });
      regras = (dados || []).filter((r) => r.ativa === true || r.ativa === "true");
    } catch (e2) {
      console.error("[automacoes] falha ao buscar regras:", e2?.message || e2);
      return resultados;
    }
  }
  for (const regra of regras) {
    const regraId = regra.id;
    if (!avaliarCondicoes(regra.condicoes, contexto)) {
      const detalhe = "condições não atendidas";
      resultados.push({ regra_id: regraId, status: "ignorado", detalhe });
      await gravarExecucao(db, {
        regraId,
        gatilho,
        contexto,
        status: "ignorado",
        detalhe,
        erro: null
      });
      continue;
    }
    const acoes = normalizarJson(regra.acoes, []);
    const detalhes = [];
    const erros = [];
    if (!Array.isArray(acoes) || acoes.length === 0) {
      erros.push("regra sem ações");
    } else {
      for (const acao of acoes) {
        const executor = EXECUTORES[acao?.tipo];
        if (!executor) {
          erros.push(`ação desconhecida: ${acao?.tipo ?? "(sem tipo)"}`);
          continue;
        }
        try {
          detalhes.push(await executor(db, acao, contexto));
        } catch (e) {
          erros.push(`${acao.tipo}: ${e?.message || e}`);
        }
      }
    }
    const status = erros.length > 0 ? "erro" : "sucesso";
    const detalhe = [...detalhes, ...erros.map((e) => `ERRO ${e}`)].join("; ") || "sem ações";
    resultados.push({ regra_id: regraId, status, detalhe });
    await gravarExecucao(db, {
      regraId,
      gatilho,
      contexto,
      status,
      detalhe,
      erro: erros.length > 0 ? erros.join("; ") : null
    });
  }
  return resultados;
}

// functions/_lib/whatsapp.js
var GRAPH_BASE = "https://graph.facebook.com/v21.0";
var JANELA_24H_MS = 24 * 60 * 60 * 1000;
var VARS_WHATSAPP = [
  "WHATSAPP_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_VERIFY_TOKEN",
  "WHATSAPP_APP_SECRET"
];
function statusWhatsApp(env = {}) {
  const faltando = VARS_WHATSAPP.filter((nome) => !String(env[nome] || "").trim());
  const conectado = Boolean(String(env.WHATSAPP_TOKEN || "").trim() && String(env.WHATSAPP_PHONE_NUMBER_ID || "").trim());
  let detalhe;
  if (conectado && faltando.length === 0) {
    detalhe = "WhatsApp conectado: envio e webhook configurados.";
  } else if (conectado) {
    detalhe = `WhatsApp pode enviar (token e número ok), mas falta configurar: ` + `${faltando.join(", ")} — sem isso o webhook não recebe/valida mensagens.`;
  } else {
    detalhe = `WhatsApp não conectado. Falta configurar na Cloudflare: ` + `${faltando.join(", ")}. Veja docs/whatsapp-meta.md.`;
  }
  return { conectado, detalhe, faltando };
}
function dentroDaJanela24h(ultimaMensagemClienteEm, agora = new Date) {
  if (!ultimaMensagemClienteEm)
    return false;
  const ultima = new Date(ultimaMensagemClienteEm).getTime();
  const referencia = (agora instanceof Date ? agora : new Date(agora)).getTime();
  if (!Number.isFinite(ultima) || !Number.isFinite(referencia))
    return false;
  if (ultima > referencia)
    return true;
  return referencia - ultima < JANELA_24H_MS;
}
async function verificarAssinatura(corpoTexto, assinaturaHeader, appSecret) {
  try {
    if (!appSecret || !assinaturaHeader || typeof corpoTexto !== "string")
      return false;
    const recebido = String(assinaturaHeader).trim().replace(/^sha256=/i, "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(recebido))
      return false;
    const encoder = new TextEncoder;
    const chave = await crypto.subtle.importKey("raw", encoder.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const assinatura = await crypto.subtle.sign("HMAC", chave, encoder.encode(corpoTexto));
    const esperado = [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, "0")).join("");
    let diferenca = esperado.length ^ recebido.length;
    for (let i = 0;i < esperado.length; i++) {
      diferenca |= esperado.charCodeAt(i) ^ (recebido.charCodeAt(i) || 0);
    }
    return diferenca === 0;
  } catch {
    return false;
  }
}
function erroHttp(status, codigo, mensagem) {
  return { status, codigo, mensagem };
}
function somenteDigitos(valor) {
  return String(valor || "").replace(/\D/g, "");
}
function truncar(texto, max = 200) {
  const t = String(texto || "");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
async function buscarUm(db, tabela, filtros) {
  const { dados } = await db.select(tabela, { filtros, limite: 1 });
  return dados?.[0] || null;
}
async function buscarOuCriarConversa(db, leadId) {
  const existente = await buscarUm(db, "conversas", { lead_id: leadId });
  if (existente)
    return existente;
  return db.inserir("conversas", { lead_id: leadId, status: "aberta", nao_lidas: 0 });
}
function interpretarMensagem(msg) {
  const tipoMeta = msg?.type || "unknown";
  switch (tipoMeta) {
    case "text":
      return { tipo: "texto", texto: msg.text?.body || "", mediaId: null };
    case "image":
      return { tipo: "imagem", texto: msg.image?.caption || "[imagem]", mediaId: msg.image?.id || null };
    case "audio":
      return { tipo: "audio", texto: "[áudio]", mediaId: msg.audio?.id || null };
    case "document":
      return {
        tipo: "documento",
        texto: msg.document?.caption || msg.document?.filename || "[documento]",
        mediaId: msg.document?.id || null
      };
    case "video":
      return { tipo: "video", texto: msg.video?.caption || "[vídeo]", mediaId: msg.video?.id || null };
    case "sticker":
      return { tipo: "imagem", texto: "[figurinha]", mediaId: msg.sticker?.id || null };
    case "interactive": {
      const titulo = msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title || "[resposta interativa]";
      return { tipo: "interativo", texto: titulo, mediaId: null };
    }
    case "button":
      return { tipo: "botao", texto: msg.button?.text || "[botão]", mediaId: null };
    case "location":
      return { tipo: "outro", texto: "[localização]", mediaId: null };
    case "contacts":
      return { tipo: "outro", texto: "[contato]", mediaId: null };
    case "reaction":
      return { tipo: "outro", texto: msg.reaction?.emoji || "[reação]", mediaId: null };
    default:
      return { tipo: "outro", texto: `[${tipoMeta}]`, mediaId: null };
  }
}
var STATUS_META_PARA_CRM = {
  sent: "enviado",
  delivered: "entregue",
  read: "lido",
  failed: "falhou"
};
function tratarWebhookGet(request, env = {}, db) {
  const url = new URL(request.url);
  const modo = url.searchParams.get("hub.mode");
  const tokenRecebido = url.searchParams.get("hub.verify_token");
  const desafio = url.searchParams.get("hub.challenge");
  const tokenEsperado = String(env.WHATSAPP_VERIFY_TOKEN || "");
  if (modo === "subscribe" && tokenEsperado && tokenRecebido === tokenEsperado && desafio) {
    return new Response(desafio, {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
  return new Response("Verificação do webhook recusada.", { status: 403 });
}
async function processarMensagemRecebida(db, msg, nomesPorTelefone) {
  const wamid = msg?.id || null;
  const telefone = somenteDigitos(msg?.from);
  if (!telefone)
    return "ignorada-sem-telefone";
  if (wamid) {
    const jaExiste = await buscarUm(db, "mensagens", { whatsapp_message_id: wamid });
    if (jaExiste)
      return "duplicada";
  }
  const nomeContato = nomesPorTelefone.get(telefone) || null;
  const { tipo, texto, mediaId } = interpretarMensagem(msg);
  const quando = msg?.timestamp ? new Date(Number(msg.timestamp) * 1000) : new Date;
  const quandoIso = Number.isFinite(quando.getTime()) ? quando.toISOString() : new Date().toISOString();
  let lead = await buscarUm(db, "leads", { telefone });
  if (!lead) {
    lead = await db.inserir("leads", {
      telefone,
      nome_exibicao: nomeContato || telefone,
      origem: "whatsapp",
      status: "novo",
      ultimo_contato_em: quandoIso
    });
  } else {
    const atualizacao = { ultimo_contato_em: quandoIso };
    if (nomeContato && (!lead.nome_exibicao || lead.nome_exibicao === telefone)) {
      atualizacao.nome_exibicao = nomeContato;
    }
    await db.atualizar("leads", { id: lead.id }, atualizacao);
    lead = { ...lead, ...atualizacao };
  }
  const conversa = await buscarOuCriarConversa(db, lead.id);
  await db.inserir("mensagens", {
    lead_id: lead.id,
    conversa_id: conversa.id,
    direcao: "entrada",
    texto,
    whatsapp_message_id: wamid,
    tipo,
    status: "recebido",
    midia_url: mediaId ? `media_id:${mediaId}` : null,
    criado_em: quandoIso
  });
  await db.atualizar("conversas", { id: conversa.id }, {
    status: "aberta",
    nao_lidas: (Number(conversa.nao_lidas) || 0) + 1,
    ultima_mensagem_em: quandoIso,
    ultima_mensagem_texto: truncar(texto),
    ultima_mensagem_cliente_em: quandoIso
  });
  try {
    await executarAutomacoes(db, "mensagem_recebida", {
      lead_id: lead.id,
      lead: { id: lead.id, nome_exibicao: lead.nome_exibicao, telefone },
      nome: lead.nome_exibicao,
      telefone,
      texto,
      tipo
    });
  } catch (e) {
    console.error("[whatsapp] automação mensagem_recebida falhou:", e?.message || e);
  }
  return "processada";
}
async function processarStatus(db, statusMeta) {
  const wamid = statusMeta?.id;
  const novoStatus = STATUS_META_PARA_CRM[statusMeta?.status];
  if (!wamid || !novoStatus)
    return "ignorado";
  const mensagem = await buscarUm(db, "mensagens", { whatsapp_message_id: wamid });
  if (!mensagem)
    return "sem-mensagem";
  const atualizacao = { status: novoStatus };
  if (novoStatus === "falhou") {
    const erroMeta = statusMeta.errors?.[0];
    atualizacao.erro = erroMeta ? truncar([erroMeta.code, erroMeta.title, erroMeta.message].filter(Boolean).join(" — "), 500) : "Falha no envio (sem detalhe da Meta).";
  }
  await db.atualizar("mensagens", { id: mensagem.id }, atualizacao);
  return "atualizado";
}
async function tratarWebhookPost(request, env = {}, db) {
  const corpoTexto = await request.text();
  if (String(env.WHATSAPP_APP_SECRET || "").trim()) {
    const assinatura = request.headers.get("x-hub-signature-256");
    const valida = await verificarAssinatura(corpoTexto, assinatura, env.WHATSAPP_APP_SECRET);
    if (!valida) {
      return Response.json({ ok: false, erro: "Assinatura do webhook inválida." }, { status: 401 });
    }
  }
  let payload;
  try {
    payload = JSON.parse(corpoTexto);
  } catch {
    return Response.json({ ok: false, erro: "JSON inválido." }, { status: 400 });
  }
  const resumo = { mensagens: 0, duplicadas: 0, status: 0, erros: 0 };
  try {
    for (const entry of payload?.entry || []) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        const nomesPorTelefone = new Map;
        for (const contato of value.contacts || []) {
          const tel = somenteDigitos(contato?.wa_id);
          if (tel && contato?.profile?.name)
            nomesPorTelefone.set(tel, contato.profile.name);
        }
        for (const msg of value.messages || []) {
          try {
            const resultado = await processarMensagemRecebida(db, msg, nomesPorTelefone);
            if (resultado === "processada")
              resumo.mensagens += 1;
            else if (resultado === "duplicada")
              resumo.duplicadas += 1;
          } catch (e) {
            resumo.erros += 1;
            console.error("[whatsapp] erro ao processar mensagem recebida:", e?.message || e);
          }
        }
        for (const statusMeta of value.statuses || []) {
          try {
            const resultado = await processarStatus(db, statusMeta);
            if (resultado === "atualizado")
              resumo.status += 1;
          } catch (e) {
            resumo.erros += 1;
            console.error("[whatsapp] erro ao processar status:", e?.message || e);
          }
        }
      }
    }
  } catch (e) {
    console.error("[whatsapp] erro inesperado no webhook:", e?.message || e);
    resumo.erros += 1;
  }
  return Response.json({ ok: true, ...resumo }, { status: 200 });
}
function exigirCredenciais(env) {
  const { conectado } = statusWhatsApp(env);
  if (!conectado) {
    throw erroHttp(503, "whatsapp_nao_conectado", "WhatsApp ainda não conectado: configure WHATSAPP_TOKEN e " + "WHATSAPP_PHONE_NUMBER_ID na Cloudflare (passo a passo em docs/whatsapp-meta.md).");
  }
}
async function buscarLeadParaEnvio(db, leadId) {
  if (!leadId)
    throw erroHttp(400, "lead_obrigatorio", "Informe o lead para enviar a mensagem.");
  const lead = await buscarUm(db, "leads", { id: leadId });
  if (!lead)
    throw erroHttp(404, "lead_nao_encontrado", "Lead não encontrado.");
  if (!somenteDigitos(lead.telefone)) {
    throw erroHttp(422, "lead_sem_telefone", "Este lead não tem telefone válido para WhatsApp.");
  }
  return lead;
}
async function enviarEGravar(env, db, { lead, conversa, corpoGraph, textoGravado, tipo, templateNome }) {
  let wamid = null;
  let erroEnvio = null;
  try {
    const resposta = await fetch(`${GRAPH_BASE}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
        "content-type": "application/json"
      },
      body: JSON.stringify(corpoGraph)
    });
    const dados = await resposta.json().catch(() => ({}));
    if (resposta.ok && dados?.messages?.[0]?.id) {
      wamid = dados.messages[0].id;
    } else {
      const erroMeta = dados?.error;
      erroEnvio = erroMeta ? truncar([erroMeta.code, erroMeta.message].filter(Boolean).join(" — "), 500) : `Meta respondeu HTTP ${resposta.status} sem detalhe.`;
    }
  } catch (e) {
    erroEnvio = truncar(`Falha de rede ao chamar a Meta: ${e?.message || e}`, 500);
  }
  const agoraIso = new Date().toISOString();
  let mensagem;
  try {
    mensagem = await db.inserir("mensagens", {
      lead_id: lead.id,
      conversa_id: conversa.id,
      direcao: "saida",
      texto: textoGravado,
      whatsapp_message_id: wamid,
      tipo,
      status: erroEnvio ? "falhou" : "enviado",
      erro: erroEnvio,
      template_nome: templateNome || null,
      criado_em: agoraIso
    });
  } catch (e) {
    if (wamid) {
      const existente = await buscarUm(db, "mensagens", { whatsapp_message_id: wamid });
      if (existente)
        return existente;
    }
    throw e;
  }
  try {
    await db.atualizar("conversas", { id: conversa.id }, {
      ultima_mensagem_em: agoraIso,
      ultima_mensagem_texto: truncar(textoGravado)
    });
  } catch (e) {
    console.error("[whatsapp] falha ao atualizar conversa após envio:", e?.message || e);
  }
  return mensagem;
}
async function enviarTexto(env, db, { leadId, texto } = {}) {
  exigirCredenciais(env);
  const textoLimpo = String(texto || "").trim();
  if (!textoLimpo) {
    throw erroHttp(400, "texto_vazio", "Escreva a mensagem antes de enviar.");
  }
  const lead = await buscarLeadParaEnvio(db, leadId);
  const conversa = await buscarUm(db, "conversas", { lead_id: lead.id });
  if (!conversa || !dentroDaJanela24h(conversa.ultima_mensagem_cliente_em)) {
    throw erroHttp(409, "fora_janela_24h", "Fora da janela de 24h: o cliente não manda mensagem há mais de 24 horas, " + "então a Meta só aceita template aprovado. Envie um template para reabrir a conversa.");
  }
  return enviarEGravar(env, db, {
    lead,
    conversa,
    tipo: "texto",
    textoGravado: textoLimpo,
    corpoGraph: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: somenteDigitos(lead.telefone),
      type: "text",
      text: { body: textoLimpo, preview_url: false }
    }
  });
}
async function enviarTemplate(env, db, { leadId, template, parametros = [] } = {}) {
  exigirCredenciais(env);
  const nomeTemplate = String(template || "").trim();
  if (!nomeTemplate) {
    throw erroHttp(400, "template_obrigatorio", "Informe o nome do template aprovado.");
  }
  const lead = await buscarLeadParaEnvio(db, leadId);
  const conversa = await buscarOuCriarConversa(db, lead.id);
  const params = (Array.isArray(parametros) ? parametros : []).map((p) => String(p));
  const corpoTemplate = {
    name: nomeTemplate,
    language: { code: "pt_BR" }
  };
  if (params.length > 0) {
    corpoTemplate.components = [
      {
        type: "body",
        parameters: params.map((textoParam) => ({ type: "text", text: textoParam }))
      }
    ];
  }
  const textoGravado = `[template] ${nomeTemplate}` + (params.length ? ` (${params.join(" · ")})` : "");
  return enviarEGravar(env, db, {
    lead,
    conversa,
    tipo: "template",
    templateNome: nomeTemplate,
    textoGravado,
    corpoGraph: {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: somenteDigitos(lead.telefone),
      type: "template",
      template: corpoTemplate
    }
  });
}

// functions/api/[[path]].js
var TEXTO = (extra = {}) => ({ tipo: "texto", ...extra });
var STATUS_LEAD = ["novo", "contatado", "qualificado", "cliente", "perdido", "inativo"];
var RECURSOS = {
  leads: {
    tabela: "leads",
    rotulo: "Lead",
    campos: {
      nome_exibicao: TEXTO({ obrigatorio: true, max: 200 }),
      telefone: { tipo: "telefone", obrigatorio: true },
      email: { tipo: "email" },
      empresa: TEXTO({ max: 200 }),
      empresa_id: { tipo: "uuid" },
      endereco: TEXTO({ max: 500 }),
      area_atuacao: TEXTO({ max: 200 }),
      interlocutor: TEXTO({ max: 200 }),
      dono_responsavel: TEXTO({ max: 200 }),
      eh_decisor: { tipo: "booleano" },
      orcamento: TEXTO({ max: 200 }),
      orcamento_valor: { tipo: "numero", min: 0 },
      maquete: TEXTO({ max: 200 }),
      origem: TEXTO({ max: 100 }),
      status: { tipo: "texto", enum: STATUS_LEAD, padrao: "novo" },
      responsavel: TEXTO({ max: 200 }),
      ultimo_contato_em: { tipo: "data" },
      observacoes: TEXTO({ max: 5000 }),
      opt_in: { tipo: "booleano" },
      camada: { tipo: "inteiro", min: 0 },
      score: { tipo: "inteiro", min: 0 },
      bot_pausado: { tipo: "booleano" },
      precisa_atencao: { tipo: "booleano" }
    },
    busca: ["nome_exibicao", "telefone", "email", "empresa"],
    filtros: ["status", "origem", "responsavel", "empresa_id", "camada", "precisa_atencao", "bot_pausado"],
    ordem: ["criado_em", "atualizado_em", "nome_exibicao", "score", "ultimo_contato_em"],
    softDelete: "excluido_em"
  },
  empresas: {
    tabela: "empresas",
    rotulo: "Empresa",
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      telefone: { tipo: "telefone" },
      email: { tipo: "email" },
      site: TEXTO({ max: 500 }),
      endereco: TEXTO({ max: 500 }),
      area_atuacao: TEXTO({ max: 200 }),
      observacoes: TEXTO({ max: 5000 })
    },
    busca: ["nome", "telefone", "email", "area_atuacao"],
    filtros: ["area_atuacao"],
    ordem: ["criado_em", "atualizado_em", "nome"]
  },
  negocios: {
    tabela: "negocios",
    rotulo: "Negócio",
    campos: {
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      lead_id: { tipo: "uuid" },
      empresa_id: { tipo: "uuid" },
      pipeline_id: { tipo: "uuid" },
      etapa_id: { tipo: "uuid" },
      valor: { tipo: "numero", min: 0 },
      previsao_fechamento: { tipo: "data" },
      origem: TEXTO({ max: 100 }),
      responsavel: TEXTO({ max: 200 }),
      motivo_perda: TEXTO({ max: 1000 }),
      observacoes: TEXTO({ max: 5000 })
    },
    busca: ["titulo", "origem", "responsavel"],
    filtros: ["etapa_id", "pipeline_id", "lead_id", "empresa_id", "origem", "responsavel"],
    ordem: ["criado_em", "atualizado_em", "valor", "previsao_fechamento", "titulo"]
  },
  pipelines: {
    tabela: "pipelines",
    rotulo: "Pipeline",
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      padrao: { tipo: "booleano" }
    },
    busca: ["nome"],
    filtros: ["padrao"],
    ordem: ["criado_em", "nome"]
  },
  etapas: {
    tabela: "pipeline_etapas",
    rotulo: "Etapa",
    campos: {
      pipeline_id: { tipo: "uuid", obrigatorio: true },
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      ordem: { tipo: "inteiro", obrigatorio: true, min: 0 },
      cor: TEXTO({ max: 30 }),
      tipo: { tipo: "texto", enum: ["aberta", "ganho", "perdido"], padrao: "aberta" }
    },
    busca: ["nome"],
    filtros: ["pipeline_id", "tipo"],
    ordem: ["ordem", "criado_em", "nome"],
    ordemPadrao: { coluna: "ordem", ascendente: true }
  },
  tarefas: {
    tabela: "tarefas",
    rotulo: "Tarefa",
    campos: {
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      descricao: TEXTO({ max: 5000 }),
      lead_id: { tipo: "uuid" },
      negocio_id: { tipo: "uuid" },
      prazo: { tipo: "data" },
      prioridade: { tipo: "texto", enum: ["baixa", "media", "alta", "urgente"], padrao: "media" },
      status: { tipo: "texto", enum: ["pendente", "concluida", "cancelada"], padrao: "pendente" },
      responsavel: TEXTO({ max: 200 })
    },
    busca: ["titulo", "descricao", "responsavel"],
    filtros: ["status", "prioridade", "lead_id", "negocio_id", "responsavel"],
    ordem: ["criado_em", "atualizado_em", "prazo", "prioridade"]
  },
  atividades: {
    tabela: "atividades",
    rotulo: "Atividade",
    campos: {
      tipo: TEXTO({ max: 50, padrao: "nota" }),
      titulo: TEXTO({ obrigatorio: true, max: 300 }),
      descricao: TEXTO({ max: 5000 }),
      lead_id: { tipo: "uuid" },
      negocio_id: { tipo: "uuid" },
      autor: TEXTO({ max: 200 })
    },
    busca: ["titulo", "descricao"],
    filtros: ["tipo", "lead_id", "negocio_id"],
    ordem: ["criado_em"]
  },
  notas: {
    tabela: "notas",
    rotulo: "Nota",
    campos: {
      texto: TEXTO({ obrigatorio: true, max: 1e4 }),
      lead_id: { tipo: "uuid" },
      negocio_id: { tipo: "uuid" },
      autor: TEXTO({ max: 200 })
    },
    busca: ["texto"],
    filtros: ["lead_id", "negocio_id"],
    ordem: ["criado_em", "atualizado_em"]
  },
  tags: {
    tabela: "tags",
    rotulo: "Tag",
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 100 }),
      cor: TEXTO({ max: 30 })
    },
    busca: ["nome"],
    filtros: [],
    ordem: ["criado_em", "nome"]
  },
  automacoes: {
    tabela: "automacoes_regras",
    rotulo: "Automação",
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      descricao: TEXTO({ max: 2000 }),
      gatilho: TEXTO({ obrigatorio: true, max: 100 }),
      condicoes: { tipo: "json", padrao: {} },
      acoes: { tipo: "json", padrao: [] },
      ativa: { tipo: "booleano", padrao: true }
    },
    busca: ["nome", "descricao", "gatilho"],
    filtros: ["gatilho", "ativa"],
    ordem: ["criado_em", "atualizado_em", "nome"]
  },
  "respostas-rapidas": {
    tabela: "respostas_rapidas",
    rotulo: "Resposta rápida",
    campos: {
      atalho: TEXTO({ obrigatorio: true, max: 100 }),
      categoria: TEXTO({ max: 100 }),
      gatilho: TEXTO({ max: 200 }),
      texto: TEXTO({ obrigatorio: true, max: 5000 }),
      variaveis: { tipo: "json", padrao: [] },
      ativa: { tipo: "booleano", padrao: true }
    },
    busca: ["atalho", "categoria", "texto"],
    filtros: ["categoria", "ativa"],
    ordem: ["criado_em", "atualizado_em", "atalho"]
  },
  "whatsapp-templates": {
    tabela: "whatsapp_templates",
    rotulo: "Template de WhatsApp",
    campos: {
      nome: TEXTO({ obrigatorio: true, max: 200 }),
      idioma: TEXTO({ max: 20, padrao: "pt_BR" }),
      categoria: TEXTO({ max: 100 }),
      corpo: TEXTO({ max: 5000 }),
      parametros: { tipo: "json", padrao: [] },
      ativo: { tipo: "booleano", padrao: true }
    },
    busca: ["nome", "categoria", "corpo"],
    filtros: ["categoria", "ativo", "idioma"],
    ordem: ["criado_em", "atualizado_em", "nome"]
  }
};
var CHAVES_CONFIGURACAO = ["perfil", "preferencias", "precos_base", "ia"];
var ENVS_OBRIGATORIAS = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_PUBLISHABLE_KEY",
  "OWNER_EMAIL"
];
function envsFaltando(env, nomes = ENVS_OBRIGATORIAS) {
  return nomes.filter((nome) => !env?.[nome] || String(env[nome]).trim() === "");
}
function respostaConfigPendente(faltando) {
  return json({
    erro: "configuracao_pendente",
    detalhe: `Faltam variáveis de ambiente no Cloudflare Pages: ${faltando.join(", ")}.`,
    mensagem: "A configuração do servidor ainda não foi concluída."
  }, 503);
}
async function registrarAudit(db, { acao, entidade, entidadeId = null, detalhes = {}, autor = null, ip = null }) {
  try {
    await db.insert("audit_logs", {
      acao,
      entidade,
      entidade_id: entidadeId === null ? null : String(entidadeId),
      detalhes,
      autor,
      ip
    });
  } catch {}
}
async function registrarAtividade(db, { tipo = "sistema", titulo, descricao = null, leadId = null, negocioId = null, autor = null }) {
  try {
    await db.insert("atividades", {
      tipo,
      titulo,
      descricao,
      lead_id: leadId,
      negocio_id: negocioId,
      autor
    });
  } catch {}
}
async function dispararAutomacoes(db, gatilho, contexto) {
  try {
    return await executarAutomacoes(db, gatilho, contexto);
  } catch {
    return [];
  }
}
function filtroIgualdade(campo, valorBruto, especificacao) {
  const tipo = especificacao?.[campo]?.tipo;
  if (tipo === "booleano") {
    if (["true", "1"].includes(valorBruto))
      return { coluna: campo, operador: "eq", valor: true };
    if (["false", "0"].includes(valorBruto))
      return { coluna: campo, operador: "eq", valor: false };
    throw new ErroHttp(400, "filtro_invalido", `O filtro "${campo}" precisa ser true ou false.`);
  }
  if (tipo === "uuid" || campo.endsWith("_id"))
    exigirUuid(valorBruto, `filtro ${campo}`);
  if (tipo === "inteiro" || tipo === "numero") {
    const numero = Number(valorBruto);
    if (!Number.isFinite(numero)) {
      throw new ErroHttp(400, "filtro_invalido", `O filtro "${campo}" precisa ser um número.`);
    }
    return { coluna: campo, operador: "eq", valor: numero };
  }
  return { coluna: campo, operador: "eq", valor: valorBruto };
}
function montarFiltrosLista(recurso, url) {
  const filtros = [];
  if (recurso.softDelete) {
    filtros.push({ coluna: recurso.softDelete, operador: "is", valor: null });
  }
  for (const campo of recurso.filtros) {
    const valor = url.searchParams.get(campo);
    if (valor !== null && valor !== "")
      filtros.push(filtroIgualdade(campo, valor, recurso.campos));
  }
  const termo = limparTermoBusca(url.searchParams.get("q") ?? "");
  if (termo && recurso.busca.length > 0) {
    filtros.push({ or: recurso.busca.map((c) => `${c}.ilike.*${termo}*`).join(",") });
  }
  return filtros;
}
function montarOrdem(recurso, url) {
  const coluna = url.searchParams.get("order");
  const direcao = (url.searchParams.get("dir") ?? "").toLowerCase();
  if (coluna && recurso.ordem.includes(coluna)) {
    return { coluna, ascendente: direcao === "asc" };
  }
  if (recurso.ordemPadrao)
    return recurso.ordemPadrao;
  return { coluna: "criado_em", ascendente: false };
}
async function buscarPorId(db, recurso, id) {
  exigirUuid(id);
  const filtros = [{ coluna: "id", operador: "eq", valor: id }];
  if (recurso.softDelete)
    filtros.push({ coluna: recurso.softDelete, operador: "is", valor: null });
  const linha = await db.um(recurso.tabela, { filtros });
  if (!linha)
    throw new ErroHttp(404, "nao_encontrado", `${recurso.rotulo} não encontrado(a).`);
  return linha;
}
async function listarRecurso(db, recurso, url) {
  const { pagina, limite, offset } = paginacao(url);
  const { dados, total } = await db.select(recurso.tabela, {
    filtros: montarFiltrosLista(recurso, url),
    ordem: montarOrdem(recurso, url),
    limite,
    offset,
    contar: true
  });
  return json({ dados, total: total ?? dados.length, pagina, limite });
}
async function criarRecurso(db, nomeRecurso, recurso, corpo, ctx) {
  const dados = validarCampos(corpo, recurso.campos);
  if (nomeRecurso === "leads")
    await garantirLeadSemDuplicidade(db, dados);
  if (nomeRecurso === "tarefas" && dados.status === "concluida") {
    dados.concluida_em = new Date().toISOString();
  }
  const [criado] = await db.insert(recurso.tabela, dados);
  await registrarAudit(db, {
    acao: "criar",
    entidade: recurso.tabela,
    entidadeId: criado?.id,
    detalhes: { campos: Object.keys(dados) },
    autor: ctx.email,
    ip: ctx.ip
  });
  if (nomeRecurso === "leads" && criado) {
    await registrarAtividade(db, {
      tipo: "lead_criado",
      titulo: `Lead criado: ${criado.nome_exibicao}`,
      leadId: criado.id,
      autor: ctx.email
    });
    await dispararAutomacoes(db, "lead_criado", {
      lead_id: criado.id,
      nome: criado.nome_exibicao,
      telefone: criado.telefone,
      origem: criado.origem
    });
  }
  return json(criado, 201);
}
async function atualizarRecurso(db, nomeRecurso, recurso, id, corpo, ctx) {
  const atual = await buscarPorId(db, recurso, id);
  const dados = validarCampos(corpo, recurso.campos, { parcial: true });
  if (Object.keys(dados).length === 0) {
    throw new ErroHttp(400, "sem_campos", "Nenhum campo válido para atualizar foi enviado.");
  }
  if (nomeRecurso === "leads")
    await garantirLeadSemDuplicidade(db, dados, id);
  if (nomeRecurso === "tarefas" && dados.status !== undefined) {
    dados.concluida_em = dados.status === "concluida" ? atual.concluida_em ?? new Date().toISOString() : null;
  }
  const [atualizado] = await db.update(recurso.tabela, [{ coluna: "id", operador: "eq", valor: id }], dados);
  await registrarAudit(db, {
    acao: "editar",
    entidade: recurso.tabela,
    entidadeId: id,
    detalhes: { campos: Object.keys(dados) },
    autor: ctx.email,
    ip: ctx.ip
  });
  return json(atualizado ?? { ...atual, ...dados });
}
async function excluirRecurso(db, recurso, id, ctx) {
  await buscarPorId(db, recurso, id);
  if (recurso.softDelete) {
    await db.update(recurso.tabela, [{ coluna: "id", operador: "eq", valor: id }], { [recurso.softDelete]: new Date().toISOString() });
  } else {
    await db.delete(recurso.tabela, [{ coluna: "id", operador: "eq", valor: id }]);
  }
  await registrarAudit(db, {
    acao: "excluir",
    entidade: recurso.tabela,
    entidadeId: id,
    detalhes: { soft: Boolean(recurso.softDelete) },
    autor: ctx.email,
    ip: ctx.ip
  });
  return json({ ok: true, id });
}
async function garantirLeadSemDuplicidade(db, dados, ignorarId = null) {
  const checagens = [];
  if (dados.telefone)
    checagens.push(["telefone", dados.telefone, "telefone"]);
  if (dados.email)
    checagens.push(["email", dados.email, "e-mail"]);
  for (const [coluna, valor, rotulo] of checagens) {
    const filtros = [{ coluna, operador: coluna === "email" ? "ilike" : "eq", valor }];
    if (ignorarId)
      filtros.push({ coluna: "id", operador: "neq", valor: ignorarId });
    const existente = await db.um("leads", { select: "id", filtros });
    if (existente) {
      throw new ErroHttp(409, "duplicado", `Já existe um lead com esse ${rotulo}.`);
    }
  }
}
async function dashboard(db) {
  const agora = new Date;
  const seteDiasAtras = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const naoExcluido = { coluna: "excluido_em", operador: "is", valor: null };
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
    atividadesRecentes
  ] = await Promise.all([
    db.contar("leads", [naoExcluido]),
    db.contar("leads", [naoExcluido, { coluna: "criado_em", operador: "gte", valor: seteDiasAtras }]),
    db.contar("negocios", [{ coluna: "ganho_em", operador: "not.is", valor: null }]),
    db.contar("negocios", [{ coluna: "perdido_em", operador: "not.is", valor: null }]),
    db.contar("tarefas", [{ coluna: "status", operador: "eq", valor: "pendente" }]),
    db.contar("tarefas", [
      { coluna: "status", operador: "eq", valor: "pendente" },
      { coluna: "prazo", operador: "lt", valor: agora.toISOString() }
    ]),
    db.select("pipeline_etapas", { ordem: { coluna: "ordem", ascendente: true }, limite: 200 }),
    db.select("negocios", {
      select: "id,etapa_id,valor",
      filtros: [
        { coluna: "ganho_em", operador: "is", valor: null },
        { coluna: "perdido_em", operador: "is", valor: null }
      ],
      limite: 5000
    }),
    db.select("leads", { select: "origem", filtros: [naoExcluido], limite: 5000 }),
    db.select("atividades", { ordem: { coluna: "criado_em", ascendente: false }, limite: 10 })
  ]);
  const abertos = negociosAbertosLinhas.dados;
  const valorPipeline = abertos.reduce((soma, n) => soma + (Number(n.valor) || 0), 0);
  const porEtapa = new Map;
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
  const porOrigem = new Map;
  for (const lead of origensLinhas.dados) {
    const origem = lead.origem?.trim() || "sem origem";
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
    taxaConversao: fechados > 0 ? Math.round(ganhos / fechados * 1000) / 10 : 0,
    tarefasPendentes,
    followUpsAtrasados,
    atividadesRecentes: atividadesRecentes.dados,
    pipelinePorEtapa: [...porEtapa.values()],
    leadsPorOrigem: [...porOrigem.entries()].map(([origem, quantidade]) => ({ origem, quantidade })).sort((a, b) => b.quantidade - a.quantidade)
  });
}
async function exportarLeads(db) {
  const { dados } = await db.select("leads", {
    filtros: [{ coluna: "excluido_em", operador: "is", valor: null }],
    ordem: { coluna: "criado_em", ascendente: false },
    limite: 5000
  });
  const csv = gerarCsv([
    { chave: "nome_exibicao", rotulo: "nome" },
    { chave: "telefone", rotulo: "telefone" },
    { chave: "email", rotulo: "email" },
    { chave: "empresa", rotulo: "empresa" },
    { chave: "origem", rotulo: "origem" },
    { chave: "status", rotulo: "status" },
    { chave: "endereco", rotulo: "endereco" },
    { chave: "area_atuacao", rotulo: "area_atuacao" },
    { chave: "observacoes", rotulo: "observacoes" },
    { chave: "criado_em", rotulo: "criado_em" }
  ], dados);
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="leads-galc-crm.csv"',
      ...HEADERS_SEGURANCA
    }
  });
}
var ALIASES_IMPORTACAO = {
  nome: "nome_exibicao",
  nome_exibicao: "nome_exibicao",
  name: "nome_exibicao",
  telefone: "telefone",
  whatsapp: "telefone",
  celular: "telefone",
  phone: "telefone",
  email: "email",
  "e-mail": "email",
  empresa: "empresa",
  origem: "origem",
  endereco: "endereco",
  area_atuacao: "area_atuacao",
  area: "area_atuacao",
  observacoes: "observacoes",
  obs: "observacoes"
};
function normalizarCabecalho(texto) {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, "_");
}
async function importarLeads(db, corpo, ctx) {
  if (typeof corpo.csv !== "string" || !corpo.csv.trim()) {
    throw new ErroHttp(400, "csv_ausente", 'Envie o conteúdo do CSV no campo "csv".');
  }
  if (corpo.csv.length > 2 * 1024 * 1024) {
    throw new ErroHttp(413, "corpo_muito_grande", "O CSV passou de 2 MB.");
  }
  const { linhas } = parseCsv(corpo.csv);
  if (linhas.length === 0) {
    throw new ErroHttp(400, "csv_vazio", "O CSV não tem linhas de dados (só o cabeçalho ou está vazio).");
  }
  if (linhas.length > 2000) {
    throw new ErroHttp(400, "csv_grande", "Importe no máximo 2.000 leads por vez.");
  }
  const { dados: existentes } = await db.select("leads", {
    select: "telefone,email",
    limite: 5000
  });
  const telefonesVistos = new Set(existentes.map((l) => normalizarTelefone(l.telefone)));
  const emailsVistos = new Set(existentes.map((l) => l.email?.toLowerCase()).filter(Boolean));
  let importados = 0;
  let ignorados = 0;
  const erros = [];
  for (let i = 0;i < linhas.length; i++) {
    const bruto = {};
    for (const [cabecalho, valor] of Object.entries(linhas[i])) {
      const campo = ALIASES_IMPORTACAO[normalizarCabecalho(cabecalho)];
      if (campo && valor !== "")
        bruto[campo] = valor;
    }
    try {
      const dados = validarCampos(bruto, RECURSOS.leads.campos);
      if (telefonesVistos.has(dados.telefone) || dados.email && emailsVistos.has(dados.email)) {
        ignorados++;
        continue;
      }
      await db.insert("leads", dados);
      telefonesVistos.add(dados.telefone);
      if (dados.email)
        emailsVistos.add(dados.email);
      importados++;
    } catch (e) {
      if (e instanceof ErroSupabase && e.ehDuplicidade) {
        ignorados++;
      } else if (erros.length < 50) {
        erros.push({ linha: i + 2, mensagem: e.message ?? "Erro ao importar a linha." });
      }
    }
  }
  await registrarAudit(db, {
    acao: "importar",
    entidade: "leads",
    detalhes: { importados, ignorados, erros: erros.length },
    autor: ctx.email,
    ip: ctx.ip
  });
  return json({ importados, ignorados, erros });
}
async function moverNegocio(db, id, corpo, ctx) {
  exigirUuid(id);
  const etapaId = exigirUuid(corpo.etapa_id, "etapa_id");
  const negocio = await buscarPorId(db, RECURSOS.negocios, id);
  const etapa = await db.um("pipeline_etapas", { filtros: [{ coluna: "id", operador: "eq", valor: etapaId }] });
  if (!etapa)
    throw new ErroHttp(404, "nao_encontrado", "Etapa não encontrada.");
  const agora = new Date().toISOString();
  const mudancas = {
    etapa_id: etapa.id,
    pipeline_id: etapa.pipeline_id,
    ganho_em: etapa.tipo === "ganho" ? negocio.ganho_em ?? agora : null,
    perdido_em: etapa.tipo === "perdido" ? negocio.perdido_em ?? agora : null
  };
  if (typeof corpo.motivo_perda === "string" && corpo.motivo_perda.trim()) {
    mudancas.motivo_perda = corpo.motivo_perda.trim().slice(0, 1000);
  }
  const [atualizado] = await db.update("negocios", [{ coluna: "id", operador: "eq", valor: id }], mudancas);
  await registrarAtividade(db, {
    tipo: "negocio_movido",
    titulo: `Negócio "${negocio.titulo}" movido para ${etapa.nome}`,
    leadId: negocio.lead_id,
    negocioId: id,
    autor: ctx.email
  });
  await registrarAudit(db, {
    acao: "mover",
    entidade: "negocios",
    entidadeId: id,
    detalhes: { de_etapa_id: negocio.etapa_id, para_etapa_id: etapa.id, etapa_nome: etapa.nome, tipo: etapa.tipo },
    autor: ctx.email,
    ip: ctx.ip
  });
  const contexto = {
    negocio_id: id,
    lead_id: negocio.lead_id,
    titulo: negocio.titulo,
    etapa_id: etapa.id,
    etapa_nome: etapa.nome,
    tipo_etapa: etapa.tipo,
    valor: negocio.valor
  };
  await dispararAutomacoes(db, "negocio_movido", contexto);
  if (etapa.tipo === "ganho")
    await dispararAutomacoes(db, "negocio_ganho", contexto);
  if (etapa.tipo === "perdido")
    await dispararAutomacoes(db, "negocio_perdido", contexto);
  return json(atualizado ?? { ...negocio, ...mudancas });
}
async function listarConversas(db, url) {
  const { pagina, limite, offset } = paginacao(url);
  const filtros = [];
  const status = url.searchParams.get("status");
  if (status) {
    if (!["aberta", "pendente", "fechada"].includes(status)) {
      throw new ErroHttp(400, "filtro_invalido", 'O filtro "status" precisa ser aberta, pendente ou fechada.');
    }
    filtros.push({ coluna: "status", operador: "eq", valor: status });
  }
  const termo = limparTermoBusca(url.searchParams.get("q") ?? "");
  if (termo) {
    const { dados: leads } = await db.select("leads", {
      select: "id",
      filtros: [{ or: `nome_exibicao.ilike.*${termo}*,telefone.ilike.*${termo}*,empresa.ilike.*${termo}*` }],
      limite: 100
    });
    const partes = [`ultima_mensagem_texto.ilike.*${termo}*`];
    if (leads.length > 0) {
      partes.unshift(`lead_id.in.(${leads.map((l) => `"${l.id}"`).join(",")})`);
    }
    filtros.push({ or: partes.join(",") });
  }
  const { dados, total } = await db.select("conversas", {
    select: "*,leads(id,nome_exibicao,telefone,empresa)",
    filtros,
    ordem: { coluna: "ultima_mensagem_em", ascendente: false },
    limite,
    offset,
    contar: true
  });
  return json({ dados, total: total ?? dados.length, pagina, limite });
}
async function buscarConversa(db, id) {
  exigirUuid(id, "id da conversa");
  const conversa = await db.um("conversas", {
    select: "*,leads(id,nome_exibicao,telefone,empresa)",
    filtros: [{ coluna: "id", operador: "eq", valor: id }]
  });
  if (!conversa)
    throw new ErroHttp(404, "nao_encontrado", "Conversa não encontrada.");
  return conversa;
}
async function executarAutomacoesManual(db, corpo, ctx) {
  const gatilho = corpo.gatilho;
  if (!["tarefa_vencida", "lead_sem_contato"].includes(gatilho)) {
    throw new ErroHttp(400, "gatilho_invalido", 'Execução manual aceita apenas os gatilhos "tarefa_vencida" e "lead_sem_contato".');
  }
  const agora = new Date;
  let contextos = [];
  if (gatilho === "tarefa_vencida") {
    const { dados } = await db.select("tarefas", {
      filtros: [
        { coluna: "status", operador: "eq", valor: "pendente" },
        { coluna: "prazo", operador: "lt", valor: agora.toISOString() }
      ],
      ordem: { coluna: "prazo", ascendente: true },
      limite: 200
    });
    contextos = dados.map((t) => ({
      tarefa_id: t.id,
      titulo: t.titulo,
      lead_id: t.lead_id,
      negocio_id: t.negocio_id,
      prazo: t.prazo,
      prioridade: t.prioridade
    }));
  } else {
    const limite = new Date(agora.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { dados } = await db.select("leads", {
      select: "id,nome_exibicao,telefone,status,ultimo_contato_em,criado_em",
      filtros: [
        { coluna: "excluido_em", operador: "is", valor: null },
        { coluna: "status", operador: "not.in", valor: ["cliente", "perdido", "inativo"] },
        { or: `ultimo_contato_em.is.null,ultimo_contato_em.lt.${limite}` }
      ],
      ordem: { coluna: "criado_em", ascendente: true },
      limite: 200
    });
    contextos = dados.map((l) => ({
      lead_id: l.id,
      nome: l.nome_exibicao,
      telefone: l.telefone,
      status: l.status,
      ultimo_contato_em: l.ultimo_contato_em
    }));
  }
  const execucoes = [];
  for (const contexto of contextos) {
    const resultado = await dispararAutomacoes(db, gatilho, contexto);
    execucoes.push(...Array.isArray(resultado) ? resultado : []);
  }
  await registrarAudit(db, {
    acao: "executar_automacoes",
    entidade: "automacoes_regras",
    detalhes: { gatilho, processados: contextos.length, execucoes: execucoes.length },
    autor: ctx.email,
    ip: ctx.ip
  });
  return json({ gatilho, processados: contextos.length, execucoes });
}
async function buscaGlobal(db, url) {
  const termo = limparTermoBusca(url.searchParams.get("q") ?? "");
  if (termo.length < 2)
    return json({ leads: [], empresas: [], negocios: [] });
  const [leads, empresas, negocios] = await Promise.all([
    db.select("leads", {
      select: "id,nome_exibicao,telefone,email,empresa,status",
      filtros: [
        { coluna: "excluido_em", operador: "is", valor: null },
        { or: `nome_exibicao.ilike.*${termo}*,telefone.ilike.*${termo}*,email.ilike.*${termo}*,empresa.ilike.*${termo}*` }
      ],
      limite: 5
    }),
    db.select("empresas", {
      select: "id,nome,telefone,email,area_atuacao",
      filtros: [{ or: `nome.ilike.*${termo}*,telefone.ilike.*${termo}*,email.ilike.*${termo}*` }],
      limite: 5
    }),
    db.select("negocios", {
      select: "id,titulo,valor,etapa_id,lead_id",
      filtros: [{ or: `titulo.ilike.*${termo}*` }],
      limite: 5
    })
  ]);
  return json({ leads: leads.dados, empresas: empresas.dados, negocios: negocios.dados });
}
async function login(request, env, db) {
  const corpo = await lerJson(request, 16 * 1024);
  const email = String(corpo.email ?? "").trim().toLowerCase();
  const senha = String(corpo.password ?? corpo.senha ?? "");
  const ip = ipDoPedido(request);
  if (!ehEmail(email) || !senha) {
    throw new ErroHttp(400, "dados_invalidos", "Informe e-mail e senha.");
  }
  const quinzeMinAtras = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const falhas = await db.contar("login_tentativas", [
    { coluna: "email", operador: "eq", valor: email },
    { coluna: "ip", operador: "eq", valor: ip },
    { coluna: "sucesso", operador: "eq", valor: false },
    { coluna: "criado_em", operador: "gte", valor: quinzeMinAtras }
  ]);
  if (falhas > 5) {
    return erro(429, "muitas_tentativas", "Muitas tentativas de login. Aguarde 15 minutos e tente de novo.", {
      "Retry-After": "900"
    });
  }
  const sessao = await entrarComSenha(env, email, senha);
  const sucesso = Boolean(sessao) && ehDono(env, sessao.user?.email);
  if (sessao && !sucesso)
    await sair(env, sessao.access_token);
  try {
    await db.insert("login_tentativas", { email, ip, sucesso });
  } catch {}
  if (!sucesso) {
    return erro(401, "credenciais_invalidas", "E-mail ou senha incorretos.");
  }
  await registrarAudit(db, { acao: "login", entidade: "auth", autor: email, ip });
  const resposta = json({ ok: true, email });
  for (const cookie of montarCookiesSessao(sessao)) {
    resposta.headers.append("Set-Cookie", cookie);
  }
  return resposta;
}
async function recuperarSenha(request, env) {
  const corpo = await lerJson(request, 16 * 1024);
  const email = String(corpo.email ?? "").trim().toLowerCase();
  if (ehEmail(email) && ehDono(env, email)) {
    const origem = new URL(request.url).origin;
    await pedirRecuperacao(env, email, `${origem}/redefinir-senha.html`);
  }
  return json({
    ok: true,
    mensagem: "Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha."
  });
}
async function onRequest(context) {
  const estado = { cookies: [] };
  const resposta = await despachar(context, estado);
  for (const cookie of estado.cookies) {
    resposta.headers.append("Set-Cookie", cookie);
  }
  return resposta;
}
async function despachar(context, estado) {
  const { request, env } = context;
  const url = new URL(request.url);
  const metodo = request.method.toUpperCase();
  const partes = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  try {
    if (partes[0] === "whatsapp" && partes[1] === "webhook" && partes.length === 2) {
      const faltando = envsFaltando(env, ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]);
      if (faltando.length > 0)
        return respostaConfigPendente(faltando);
      const db = criarCliente(env);
      const resposta = metodo === "GET" ? await tratarWebhookGet(request, env, db) : metodo === "POST" ? await tratarWebhookPost(request, env, db) : null;
      if (!resposta)
        return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
      return resposta instanceof Response ? resposta : json(resposta);
    }
    if (partes.join("/") === "auth/logout" && metodo === "POST") {
      const { access } = lerCookies(request);
      if (access && !envsFaltando(env, ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]).length) {
        await sair(env, access);
      }
      const resposta = json({ ok: true });
      for (const cookie of limparCookiesSessao()) {
        resposta.headers.append("Set-Cookie", cookie);
      }
      return resposta;
    }
    if (partes.join("/") === "auth/config" && metodo === "GET") {
      const faltandoConfig = envsFaltando(env, ["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"]);
      if (faltandoConfig.length > 0)
        return respostaConfigPendente(faltandoConfig);
      return json({
        supabaseUrl: String(env.SUPABASE_URL).replace(/\/+$/, ""),
        publishableKey: env.SUPABASE_PUBLISHABLE_KEY
      });
    }
    const faltando = envsFaltando(env);
    if (faltando.length > 0)
      return respostaConfigPendente(faltando);
    const db = criarCliente(env);
    const ip = ipDoPedido(request);
    if (partes.join("/") === "auth/login") {
      if (metodo !== "POST")
        return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
      return await login(request, env, db);
    }
    if (partes.join("/") === "auth/recuperar") {
      if (metodo !== "POST")
        return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
      return await recuperarSenha(request, env);
    }
    const sessao = await autenticar(request, env);
    if (!sessao)
      return erro(401, "nao_autenticado", "Sessão expirada ou ausente. Faça login novamente.");
    estado.cookies = sessao.cookies;
    const ctx = { email: sessao.email, ip };
    if (partes.join("/") === "auth/me" && metodo === "GET") {
      return json({ email: sessao.email });
    }
    if (partes[0] === "dashboard" && partes.length === 1 && metodo === "GET") {
      return await dashboard(db);
    }
    if (partes[0] === "busca" && partes.length === 1 && metodo === "GET") {
      return await buscaGlobal(db, url);
    }
    if (partes[0] === "configuracoes" && partes.length === 1) {
      if (metodo === "GET") {
        const { dados } = await db.select("configuracoes", { limite: 50 });
        const saida = {};
        for (const linha of dados) {
          if (CHAVES_CONFIGURACAO.includes(linha.chave))
            saida[linha.chave] = linha.valor;
        }
        return json(saida);
      }
      if (metodo === "PATCH") {
        const corpo = await lerJson(request);
        const linhas = [];
        for (const [chave, valor] of Object.entries(corpo)) {
          if (!CHAVES_CONFIGURACAO.includes(chave)) {
            throw new ErroHttp(400, "chave_invalida", `A configuração "${chave}" não é permitida.`);
          }
          if (valor === null || typeof valor !== "object" || Array.isArray(valor)) {
            throw new ErroHttp(400, "dados_invalidos", `A configuração "${chave}" precisa ser um objeto.`);
          }
          linhas.push({ chave, valor });
        }
        if (linhas.length === 0)
          throw new ErroHttp(400, "sem_campos", "Nenhuma configuração enviada.");
        await db.upsert("configuracoes", linhas, { onConflict: "chave" });
        await registrarAudit(db, {
          acao: "editar",
          entidade: "configuracoes",
          detalhes: { chaves: linhas.map((l) => l.chave) },
          autor: ctx.email,
          ip
        });
        const { dados } = await db.select("configuracoes", { limite: 50 });
        const saida = {};
        for (const linha of dados) {
          if (CHAVES_CONFIGURACAO.includes(linha.chave))
            saida[linha.chave] = linha.valor;
        }
        return json(saida);
      }
      return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
    }
    if (partes[0] === "bot-config" && partes.length === 1) {
      if (metodo === "GET") {
        const linha = await db.um("bot_config", { filtros: [{ coluna: "id", operador: "eq", valor: 1 }] });
        return json({ config: linha?.config ?? {}, atualizado_em: linha?.atualizado_em ?? null });
      }
      if (metodo === "PATCH") {
        const corpo = await lerJson(request);
        const mudancas = corpo.config && typeof corpo.config === "object" ? corpo.config : corpo;
        if (mudancas === null || typeof mudancas !== "object" || Array.isArray(mudancas)) {
          throw new ErroHttp(400, "dados_invalidos", "Envie um objeto com as configurações do bot.");
        }
        const atual = await db.um("bot_config", { filtros: [{ coluna: "id", operador: "eq", valor: 1 }] });
        const config = { ...atual?.config ?? {}, ...mudancas };
        const [salvo] = await db.upsert("bot_config", { id: 1, config }, { onConflict: "id" });
        await registrarAudit(db, {
          acao: "editar",
          entidade: "bot_config",
          entidadeId: 1,
          detalhes: { campos: Object.keys(mudancas) },
          autor: ctx.email,
          ip
        });
        return json({ config: salvo?.config ?? config, atualizado_em: salvo?.atualizado_em ?? null });
      }
      return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
    }
    if (partes[0] === "whatsapp" && partes[1] === "status" && partes.length === 2 && metodo === "GET") {
      const status = await statusWhatsApp(env);
      return status instanceof Response ? status : json(status);
    }
    if (partes[0] === "whatsapp" && partes[1] === "enviar-template" && partes.length === 2 && metodo === "POST") {
      const corpo = await lerJson(request);
      const leadId = exigirUuid(corpo.lead_id, "lead_id");
      if (typeof corpo.template !== "string" || !corpo.template.trim()) {
        throw new ErroHttp(400, "campo_obrigatorio", "Informe o nome do template.");
      }
      const parametros = corpo.parametros ?? [];
      if (!Array.isArray(parametros)) {
        throw new ErroHttp(400, "dados_invalidos", "Os parâmetros do template precisam ser uma lista, na ordem de {{1}}, {{2}}...");
      }
      const resultado = await enviarTemplate(env, db, {
        leadId,
        template: corpo.template.trim(),
        parametros
      });
      return resultado instanceof Response ? resultado : json(resultado ?? { ok: true });
    }
    if (partes[0] === "conversas") {
      if (partes.length === 1 && metodo === "GET")
        return await listarConversas(db, url);
      if (partes.length === 3) {
        const [, id, acao] = partes;
        if (acao === "mensagens" && metodo === "GET") {
          await buscarConversa(db, id);
          const { pagina, limite, offset } = paginacao(url, 50);
          const { dados, total } = await db.select("mensagens", {
            filtros: [{ coluna: "conversa_id", operador: "eq", valor: id }],
            ordem: { coluna: "criado_em", ascendente: true },
            limite,
            offset,
            contar: true
          });
          return json({ dados, total: total ?? dados.length, pagina, limite });
        }
        if (acao === "lida" && metodo === "POST") {
          await buscarConversa(db, id);
          const [atualizada] = await db.update("conversas", [{ coluna: "id", operador: "eq", valor: id }], { nao_lidas: 0 });
          return json(atualizada ?? { id, nao_lidas: 0 });
        }
        if (acao === "responder" && metodo === "POST") {
          const conversa = await buscarConversa(db, id);
          const corpo = await lerJson(request);
          const texto = typeof corpo.texto === "string" ? corpo.texto.trim() : "";
          if (!texto)
            throw new ErroHttp(400, "campo_obrigatorio", "Escreva a mensagem antes de enviar.");
          if (texto.length > 4096) {
            throw new ErroHttp(400, "texto_longo", "A mensagem passou de 4.096 caracteres.");
          }
          const resultado = await enviarTexto(env, db, { leadId: conversa.lead_id, texto });
          const agora = new Date().toISOString();
          await db.update("conversas", [{ coluna: "id", operador: "eq", valor: id }], { nao_lidas: 0 }).catch(() => {});
          await db.update("leads", [{ coluna: "id", operador: "eq", valor: conversa.lead_id }], {
            ultimo_contato_em: agora
          }).catch(() => {});
          return resultado instanceof Response ? resultado : json(resultado ?? { ok: true });
        }
      }
      return erro(404, "rota_nao_encontrada", "Rota de conversas não encontrada.");
    }
    if (partes[0] === "leads" && partes[1] === "export" && partes.length === 2 && metodo === "GET") {
      return await exportarLeads(db);
    }
    if (partes[0] === "leads" && partes[1] === "import" && partes.length === 2 && metodo === "POST") {
      const corpo = await lerJson(request, 3 * 1024 * 1024);
      return await importarLeads(db, corpo, ctx);
    }
    if (partes[0] === "tarefas" && partes[1] === "atrasadas" && partes.length === 2 && metodo === "GET") {
      const { pagina, limite, offset } = paginacao(url);
      const { dados, total } = await db.select("tarefas", {
        filtros: [
          { coluna: "status", operador: "eq", valor: "pendente" },
          { coluna: "prazo", operador: "lt", valor: new Date().toISOString() }
        ],
        ordem: { coluna: "prazo", ascendente: true },
        limite,
        offset,
        contar: true
      });
      return json({ dados, total: total ?? dados.length, pagina, limite });
    }
    if (partes[0] === "automacoes" && partes[1] === "execucoes" && partes.length === 2 && metodo === "GET") {
      const { pagina, limite, offset } = paginacao(url);
      const filtros = [];
      const gatilho = url.searchParams.get("gatilho");
      if (gatilho)
        filtros.push({ coluna: "gatilho", operador: "eq", valor: gatilho });
      const status = url.searchParams.get("status");
      if (status)
        filtros.push({ coluna: "status", operador: "eq", valor: status });
      const { dados, total } = await db.select("automacoes_execucoes", {
        filtros,
        ordem: { coluna: "criado_em", ascendente: false },
        limite,
        offset,
        contar: true
      });
      return json({ dados, total: total ?? dados.length, pagina, limite });
    }
    if (partes[0] === "automacoes" && partes[1] === "executar" && partes.length === 2 && metodo === "POST") {
      const corpo = await lerJson(request, 16 * 1024);
      return await executarAutomacoesManual(db, corpo, ctx);
    }
    if (partes[0] === "negocios" && partes.length === 3 && partes[2] === "mover" && metodo === "POST") {
      const corpo = await lerJson(request, 16 * 1024);
      return await moverNegocio(db, partes[1], corpo, ctx);
    }
    if (partes[0] === "leads" && partes.length === 3 && partes[2] === "tags") {
      const leadId = partes[1];
      if (!ehUuid(leadId))
        return erro(400, "id_invalido", "Identificador inválido.");
      const listarTagsLead = async () => {
        const { dados } = await db.select("lead_tags", {
          colunas: "tag_id,tags(id,nome,cor)",
          filtros: [{ coluna: "lead_id", operador: "eq", valor: leadId }],
          limite: 100
        });
        return dados.map((d) => d.tags).filter(Boolean);
      };
      if (metodo === "GET")
        return json({ dados: await listarTagsLead() });
      if (metodo === "POST") {
        const corpo = await lerJson(request, 16 * 1024);
        let tagId = corpo?.tag_id;
        if (!tagId && typeof corpo?.nome === "string" && corpo.nome.trim()) {
          const nome = corpo.nome.trim().slice(0, 60);
          const existente = await db.um("tags", { filtros: [{ coluna: "nome", operador: "eq", valor: nome }] });
          tagId = existente?.id || (await db.inserir("tags", { nome, cor: corpo.cor || "#22d3ee" }))?.id;
        }
        if (!ehUuid(tagId))
          return erro(400, "tag_invalida", "Informe tag_id válido ou nome da tag.");
        await db.upsert("lead_tags", [{ lead_id: leadId, tag_id: tagId }], { onConflict: "lead_id,tag_id" });
        return json({ dados: await listarTagsLead() }, 201);
      }
      if (metodo === "DELETE") {
        const tagId = url.searchParams.get("tag_id");
        if (!ehUuid(tagId))
          return erro(400, "tag_invalida", "Informe ?tag_id= válido.");
        await db.delete("lead_tags", [
          { coluna: "lead_id", operador: "eq", valor: leadId },
          { coluna: "tag_id", operador: "eq", valor: tagId }
        ]);
        return json({ dados: await listarTagsLead() });
      }
      return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
    }
    const nomeRecurso = partes[0];
    const recurso = RECURSOS[nomeRecurso];
    if (recurso && partes.length <= 2) {
      if (partes.length === 1) {
        if (metodo === "GET")
          return await listarRecurso(db, recurso, url);
        if (metodo === "POST") {
          const corpo = await lerJson(request);
          return await criarRecurso(db, nomeRecurso, recurso, corpo, ctx);
        }
        return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
      }
      const id = partes[1];
      if (metodo === "GET")
        return json(await buscarPorId(db, recurso, id));
      if (metodo === "PATCH") {
        const corpo = await lerJson(request);
        return await atualizarRecurso(db, nomeRecurso, recurso, id, corpo, ctx);
      }
      if (metodo === "DELETE")
        return await excluirRecurso(db, recurso, id, ctx);
      return erro(405, "metodo_nao_permitido", "Método não permitido nesta rota.");
    }
    return erro(404, "rota_nao_encontrada", "Rota não encontrada.");
  } catch (e) {
    if (e instanceof ErroHttp)
      return erro(e.status, e.codigo, e.message);
    if (e instanceof ErroSupabase) {
      if (e.ehDuplicidade) {
        return erro(409, "duplicado", "Já existe um registro com esse valor único (telefone, e-mail, nome ou atalho).");
      }
      if (e.ehViolacaoFk) {
        return erro(400, "referencia_invalida", "Um dos registros ligados (lead, empresa, etapa...) não existe.");
      }
      if (e.ehCheck)
        return erro(400, "valor_invalido", "Algum valor enviado não é aceito para esse campo.");
      if (e.codigo === "configuracao_pendente")
        return respostaConfigPendente(envsFaltando(env));
      return erro(502, "erro_banco", "O banco de dados não respondeu como esperado. Tente de novo em instantes.");
    }
    if (e && typeof e === "object" && Number.isInteger(e.status) && typeof e.codigo === "string") {
      return erro(e.status, e.codigo, e.message ?? "Erro ao processar a solicitação.");
    }
    return erro(500, "erro_interno", "Erro interno inesperado. Tente de novo em instantes.");
  }
}

// scripts/worker-entry.js
var worker_entry_default = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return onRequest({ request, env, ctx, params: {} });
    }
    return env.ASSETS.fetch(request);
  }
};
export {
  worker_entry_default as default
};
