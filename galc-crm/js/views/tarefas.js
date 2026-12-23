// Tarefas — grupos (atrasadas/hoje/próximas/concluídas), CRUD e calendário mensal.
import { api, asList } from '../api.js';
import {
  esc, icon, badge, labelize, fmtDate, fmtDateTime, toInputDateTime, parseDate, isToday,
  toast, toastError, formModal, confirmModal, skeletonHTML, errorHTML, bindRetry, emptyHTML,
} from '../ui.js';

const PRIORIDADES = ['baixa', 'media', 'alta', 'urgente'];
let calCursor = new Date();
let selectedDay = null; // 'YYYY-MM-DD'

export async function renderTarefas(container, ctx) {
  container.innerHTML = `
    <div class="page-head"><h1>Tarefas</h1>
      <div class="actions"><button type="button" class="btn btn-primary" data-new>${icon('plus')} Nova tarefa</button></div>
      <p class="sub">Follow-ups e compromissos de venda, com prazo e prioridade.</p></div>
    <div class="grid-2" style="grid-template-columns:1.5fr 1fr">
      <div data-groups>${skeletonHTML(5)}</div>
      <div style="display:grid;gap:16px">
        <section class="calendar" data-calendar aria-label="Calendário de tarefas"></section>
        <section data-day></section>
      </div>
    </div>`;
  const groupsEl = container.querySelector('[data-groups]');
  const calEl = container.querySelector('[data-calendar]');
  const dayEl = container.querySelector('[data-day]');
  let tarefas = [];
  let leads = [];

  async function load() {
    groupsEl.innerHTML = skeletonHTML(5);
    try {
      const [tResp, lResp] = await Promise.all([
        api.list('tarefas', { limit: 100, order: 'prazo', dir: 'asc' }),
        api.list('leads', { limit: 100, order: 'nome_exibicao', dir: 'asc' }).catch(() => null),
      ]);
      tarefas = asList(tResp).dados;
      leads = asList(lResp).dados;
      draw();
    } catch (err) {
      groupsEl.innerHTML = errorHTML(err);
      bindRetry(groupsEl, load);
      calEl.innerHTML = '';
    }
  }

  const leadNome = (t) =>
    t.leads?.nome_exibicao || leads.find((l) => String(l.id) === String(t.lead_id))?.nome_exibicao || null;

  function taskHTML(t) {
    const prazo = parseDate(t.prazo);
    const overdue = prazo && prazo < new Date() && t.status === 'pendente';
    return `<div class="task-item${t.status === 'concluida' ? ' done' : ''}">
      <input type="checkbox" class="t-check" data-toggle="${esc(t.id)}" ${t.status === 'concluida' ? 'checked' : ''}
        aria-label="Marcar '${esc(t.titulo || 'tarefa')}' como ${t.status === 'concluida' ? 'pendente' : 'concluída'}">
      <div class="t-main">
        <div class="t-title">${esc(t.titulo || 'Tarefa sem título')}</div>
        ${t.descricao ? `<div style="color:var(--muted);font-size:13.5px">${esc(t.descricao)}</div>` : ''}
        <div class="t-meta">
          ${prazo ? `<span class="${overdue ? 'overdue' : ''}">${overdue ? 'Atrasada · ' : ''}${esc(fmtDateTime(t.prazo))}</span>` : '<span>Sem prazo</span>'}
          ${badge(t.prioridade || 'media', labelize(t.prioridade || 'media'))}
          ${leadNome(t) ? `<span>Lead: ${esc(leadNome(t))}</span>` : ''}
          ${t.responsavel ? `<span>${esc(t.responsavel)}</span>` : ''}
        </div>
      </div>
      <button type="button" class="icon-btn" data-edit="${esc(t.id)}" aria-label="Editar tarefa">${icon('edit')}</button>
      <button type="button" class="icon-btn" data-del="${esc(t.id)}" aria-label="Excluir tarefa">${icon('trash')}</button>
    </div>`;
  }

  function bindTaskActions(root) {
    const byId = (id) => tarefas.find((t) => String(t.id) === String(id));
    root.querySelectorAll('[data-toggle]').forEach((cb) =>
      cb.addEventListener('change', async () => {
        const t = byId(cb.dataset.toggle);
        try {
          await api.update('tarefas', t.id, { status: cb.checked ? 'concluida' : 'pendente' });
          toast(cb.checked ? 'Tarefa concluída.' : 'Tarefa reaberta.', 'success');
          load();
          ctx.refreshBadges();
        } catch (err) { toastError(err); cb.checked = !cb.checked; }
      }));
    root.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => openTaskForm(byId(b.dataset.edit))));
    root.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const t = byId(b.dataset.del);
        const ok = await confirmModal({
          title: 'Excluir tarefa',
          message: `Excluir "${t?.titulo || 'esta tarefa'}" definitivamente?`,
          confirmLabel: 'Excluir', danger: true,
        });
        if (!ok) return;
        try {
          await api.remove('tarefas', t.id);
          toast('Tarefa excluída.', 'success');
          load();
          ctx.refreshBadges();
        } catch (err) { toastError(err); }
      }));
  }

  function draw() {
    const now = new Date();
    const pendentes = tarefas.filter((t) => t.status === 'pendente');
    const atrasadas = pendentes.filter((t) => { const d = parseDate(t.prazo); return d && d < now && !isToday(d); });
    const hoje = pendentes.filter((t) => { const d = parseDate(t.prazo); return d && isToday(d); });
    const proximas = pendentes.filter((t) => {
      const d = parseDate(t.prazo);
      return !d || (d >= now && !isToday(d));
    });
    const concluidas = tarefas.filter((t) => t.status === 'concluida')
      .sort((a, b) => String(b.prazo || '').localeCompare(String(a.prazo || ''))).slice(0, 20);

    const group = (title, items, badgeCls = '') => items.length ? `
      <section class="task-group"><h3>${esc(title)} <span class="badge ${badgeCls}">${esc(items.length)}</span></h3>
      ${items.map(taskHTML).join('')}</section>` : '';

    groupsEl.innerHTML = tarefas.length
      ? (group('Atrasadas', atrasadas, 'badge-red')
        + group('Hoje', hoje, 'badge-amber')
        + group('Próximas', proximas, 'badge-cyan')
        + group('Concluídas', concluidas, 'badge-green')
        || emptyHTML('Tudo em dia', 'Nenhuma tarefa pendente ou concluída para mostrar.', 'Nova tarefa'))
      : emptyHTML('Nenhuma tarefa ainda', 'Crie a primeira tarefa para não perder nenhum follow-up.', 'Nova tarefa');
    groupsEl.querySelector('[data-empty-action]')?.addEventListener('click', () => openTaskForm(null));
    bindTaskActions(groupsEl);
    drawCalendar();
    drawDay();
  }

  function drawCalendar() {
    const year = calCursor.getFullYear();
    const month = calCursor.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = first.getDay(); // domingo = 0
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysPrev = new Date(year, month, 0).getDate();
    const monthName = calCursor.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const byDay = new Map();
    for (const t of tarefas) {
      const d = parseDate(t.prazo);
      if (!d) continue;
      const k = keyOf(d);
      if (!byDay.has(k)) byDay.set(k, []);
      byDay.get(k).push(t);
    }
    const cells = [];
    for (let i = 0; i < 42; i += 1) {
      let d; let other = false;
      if (i < startOffset) { d = new Date(year, month - 1, daysPrev - startOffset + 1 + i); other = true; }
      else if (i >= startOffset + daysInMonth) { d = new Date(year, month + 1, i - startOffset - daysInMonth + 1); other = true; }
      else d = new Date(year, month, i - startOffset + 1);
      const k = keyOf(d);
      const items = byDay.get(k) || [];
      const dots = items.slice(0, 4).map((t) => {
        const overdue = t.status === 'pendente' && parseDate(t.prazo) < new Date() && !isToday(parseDate(t.prazo));
        return `<i class="${t.status === 'concluida' ? 'done' : overdue ? 'overdue' : ''}"></i>`;
      }).join('');
      cells.push(`<button type="button" class="cal-day${other ? ' other' : ''}${isToday(d) ? ' today' : ''}${selectedDay === k ? ' selected' : ''}"
        data-day="${k}" aria-label="${esc(fmtDate(d))}: ${esc(items.length)} tarefa(s)">${esc(d.getDate())}
        ${items.length ? `<span class="dots">${dots}</span>` : ''}</button>`);
      if (i >= startOffset + daysInMonth && d.getDay() === 6) break;
    }
    calEl.innerHTML = `
      <div class="cal-head">
        <button type="button" class="icon-btn" data-cal-prev aria-label="Mês anterior">${icon('chevL')}</button>
        <h3>${esc(monthName)}</h3>
        <button type="button" class="btn btn-sm btn-ghost" data-cal-today>Hoje</button>
        <button type="button" class="icon-btn" data-cal-next aria-label="Próximo mês">${icon('chevR')}</button>
      </div>
      <div class="cal-grid">
        ${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => `<span class="cal-dow">${d}</span>`).join('')}
        ${cells.join('')}
      </div>`;
    calEl.querySelector('[data-cal-prev]').addEventListener('click', () => {
      calCursor = new Date(year, month - 1, 1); drawCalendar();
    });
    calEl.querySelector('[data-cal-next]').addEventListener('click', () => {
      calCursor = new Date(year, month + 1, 1); drawCalendar();
    });
    calEl.querySelector('[data-cal-today]').addEventListener('click', () => {
      calCursor = new Date(); drawCalendar();
    });
    calEl.querySelectorAll('[data-day]').forEach((b) =>
      b.addEventListener('click', () => {
        selectedDay = selectedDay === b.dataset.day ? null : b.dataset.day;
        drawCalendar();
        drawDay();
      }));
  }

  function drawDay() {
    if (!selectedDay) { dayEl.innerHTML = ''; return; }
    const items = tarefas.filter((t) => {
      const d = parseDate(t.prazo);
      if (!d) return false;
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return k === selectedDay;
    });
    const [y, m, dd] = selectedDay.split('-').map(Number);
    dayEl.innerHTML = `<section class="card" aria-label="Tarefas do dia">
      <h3>Tarefas de ${esc(fmtDate(new Date(y, m - 1, dd)))}
        <button type="button" class="btn btn-sm btn-ghost" data-day-close>Fechar</button></h3>
      ${items.length ? items.map(taskHTML).join('')
        : '<p style="color:var(--muted)">Nenhuma tarefa neste dia.</p>'}
    </section>`;
    dayEl.querySelector('[data-day-close]').addEventListener('click', () => {
      selectedDay = null; drawCalendar(); drawDay();
    });
    bindTaskActions(dayEl);
  }

  async function openTaskForm(tarefa) {
    const isEdit = Boolean(tarefa?.id);
    await formModal({
      title: isEdit ? 'Editar tarefa' : 'Nova tarefa',
      submitLabel: isEdit ? 'Salvar alterações' : 'Criar tarefa',
      fields: [
        { name: 'titulo', label: 'Título', required: true, value: tarefa?.titulo, full: true,
          placeholder: 'Ex.: Enviar proposta para a Padaria Central' },
        { name: 'prazo', label: 'Prazo', type: 'datetime-local', value: toInputDateTime(tarefa?.prazo) },
        { name: 'prioridade', label: 'Prioridade', type: 'select', value: tarefa?.prioridade || 'media',
          options: PRIORIDADES.map((p) => ({ value: p, label: labelize(p) })) },
        { name: 'status', label: 'Status', type: 'select', value: tarefa?.status || 'pendente',
          options: ['pendente', 'concluida', 'cancelada'].map((s) => ({ value: s, label: labelize(s) })) },
        { name: 'lead_id', label: 'Lead relacionado', type: 'select', value: tarefa?.lead_id || '',
          options: [{ value: '', label: 'Sem lead' },
            ...leads.map((l) => ({ value: l.id, label: l.nome_exibicao || 'Sem nome' }))] },
        { name: 'responsavel', label: 'Responsável', value: tarefa?.responsavel },
        { name: 'descricao', label: 'Descrição', type: 'textarea', value: tarefa?.descricao },
      ],
      onSubmit: async (data) => {
        const payload = {
          titulo: data.titulo,
          descricao: data.descricao || null,
          prazo: data.prazo ? new Date(data.prazo).toISOString() : null,
          prioridade: data.prioridade,
          status: data.status,
          lead_id: data.lead_id || null,
          responsavel: data.responsavel || null,
        };
        if (isEdit) await api.update('tarefas', tarefa.id, payload);
        else await api.create('tarefas', payload);
        toast(isEdit ? 'Tarefa atualizada.' : 'Tarefa criada.', 'success');
        load();
        ctx.refreshBadges();
      },
    });
  }

  container.querySelector('[data-new]').addEventListener('click', () => openTaskForm(null));
  await load();
}
