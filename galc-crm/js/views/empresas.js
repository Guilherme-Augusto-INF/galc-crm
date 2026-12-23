// Empresas — CRUD em tabela com busca e paginação.
import { api, asList } from '../api.js';
import {
  esc, icon, fmtDate, debounce, toast, toastError, formModal, confirmModal,
  skeletonHTML, errorHTML, bindRetry, emptyHTML,
} from '../ui.js';

const state = { q: '', page: 1, limit: 20 };
const nome = (e) => e.nome || e.razao_social || e.nome_fantasia || 'Sem nome';

export async function renderEmpresas(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Empresas</h1>
      <div class="actions"><button type="button" class="btn btn-primary" data-new>${icon('plus')} Nova empresa</button></div>
      <p class="sub">Negócios e clientes pessoa jurídica da Galc Sites.</p></div>
    <div class="toolbar" role="search">
      <input type="search" data-q placeholder="Buscar empresa…" value="${esc(state.q)}" aria-label="Buscar empresas">
    </div>
    <div data-list>${skeletonHTML(5)}</div>`;
  const listEl = container.querySelector('[data-list]');

  async function load() {
    listEl.innerHTML = skeletonHTML(5);
    let resp;
    try {
      resp = asList(await api.list('empresas', { q: state.q, page: state.page, limit: state.limit, order: 'criado_em', dir: 'desc' }));
    } catch (err) {
      listEl.innerHTML = errorHTML(err);
      bindRetry(listEl, load);
      return;
    }
    const { dados, total } = resp;
    const pages = Math.max(1, Math.ceil(total / state.limit));
    if (!dados.length) {
      listEl.innerHTML = state.q
        ? emptyHTML('Nenhuma empresa encontrada', 'Nada bate com essa busca. Tente outro termo ou cadastre a empresa.', 'Nova empresa')
        : emptyHTML('Nenhuma empresa ainda', 'Cadastre a primeira empresa para ligar leads e negócios a ela.', 'Nova empresa');
      listEl.querySelector('[data-empty-action]')?.addEventListener('click', () => openForm(null));
      return;
    }
    listEl.innerHTML = `
      <div class="table-wrap"><table aria-label="Lista de empresas">
        <thead><tr><th>Empresa</th><th>Contato</th><th>Endereço</th><th>Site</th><th>Criada em</th><th></th></tr></thead>
        <tbody>${dados.map((e) => `
          <tr>
            <td><span class="cell-main">${esc(nome(e))}</span>
              ${e.area_atuacao ? `<div class="cell-sub">${esc(e.area_atuacao)}</div>` : ''}</td>
            <td>${esc(e.telefone || '—')}${e.email ? `<div class="cell-sub">${esc(e.email)}</div>` : ''}</td>
            <td>${esc(e.endereco || '—')}</td>
            <td>${e.site ? `<a href="${esc(/^https?:\/\//.test(e.site) ? e.site : `https://${e.site}`)}" target="_blank" rel="noopener noreferrer">${esc(e.site)}</a>` : '—'}</td>
            <td>${esc(fmtDate(e.criado_em))}</td>
            <td><div class="row-actions">
              <button type="button" class="icon-btn" data-edit="${esc(e.id)}" aria-label="Editar ${esc(nome(e))}">${icon('edit')}</button>
              <button type="button" class="icon-btn" data-del="${esc(e.id)}" aria-label="Excluir ${esc(nome(e))}">${icon('trash')}</button>
            </div></td>
          </tr>`).join('')}
        </tbody></table></div>
      <div class="pagination"><span>${esc(total)} empresa(s) · página ${esc(state.page)} de ${esc(pages)}</span>
        <button type="button" class="btn btn-sm" data-prev ${state.page <= 1 ? 'disabled' : ''}>Anterior</button>
        <button type="button" class="btn btn-sm" data-next ${state.page >= pages ? 'disabled' : ''}>Próxima</button></div>`;
    listEl.querySelector('[data-prev]')?.addEventListener('click', () => { state.page -= 1; load(); });
    listEl.querySelector('[data-next]')?.addEventListener('click', () => { state.page += 1; load(); });
    const byId = (id) => dados.find((e) => String(e.id) === String(id));
    listEl.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openForm(byId(b.dataset.edit))));
    listEl.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const emp = byId(b.dataset.del);
        const ok = await confirmModal({
          title: 'Excluir empresa',
          message: `Excluir "${nome(emp)}" definitivamente?`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('empresas', emp.id);
          toast('Empresa excluída.', 'success');
          load();
        } catch (err) { toastError(err); }
      }));
  }

  async function openForm(emp) {
    const isEdit = Boolean(emp?.id);
    await formModal({
      title: isEdit ? 'Editar empresa' : 'Nova empresa',
      submitLabel: isEdit ? 'Salvar alterações' : 'Criar empresa',
      wide: true,
      fields: [
        { name: 'nome', label: 'Nome da empresa', required: true, value: emp ? nome(emp) : '', full: true },
        { name: 'area_atuacao', label: 'Área de atuação', value: emp?.area_atuacao, placeholder: 'Ex.: padaria, clínica, loja…' },
        { name: 'endereco', label: 'Endereço', value: emp?.endereco, placeholder: 'Rua, número, bairro, cidade' },
        { name: 'telefone', label: 'Telefone', type: 'tel', value: emp?.telefone },
        { name: 'email', label: 'E-mail', type: 'email', value: emp?.email },
        { name: 'site', label: 'Site', value: emp?.site, placeholder: 'empresa.com.br', full: true },
        { name: 'observacoes', label: 'Observações', type: 'textarea', value: emp?.observacoes },
      ],
      onSubmit: async (data) => {
        const payload = { ...data };
        Object.keys(payload).forEach((k) => { if (payload[k] === '') payload[k] = null; });
        if (isEdit) await api.update('empresas', emp.id, payload);
        else await api.create('empresas', payload);
        toast(isEdit ? 'Empresa atualizada.' : 'Empresa criada.', 'success');
        load();
      },
    });
  }

  container.querySelector('[data-q]').addEventListener('input', debounce((e) => {
    state.q = e.target.value.trim(); state.page = 1; load();
  }));
  container.querySelector('[data-new]').addEventListener('click', () => openForm(null));
  void ctx;
  await load();
}
