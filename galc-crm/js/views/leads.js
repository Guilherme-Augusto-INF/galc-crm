// Leads — tabela com busca/filtros/ordenação/paginação, CRUD, CSV e ficha completa.
import { api, asList } from '../api.js';
import {
  esc, icon, badge, labelize, fmtDate, fmtDateTime, relTime, debounce, toast, toastError,
  formModal, confirmModal, openDrawer, skeletonHTML, errorHTML, bindRetry, emptyHTML, safeColor,
} from '../ui.js';

export const LEAD_STATUS = ['novo', 'contatado', 'qualificado', 'cliente', 'perdido', 'inativo'];
export const LEAD_ORIGENS = ['site', 'whatsapp', 'instagram', 'google', 'indicacao', 'presencial', 'outro'];

const state = { q: '', status: '', origem: '', page: 1, limit: 20, order: 'criado_em', dir: 'desc' };

export async function renderLeads(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Leads</h1>
      <div class="actions">
        <button type="button" class="btn" data-import>${icon('upload')} Importar CSV</button>
        <button type="button" class="btn" data-export>${icon('download')} Exportar CSV</button>
        <button type="button" class="btn btn-primary" data-new>${icon('plus')} Novo lead</button>
      </div>
      <p class="sub">Contatos e possíveis clientes da Galc Sites.</p></div>
    <div class="toolbar" role="search">
      <input type="search" data-q placeholder="Buscar por nome, telefone, e-mail ou empresa…" value="${esc(state.q)}" aria-label="Buscar leads">
      <select data-status aria-label="Filtrar por status">
        <option value="">Todos os status</option>
        ${LEAD_STATUS.map((s) => `<option value="${s}" ${state.status === s ? 'selected' : ''}>${esc(labelize(s))}</option>`).join('')}
      </select>
      <select data-origem aria-label="Filtrar por origem">
        <option value="">Todas as origens</option>
        ${LEAD_ORIGENS.map((o) => `<option value="${o}" ${state.origem === o ? 'selected' : ''}>${esc(labelize(o))}</option>`).join('')}
      </select>
    </div>
    <div data-list>${skeletonHTML(6)}</div>
    <input type="file" data-file accept=".csv,text/csv" hidden aria-label="Arquivo CSV para importar">`;

  const listEl = container.querySelector('[data-list]');

  async function load() {
    listEl.innerHTML = skeletonHTML(6);
    let resp;
    try {
      resp = asList(await api.list('leads', {
        q: state.q, status: state.status, origem: state.origem,
        page: state.page, limit: state.limit, order: state.order, dir: state.dir,
      }));
    } catch (err) {
      listEl.innerHTML = errorHTML(err);
      bindRetry(listEl, load);
      return;
    }
    const { dados, total } = resp;
    const pages = Math.max(1, Math.ceil(total / state.limit));
    if (!dados.length) {
      const filtered = state.q || state.status || state.origem;
      listEl.innerHTML = filtered
        ? emptyHTML('Nenhum lead encontrado', 'Nenhum lead bate com a busca e os filtros atuais. Limpe os filtros ou cadastre um novo lead.', 'Limpar filtros')
        : emptyHTML('Nenhum lead ainda', 'Cadastre o primeiro lead ou importe uma lista em CSV para começar.', 'Novo lead');
      listEl.querySelector('[data-empty-action]')?.addEventListener('click', () => {
        if (filtered) {
          Object.assign(state, { q: '', status: '', origem: '', page: 1 });
          renderLeads(container, ctx);
        } else openLeadForm(container, ctx, null, load);
      });
      return;
    }
    const arrow = (col) => (state.order === col ? (state.dir === 'asc' ? ' ↑' : ' ↓') : '');
    const sortBtn = (col, label, cls = '') =>
      `<th class="${cls}"><button type="button" class="sort" data-sort="${col}" aria-label="Ordenar por ${esc(label)}">${esc(label)}${arrow(col)}</button></th>`;
    listEl.innerHTML = `
      <div class="table-wrap"><table aria-label="Lista de leads">
        <thead><tr>
          ${sortBtn('nome_exibicao', 'Lead')}
          <th>Contato</th><th>Status</th><th>Origem</th>
          ${sortBtn('score', 'Score', 'num')}
          ${sortBtn('ultimo_contato_em', 'Último contato')}
          ${sortBtn('criado_em', 'Criado em')}
          <th><span class="sr-only" style="position:absolute;left:-9999px">Ações</span></th>
        </tr></thead>
        <tbody>${dados.map((l) => `
          <tr>
            <td><span class="cell-main">${esc(l.nome_exibicao || 'Sem nome')}</span>
              ${l.empresa ? `<div class="cell-sub">${esc(l.empresa)}</div>` : ''}
              ${l.camada ? `<div class="cell-sub">Camada ${esc(l.camada)}</div>` : ''}</td>
            <td>${esc(l.telefone || '—')}${l.email ? `<div class="cell-sub">${esc(l.email)}</div>` : ''}</td>
            <td>${badge(l.status, labelize(l.status))}</td>
            <td>${esc(labelize(l.origem))}</td>
            <td class="num">${l.score == null ? '—' : esc(l.score)}</td>
            <td>${l.ultimo_contato_em ? `${esc(fmtDate(l.ultimo_contato_em))}<div class="cell-sub">${esc(relTime(l.ultimo_contato_em))}</div>` : '—'}</td>
            <td>${esc(fmtDate(l.criado_em))}</td>
            <td><div class="row-actions">
              <button type="button" class="icon-btn" data-view="${esc(l.id)}" aria-label="Abrir ficha de ${esc(l.nome_exibicao || 'lead')}">${icon('eye')}</button>
              <button type="button" class="icon-btn" data-edit="${esc(l.id)}" aria-label="Editar ${esc(l.nome_exibicao || 'lead')}">${icon('edit')}</button>
              <button type="button" class="icon-btn" data-del="${esc(l.id)}" aria-label="Excluir ${esc(l.nome_exibicao || 'lead')}">${icon('trash')}</button>
            </div></td>
          </tr>`).join('')}
        </tbody></table></div>
      <div class="pagination">
        <span>${esc(total)} lead(s) · página ${esc(state.page)} de ${esc(pages)}</span>
        <button type="button" class="btn btn-sm" data-prev ${state.page <= 1 ? 'disabled' : ''}>Anterior</button>
        <button type="button" class="btn btn-sm" data-next ${state.page >= pages ? 'disabled' : ''}>Próxima</button>
      </div>`;

    listEl.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => {
      if (state.order === b.dataset.sort) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      else { state.order = b.dataset.sort; state.dir = 'asc'; }
      load();
    }));
    listEl.querySelector('[data-prev]')?.addEventListener('click', () => { state.page -= 1; load(); });
    listEl.querySelector('[data-next]')?.addEventListener('click', () => { state.page += 1; load(); });
    const byId = (id) => dados.find((l) => String(l.id) === String(id));
    listEl.querySelectorAll('[data-view]').forEach((b) =>
      b.addEventListener('click', () => openLeadDrawer(byId(b.dataset.view), ctx, load)));
    listEl.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openLeadForm(container, ctx, byId(b.dataset.edit), load)));
    listEl.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const lead = byId(b.dataset.del);
        const ok = await confirmModal({
          title: 'Excluir lead',
          message: `Excluir "${lead?.nome_exibicao || 'este lead'}" definitivamente? Negócios, notas e conversas ligados a ele podem ser afetados.`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('leads', lead.id);
          toast('Lead excluído.', 'success');
          load();
          ctx.refreshBadges();
        } catch (err) { toastError(err); }
      }));
  }

  container.querySelector('[data-q]').addEventListener('input', debounce((e) => {
    state.q = e.target.value.trim(); state.page = 1; load();
  }));
  container.querySelector('[data-status]').addEventListener('change', (e) => {
    state.status = e.target.value; state.page = 1; load();
  });
  container.querySelector('[data-origem]').addEventListener('change', (e) => {
    state.origem = e.target.value; state.page = 1; load();
  });
  container.querySelector('[data-new]').addEventListener('click', () => openLeadForm(container, ctx, null, load));
  container.querySelector('[data-export]').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try {
      await api.download('/api/leads/export', 'leads-galc-crm.csv');
      toast('CSV de leads baixado.', 'success');
    } catch (err) { toastError(err, 'Não foi possível exportar os leads.'); }
    e.currentTarget.disabled = false;
  });
  const fileInput = container.querySelector('[data-file]');
  container.querySelector('[data-import]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const csv = await file.text();
      const result = await api.post('/api/leads/import', { csv });
      const importados = result?.importados ?? result?.criados ?? result?.total;
      toast(importados != null
        ? `Importação concluída: ${importados} lead(s) importado(s).`
        : 'Importação concluída.', 'success');
      if (result?.ignorados) toast(`${result.ignorados} linha(s) ignorada(s) (duplicadas ou inválidas).`, 'error');
      if (result?.erros?.length) toast(`${result.erros.length} linha(s) com erro na importação.`, 'error');
      state.page = 1;
      load();
      ctx.refreshBadges();
    } catch (err) { toastError(err, 'Não foi possível importar o CSV.'); }
  });

  await load();
}

async function openLeadForm(container, ctx, lead, reload) {
  const isEdit = Boolean(lead?.id);
  await formModal({
    title: isEdit ? 'Editar lead' : 'Novo lead',
    submitLabel: isEdit ? 'Salvar alterações' : 'Criar lead',
    wide: true,
    fields: [
      { name: 'nome_exibicao', label: 'Nome', required: true, value: lead?.nome_exibicao, placeholder: 'Nome da pessoa ou do negócio' },
      { name: 'empresa', label: 'Empresa', value: lead?.empresa, placeholder: 'Nome da empresa (opcional)' },
      { name: 'telefone', label: 'Telefone / WhatsApp', type: 'tel', required: true, value: lead?.telefone, placeholder: '(11) 99999-9999', hint: 'Obrigatório: é a chave de contato e evita duplicidade.' },
      { name: 'email', label: 'E-mail', type: 'email', value: lead?.email, placeholder: 'contato@empresa.com.br' },
      { name: 'status', label: 'Status', type: 'select', value: lead?.status || 'novo',
        options: LEAD_STATUS.map((s) => ({ value: s, label: labelize(s) })) },
      { name: 'origem', label: 'Origem', type: 'select', value: lead?.origem || 'outro',
        options: LEAD_ORIGENS.map((o) => ({ value: o, label: labelize(o) })) },
      { name: 'responsavel', label: 'Responsável', value: lead?.responsavel, placeholder: 'Quem cuida deste lead' },
      { name: 'score', label: 'Score', type: 'number', min: 0, step: 1, value: lead?.score ?? '', hint: 'Pontuação de prioridade, número inteiro (opcional).' },
      { name: 'camada', label: 'Camada', type: 'number', min: 0, step: 1, value: lead?.camada ?? '', placeholder: 'Ex.: 1, 2, 3 (opcional)' },
      { name: 'observacoes', label: 'Observações', type: 'textarea', value: lead?.observacoes, placeholder: 'Contexto, necessidades, próximos passos…' },
    ],
    onSubmit: async (data) => {
      const payload = { ...data };
      Object.keys(payload).forEach((k) => { if (payload[k] === '') payload[k] = null; });
      if (!payload.nome_exibicao) throw new Error('Informe o nome do lead.');
      try {
        if (isEdit) await api.update('leads', lead.id, payload);
        else await api.create('leads', payload);
      } catch (err) {
        if (err.status === 409) {
          throw new Error(err.message && err.message !== 'Erro 409 ao falar com o servidor.'
            ? err.message
            : 'Já existe um lead com este telefone ou e-mail (duplicidade). Verifique a lista antes de cadastrar de novo.');
        }
        throw err;
      }
      toast(isEdit ? 'Lead atualizado.' : 'Lead criado.', 'success');
      reload();
      ctx.refreshBadges();
    },
  });
  void container;
}

// Ficha do lead: dados + notas (criar) + atividades + tags (leitura).
export async function openLeadDrawer(lead, ctx, reload) {
  if (!lead) return;
  const { drawer } = openDrawer({
    title: `Ficha de ${lead.nome_exibicao || 'lead'}`,
    bodyHTML: `
      <div class="drawer-head">
        <div style="flex:1;min-width:0">
          <h2>${esc(lead.nome_exibicao || 'Sem nome')}</h2>
          <div style="margin-top:7px;display:flex;gap:8px;flex-wrap:wrap">
            ${badge(lead.status, labelize(lead.status))}
            <span class="badge">${esc(labelize(lead.origem))}</span>
            ${lead.score != null ? `<span class="badge badge-cyan">Score ${esc(lead.score)}</span>` : ''}
          </div>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="Fechar ficha">${icon('x')}</button>
      </div>
      <dl class="kv">
        <dt>Empresa</dt><dd>${esc(lead.empresa || '—')}</dd>
        <dt>Telefone</dt><dd>${lead.telefone ? `<a href="tel:${esc(String(lead.telefone).replace(/[^\d+]/g, ''))}">${esc(lead.telefone)}</a>` : '—'}</dd>
        <dt>E-mail</dt><dd>${lead.email ? `<a href="mailto:${esc(lead.email)}">${esc(lead.email)}</a>` : '—'}</dd>
        <dt>Responsável</dt><dd>${esc(lead.responsavel || '—')}</dd>
        <dt>Camada</dt><dd>${esc(lead.camada || '—')}</dd>
        <dt>Último contato</dt><dd>${esc(fmtDateTime(lead.ultimo_contato_em))}</dd>
        <dt>Criado em</dt><dd>${esc(fmtDateTime(lead.criado_em))}</dd>
        <dt>Observações</dt><dd>${esc(lead.observacoes || '—')}</dd>
      </dl>
      <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:24px">
        <button type="button" class="btn btn-sm" data-act="edit">${icon('edit')} Editar</button>
        <button type="button" class="btn btn-sm" data-act="inbox">${icon('whatsapp')} Abrir no WhatsApp</button>
        <button type="button" class="btn btn-sm" data-act="task">${icon('plus')} Nova tarefa</button>
      </div>
      <section><h3>Tags</h3><div data-tags><div class="skeleton skeleton-line" style="width:55%"></div></div></section>
      <section><h3>Notas</h3>
        <div data-notes>${skeletonHTML(2)}</div>
        <form data-note-form style="display:grid;gap:9px;margin-top:6px">
          <textarea name="texto" placeholder="Escreva uma nota sobre este lead…" required aria-label="Nova nota"></textarea>
          <button type="submit" class="btn btn-primary btn-sm" style="justify-self:end">Adicionar nota</button>
        </form>
      </section>
      <section><h3>Atividades</h3><div data-activities>${skeletonHTML(2)}</div></section>`,
  });

  drawer.querySelector('[data-act="edit"]').addEventListener('click', () => {
    openLeadForm(null, ctx, lead, () => { reload?.(); });
  });
  drawer.querySelector('[data-act="inbox"]').addEventListener('click', () => ctx.navigate('whatsapp'));
  drawer.querySelector('[data-act="task"]').addEventListener('click', async () => {
    await formModal({
      title: `Nova tarefa para ${lead.nome_exibicao || 'lead'}`,
      submitLabel: 'Criar tarefa',
      fields: [
        { name: 'titulo', label: 'Título', required: true, full: true, placeholder: 'Ex.: Ligar para apresentar a proposta' },
        { name: 'prazo', label: 'Prazo', type: 'datetime-local' },
        { name: 'prioridade', label: 'Prioridade', type: 'select', value: 'media',
          options: ['baixa', 'media', 'alta', 'urgente'].map((p) => ({ value: p, label: labelize(p) })) },
        { name: 'descricao', label: 'Descrição', type: 'textarea' },
      ],
      onSubmit: async (data) => {
        await api.create('tarefas', {
          titulo: data.titulo, descricao: data.descricao || null,
          prazo: data.prazo ? new Date(data.prazo).toISOString() : null,
          prioridade: data.prioridade, status: 'pendente', lead_id: lead.id,
        });
        toast('Tarefa criada.', 'success');
        ctx.refreshBadges();
      },
    });
  });

  const tagsEl = drawer.querySelector('[data-tags]');
  async function loadTags() {
    try {
      const resp = await api.get(`/api/leads/${encodeURIComponent(lead.id)}/tags`);
      const leadTags = Array.isArray(resp?.dados) ? resp.dados : [];
      tagsEl.innerHTML = `
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${leadTags.length ? leadTags.map((t) =>
            `<span class="tag-chip"><i style="background:${safeColor(t.cor)}"></i>${esc(t.nome)}
              <button type="button" data-tag-remove="${esc(t.id)}" aria-label="Remover tag ${esc(t.nome)}" style="background:none;border:0;color:inherit;cursor:pointer;padding:0 2px">×</button></span>`).join('')
            : '<span style="color:var(--muted);font-size:13.5px">Nenhuma tag associada.</span>'}
        </div>
        <form data-tag-form style="display:flex;gap:8px">
          <input name="nome" placeholder="Nova tag (ex.: quente)" maxlength="60" style="flex:1" aria-label="Nome da nova tag">
          <button type="submit" class="btn btn-sm">Adicionar tag</button>
        </form>`;
      tagsEl.querySelector('[data-tag-form]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const nome = e.target.nome.value.trim();
        if (!nome) return;
        try {
          await api.post(`/api/leads/${encodeURIComponent(lead.id)}/tags`, { nome });
          toast('Tag adicionada.', 'success');
          loadTags();
        } catch (err) { toastError(err); }
      });
      tagsEl.querySelectorAll('[data-tag-remove]').forEach((b) => b.addEventListener('click', async () => {
        try {
          await api.del(`/api/leads/${encodeURIComponent(lead.id)}/tags?tag_id=${encodeURIComponent(b.dataset.tagRemove)}`);
          loadTags();
        } catch (err) { toastError(err); }
      }));
    } catch (err) {
      tagsEl.innerHTML = errorHTML(err);
      bindRetry(tagsEl, loadTags);
    }
  }
  loadTags();

  const notesEl = drawer.querySelector('[data-notes]');
  async function loadNotes() {
    try {
      const resp = asList(await api.list('notas', { lead_id: lead.id, limit: 100, order: 'criado_em', dir: 'desc' }));
      const notas = resp.dados.filter((n) => !n.lead_id || String(n.lead_id) === String(lead.id));
      notesEl.innerHTML = notas.length
        ? notas.map((n) => `<div class="note-item">${esc(n.texto || '')}
            <div class="n-when">${esc(fmtDateTime(n.criado_em))}</div></div>`).join('')
        : '<p style="color:var(--muted);font-size:13.5px;margin-bottom:10px">Nenhuma nota ainda.</p>';
    } catch (err) {
      notesEl.innerHTML = errorHTML(err);
      bindRetry(notesEl, loadNotes);
    }
  }
  drawer.querySelector('[data-note-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const texto = e.target.texto.value.trim();
    if (!texto) return;
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      await api.create('notas', { texto, lead_id: lead.id });
      e.target.reset();
      toast('Nota adicionada.', 'success');
      loadNotes();
    } catch (err) { toastError(err); }
    btn.disabled = false;
  });
  loadNotes();

  const actEl = drawer.querySelector('[data-activities]');
  try {
    const resp = asList(await api.list('atividades', { lead_id: lead.id, limit: 50, order: 'criado_em', dir: 'desc' }));
    const acts = resp.dados.filter((a) => !a.lead_id || String(a.lead_id) === String(lead.id));
    actEl.innerHTML = acts.length
      ? `<div class="feed">${acts.map((a) => `
          <div class="feed-item"><span class="feed-dot"></span>
            <span class="f-main">${esc(a.descricao || a.titulo || labelize(a.tipo) || 'Atividade')}</span>
            <span class="f-when">${esc(relTime(a.criado_em))}</span></div>`).join('')}</div>`
      : '<p style="color:var(--muted);font-size:13.5px">Nenhuma atividade registrada para este lead.</p>';
  } catch (err) {
    actEl.innerHTML = errorHTML(err);
    bindRetry(actEl, () => openLeadDrawer(lead, ctx, reload));
  }
}
