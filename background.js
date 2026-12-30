import { originPattern } from './lib/redmine.js';
import { isHighlighted, isWanted, poll } from './lib/poll.js';

const ALARM = 'check';
const HISTORY_LIMIT = 100;
const MAX_NOTIFICATIONS = 5;
const SUMMARY_ID = 'summary';
const TEST_ID = 'test';

const storage = chrome.storage.local;

// Toda gravação passa por esta fila, para uma não sobrescrever a outra.
let queue = Promise.resolve();
function exclusive(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

// ---------- Checagem ----------

let running = null;
function check() {
  running ??= runCheck().finally(() => { running = null; });
  return running;
}

async function runCheck() {
  const { config, state } = await storage.get(['config', 'state']);
  if (!config) return;

  let result;
  let error = null;
  try {
    if (!(await chrome.permissions.contains({ origins: [originPattern(config.baseUrl)] }))) {
      throw Object.assign(new Error('Falta permissão para acessar o Redmine. Abra as configurações e clique em Conectar.'), { kind: 'permission' });
    }
    result = await poll(config, state);
  } catch (caught) {
    if (!caught.kind) console.error(caught);
    error = { kind: caught.kind ?? 'unknown', message: caught.kind ? caught.message : 'Erro inesperado ao checar o Redmine.' };
  }

  await exclusive(async () => {
    const { config: current, history = [], status } = await storage.get(['config', 'history', 'status']);
    if (current?.rev !== config.rev) return; // configuração mudou no meio da checagem

    if (error) {
      await storage.set({ status: { ...status, error, failures: (status?.failures ?? 0) + 1 } });
      return;
    }
    const fresh = result.events.filter((event) => isWanted(event, config)).map((event) => {
      const highlight = isHighlighted(event, config);
      return { ...event, highlight, title: highlight ? `Atribuída a você: ${event.title}` : event.title, read: false };
    });
    await storage.set({
      state: result.state,
      history: [...fresh.toReversed(), ...history].slice(0, HISTORY_LIMIT),
      status: { checkedAt: Date.now(), error: null, failures: 0 },
    });
    await notify(fresh, config);
  });
  await updateBadge();
}

async function schedule() {
  const { config } = await storage.get('config');
  if (!config) {
    await chrome.alarms.clear(ALARM);
    return;
  }
  const alarm = await chrome.alarms.get(ALARM);
  if (alarm?.periodInMinutes !== config.interval) {
    await chrome.alarms.create(ALARM, { periodInMinutes: config.interval });
  }
}

// ---------- Avisos ----------

function show(id, title, message, contextMessage) {
  return chrome.notifications.create(id, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/128.png'),
    title,
    message,
    contextMessage,
  });
}

async function notify(events, config) {
  let single = events;
  if (events.length > MAX_NOTIFICATIONS) {
    // O que caiu para a pessoa continua com aviso próprio, fora do resumo.
    const highlighted = events.filter((event) => event.highlight);
    single = highlighted.length <= MAX_NOTIFICATIONS ? highlighted : [];
    const grouped = events.filter((event) => !single.includes(event));
    const issues = new Set(grouped.map((event) => event.issueId)).size;
    await show(SUMMARY_ID, `${grouped.length} ${grouped.length === 1 ? 'movimentação' : 'movimentações'} no Redmine`, `Em ${issues} ${issues === 1 ? 'tarefa' : 'tarefas'}. Clique para abrir o projeto.`, config.projectName);
  }
  for (const event of single) {
    await show(event.key, event.title, `${event.actor}: ${event.text}`, event.project);
  }
}

async function updateBadge() {
  const { history = [], status } = await storage.get(['history', 'status']);
  const unread = history.filter((event) => !event.read).length;
  // Uma queda passageira de rede não merece alarme; chave recusada, sim.
  const failing = status?.error && (status.error.kind !== 'network' || status.failures >= 3);

  await chrome.action.setBadgeBackgroundColor({ color: failing ? '#8a5a00' : '#c2362b' });
  await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  await chrome.action.setBadgeText({ text: failing ? '!' : unread > 99 ? '99+' : unread ? String(unread) : '' });
  await chrome.action.setTitle({ title: failing ? `Notificador do Redmine: ${status.error.message}` : 'Notificador do Redmine' });
}

async function markRead(matches) {
  await exclusive(async () => {
    const { history = [] } = await storage.get('history');
    await storage.set({ history: history.map((event) => (matches(event) ? { ...event, read: true } : event)) });
  });
  await updateBadge();
}

async function openEvent(key) {
  const { history = [] } = await storage.get('history');
  const event = history.find((item) => item.key === key);
  if (!event) return;
  await chrome.tabs.create({ url: event.url });
  await markRead((item) => item.key === key);
  await chrome.notifications.clear(key);
}

async function openProject() {
  const { config } = await storage.get('config');
  if (!config) return;
  const query = new URLSearchParams({ set_filter: 1, status_id: '*', sort: 'updated_on:desc' });
  await chrome.tabs.create({ url: `${config.baseUrl}/projects/${config.projectId}/issues?${query}` });
}

// ---------- Configuração ----------

async function saveConfig(next) {
  await exclusive(async () => {
    const { config: old } = await storage.get('config');
    const sameSource = old && ['baseUrl', 'projectId', 'includeSubprojects'].every((key) => old[key] === next[key]);
    if (!sameSource) await storage.remove(['state', 'history']);
    await storage.remove('status');
    await storage.set({ config: { ...next, rev: crypto.randomUUID() } });
    if (old && originPattern(old.baseUrl) !== originPattern(next.baseUrl)) {
      await chrome.permissions.remove({ origins: [originPattern(old.baseUrl)] }).catch(() => {});
    }
  });
  await schedule();
  await running; // uma checagem com a configuração antiga será descartada
  await check();
  return (await storage.get('status')).status;
}

async function disconnect() {
  await exclusive(async () => {
    const { config } = await storage.get('config');
    await storage.clear();
    if (config) await chrome.permissions.remove({ origins: [originPattern(config.baseUrl)] }).catch(() => {});
  });
  await schedule();
  await updateBadge();
}

// ---------- Eventos do Chrome ----------

const handlers = {
  check,
  saveConfig: ({ config }) => saveConfig(config),
  disconnect,
  openEvent: ({ key }) => openEvent(key),
  openProject,
  markAllRead: () => markRead(() => true),
  testNotification: () => show(TEST_ID, 'Os avisos estão funcionando', 'É assim que uma movimentação do Redmine vai aparecer.', 'Notificador do Redmine'),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const handler = handlers[message?.type];
  if (!handler) return false;
  Promise.resolve(handler(message)).then(
    (value) => sendResponse({ ok: true, value }),
    (error) => sendResponse({ ok: false, message: error.message }),
  );
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === ALARM) check(); });

chrome.notifications.onClicked.addListener(async (id) => {
  if (id === SUMMARY_ID) await openProject();
  else if (id !== TEST_ID) await openEvent(id);
  await chrome.notifications.clear(id);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(check);

// O Chrome pode descartar alarmes; garante o agendamento sempre que o worker acorda.
schedule();
updateBadge();
