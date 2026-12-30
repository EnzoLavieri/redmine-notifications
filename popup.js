const $ = (id) => document.getElementById(id);
const send = (message) => chrome.runtime.sendMessage(message);

const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });

function formatWhen(value) {
  const date = new Date(value);
  const isToday = date.toDateString() === new Date().toDateString();
  return isToday ? time.format(date) : `${day.format(date)} ${time.format(date)}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function eventItem(event) {
  const button = element('button', event.read ? 'event' : 'event unread');
  const title = element('span', 'title', event.title);
  title.title = event.title;
  button.append(
    element('span', 'dot'),
    title,
    element('span', 'time', formatWhen(event.at)),
    element('span', 'text', `${event.actor}: ${event.text}`),
  );
  if (!event.read) button.setAttribute('aria-description', 'Não lida');
  button.addEventListener('click', async () => {
    await send({ type: 'openEvent', key: event.key });
    window.close();
  });
  const item = document.createElement('li');
  item.append(button);
  return item;
}

async function render() {
  const { config, history = [], status } = await chrome.storage.local.get(['config', 'history', 'status']);
  $('setup').hidden = Boolean(config);
  $('main').hidden = !config;
  if (!config) return;

  $('project').textContent = config.projectName;
  $('checked').textContent = status?.checkedAt ? `Verificado em ${formatWhen(status.checkedAt)}`.replace(/em (\d\d:\d\d)$/, 'às $1') : 'Ainda não verificado';
  $('error').hidden = !status?.error;
  $('error').textContent = status?.error?.message ?? '';
  $('events').replaceChildren(...history.map(eventItem));
  $('empty').hidden = history.length > 0;
  $('mark-all').disabled = history.every((event) => event.read);
}

$('open-setup').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('mark-all').addEventListener('click', () => send({ type: 'markAllRead' }));
$('open-project').addEventListener('click', () => send({ type: 'openProject' }));
$('refresh').addEventListener('click', async () => {
  $('refresh').disabled = true;
  $('checked').textContent = 'Verificando…';
  await send({ type: 'check' });
  $('refresh').disabled = false;
  await render();
});

chrome.storage.onChanged.addListener(render);
render();
