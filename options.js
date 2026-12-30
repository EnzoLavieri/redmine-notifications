import { getCurrentUser, getProjects, normalizeBaseUrl, originPattern } from './lib/redmine.js';

const $ = (id) => document.getElementById(id);
const typeBoxes = [...document.querySelectorAll('input[name="type"]')];

const DEFAULTS = {
  includeSubprojects: false,
  types: ['assigned_to_me', 'created', 'comment', 'status', 'assignee', 'other'],
  ignoreOwn: true,
  onlyMine: false,
  interval: 1,
};

// Endereço e chave já validados, com o usuário dono da chave. Null = conectar de novo.
let connection = null;

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.message ?? 'A extensão não respondeu. Tente de novo.');
  return response.value;
}

function setStatus(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle('error', isError);
}

function fillPreferences(config) {
  $('include-subprojects').checked = config.includeSubprojects;
  $('ignore-own').checked = config.ignoreOwn;
  $('only-mine').checked = config.onlyMine;
  $('interval').value = String(config.interval);
  for (const box of typeBoxes) box.checked = config.types.includes(box.value);
}

function fillProjects(projects, selectedId) {
  const options = projects
    .map(({ id, name, parent }) => ({ id, name, label: parent ? `${parent.name} › ${name}` : name }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'))
    .map(({ id, name, label }) => {
      const option = new Option(label, id, false, id === selectedId);
      option.dataset.name = name;
      return option;
    });
  const placeholder = new Option('Escolha um projeto', '');
  placeholder.disabled = true;
  placeholder.selected = !projects.some(({ id }) => id === selectedId);
  $('project').replaceChildren(placeholder, ...options);
}

async function connect(candidate, selectedId) {
  $('connect').disabled = true;
  setStatus('connect-status', 'Conectando…');
  try {
    const [me, projects] = await Promise.all([getCurrentUser(candidate), getProjects(candidate)]);
    connection = { ...candidate, me };
    fillProjects(projects, selectedId);
    $('config-form').hidden = false;
    setStatus('connect-status', projects.length > 0 ? `Conectado como ${me.name}` : `Conectado como ${me.name}, mas nenhum projeto está visível para você.`);
  } catch (error) {
    setStatus('connect-status', error.message, true);
  } finally {
    $('connect').disabled = false;
  }
}

$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  let candidate;
  try {
    candidate = { baseUrl: normalizeBaseUrl($('base-url').value), apiKey: $('api-key').value.trim() };
  } catch (error) {
    setStatus('connect-status', error.message, true);
    return;
  }
  // Precisa vir antes de qualquer outra espera: o Chrome só mostra o pedido logo após o clique.
  const granted = await chrome.permissions.request({ origins: [originPattern(candidate.baseUrl)] });
  if (!granted) {
    setStatus('connect-status', 'Sem essa permissão a extensão não consegue ler o Redmine. Clique em Conectar e escolha Permitir.', true);
    return;
  }
  $('base-url').value = candidate.baseUrl;
  await connect(candidate, Number($('project').value) || undefined);
});

function connectionEdited() {
  $('http-warning').hidden = !/^\s*http:\/\//i.test($('base-url').value);
  if (!connection) return;
  connection = null;
  $('config-form').hidden = true;
  setStatus('connect-status', 'Clique em Conectar para validar a mudança.');
}
$('base-url').addEventListener('input', connectionEdited);
$('api-key').addEventListener('input', connectionEdited);

$('config-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const types = typeBoxes.filter((box) => box.checked).map((box) => box.value);
  if (types.length === 0) {
    setStatus('save-status', 'Marque pelo menos um tipo de aviso.', true);
    return;
  }

  const option = $('project').selectedOptions[0];
  $('save').disabled = true;
  setStatus('save-status', 'Salvando…');
  try {
    const status = await send({
      type: 'saveConfig',
      config: {
        ...connection,
        projectId: Number(option.value),
        projectName: option.dataset.name,
        includeSubprojects: $('include-subprojects').checked,
        types,
        ignoreOwn: $('ignore-own').checked,
        onlyMine: $('only-mine').checked,
        interval: Number($('interval').value),
      },
    });
    $('disconnect-area').hidden = false;
    if (status?.error) setStatus('save-status', status.error.message, true);
    else setStatus('save-status', `Salvo. Acompanhando ${option.dataset.name}.`);
  } catch (error) {
    setStatus('save-status', error.message, true);
  } finally {
    $('save').disabled = false;
  }
});

$('test').addEventListener('click', async () => {
  try {
    await send({ type: 'testNotification' });
    setStatus('save-status', 'Aviso enviado. Se não apareceu, veja se o Windows está em "Não incomodar" ou com as notificações do Chrome desligadas.');
  } catch (error) {
    setStatus('save-status', error.message, true);
  }
});

$('disconnect').addEventListener('click', async () => {
  if (!confirm('Apagar a chave, as preferências e a lista de movimentações deste navegador?')) return;
  await send({ type: 'disconnect' });
  location.reload();
});

const { config } = await chrome.storage.local.get('config');
fillPreferences(config ?? DEFAULTS);
if (config) {
  $('base-url').value = config.baseUrl;
  $('api-key').value = config.apiKey;
  $('disconnect-area').hidden = false;
  $('http-warning').hidden = !config.baseUrl.startsWith('http://');
  if (await chrome.permissions.contains({ origins: [originPattern(config.baseUrl)] })) {
    await connect({ baseUrl: config.baseUrl, apiKey: config.apiKey }, config.projectId);
  } else {
    setStatus('connect-status', 'Falta permissão para acessar esse endereço. Clique em Conectar.', true);
  }
}
