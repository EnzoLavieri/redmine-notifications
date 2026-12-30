// Transforma o histórico do Redmine em texto legível.

const NOTE_LIMIT = 220;

const SIMPLE_FIELDS = {
  subject: 'Título',
  start_date: 'Início',
  due_date: 'Prazo',
  done_ratio: 'Concluído',
  estimated_hours: 'Tempo estimado',
  parent_id: 'Tarefa pai',
};

// Campos cujo histórico guarda um id: [rótulo, campo na tarefa, lista de nomes]
const REFERENCE_FIELDS = {
  tracker_id: ['Tipo', 'tracker', 'tracker'],
  priority_id: ['Prioridade', 'priority', 'priority'],
  category_id: ['Categoria', 'category', null],
  fixed_version_id: ['Versão', 'fixed_version', null],
  project_id: ['Projeto', 'project', null],
};

export function summarizeNote(note) {
  const lines = note.split(/\r?\n/);
  const own = lines.filter((line) => !line.trimStart().startsWith('>')).join(' ').replace(/\s+/g, ' ').trim();
  const text = own || note.replace(/\s+/g, ' ').trim();
  return text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT - 1).trimEnd()}…` : text;
}

function formatValue(field, value) {
  if (field === 'done_ratio') return `${value}%`;
  if (field === 'estimated_hours') return `${value} h`;
  if (field === 'parent_id') return `#${value}`;
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return date ? `${date[3]}/${date[2]}/${date[1]}` : value;
}

function change(label, from, to) {
  if (from && to) return `${label}: ${from} → ${to}`;
  if (to) return `${label}: ${to}`;
  return `Alterou ${label.toLowerCase()}`;
}

function describeDetail(detail, issue, names) {
  const { property, name, old_value: before, new_value: after } = detail;
  const nameOf = (id, field, list) => {
    if (!id) return null;
    if (list && names[list]?.[id]) return names[list][id];
    return String(issue[field]?.id) === String(id) ? issue[field].name : null;
  };

  if (property === 'attachment') {
    return { type: 'other', text: after ? `Anexou ${after}` : `Removeu o anexo ${before ?? ''}`.trim() };
  }
  if (property === 'relation') {
    return { type: 'other', text: after ? `Relacionou com #${after}` : `Removeu a relação com #${before}` };
  }
  if (property === 'cf') {
    const label = issue.custom_fields?.find((field) => String(field.id) === String(name))?.name ?? 'Campo personalizado';
    return { type: 'other', text: after ? `${label}: ${formatValue(name, String(after))}` : `${label}: vazio` };
  }

  if (name === 'status_id') {
    return { type: 'status', text: change('Status', nameOf(before, 'status', 'status'), nameOf(after, 'status', 'status')) };
  }
  if (name === 'assigned_to_id') {
    if (!after) return { type: 'assignee', text: 'Removeu o responsável' };
    const person = nameOf(after, 'assigned_to', 'person');
    return { type: 'assignee', text: person ? `Atribuiu a ${person}` : 'Trocou o responsável' };
  }
  if (name === 'description') return { type: 'other', text: 'Editou a descrição' };
  if (name === 'is_private') return { type: 'other', text: after === '1' ? 'Tornou privada' : 'Tornou pública' };

  if (REFERENCE_FIELDS[name]) {
    const [label, field, list] = REFERENCE_FIELDS[name];
    if (!after) return { type: 'other', text: `${label}: vazio` };
    return { type: 'other', text: change(label, nameOf(before, field, list), nameOf(after, field, list)) };
  }
  if (SIMPLE_FIELDS[name]) {
    const label = SIMPLE_FIELDS[name];
    return { type: 'other', text: after ? `${label}: ${formatValue(name, String(after))}` : `${label}: vazio` };
  }
  return { type: 'other', text: 'Atualizou a tarefa' };
}

/** Devolve { types, text }, ou null quando não há nada visível para contar. */
export function describeJournal(journal, issue, names) {
  const parts = (journal.details ?? []).map((detail) => describeDetail(detail, issue, names));
  if (journal.notes?.trim()) parts.push({ type: 'comment', text: `Comentou: ${summarizeNote(journal.notes)}` });
  if (parts.length === 0) return null;
  return {
    types: [...new Set(parts.map((part) => part.type))],
    text: [...new Set(parts.map((part) => part.text))].join(' · '),
  };
}
