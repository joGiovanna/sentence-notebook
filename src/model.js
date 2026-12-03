export const SCHEMA_VERSION = 1;
export const MAX_BYTES = 900_000;
export const STATUSES = {
  stuck: '仍然卡住',
  thinking: '需要推导',
  fluent: '已经顺畅',
};
export const TEXT_FIELDS = ['original', 'pattern', 'misreading', 'insight', 'explanation', 'examples', 'source'];

export function newRecord(original = '', pattern = '') {
  const now = new Date().toISOString();
  return {
    id: globalThis.crypto.randomUUID(), original, pattern, misreading: '', insight: '',
    explanation: '', examples: '', source: '', tags: [], status: 'stuck',
    createdAt: now, updatedAt: now, reviewCount: 0, lastReviewedAt: null, example: false,
  };
}

export function seedRecords() {
  return [{
    ...newRecord(
      'It wasn’t until the 1920s that factories were widely built around the motor.',
      'It wasn’t until［时间］that［事情］',
    ),
    id: 'example-not-until',
    misreading: '我把 wasn’t 拆成 was not，再把 until 翻成“到”，拼成了“没有到1920年代”。每个单词都认识，但整句就不通了。',
    insight: '不是“时间没有到”，而是“这件事此前还没有普遍发生”。\n\n下次看到 It wasn’t until … that …，先整体理解成“要到……才……”，再等后面交代具体是什么事。不急着把每个词翻成中文。',
    explanation: 'It wasn’t until［时间］that［事情］：直到［时间］，［事情］才……。\n\n普通语序：Factories weren’t widely built around the motor until the 1920s.\n\nwidely 表示“普遍地”，所以不是说此前完全没有这样的工厂，而是直到那时才普及。the 1920s 指20世纪20年代。',
    examples: 'He didn’t arrive until eight.\nIt wasn’t until eight that he arrived.\n\n两句基本事实相同；第二句更突出“直到八点才”。',
    source: '来自我们关于 not … until … 的讨论',
    tags: ['强调句', '时间表达'], status: 'thinking', example: true,
  }];
}

export function validateDocument(input) {
  if (!input || typeof input !== 'object' || input.schemaVersion !== SCHEMA_VERSION || !Array.isArray(input.records)) {
    throw new Error('不是受支持的句间备份文件（需要 schemaVersion: 1 和 records）。');
  }
  if (input.records.length > 5_000) throw new Error('记录过多，请分批整理（最多 5000 条）。');
  const ids = new Set();
  const records = input.records.map((r) => {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[\w-]{1,100}$/.test(r.id) || ids.has(r.id)) {
      throw new Error('记录编号无效或重复，未导入任何内容。');
    }
    ids.add(r.id);
    if (typeof r.original !== 'string' || !r.original.trim()) throw new Error('有记录缺少原句，未导入任何内容。');
    if (!Object.hasOwn(STATUSES, r.status)) throw new Error('记录的熟悉程度无效。');
    const clean = { id: r.id };
    for (const field of TEXT_FIELDS) {
      if (typeof r[field] !== 'string' || r[field].length > 50_000) throw new Error('记录文字字段无效或过长。');
      clean[field] = r[field];
    }
    if (!Array.isArray(r.tags) || r.tags.length > 30 || r.tags.some(t => typeof t !== 'string' || t.length > 80)) {
      throw new Error('标签格式无效。');
    }
    if (![r.createdAt, r.updatedAt].every(d => typeof d === 'string' && Number.isFinite(Date.parse(d)))) {
      throw new Error('记录日期无效。');
    }
    Object.assign(clean, {
      tags: [...r.tags], status: r.status, createdAt: r.createdAt, updatedAt: r.updatedAt,
      reviewCount: Number.isSafeInteger(r.reviewCount) && r.reviewCount >= 0 ? r.reviewCount : 0,
      lastReviewedAt: typeof r.lastReviewedAt === 'string' && Number.isFinite(Date.parse(r.lastReviewedAt)) ? r.lastReviewedAt : null,
      example: r.example === true,
    });
    return clean;
  });
  const document = { schemaVersion: SCHEMA_VERSION, records };
  // Account for the pretty-printed export/upload and a small recovery metadata margin.
  if (new TextEncoder().encode(JSON.stringify(document, null, 2)).length > MAX_BYTES - 128) {
    throw new Error('笔记文件超过 900 KB，暂不支持读取或保存。请先导出备份、精简内容。');
  }
  return document;
}

export function documentOf(records) {
  return validateDocument({ schemaVersion: SCHEMA_VERSION, records });
}

export function fingerprint(records) {
  return JSON.stringify(documentOf(records));
}

export function filterRecords(records, query = '', status = 'all') {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  return records.filter(r => {
    if (status !== 'all' && r.status !== status) return false;
    const haystack = [...TEXT_FIELDS.map(f => r[f]), ...r.tags].join(' ').toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function markdownOf(records) {
  const labels = {
    pattern: '句式', misreading: '我的第一反应', insight: '我的心得',
    explanation: '核对后的解释', examples: '对照例句', source: '来源',
  };
  // Escape Markdown/HTML metacharacters: exports are readable plain text, never raw executable HTML.
  const safe = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/([\\`*_[\]{}#!|])/g, '\\$1');
  return '# 句间 · 我的句式心得\n\n' + records.map(r => {
    const sections = Object.entries(labels).filter(([key]) => r[key]).map(([key, label]) => `### ${label}\n\n${safe(r[key])}`);
    return `## ${safe(r.pattern || '一句新的理解')}\n\n${safe(r.original)}\n\n熟悉程度：${STATUSES[r.status]}\n\n${sections.join('\n\n')}`;
  }).join('\n\n---\n\n');
}
