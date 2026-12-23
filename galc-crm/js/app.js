// Galc CRM — boot, login, shell (sidebar/header), roteador por hash, busca global e badges.
import { api, asList, setUnauthorizedHandler } from './api.js';
import { esc, icon, initials, debounce, toast, toastError, alertHTML } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderLeads, openLeadDrawer } from './views/leads.js';
import { renderEmpresas } from './views/empresas.js';
import { renderPipeline } from './views/pipeline.js';
import { renderInbox } from './views/inbox.js';
import { renderTarefas } from './views/tarefas.js';
import { renderAutomacoes } from './views/automacoes.js';
import { renderConfiguracoes } from './views/configuracoes.js';

const app = document.getElementById('app');
let user = null;
let suppressHashChange = false;
function setHashSilent(h) { suppressHashChange = true; location.hash = h; }

const ROUTES = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard', render: renderDashboard },
  { id: 'leads', label: 'Leads', icon: 'leads', render: renderLeads },
  { id: 'empresas', label: 'Empresas', icon: 'empresas', render: renderEmpresas },
  { id: 'pipeline', label: 'Pipeline', icon: 'pipeline', render: renderPipeline },
  { id: 'whatsapp', label: 'WhatsApp', icon: 'whatsapp', render: renderInbox, badge: 'conversas' },
  { id: 'tarefas', label: 'Tarefas', icon: 'tarefas', render: renderTarefas, badge: 'tarefas' },
  { id: 'automacoes', label: 'Automações', icon: 'automacoes', render: renderAutomacoes },
  { id: 'configuracoes', label: 'Configurações', icon: 'config', render: renderConfiguracoes },
];

function currentRoute() {
  const id = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES.find((r) => r.id === id) || ROUTES[0];
}
function navigate(id) {
  if (location.hash === `#/${id}`) renderRoute();
  else location.hash = `#/${id}`;
}

const ctx = {
  get user() { return user; },
  navigate,
  refreshBadges,
};

async function refreshBadges() {
  if (!user) return;
  try {
    const [atrasadas, conversas] = await Promise.all([
      api.get('/api/tarefas/atrasadas').catch(() => null),
      api.get('/api/conversas', { limit: 100 }).catch(() => null),
    ]);
    const nTarefas = asList(atrasadas).total;
    const nConversas = asList(conversas).dados.reduce((s, c) => s + (Number(c.nao_lidas) || 0), 0);
    setBadge('tarefas', nTarefas, true);
    setBadge('conversas', nConversas, false);
  } catch { /* badges são informativos; a tela mostra o erro real */ }
}
function setBadge(name, count, alert) {
  const el = document.querySelector(`[data-badge="${name}"]`);
  if (!el) return;
  el.hidden = !count;
  el.textContent = count > 99 ? '99+' : String(count);
  el.classList.toggle('alert', Boolean(alert && count));
}

function renderShell() {
  app.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <img src="assets/logo-galc.png" alt="Logo da Galc Sites">
          <div><strong>Galc CRM</strong><span>Galc Sites</span></div>
        </div>
        <nav class="nav" aria-label="Navegação principal">
          ${ROUTES.map((r) => `
            <a href="#/${r.id}" data-nav="${r.id}">${icon(r.icon)}<span>${esc(r.label)}</span>
              ${r.badge ? `<span class="badge badge-count" data-badge="${r.badge}" hidden></span>` : ''}</a>`).join('')}
        </nav>
        <div class="sidebar-foot">${esc(user?.email || '')}</div>
      </aside>
      <div class="main-col">
        <header class="header">
          <h2 data-page-title>Dashboard</h2>
          <div class="search-global" role="search">
            <input type="search" data-global-search placeholder="Buscar lead, empresa ou negócio…"
              aria-label="Busca global" autocomplete="off">
            <div data-search-results></div>
          </div>
          <span class="avatar" title="${esc(user?.email || '')}" aria-label="Conta de ${esc(user?.email || '')}">${esc(initials(user?.email))}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-logout>${icon('logout')} Sair</button>
        </header>
        <main class="content" data-content tabindex="-1"></main>
      </div>
    </div>`;

  app.querySelector('[data-logout]').addEventListener('click', async () => {
    try { await api.post('/api/auth/logout'); } catch { /* sessão local encerra de qualquer forma */ }
    user = null;
    location.hash = '';
    renderLogin();
    toast('Você saiu do Galc CRM.', 'success');
  });

  setupGlobalSearch();
  renderRoute();
  refreshBadges();
}

async function renderRoute() {
  if (!user) return;
  const route = currentRoute();
  document.title = `${route.label} · Galc CRM`;
  const titleEl = app.querySelector('[data-page-title]');
  if (titleEl) titleEl.textContent = route.label;
  app.querySelectorAll('[data-nav]').forEach((a) => {
    const active = a.dataset.nav === route.id;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const content = app.querySelector('[data-content]');
  if (!content) return;
  content.innerHTML = '';
  try {
    await route.render(content, ctx);
  } catch (err) {
    if (err?.status !== 401) toastError(err, 'Erro ao abrir a tela.');
  }
  window.scrollTo({ top: 0 });
}

function setupGlobalSearch() {
  const input = app.querySelector('[data-global-search]');
  const box = app.querySelector('[data-search-results]');
  const close = () => { box.innerHTML = ''; };
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-global')) close();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

  const run = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 2) { close(); return; }
    box.innerHTML = '<div class="search-results"><div class="search-empty">Buscando…</div></div>';
    try {
      const resp = await api.get('/api/busca', { q });
      const leads = Array.isArray(resp?.leads) ? resp.leads : [];
      const empresas = Array.isArray(resp?.empresas) ? resp.empresas : [];
      const negocios = Array.isArray(resp?.negocios) ? resp.negocios : [];
      if (!leads.length && !empresas.length && !negocios.length) {
        box.innerHTML = `<div class="search-results"><div class="search-empty">Nada encontrado para "${esc(q)}".</div></div>`;
        return;
      }
      const group = (label, items, renderItem) => items.length
        ? `<div class="sr-group">${esc(label)}</div>${items.slice(0, 6).map(renderItem).join('')}` : '';
      box.innerHTML = `<div class="search-results" role="listbox" aria-label="Resultados da busca">
        ${group('Leads', leads, (l) => `
          <button type="button" data-sr-lead="${esc(l.id)}"><span>${esc(l.nome_exibicao || 'Sem nome')}</span>
            <span class="sr-sub">${esc(l.empresa || l.telefone || '')}</span></button>`)}
        ${group('Empresas', empresas, (e) => `
          <button type="button" data-sr-route="empresas"><span>${esc(e.nome || 'Sem nome')}</span>
            <span class="sr-sub">${esc(e.area_atuacao || '')}</span></button>`)}
        ${group('Negócios', negocios, (n) => `
          <button type="button" data-sr-route="pipeline"><span>${esc(n.titulo || 'Sem título')}</span>
            <span class="sr-sub">${esc(n.responsavel || '')}</span></button>`)}
      </div>`;
      box.querySelectorAll('[data-sr-route]').forEach((b) =>
        b.addEventListener('click', () => { close(); input.value = ''; navigate(b.dataset.srRoute); }));
      box.querySelectorAll('[data-sr-lead]').forEach((b) =>
        b.addEventListener('click', async () => {
          const lead = leads.find((l) => String(l.id) === String(b.dataset.srLead));
          close();
          input.value = '';
          if (lead) {
            const completo = await api.get(`/api/leads/${encodeURIComponent(lead.id)}`).catch(() => null);
            openLeadDrawer({ ...lead, ...(completo || {}) }, ctx, null);
          }
        }));
    } catch (err) {
      box.innerHTML = `<div class="search-results"><div class="search-empty">${esc(err.message || 'Busca indisponível no momento.')}</div></div>`;
    }
  }, 300);
  input.addEventListener('input', run);
}

function renderLogin(aviso) {
  document.title = 'Entrar · Galc CRM';
  app.innerHTML = `
    <div class="login-wrap">
      <div class="login-card">
        <img class="logo" src="assets/logo-galc.png" alt="Logo da Galc Sites">
        <h1>Galc CRM</h1>
        <p class="sub">Entre para gerenciar leads, pipeline e conversas da Galc Sites.</p>
        ${aviso ? alertHTML(aviso) : ''}
        <form data-login novalidate>
          <label class="field">E-mail
            <input type="email" name="email" required autocomplete="username" placeholder="voce@galcsites.com.br"></label>
          <label class="field">Senha
            <input type="password" name="password" required autocomplete="current-password" placeholder="Sua senha"></label>
          <button type="submit" class="btn btn-primary" style="width:100%;padding:12px">Entrar</button>
          <button type="button" class="btn btn-ghost btn-sm" data-esqueci-senha>Esqueci minha senha</button>
        </form>
        <p class="login-foot">Acesso restrito à equipe Galc Sites.</p>
      </div>
    </div>`;
  const form = app.querySelector('[data-login]');
  form.querySelector('[name=email]').focus();
  form.querySelector('[data-esqueci-senha]').addEventListener('click', async (e) => {
    const email = form.email.value.trim();
    if (!email || !form.email.checkValidity()) {
      toast('Informe seu e-mail no campo acima para receber o link de recuperação.', 'error');
      form.email.focus();
      return;
    }
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const resp = await api.post('/api/auth/recuperar', { email });
      toast(resp?.mensagem || 'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.', 'success');
    } catch (err) {
      toastError(err, 'Não foi possível pedir a recuperação agora.');
    } finally {
      btn.disabled = false;
    }
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Entrando…';
    try {
      await api.post('/api/auth/login', {
        email: form.email.value.trim(),
        password: form.password.value,
      });
      user = await api.get('/api/auth/me');
      if (!location.hash) setHashSilent('#/dashboard');
      renderShell();
      toast(`Bem-vindo${user?.email ? `, ${user.email}` : ''}!`, 'success');
    } catch (err) {
      if (err.code === 'configuracao_pendente' || err.status === 503) {
        renderLogin(err.message || 'O servidor ainda não foi configurado (variáveis de ambiente pendentes). Configure o backend e tente de novo.');
      } else if (err.status === 401 || err.status === 403) {
        toast('E-mail ou senha incorretos. Confira e tente de novo.', 'error');
        btn.disabled = false;
        btn.textContent = 'Entrar';
        form.password.select();
      } else {
        toastError(err, 'Não foi possível entrar agora.');
        btn.disabled = false;
        btn.textContent = 'Entrar';
      }
    }
  });
}

function renderBootError(err) {
  const pending = err?.code === 'configuracao_pendente' || err?.status === 503;
  app.innerHTML = `
    <div class="login-wrap"><div class="login-card" style="text-align:center">
      <img class="logo" src="assets/logo-galc.png" alt="Logo da Galc Sites" style="margin:0 auto 18px">
      <h1>${pending ? 'Configuração pendente' : 'Servidor indisponível'}</h1>
      <p class="sub">${esc(err?.message || 'A API do Galc CRM não respondeu.')}</p>
      <p style="color:var(--muted);font-size:13.5px;margin-bottom:20px">${pending
        ? 'O backend respondeu que faltam variáveis de ambiente (banco de dados e/ou autenticação). Configure no Cloudflare Pages e recarregue.'
        : 'Verifique se o deploy das funções /api está no ar e tente de novo.'}</p>
      <button type="button" class="btn btn-primary" data-retry-boot style="width:100%;padding:12px">${icon('refresh')} Tentar de novo</button>
    </div></div>`;
  app.querySelector('[data-retry-boot]').addEventListener('click', boot);
}

async function boot() {
  try {
    user = await api.get('/api/auth/me');
    if (!user?.email) throw Object.assign(new Error('Sessão não confirmada pelo servidor.'), { status: 401 });
    if (!location.hash) setHashSilent('#/dashboard');
    renderShell();
  } catch (err) {
    user = null;
    if (err.status === 401) renderLogin();
    else renderBootError(err);
  }
}

setUnauthorizedHandler(() => {
  if (user) {
    user = null;
    renderLogin('Sua sessão expirou. Entre de novo para continuar.');
  }
});
window.addEventListener('hashchange', () => {
  if (suppressHashChange) { suppressHashChange = false; return; }
  if (user) renderRoute();
});

boot();
