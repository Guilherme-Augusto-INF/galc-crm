// Galc CRM — página de redefinir senha (link do e-mail de recuperação).
//
// O Supabase Auth manda o usuário para cá com o token no fragmento da URL
// (#access_token=...&type=recovery). O fragmento nunca vai ao servidor:
// esta página lê o token, busca a config pública em /api/auth/config e
// troca a senha direto no Auth (PUT /auth/v1/user). Depois do sucesso, o
// token sai da barra de endereços e o login volta a ser pela tela normal.
import { esc, toast } from './ui.js';

const conteudo = document.querySelector('[data-conteudo]');
const sub = document.querySelector('[data-sub]');

function mostrarMensagem(texto, { sucesso = false } = {}) {
  sub.textContent = sucesso ? 'Senha alterada com sucesso.' : 'Não deu para redefinir a senha.';
  conteudo.innerHTML = `
    <p style="color:var(--muted);font-size:14px;margin-bottom:20px">${esc(texto)}</p>
    <a href="/" class="btn btn-primary" style="width:100%;padding:12px;text-decoration:none">Ir para o login</a>`;
}

function mostrarFormulario(accessToken, config) {
  conteudo.innerHTML = `
    <form data-redefinir novalidate>
      <label class="field">Nova senha
        <input type="password" name="password" required minlength="10"
          autocomplete="new-password" placeholder="Pelo menos 10 caracteres"></label>
      <label class="field">Confirme a nova senha
        <input type="password" name="confirmacao" required minlength="10"
          autocomplete="new-password" placeholder="Repita a senha nova"></label>
      <button type="submit" class="btn btn-primary" style="width:100%;padding:12px">Salvar senha nova</button>
    </form>`;
  const form = conteudo.querySelector('[data-redefinir]');
  form.password.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const senha = form.password.value;
    if (senha.length < 10) {
      toast('A senha precisa ter pelo menos 10 caracteres.', 'error');
      form.password.focus();
      return;
    }
    if (senha !== form.confirmacao.value) {
      toast('As senhas não conferem. Confira e tente de novo.', 'error');
      form.confirmacao.select();
      return;
    }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Salvando…';
    try {
      const resposta = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
        method: 'PUT',
        headers: {
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password: senha }),
      });
      if (!resposta.ok) {
        const dados = await resposta.json().catch(() => null);
        throw new Error(dados?.msg || dados?.message || `Erro ${resposta.status} ao trocar a senha.`);
      }
      // Tira o token da barra de endereços/histórico.
      history.replaceState(null, '', location.pathname);
      mostrarMensagem('Pronto! Entre com a senha nova na tela de login.', { sucesso: true });
    } catch (err) {
      toast(err.message || 'Não foi possível trocar a senha agora.', 'error');
      btn.disabled = false;
      btn.textContent = 'Salvar senha nova';
    }
  });
}

async function iniciar() {
  const fragmento = new URLSearchParams(location.hash.replace(/^#/, ''));
  const accessToken = fragmento.get('access_token');
  if (!accessToken) {
    mostrarMensagem(
      'Este link de recuperação está inválido ou expirou. Volte ao login, use "Esqueci minha senha" e abra o link mais recente do e-mail.',
    );
    return;
  }
  let config;
  try {
    const resposta = await fetch('/api/auth/config', { credentials: 'same-origin' });
    config = await resposta.json().catch(() => null);
    if (!resposta.ok || !config?.supabaseUrl || !config?.publishableKey) {
      throw new Error('config');
    }
  } catch {
    mostrarMensagem(
      'O servidor ainda não foi configurado para redefinir senhas. Tente de novo em instantes ou fale com o responsável pelo sistema.',
    );
    return;
  }
  mostrarFormulario(accessToken, config);
}

iniciar();
