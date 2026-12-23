// auth.test.js — functions/_lib/auth.js (proxy do Supabase Auth).
// Fetch sempre mockado: nenhuma rede real. Cobre login por senha, usuário
// do token, guarda de rota (dono / não-dono / refresh / sem cookies),
// cookies HttpOnly e recuperação sem vazar existência do e-mail.
import { describe, test, expect } from 'bun:test';
import {
  entrarComSenha,
  renovarSessao,
  usuarioDoToken,
  sair,
  pedirRecuperacao,
  autenticar,
  lerCookies,
  montarCookiesSessao,
  limparCookiesSessao,
} from '../functions/_lib/auth.js';

const EMAIL = 'dono@galc.test';
const env = {
  SUPABASE_URL: 'https://projeto-teste.supabase.co/',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_teste',
  OWNER_EMAIL: EMAIL,
};

const SESSAO_DONO = {
  access_token: 'access-dono',
  refresh_token: 'refresh-dono',
  expires_in: 3600,
  user: { email: EMAIL },
};

function jsonResposta(corpo, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Mock de fetch que registra as chamadas e responde pela rota do Auth.
function fetchMock(rotas) {
  const chamadas = [];
  const fn = async (url, opcoes = {}) => {
    const u = new URL(String(url));
    chamadas.push({
      url: u,
      metodo: opcoes.method ?? 'GET',
      headers: opcoes.headers ?? {},
      corpo: opcoes.body ? JSON.parse(opcoes.body) : null,
    });
    for (const [padrao, responder] of Object.entries(rotas)) {
      if (u.pathname + u.search === padrao || u.pathname === padrao) {
        return typeof responder === 'function' ? responder(u, opcoes) : responder;
      }
    }
    return jsonResposta({ erro: 'rota não mockada' }, 404);
  };
  fn.chamadas = chamadas;
  return fn;
}

function pedidoComCookies(cookie) {
  return new Request('https://crm.test/api/dashboard', {
    headers: cookie ? { cookie } : {},
  });
}

describe('entrarComSenha', () => {
  test('sucesso devolve a sessão e chama o grant password com apikey pública', async () => {
    const fetchFn = fetchMock({ '/auth/v1/token?grant_type=password': jsonResposta(SESSAO_DONO) });
    const sessao = await entrarComSenha(env, EMAIL, 'senha-certa-123', fetchFn);
    expect(sessao.access_token).toBe('access-dono');
    expect(fetchFn.chamadas).toHaveLength(1);
    const chamada = fetchFn.chamadas[0];
    expect(chamada.url.origin).toBe('https://projeto-teste.supabase.co');
    expect(chamada.headers.apikey).toBe('sb_publishable_teste');
    expect(chamada.corpo).toEqual({ email: EMAIL, password: 'senha-certa-123' });
  });

  test('senha errada (400) devolve null, sem lançar', async () => {
    const fetchFn = fetchMock({
      '/auth/v1/token?grant_type=password': jsonResposta({ error: 'invalid_grant' }, 400),
    });
    expect(await entrarComSenha(env, EMAIL, 'errada', fetchFn)).toBeNull();
  });

  test('erro de rede lança 502 auth_indisponivel', async () => {
    const fetchFn = async () => { throw new Error('rede caiu'); };
    await expect(entrarComSenha(env, EMAIL, 'x', fetchFn)).rejects.toMatchObject({
      status: 502,
      codigo: 'auth_indisponivel',
    });
  });

  test('5xx do Auth lança 502 auth_indisponivel', async () => {
    const fetchFn = fetchMock({ '/auth/v1/token?grant_type=password': jsonResposta({}, 503) });
    await expect(entrarComSenha(env, EMAIL, 'x', fetchFn)).rejects.toMatchObject({ status: 502 });
  });
});

describe('renovarSessao', () => {
  test('refresh válido devolve sessão nova', async () => {
    const fetchFn = fetchMock({ '/auth/v1/token?grant_type=refresh_token': jsonResposta(SESSAO_DONO) });
    const sessao = await renovarSessao(env, 'refresh-dono', fetchFn);
    expect(sessao.refresh_token).toBe('refresh-dono');
    expect(fetchFn.chamadas[0].corpo).toEqual({ refresh_token: 'refresh-dono' });
  });

  test('refresh inválido (401) devolve null', async () => {
    const fetchFn = fetchMock({ '/auth/v1/token?grant_type=refresh_token': jsonResposta({}, 401) });
    expect(await renovarSessao(env, 'refresh-morto', fetchFn)).toBeNull();
  });
});

describe('usuarioDoToken', () => {
  test('200 devolve o usuário, com Bearer no header', async () => {
    const fetchFn = fetchMock({ '/auth/v1/user': jsonResposta({ email: EMAIL }) });
    const usuario = await usuarioDoToken(env, 'access-dono', fetchFn);
    expect(usuario.email).toBe(EMAIL);
    expect(fetchFn.chamadas[0].headers.Authorization).toBe('Bearer access-dono');
    expect(fetchFn.chamadas[0].headers.apikey).toBe('sb_publishable_teste');
  });

  test('401 devolve null', async () => {
    const fetchFn = fetchMock({ '/auth/v1/user': jsonResposta({}, 401) });
    expect(await usuarioDoToken(env, 'access-expirado', fetchFn)).toBeNull();
  });
});

describe('cookies de sessão', () => {
  test('montar: galc_access com Max-Age do expires_in e galc_refresh de 30 dias, ambos HttpOnly/Secure/SameSite=Lax', () => {
    const cookies = montarCookiesSessao({ ...SESSAO_DONO, expires_in: 1800 });
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain('galc_access=access-dono');
    expect(cookies[0]).toContain('Max-Age=1800');
    expect(cookies[1]).toContain('galc_refresh=refresh-dono');
    expect(cookies[1]).toContain(`Max-Age=${30 * 24 * 60 * 60}`);
    for (const cookie of cookies) {
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('SameSite=Lax');
      expect(cookie).toContain('Path=/');
    }
  });

  test('montar: expires_in acima de 1h é limitado ao teto', () => {
    const [access] = montarCookiesSessao({ ...SESSAO_DONO, expires_in: 999999 });
    expect(access).toContain('Max-Age=3600');
  });

  test('limpar: zera access, refresh e o cookie antigo', () => {
    const cookies = limparCookiesSessao();
    expect(cookies).toHaveLength(3);
    expect(cookies[0]).toContain('galc_access=;');
    expect(cookies[1]).toContain('galc_refresh=;');
    expect(cookies[2]).toContain('galc_sessao=;');
    for (const cookie of cookies) expect(cookie).toContain('Max-Age=0');
  });

  test('lerCookies extrai access e refresh do header', () => {
    const pedido = pedidoComCookies('outro=1; galc_access=abc.def; galc_refresh=xyz');
    expect(lerCookies(pedido)).toEqual({ access: 'abc.def', refresh: 'xyz' });
    expect(lerCookies(pedidoComCookies(null))).toEqual({ access: null, refresh: null });
  });
});

describe('autenticar (guarda de rota)', () => {
  test('access válido do dono entra sem cookies novos', async () => {
    const fetchFn = fetchMock({ '/auth/v1/user': jsonResposta({ email: EMAIL }) });
    const resultado = await autenticar(pedidoComCookies('galc_access=access-dono'), env, fetchFn);
    expect(resultado).toEqual({ email: EMAIL, cookies: [] });
  });

  test('access expirado + refresh válido renova e devolve cookies novos', async () => {
    const fetchFn = fetchMock({
      '/auth/v1/user': jsonResposta({}, 401),
      '/auth/v1/token?grant_type=refresh_token': jsonResposta({
        ...SESSAO_DONO,
        access_token: 'access-novo',
        refresh_token: 'refresh-novo',
      }),
    });
    const resultado = await autenticar(
      pedidoComCookies('galc_access=access-expirado; galc_refresh=refresh-dono'),
      env,
      fetchFn,
    );
    expect(resultado.email).toBe(EMAIL);
    expect(resultado.cookies[0]).toContain('galc_access=access-novo');
    expect(resultado.cookies[1]).toContain('galc_refresh=refresh-novo');
  });

  test('usuário que não é o dono não entra (access válido de outro)', async () => {
    const fetchFn = fetchMock({ '/auth/v1/user': jsonResposta({ email: 'outra@pessoa.test' }) });
    const resultado = await autenticar(pedidoComCookies('galc_access=access-outro'), env, fetchFn);
    expect(resultado).toBeNull();
  });

  test('refresh de outro usuário é revogado e recusado', async () => {
    const fetchFn = fetchMock({
      '/auth/v1/token?grant_type=refresh_token': jsonResposta({
        access_token: 'access-outro',
        refresh_token: 'refresh-outro',
        expires_in: 3600,
        user: { email: 'outra@pessoa.test' },
      }),
      '/auth/v1/logout': jsonResposta({}),
    });
    const resultado = await autenticar(pedidoComCookies('galc_refresh=refresh-outro'), env, fetchFn);
    expect(resultado).toBeNull();
    expect(fetchFn.chamadas.some((c) => c.url.pathname === '/auth/v1/logout')).toBe(true);
  });

  test('sem cookies devolve null sem chamar o Auth', async () => {
    const fetchFn = fetchMock({});
    expect(await autenticar(pedidoComCookies(null), env, fetchFn)).toBeNull();
    expect(fetchFn.chamadas).toHaveLength(0);
  });

  test('dono com caixa diferente no OWNER_EMAIL continua entrando', async () => {
    const fetchFn = fetchMock({ '/auth/v1/user': jsonResposta({ email: EMAIL }) });
    const resultado = await autenticar(
      pedidoComCookies('galc_access=access-dono'),
      { ...env, OWNER_EMAIL: '  Dono@Galc.Test ' },
      fetchFn,
    );
    expect(resultado.email).toBe(EMAIL);
  });
});

describe('sair e pedirRecuperacao', () => {
  test('sair chama o logout com Bearer e nunca lança, mesmo com rede fora', async () => {
    const fetchFn = fetchMock({ '/auth/v1/logout': jsonResposta({}) });
    await sair(env, 'access-dono', fetchFn);
    expect(fetchFn.chamadas[0].headers.Authorization).toBe('Bearer access-dono');
    await sair(env, 'access-dono', async () => { throw new Error('rede caiu'); });
    await sair(env, null, fetchFn); // sem token: nem chama
    expect(fetchFn.chamadas).toHaveLength(1);
  });

  test('pedirRecuperacao manda redirect_to codificado', async () => {
    const fetchFn = fetchMock({ '/auth/v1/recover': jsonResposta({}) });
    const ok = await pedirRecuperacao(env, EMAIL, 'https://crm.test/redefinir-senha.html', fetchFn);
    expect(ok).toBe(true);
    expect(fetchFn.chamadas[0].url.searchParams.get('redirect_to')).toBe(
      'https://crm.test/redefinir-senha.html',
    );
    expect(fetchFn.chamadas[0].corpo).toEqual({ email: EMAIL });
  });

  test('pedirRecuperacao não vaza: 4xx (usuário inexistente) é ok silencioso', async () => {
    const fetchFn = fetchMock({ '/auth/v1/recover': jsonResposta({ msg: 'user not found' }, 422) });
    expect(
      await pedirRecuperacao(env, 'ninguem@teste.dev', 'https://crm.test/redefinir-senha.html', fetchFn),
    ).toBe(true);
  });
});
