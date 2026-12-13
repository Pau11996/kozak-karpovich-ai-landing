'use strict';

function animateHeadline() {
  const ending = document.querySelector('.hero-ending');
  const text = ending.querySelector('.hero-text');
  const rest = ending.querySelector('.hero-rest');
  const endings = [text.textContent, 'го бизнеса'];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let current = 0;
  let deleting = true;
  let timer;

  function tick() {
    const suffix = endings[current];
    const length = text.textContent.length + (deleting ? -1 : 1);
    text.textContent = suffix.slice(0, length);
    ending.classList.toggle('is-typing', length !== suffix.length);
    if (length === 0) {
      current = (current + 1) % endings.length;
      deleting = false;
      timer = window.setTimeout(tick, 160);
    } else if (length === suffix.length) {
      deleting = true;
      timer = window.setTimeout(tick, 2400);
    } else {
      timer = window.setTimeout(tick, deleting ? 65 : 105);
    }
    // Keep the entire word in the line layout while its letters are being typed.
    rest.textContent = length === suffix.length ? '' : endings[current].slice(length) + '.';
  }

  function restart() {
    window.clearTimeout(timer);
    current = 0;
    deleting = true;
    text.textContent = endings[0];
    rest.textContent = '';
    ending.classList.remove('is-typing');
    if (!reducedMotion.matches && !document.hidden) timer = window.setTimeout(tick, 2400);
  }

  reducedMotion.addEventListener('change', restart);
  document.addEventListener('visibilitychange', restart);
  restart();
}

animateHeadline();

const menuButton = document.querySelector('.menu-button');
const navigation = document.querySelector('#main-nav');
const chooser = document.querySelector('.chooser');
const tabs = Array.from(chooser.querySelectorAll('[role="tab"]'));
const dialog = document.querySelector('#case-dialog');
const form = document.querySelector('#lead-form');
const topic = form.elements.topic;
const status = form.querySelector('.form-status');
let lastCaseButton = null;

function setMenu(open) {
  navigation.classList.toggle('is-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
}

menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') === 'false'));
navigation.addEventListener('click', event => {
  if (event.target.closest('a')) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuButton.getAttribute('aria-expanded') === 'true') {
    setMenu(false);
    menuButton.focus();
  }
});
document.addEventListener('click', event => {
  if (!event.target.closest('.header')) setMenu(false);
});
window.matchMedia('(max-width: 970px)').addEventListener('change', () => setMenu(false));

function activateTab(selected, focus = false) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
  }
  if (focus) selected.focus();
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateTab(tab));
  tab.addEventListener('keydown', event => {
    const destinations = {
      ArrowDown: (index + 1) % tabs.length,
      ArrowUp: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!(event.key in destinations)) return;
    event.preventDefault();
    activateTab(tabs[destinations[event.key]], true);
  });
});

document.querySelectorAll('.case-open').forEach(button => {
  button.addEventListener('click', () => {
    lastCaseButton = button;
    const template = document.getElementById('case-' + button.dataset.case);
    dialog.querySelector('.dialog-body').replaceChildren(template.content.cloneNode(true));
    dialog.showModal();
    dialog.querySelector('.dialog-close').focus();
  });
});
dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => {
  if (event.target !== dialog) return;
  const bounds = dialog.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
});
dialog.addEventListener('close', () => {
  if (location.hash !== '#contact') lastCaseButton?.focus({preventScroll:true});
});
document.addEventListener('click', event => {
  const link = event.target.closest('a[data-topic]');
  if (!link) return;
  topic.value = link.dataset.topic;
  if (dialog.open) dialog.close();
});

// A stable id makes a retry safe when the server saved the form but the response was lost.
let requestId = null;
const sendButton = form.querySelector('button[type="submit"]');
form.addEventListener('input', () => {
  requestId = null;
  status.textContent = '';
});
const offline = location.protocol === 'file:';
if (offline) {
  sendButton.firstChild.textContent = 'Скачать бриф ';
  status.textContent = 'В файловой версии можно сохранить заполненный бриф на устройство.';
}
function downloadBrief(fields) {
  const body = [
    'Бриф для команды «Козак × Карпович»', '', 'Имя: ' + fields.name,
    'Компания: ' + (fields.company || '—'), 'Контакт: ' + fields.contact,
    'Тема: ' + fields.topic, '', fields.details
  ].join('\n');
  const url = URL.createObjectURL(new Blob(['\ufeff' + body], {type:'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Бриф — Козак и Карпович.txt';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (sendButton.disabled || !form.reportValidity()) return;
  const fields = Object.fromEntries(new FormData(form));
  if (offline) {
    downloadBrief(fields);
    status.textContent = 'Бриф сохранён для передачи команде.';
    return;
  }
  const signature = JSON.stringify(fields);
  if (!requestId || requestId.signature !== signature) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    requestId = {signature, key: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')};
  }
  sendButton.disabled = true;
  form.setAttribute('aria-busy','true');
  status.textContent = 'Отправляем заявку…';
  try {
    const response = await fetch('/api/leads', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...fields, requestId:requestId.key}),
    });
    const result = await response.json();
    if (!response.ok || !result.reference) throw new Error(result.error || 'Не удалось сохранить заявку.');
    form.reset();
    requestId = null;
    status.textContent = 'Заявка ' + result.reference + ' принята. Для ответа используем указанный вами контакт.';
  } catch (error) {
    status.textContent = error.message && !/fetch|JSON|token|load failed/i.test(error.message) ? error.message : 'Связь прервалась. Проверьте соединение и повторите отправку.';
  } finally {
    sendButton.disabled = false;
    form.removeAttribute('aria-busy');
  }
});
