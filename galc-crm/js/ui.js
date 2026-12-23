// Galc CRM — utilidades de UI: escape, formatadores, toast, modal, estados.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// Escape OBRIGATÓRIO para todo dado vindo do banco antes de entrar em HTML.
export function esc(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (c) => ESC[c]);
}

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function fmtMoney(v) {
  const n = Number(v);
  return Number.isFinite(n) ? BRL.format(n) : '—';
}
export function fmtNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('pt-BR') : '—';
}
export function parseDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
export function fmtDate(v) {
  const d = parseDate(v);
  return d ? d.toLocaleDateString('pt-BR') : '—';
}
export function fmtDateTime(v) {
  const d = parseDate(v);
  return d
    ? d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : '—';
}
export function fmtTime(v) {
  const d = parseDate(v);
  return d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
}
export function relTime(v) {
  const d = parseDate(v);
  if (!d) return '';
  const diff = Date.now() - d.getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const days = Math.floor(h / 24);
  if (days < 30) return days === 1 ? 'ontem' : `há ${days} dias`;
  return fmtDate(v);
}
export function initials(text) {
  const parts = String(text || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
}
// Cor vinda do banco só entra em style se for hex válido (anti injeção de CSS).
export function safeColor(v, fallback = '#22d3ee') {
  return /^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : fallback;
}
export function debounce(fn, ms = 320) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
// Valor de input date/datetime-local a partir de ISO.
export function toInputDate(v) {
  const d = parseDate(v);
  if (!d) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function toInputDateTime(v) {
  const d = parseDate(v);
  if (!d) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${toInputDate(v)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
export const isToday = (d) => {
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};

// ---------- ícones SVG (stroke, currentColor) ----------
const ICON_PATHS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  leads: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M18.5 14.9c1.6.8 2.5 2.4 2.5 5.1"/>',
  empresas: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 21v-4h6v4M8 7h2m4 0h2M8 11h2m4 0h2"/>',
  pipeline: '<path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"/>',
  whatsapp: '<path d="M21 12a9 9 0 0 1-13.2 8L3 21l1.1-4.6A9 9 0 1 1 21 12Z"/><path d="M8.5 9.5c.5 2.5 3.5 5.5 6 6l1.5-1.5 2.5 1c-.3 1.5-1.5 2.5-3 2.5-4.5 0-9.5-5-9.5-9.5 0-1.5 1-2.7 2.5-3l1 2.5Z"/>',
  tarefas: '<path d="m4 12.5 4 4L19 5.5"/><path d="m4 19 2.5 2.5L12 16"/>',
  automacoes: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5Z"/>',
  config: '<circle cx="12" cy="12" r="3.2"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8 19l-4 1 1-4Z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  download: '<path d="M12 4v11m0 0 4.5-4.5M12 15 7.5 10.5M4 20h16"/>',
  upload: '<path d="M12 15V4m0 0L7.5 8.5M12 4l4.5 4.5M4 20h16"/>',
  alert: '<path d="M12 3 2.5 20h19Z"/><path d="M12 10v4m0 3.5v.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8.5V8"/>',
  inbox: '<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6Z"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v5h-5"/>',
  chevL: '<path d="m14 6-6 6 6 6"/>',
  chevR: '<path d="m10 6 6 6-6 6"/>',
  send: '<path d="M21 3 10 14M21 3l-6.5 18-4-7.5L3 9.5Z"/>',
  eye: '<path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  play: '<path d="M7 4.5v15l13-7.5Z"/>',
  logout: '<path d="M14 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-5M10 8l-4 4 4 4M6 12h11"/>',
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

// ---------- toast ----------
export function toast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span style="flex:1">${esc(message)}</span><button type="button" aria-label="Fechar aviso">${icon('x')}</button>`;
  el.querySelector('button').addEventListener('click', () => el.remove());
  root.appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 8000 : 4500);
}
export function toastError(err, fallback = 'Algo deu errado. Tente de novo.') {
  toast(err?.message || fallback, 'error');
}

// ---------- modal acessível (Esc fecha, foco preso no modal, devolve o foco) ----------
let lastFocused = null;
export function openModal({ title, bodyHTML, wide = false, onMount, onClose }) {
  lastFocused = document.activeElement;
  const root = document.getElementById('modal-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h2>${esc(title)}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></div>
      <div class="modal-body">${bodyHTML}</div>
    </div>`;
  root.appendChild(backdrop);
  const modal = backdrop.querySelector('.modal');
  const close = () => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    if (lastFocused?.focus) lastFocused.focus();
    if (onClose) onClose();
  };
  function onKey(e) {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') {
      const focusables = modal.querySelectorAll('button:not([disabled]),input,select,textarea,a[href],[tabindex]:not([tabindex="-1"])');
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  backdrop.querySelector('[data-close]').addEventListener('click', close);
  const firstField = modal.querySelector('input:not([type=hidden]),select,textarea');
  (firstField || modal.querySelector('[data-cancel]') || modal.querySelector('[data-close]')).focus();
  if (onMount) onMount(modal, close);
  return { modal, close };
}

export function confirmModal({ title, message, confirmLabel = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const { modal, close } = openModal({
      title, onClose: () => done(false),
      bodyHTML: `<p style="color:var(--muted)">${esc(message)}</p>
        <div class="modal-foot" style="padding:20px 0 0">
          <button type="button" class="btn" data-cancel>Cancelar</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok>${esc(confirmLabel)}</button>
        </div>`,
    });
    modal.querySelector('[data-cancel]').addEventListener('click', () => { done(false); close(); });
    modal.querySelector('[data-ok]').addEventListener('click', () => { done(true); close(); });
  });
}

// Formulário em modal: fields = [{name,label,type,options,value,required,full,hint,step,min}]
// Retorna Promise<objeto|null> (null = cancelado). onSubmit pode lançar erro → modal fica aberto.
export function formModal({ title, fields, submitLabel = 'Salvar', wide = false, onSubmit }) {
  return new Promise((resolve) => {
    const fieldHTML = fields.map((f) => {
      const val = f.value ?? '';
      let control;
      if (f.type === 'select') {
        const opts = [...(f.options || [])];
        if (val !== '' && val != null && !opts.some((o) => String(typeof o === 'object' ? o.value : o) === String(val))) {
          opts.unshift({ value: val, label: String(val) });
        }
        control = `<select name="${esc(f.name)}" ${f.required ? 'required' : ''}>
          ${opts.map((o) => {
            const v = typeof o === 'object' ? o.value : o;
            const l = typeof o === 'object' ? o.label : o;
            return `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`;
          }).join('')}</select>`;
      } else if (f.type === 'textarea') {
        control = `<textarea name="${esc(f.name)}" ${f.required ? 'required' : ''} placeholder="${esc(f.placeholder || '')}">${esc(val)}</textarea>`;
      } else if (f.type === 'checkbox') {
        control = `<span class="check"><input type="checkbox" name="${esc(f.name)}" ${val ? 'checked' : ''}> ${esc(f.checkLabel || 'Sim')}</span>`;
      } else {
        control = `<input type="${esc(f.type || 'text')}" name="${esc(f.name)}" value="${esc(val)}"
          ${f.required ? 'required' : ''} placeholder="${esc(f.placeholder || '')}"
          ${f.step ? `step="${esc(f.step)}"` : ''} ${f.min !== undefined ? `min="${esc(f.min)}"` : ''}
          ${f.type === 'email' ? 'autocomplete="email"' : ''}>`;
      }
      return `<label class="field${f.full || f.type === 'textarea' ? ' full' : ''}">${esc(f.label)}${control}
        ${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</label>`;
    }).join('');
    let settled = false;
    const { modal, close } = openModal({
      title, wide, onClose: () => { if (!settled) { settled = true; resolve(null); } },
      bodyHTML: `<form novalidate><div class="form-grid">${fieldHTML}</div>
        <div class="modal-foot" style="padding:20px 0 0">
          <button type="button" class="btn" data-cancel>Cancelar</button>
          <button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>
        </div></form>`,
    });
    const finish = (v) => { if (!settled) { settled = true; close(); resolve(v); } };
    modal.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    modal.querySelector('form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      if (!form.checkValidity()) { form.reportValidity(); return; }
      const data = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        if (!el) continue;
        if (f.type === 'checkbox') data[f.name] = el.checked;
        else if (f.type === 'number') data[f.name] = el.value === '' ? null : Number(el.value);
        else data[f.name] = el.value.trim();
      }
      const btn = form.querySelector('[type=submit]');
      btn.disabled = true;
      btn.textContent = 'Salvando…';
      try {
        if (onSubmit) await onSubmit(data);
        finish(data);
      } catch (err) {
        toastError(err);
        btn.disabled = false;
        btn.textContent = submitLabel;
      }
    });
  });
}

// Drawer lateral (ficha do lead). Retorna {drawer, close}.
export function openDrawer({ title, bodyHTML, onMount }) {
  lastFocused = document.activeElement;
  const root = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="drawer-backdrop"></div>
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(title)}">${bodyHTML}</aside>`;
  root.appendChild(wrap);
  const drawer = wrap.querySelector('.drawer');
  const close = () => {
    wrap.remove();
    document.removeEventListener('keydown', onKey, true);
    if (lastFocused?.focus) lastFocused.focus();
  };
  function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
  document.addEventListener('keydown', onKey, true);
  wrap.querySelector('.drawer-backdrop').addEventListener('click', close);
  drawer.querySelector('[data-close]')?.addEventListener('click', close);
  drawer.querySelector('[data-close]')?.focus();
  if (onMount) onMount(drawer, close);
  return { drawer, close };
}

// ---------- estados ----------
export function skeletonHTML(rows = 5) {
  return `<div aria-busy="true" aria-label="Carregando">${'<div class="skeleton skeleton-row"></div>'.repeat(rows)}</div>`;
}
export function emptyHTML(title, message, actionLabel, actionAttr = 'data-empty-action') {
  return `<div class="state-box">${icon('inbox').replace('<svg', '<svg class="state-icon"')}
    <h3>${esc(title)}</h3><p>${esc(message)}</p>
    ${actionLabel ? `<button type="button" class="btn btn-primary" ${actionAttr}>${esc(actionLabel)}</button>` : ''}</div>`;
}
export function errorHTML(err) {
  const pending = err?.code === 'configuracao_pendente' || err?.status === 503;
  const title = pending ? 'Configuração pendente no servidor' : 'Não foi possível carregar';
  const msg = err?.message || 'O servidor não respondeu. Tente de novo em instantes.';
  return `<div class="state-box error">${icon('alert').replace('<svg', '<svg class="state-icon"')}
    <h3>${esc(title)}</h3><p>${esc(msg)}</p>
    <button type="button" class="btn btn-primary" data-retry>${icon('refresh')} Tentar de novo</button></div>`;
}
export function bindRetry(container, fn) {
  container.querySelector('[data-retry]')?.addEventListener('click', fn);
}
export function alertHTML(message, kind = 'warn') {
  return `<div class="alert-box${kind === 'info' ? ' info' : ''}" role="alert">${icon(kind === 'info' ? 'info' : 'alert')}<span>${esc(message)}</span></div>`;
}

const STATUS_BADGES = {
  novo: 'badge-cyan', contatado: 'badge-violet', qualificado: 'badge-amber',
  cliente: 'badge-green', perdido: 'badge-red', inativo: '',
  pendente: 'badge-amber', concluida: 'badge-green', cancelada: '',
  aberta: 'badge-cyan', ganho: 'badge-green',
  baixa: '', media: 'badge-cyan', alta: 'badge-amber', urgente: 'badge-red',
  ativa: 'badge-green', inativa: '',
};
export function badge(value, label) {
  const cls = STATUS_BADGES[String(value || '').toLowerCase()] ?? '';
  return `<span class="badge ${cls}">${esc(label ?? value ?? '—')}</span>`;
}
export function labelize(v) {
  if (!v) return '—';
  const s = String(v).replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
