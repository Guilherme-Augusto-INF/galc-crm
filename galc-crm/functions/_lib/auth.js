// Autenticação do Galc CRM (usuário único: o dono).
//
// - Senha: PBKDF2-SHA256 via WebCrypto. Formato guardado na env
//   OWNER_PASSWORD_HASH:  pbkdf2$<iteracoes>$<saltB64>$<hashB64>
//   (a senha em si nunca fica em lugar nenhum; só o hash vai para a env).
// - Sessão: token assinado com HMAC-SHA256 (SESSION_SECRET):
//   base64url(JSON {sub, exp}) + '.' + base64url(assinatura)
//   Vai num cookie HttpOnly + Secure + SameSite=Lax, 7 dias.
// - Comparações de hash/assinatura em tempo constante.

export const NOME_COOKIE_SESSAO = 'galc_sessao';
export const DURACAO_SESSAO_SEGUNDOS = 7 * 24 * 60 * 60; // 7 dias
const ITERACOES_PADRAO = 210_000;

const codificador = new TextEncoder();
const decodificador = new TextDecoder();

// --- base64 / base64url -----------------------------------------------------

export function paraBase64(bytes) {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario);
}

export function deBase64(texto) {
  // Tolerante a padding "=" perdido ao copiar/colar a env (ex.: hash colado
  // sem o "=" final): completa o preenchimento antes de decodificar.
  const limpo = String(texto).trim();
  const preenchido = limpo + '='.repeat((4 - (limpo.length % 4)) % 4);
  const binario = atob(preenchido);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

export function paraBase64Url(bytes) {
  return paraBase64(bytes).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function deBase64Url(texto) {
  const base64 = texto.replaceAll('-', '+').replaceAll('_', '/');
  const preenchido = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return deBase64(preenchido);
}

// Comparação em tempo constante (não vaza onde os bytes diferem).
function iguaisEmTempoConstante(a, b) {
  if (a.length !== b.length) return false;
  let diferenca = 0;
  for (let i = 0; i < a.length; i++) diferenca |= a[i] ^ b[i];
  return diferenca === 0;
}

// --- senha (PBKDF2-SHA256) --------------------------------------------------

async function derivarSenha(senha, salt, iteracoes) {
  const chave = await crypto.subtle.importKey('raw', codificador.encode(senha), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iteracoes },
    chave,
    256,
  );
  return new Uint8Array(bits);
}

// Gera o hash no formato da env. (Usado uma vez, fora da Function, para
// montar OWNER_PASSWORD_HASH; fica aqui para o formato ter uma fonte só.)
export async function gerarHashSenha(senha, iteracoes = ITERACOES_PADRAO) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivarSenha(senha, salt, iteracoes);
  return `pbkdf2$${iteracoes}$${paraBase64(salt)}$${paraBase64(hash)}`;
}

export async function verificarSenha(senha, hashArmazenado) {
  try {
    const partes = String(hashArmazenado ?? '').trim().split('$');
    if (partes.length !== 4 || partes[0] !== 'pbkdf2') return false;
    const iteracoes = Number.parseInt(partes[1], 10);
    if (!Number.isInteger(iteracoes) || iteracoes < 1_000 || iteracoes > 2_000_000) return false;
    const salt = deBase64(partes[2]);
    const esperado = deBase64(partes[3]);
    const calculado = await derivarSenha(String(senha ?? ''), salt, iteracoes);
    return iguaisEmTempoConstante(calculado, esperado);
  } catch {
    return false;
  }
}

// --- sessão (HMAC-SHA256) ---------------------------------------------------

async function assinar(segredo, mensagem) {
  const chave = await crypto.subtle.importKey(
    'raw',
    codificador.encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const assinatura = await crypto.subtle.sign('HMAC', chave, codificador.encode(mensagem));
  return new Uint8Array(assinatura);
}

export async function criarSessao(email, segredo, duracaoSegundos = DURACAO_SESSAO_SEGUNDOS) {
  const payload = {
    sub: email,
    exp: Math.floor(Date.now() / 1000) + duracaoSegundos,
  };
  const corpo = paraBase64Url(codificador.encode(JSON.stringify(payload)));
  const assinatura = paraBase64Url(await assinar(segredo, corpo));
  return `${corpo}.${assinatura}`;
}

// Retorna { email } se o token é válido e não expirou; senão null.
export async function verificarSessao(token, segredo) {
  try {
    if (!token || !segredo) return null;
    const [corpo, assinatura] = String(token).split('.');
    if (!corpo || !assinatura) return null;
    const esperada = await assinar(segredo, corpo);
    if (!iguaisEmTempoConstante(deBase64Url(assinatura), esperada)) return null;
    const payload = JSON.parse(decodificador.decode(deBase64Url(corpo)));
    if (!payload?.sub || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return { email: payload.sub };
  } catch {
    return null;
  }
}

// --- cookies ----------------------------------------------------------------

export function montarCookieSessao(token, duracaoSegundos = DURACAO_SESSAO_SEGUNDOS) {
  return `${NOME_COOKIE_SESSAO}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${duracaoSegundos}`;
}

export function limparCookieSessao() {
  return `${NOME_COOKIE_SESSAO}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

export function lerCookie(request, nome = NOME_COOKIE_SESSAO) {
  const cabecalho = request.headers.get('cookie') ?? '';
  for (const parte of cabecalho.split(';')) {
    const [chave, ...resto] = parte.trim().split('=');
    if (chave === nome) return resto.join('=') || null;
  }
  return null;
}
