// Acesso à API REST do Redmine. Somente leitura: nada aqui altera o servidor.

const TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100; // máximo aceito pelo Redmine

export class RedmineError extends Error {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

/** Aceita o que a pessoa colar (até a URL de uma tarefa) e devolve só a raiz do Redmine. */
export function normalizeBaseUrl(input) {
  let text = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;

  let url;
  try {
    url = new URL(text);
  } catch {
    throw new RedmineError('url', 'Endereço inválido. Exemplo: https://redmine.suaempresa.com.br');
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new RedmineError('url', 'O endereço precisa começar com http:// ou https://.');
  }

  const path = url.pathname
    .replace(/\/(projects|issues|activity|users|my|login)(\/.*)?$/, '')
    .replace(/\/+$/, '');
  return url.origin + path;
}

export function originPattern(baseUrl) {
  return `${new URL(baseUrl).origin}/*`;
}

async function getJson({ baseUrl, apiKey }, path, params = {}) {
  const query = new URLSearchParams(params).toString();
  let response;
  try {
    response = await fetch(`${baseUrl}${path}${query ? `?${query}` : ''}`, {
      headers: { 'X-Redmine-API-Key': apiKey, Accept: 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      // Não seguir redirecionamentos evita que a chave vá parar em outro servidor.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new RedmineError('network', 'Não consegui falar com o Redmine. Verifique o endereço, a internet ou a VPN.');
  }

  if (response.type === 'opaqueredirect') {
    throw new RedmineError('redirect', 'O servidor redirecionou para outro endereço. Confira se é http ou https e use o endereço final.');
  }
  if (response.status === 401) {
    throw new RedmineError('auth', 'Chave de API recusada. Copie de novo em "Minha conta" no Redmine.');
  }
  if (response.status === 403) {
    throw new RedmineError('forbidden', 'Acesso negado. A API REST pode estar desativada (Administração > Configurações > API) ou falta permissão no projeto.');
  }
  if (response.status === 404) {
    throw new RedmineError('notfound', 'Não encontrado. Confira o endereço do Redmine e se o projeto ainda existe.');
  }
  if (!response.ok) {
    throw new RedmineError('server', `O Redmine respondeu com erro ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new RedmineError('format', 'A resposta não parece vir da API do Redmine. Confira o endereço.');
  }
}

async function getAll(connection, path, key, params = {}, maxPages = 20) {
  const items = [];
  for (let page = 0; page < maxPages; page++) {
    const data = await getJson(connection, path, { ...params, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
    const batch = data[key] ?? [];
    items.push(...batch);
    if (batch.length === 0 || items.length >= (data.total_count ?? 0)) break;
  }
  return items;
}

export async function getCurrentUser(connection) {
  const { user } = await getJson(connection, '/users/current.json');
  if (!user) throw new RedmineError('format', 'A resposta não parece vir da API do Redmine. Confira o endereço.');
  return { id: user.id, name: [user.firstname, user.lastname].filter(Boolean).join(' ') || user.login };
}

export function getProjects(connection) {
  return getAll(connection, '/projects.json', 'projects');
}

function issueFilter(config) {
  const filter = { project_id: config.projectId, status_id: '*' };
  if (!config.includeSubprojects) filter.subproject_id = '!*';
  return filter;
}

export async function getLatestUpdate(config) {
  const { issues = [] } = await getJson(config, '/issues.json', {
    ...issueFilter(config), sort: 'updated_on:desc', limit: 1,
  });
  return issues[0]?.updated_on ?? null;
}

export function getIssuesUpdatedSince(config, isoDate) {
  return getAll(config, '/issues.json', 'issues', {
    ...issueFilter(config), sort: 'updated_on,id', updated_on: `>=${isoDate}`,
  });
}

/** Devolve null se a tarefa foi excluída ou deixou de ser visível nesse meio tempo. */
export async function getIssueWithHistory(config, id) {
  try {
    const { issue } = await getJson(config, `/issues/${id}.json`, { include: 'journals' });
    return issue ?? null;
  } catch (error) {
    if (error.kind === 'notfound' || error.kind === 'forbidden') return null;
    throw error;
  }
}

/** O histórico traz só ids ("status_id: 1 → 2"); estas listas servem para mostrar nomes. */
export async function getNames(config) {
  let complete = true;
  const load = async (promise) => {
    try {
      return Object.fromEntries((await promise).map(({ id, name }) => [id, name]));
    } catch (error) {
      if (error.kind !== 'forbidden') complete = false;
      return {};
    }
  };
  const members = getAll(config, `/projects/${config.projectId}/memberships.json`, 'memberships')
    .then((list) => list.map((m) => m.user ?? m.group).filter(Boolean));

  const [status, priority, tracker, person] = await Promise.all([
    load(getJson(config, '/issue_statuses.json').then((d) => d.issue_statuses ?? [])),
    load(getJson(config, '/enumerations/issue_priorities.json').then((d) => d.issue_priorities ?? [])),
    load(getJson(config, '/trackers.json').then((d) => d.trackers ?? [])),
    load(members),
  ]);
  return { status, priority, tracker, person, complete };
}
