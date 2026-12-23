// Helpers HTTP das Pages Functions: respostas JSON com headers de segurança,
// leitura de corpo com limite de tamanho e paginação padronizada.

export const HEADERS_SEGURANCA = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

export function json(dados, status = 200, headersExtras = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...HEADERS_SEGURANCA,
      ...headersExtras,
    },
  });
}

// Erro padronizado da API: { erro: 'codigo', mensagem: 'texto para humano' }.
// Nunca inclui stack, segredo ou detalhe interno do banco.
export function erro(status, codigo, mensagem, headersExtras = {}) {
  return json({ erro: codigo, mensagem }, status, headersExtras);
}

export class ErroHttp extends Error {
  constructor(status, codigo, mensagem) {
    super(mensagem);
    this.name = 'ErroHttp';
    this.status = status;
    this.codigo = codigo;
  }
}

// Lê o corpo JSON com limite (padrão 256 KB; importação de CSV pede mais).
// Corpo vazio vira {} (útil em POSTs sem payload, tipo /lida e /logout).
export async function lerJson(request, limiteBytes = 256 * 1024) {
  const texto = await request.text();
  if (new TextEncoder().encode(texto).length > limiteBytes) {
    throw new ErroHttp(413, 'corpo_muito_grande', 'O corpo da requisição passou do limite permitido.');
  }
  if (!texto.trim()) return {};
  let dados;
  try {
    dados = JSON.parse(texto);
  } catch {
    throw new ErroHttp(400, 'json_invalido', 'O corpo da requisição não é um JSON válido.');
  }
  if (dados === null || typeof dados !== 'object' || Array.isArray(dados)) {
    throw new ErroHttp(400, 'json_invalido', 'O corpo da requisição precisa ser um objeto JSON.');
  }
  return dados;
}

// ?page=1&limit=25 — página mínima 1, limite entre 1 e 100.
export function paginacao(url, limitePadrao = 25) {
  const paginaBruta = Number.parseInt(url.searchParams.get('page') ?? '1', 10);
  const limiteBruto = Number.parseInt(url.searchParams.get('limit') ?? String(limitePadrao), 10);
  const pagina = Number.isInteger(paginaBruta) && paginaBruta > 0 ? paginaBruta : 1;
  const limite = Number.isInteger(limiteBruto) ? Math.min(100, Math.max(1, limiteBruto)) : limitePadrao;
  return { pagina, limite, offset: (pagina - 1) * limite };
}

// IP do visitante atrás do Cloudflare (para rate-limit e audit).
export function ipDoPedido(request) {
  return (
    request.headers.get('cf-connecting-ip') ??
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    'desconhecido'
  );
}
