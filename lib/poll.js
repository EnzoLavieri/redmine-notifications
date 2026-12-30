// Descobre o que mudou no projeto desde a última checagem.
//
// O ponto de partida é sempre a data da última atualização informada pelo
// próprio Redmine, e não o relógio do computador, que pode estar adiantado ou
// atrasado. Cada consulta volta um pouco no tempo (OVERLAP_MS) para não perder
// alterações gravadas fora de ordem; `seen` impede avisar duas vezes.

import { getIssueWithHistory, getIssuesUpdatedSince, getLatestUpdate, getNames } from './redmine.js';
import { describeJournal } from './describe.js';

const OVERLAP_MS = 2 * 60_000;
const MAX_ISSUES_PER_POLL = 100;
const PARALLEL_REQUESTS = 4;
const NAMES_TTL_MS = 24 * 3_600_000;
const NAMES_RETRY_MS = 30 * 60_000;

const ASSIGNED_TO_ME = 'assigned_to_me';

const toIso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Responsável no momento da abertura. O histórico guarda só as trocas, com o valor anterior. */
function firstAssigneeId(issue) {
  const change = (issue.journals ?? [])
    .flatMap((journal) => journal.details ?? [])
    .find((detail) => detail.name === 'assigned_to_id');
  return change ? Number(change.old_value) || null : issue.assigned_to?.id ?? null;
}

function eventsOf(issue, config, names) {
  const base = {
    issueId: issue.id,
    title: `#${issue.id} ${issue.subject}`,
    project: issue.project?.name ?? '',
  };
  const url = `${config.baseUrl}/issues/${issue.id}`;
  const isMine = issue.assigned_to?.id === config.me.id;

  const firstId = firstAssigneeId(issue);
  const firstName = names.person[firstId] ?? (issue.assigned_to?.id === firstId ? issue.assigned_to?.name : null);
  const openedForMe = firstId === config.me.id;

  const events = [{
    ...base,
    key: `issue-${issue.id}`,
    at: issue.created_on,
    actor: issue.author?.name ?? 'Alguém',
    actorId: issue.author?.id,
    types: openedForMe ? ['created', ASSIGNED_TO_ME] : ['created'],
    text: `Abriu a tarefa${firstName ? `, atribuída a ${firstName}` : ''}`,
    involvesMe: isMine || openedForMe,
    url,
  }];

  for (const journal of issue.journals ?? []) {
    const description = describeJournal(journal, issue, names);
    if (!description) continue;
    const me = String(config.me.id);
    const reassigned = journal.details?.find((detail) => detail.name === 'assigned_to_id');
    const toMe = reassigned?.new_value === me;
    const leftMe = reassigned?.old_value === me;
    events.push({
      ...base,
      key: `journal-${journal.id}`,
      at: journal.created_on,
      actor: journal.user?.name ?? 'Alguém',
      actorId: journal.user?.id,
      text: description.text,
      types: toMe ? [...description.types, ASSIGNED_TO_ME] : description.types,
      involvesMe: isMine || toMe || leftMe,
      url: `${url}#change-${journal.id}`,
    });
  }
  return events;
}

/** Primeira execução: marca o ponto de partida sem avisar nada do passado. */
async function start(config) {
  const latest = await getLatestUpdate(config);
  const cursor = latest ? Date.parse(latest) : 0;
  // O histórico pode ser gravado até um segundo depois da data da tarefa.
  return { events: [], state: { cursor, floor: latest ? cursor + 1000 : 0, seen: {}, checked: {}, names: null } };
}

export async function poll(config, state) {
  if (!state) return start(config);

  const windowStart = Math.max(state.cursor - OVERLAP_MS, 0);
  const issues = await getIssuesUpdatedSince(config, toIso(windowStart));

  // Uma tarefa sem novidade é relida só mais uma vez: a data do Redmine tem
  // precisão de segundos e duas alterações podem cair no mesmo segundo.
  const timesChecked = (issue) => {
    const entry = state.checked[issue.id];
    return entry?.at === issue.updated_on ? entry.times : 0;
  };
  const pending = issues
    .filter((issue) => timesChecked(issue) < 2)
    .sort((a, b) => timesChecked(a) - timesChecked(b));
  const batch = pending.slice(0, MAX_ISSUES_PER_POLL);
  const backlog = pending.slice(MAX_ISSUES_PER_POLL).some((issue) => timesChecked(issue) === 0);

  let { names } = state;
  if (batch.length > 0 && (!names || Date.now() > names.expires)) {
    const { complete, ...lists } = await getNames(config);
    names = { ...lists, expires: Date.now() + (complete ? NAMES_TTL_MS : NAMES_RETRY_MS) };
  }

  const details = await mapLimited(batch, PARALLEL_REQUESTS, (issue) => getIssueWithHistory(config, issue.id));

  const seen = { ...state.seen };
  const events = [];
  for (const issue of details) {
    if (!issue) continue;
    for (const event of eventsOf(issue, config, names)) {
      const at = Date.parse(event.at);
      if (at <= state.floor || at < windowStart || event.key in seen) continue;
      seen[event.key] = at;
      events.push(event);
    }
  }
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  // Com fila acumulada (ex.: volta das férias) o cursor espera até zerar.
  const newest = issues.reduce((max, issue) => Math.max(max, Date.parse(issue.updated_on)), state.cursor);
  const cursor = backlog ? state.cursor : newest;

  const inBatch = new Set(batch.map((issue) => issue.id));
  const checked = {};
  for (const issue of issues) {
    const times = timesChecked(issue) + (inBatch.has(issue.id) ? 1 : 0);
    if (times > 0) checked[issue.id] = { at: issue.updated_on, times };
  }

  return {
    events,
    state: {
      cursor,
      floor: state.floor,
      seen: Object.fromEntries(Object.entries(seen).filter(([, at]) => at >= cursor - OVERLAP_MS)),
      checked,
      names,
    },
  };
}

/** Aplica as preferências de aviso da pessoa. */
export function isWanted(event, config) {
  if (config.ignoreOwn && event.actorId === config.me.id) return false;
  if (config.onlyMine && !event.involvesMe) return false;
  return event.types.some((type) => config.types.includes(type));
}

/** A tarefa acabou de cair para a pessoa, e ela pediu para ser avisada disso. */
export function isHighlighted(event, config) {
  return event.types.includes(ASSIGNED_TO_ME) && config.types.includes(ASSIGNED_TO_ME);
}
