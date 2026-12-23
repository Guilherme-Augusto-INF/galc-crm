// Regressão 23/12/2026: hash colado na Cloudflare sem o "=" final do
// base64 (padding perdido na cópia) não pode derrubar o login do dono.
import { describe, test, expect } from 'bun:test';
import { gerarHashSenha, verificarSenha } from '../functions/_lib/auth.js';

describe('hash colado com padding perdido', () => {
  test('sem "=" final e com espaços nas pontas ainda verifica', async () => {
    const senha = 'frase-senha-de-teste-456';
    const hash = await gerarHashSenha(senha);
    const colado = `  ${hash.replace(/=+$/, '')}  `;
    expect(await verificarSenha(senha, colado)).toBe(true);
    expect(await verificarSenha('senha-errada-456', colado)).toBe(false);
  });
});
