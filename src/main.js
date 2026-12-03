import './style.css';
import { STATUSES, TEXT_FIELDS, newRecord, seedRecords, validateDocument, documentOf, fingerprint, filterRecords, escapeHTML as h, markdownOf } from './model.js';
import { createGitHub, ConflictError, targetKey, validateConfig } from './github.js';

const KEYS = {
  state: 'jujian.state.v1', config: 'jujian.github.v1', token: 'jujian.token.v1',
  recovery: 'jujian.recovery.v1',
};
const app = document.querySelector('#app');
const modal = document.querySelector('#modal');
const fileInput = document.querySelector('#import-file');
const paths = {
  book: '<path d="M3 5c3-1 6-1 9 1 3-2 6-2 9-1v15c-3-1-6-1-9 1-3-2-6-2-9-1z"/><path d="M12 6v15"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  leaf: '<path d="M20 3c1 9-3 17-10 17-4 0-7-3-6-7C5 6 12 4 20 3Z"/><path d="M4 21 15 10"/>',
  settings: '<path d="m9 3-1 3-3 1-2 4 2 2v4l4 3 3-1 3 1 4-3v-4l2-2-2-4-3-1-1-3Z"/><circle cx="12" cy="12" r="3"/>',
  cloud: '<path d="M7 18H6a4 4 0 0 1-1-8 7 7 0 0 1 13-1 4.5 4.5 0 0 1 0 9h-1"/><path d="M12 21V11m-3 3 3-3 3 3"/>',
  down: '<path d="M12 3v12m-4-4 4 4 4-4M4 17v4h16v-4"/>',
  edit: '<path d="m15 5 4 4M4 20l5-1L21 7l-4-4L5 15Z"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  quote: '<path d="M10 7H4v7h6V7Zm10 0h-6v7h6V7ZM10 14c0 3-2 4-4 4m14-4c0 3-2 4-4 4"/>',
  github: '<path d="M9 19c-4 1-4-2-6-2m12 5v-4c0-1 .1-2-.6-2.6 3.3-.4 6.6-1.6 6.6-7.1a5.5 5.5 0 0 0-1.5-3.8c.2-1 .2-2-.2-3 0 0-1.2-.4-4 1.5a14 14 0 0 0-7.2 0C5.3 1.1 4.1 1.5 4.1 1.5c-.4 1-.4 2-.2 3a5.5 5.5 0 0 0-1.5 3.8c0 5.5 3.3 6.7 6.6 7.1-.6.6-.6 1.6-.6 2.6v4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
};
function icon(name, cls = '') {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.book}</svg>`;
}

let startupMessage = '';
let startupRaw = null;
let lastStoredRaw = null;
let state = { records: [], sync: null, draft: null };
try {
  const raw = localStorage.getItem(KEYS.state);
  lastStoredRaw = raw;
  startupRaw = raw;
  if (raw) {
    const saved = JSON.parse(raw);
    state.records = validateDocument({ schemaVersion: saved.schemaVersion, records: saved.records }).records;
    state.sync = saved.sync && typeof saved.sync === 'object' ? saved.sync : null;
    const draft = saved.draft;
    if (draft && state.records.some(r => r.id === draft.id) && TEXT_FIELDS.every(f => typeof draft[f] === 'string') && typeof draft.tags === 'string') state.draft = draft;
  } else {
    state.records = seedRecords();
  }
} catch {
  startupMessage = '本机存储不可用或已有数据无法读取。请勿清除浏览器数据；可在设置中导出原始数据检查。当前操作不会自动上传。';
}
let config = { owner: '', repo: '', branch: 'main', path: 'data/notes.json' };
let token = '';
let rememberToken = false;
try {
  const saved = JSON.parse(localStorage.getItem(KEYS.config) || 'null');
  if (saved) config = validateConfig(saved);
  token = sessionStorage.getItem(KEYS.token) || localStorage.getItem(KEYS.token) || '';
  rememberToken = !!localStorage.getItem(KEYS.token);
} catch { /* Configuration can always be re-entered without changing notes. */ }

let route = 'notebook';
let selectedId = state.draft?.id || state.records[0]?.id || null;
let query = '';
let filter = 'all';
let mobileDetail = false;
let editing = !!state.draft;
let busy = false;
let toastTimer;
let localFailed = false;
let review = { ids: [], index: 0, revealed: false, rated: false };
let modalOpener = null;

function toast(message, error = false) {
  const el = document.querySelector('#toast');
  clearTimeout(toastTimer);
  el.textContent = message;
  el.classList.toggle('error', error);
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; }, error ? 9000 : 4500);
}

function persist() {
  try {
    if (startupMessage && startupRaw) {
      // Preserve unreadable input before the first intentional edit replaces it.
      localStorage.setItem('jujian.unreadable.v1', startupRaw);
      startupRaw = null;
    }
    if (localStorage.getItem(KEYS.state) !== lastStoredRaw) {
      localFailed = true;
      toast('另一标签页已修改本机笔记。当前页面已停止覆盖保存；请导出此页备份，再刷新查看最新版本。', true);
      return false;
    }
    const nextRaw = JSON.stringify({
      ...documentOf(state.records), sync: state.sync, draft: state.draft,
    });
    localStorage.setItem(KEYS.state, nextRaw);
    lastStoredRaw = nextRaw;
    localFailed = false;
    return true;
  } catch {
    localFailed = true;
    toast('本机保存失败。当前内容仍在页面中，请立即导出备份；不要关闭或刷新页面。', true);
    return false;
  }
}

function configured() {
  try { targetKey(config); return true; } catch { return false; }
}
function currentSync() {
  return configured() && state.sync?.target === targetKey(config) ? state.sync : null;
}
function hasChanges() {
  return !!state.draft || fingerprint(state.records) !== currentSync()?.fingerprint;
}
function dateLabel(date, withTime = false) {
  const d = new Date(date);
  if (!Number.isFinite(d.getTime())) return '尚无记录';
  return new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(d);
}
function statusBadge(status, extra = '') {
  return `<span class="badge ${status} ${extra}"><span class="status-dot" aria-hidden="true"></span>${STATUSES[status]}</span>`;
}
function selected() { return state.records.find(r => r.id === selectedId); }
function button(action, text, ico, cls = 'button', extras = '') {
  return `<button type="button" class="${cls}" data-action="${action}" ${extras}>${ico ? icon(ico) : ''}<span>${text}</span></button>`;
}

function render() {
  const active = document.activeElement;
  const focus = active?.closest?.('[data-action]');
  const restoreFocus = focus && app.contains(focus) ? { ...focus.dataset } : null;
  const counts = Object.fromEntries(Object.keys(STATUSES).map(k => [k, state.records.filter(r => r.status === k).length]));
  app.innerHTML = `
    <aside class="sidebar" aria-label="应用导航">
      <a class="brand" href="#" data-action="notebook"><span class="brand-mark">${icon('book')}</span><span>句间<small>我的句式心得本</small></span></a>
      <div class="sidebar-body">
        <p class="nav-heading">我的空间</p>
        <nav class="nav">
          ${button('notebook', '句式本', 'book', `nav-item ${route === 'notebook' ? 'active' : ''}`, route === 'notebook' ? 'aria-current="page"' : '')}
          ${button('review', '回看练习', 'leaf', `nav-item ${route === 'review' ? 'active' : ''}`, route === 'review' ? 'aria-current="page"' : '')}
          ${button('settings', '连接与备份', 'settings', `nav-item ${route === 'settings' ? 'active' : ''}`, route === 'settings' ? 'aria-current="page"' : '')}
        </nav>
        <div class="learning-map">
          <p class="nav-heading">理解的进度</p>
          ${Object.entries(STATUSES).map(([k, label]) => `<button type="button" class="progress-row" data-action="filter" data-status="${k}"><span><i class="status-dot ${k}" aria-hidden="true"></i>${label}</span><span class="progress-count">${counts[k]}</span></button>`).join('')}
        </div>
      </div>
      <div class="sidebar-bottom">
        <div class="local-label">${icon('check')}<span>${localFailed ? '本机保存失败' : '笔记保存在本机'}</span></div>
        <p>记录的不只是句子，<br />也是你读懂它的过程。</p>
        <span class="version">句间 / 0.1</span>
      </div>
    </aside>
    <div class="workspace">
      <header class="topbar">
        <span class="breadcrumb">${route === 'settings' ? '连接与备份' : route === 'review' ? '回看练习' : '我的句式本'}<span class="breadcrumb-separator">/</span><span class="muted">${route === 'notebook' ? '从认识单词，到读懂句子' : '留给下一次阅读的自己'}</span></span>
        <div class="sync-toolbar">
          <span id="sync-status" class="sync-label" role="status">${busy ? '正在连接 GitHub…' : !configured() ? '仅在本机' : hasChanges() ? '有内容尚未上传' : '已与 GitHub 保存版本一致'}</span>
          ${button('pull', '读取最新', 'down', 'button quiet compact', busy ? 'disabled' : '')}
          ${button('push', '保存到 GitHub', 'cloud', 'button outline compact', busy ? 'disabled' : '')}
        </div>
      </header>
      <main id="main" tabindex="-1" class="${route}-page">
        ${route === 'notebook' ? notebookHTML() : route === 'review' ? reviewHTML() : settingsHTML()}
      </main>
      <footer class="mobile-nav" aria-label="快捷导航">
        ${button('notebook', '句式本', 'book', route === 'notebook' ? 'active' : '')}
        ${button('review', '回看', 'leaf', route === 'review' ? 'active' : '')}
        ${button('settings', '设置', 'settings', route === 'settings' ? 'active' : '')}
      </footer>
    </div>`;
  if (restoreFocus) {
    const next = [...app.querySelectorAll('[data-action]')].find(el =>
      el.dataset.action === restoreFocus.action &&
      el.dataset.id === restoreFocus.id &&
      el.dataset.status === restoreFocus.status &&
      el.getClientRects().length && !el.disabled);
    (next || document.querySelector('#main'))?.focus({ preventScroll: true });
  }
}

function notebookHTML() {
  return `<section class="page-heading">
      <div><p class="eyebrow">把「原来如此」留下来</p><h1>我的句式本<span class="heading-count">${state.records.length}</span></h1><p class="page-subtitle">收藏一句难句，记录一次理解的转折。</p></div>
      ${button('new', '记一句', 'plus', 'button primary')}
    </section>
    <div class="notebook ${mobileDetail ? 'show-detail' : ''}">
      <section class="library" aria-label="句式记录列表">
        <div class="library-tools">
          <div class="search-wrap">${icon('search')}<input id="search" type="search" aria-label="搜索原句、句式或心得" placeholder="搜索句式、原句或心得" value="${h(query)}" autocomplete="off" /></div>
          <div class="filter-tabs" aria-label="按熟悉程度筛选">${[['all', '全部'], ['stuck', '卡住'], ['thinking', '推导中'], ['fluent', '顺畅']].map(([k, text]) => `<button type="button" data-action="filter" data-status="${k}" class="${filter === k ? 'active' : ''}" aria-pressed="${filter === k}">${text}</button>`).join('')}</div>
        </div>
        <div id="record-list" class="record-list">${listHTML()}</div>
        <div class="library-foot">一条记录，一点新的理解。</div>
      </section>
      <section class="detail" aria-label="记录详情" id="detail">${detailHTML()}</section>
    </div>`;
}

function listHTML() {
  const records = filterRecords(state.records, query, filter);
  if (!records.length) return `<div class="list-empty">${icon('book')}<h2>${state.records.length ? '暂时没有匹配的记录' : '从一句读不通的英文开始'}</h2><p>${state.records.length ? '换个关键词，或切换熟悉程度试试。' : '不必写完整分析，先把原句留下来。'}</p>${state.records.length ? button('clear-filter', '清除筛选', null, 'text-button') : button('new', '记下第一句', 'plus', 'button primary')}</div>`;
  return records.map((r, i) => `<button type="button" class="record-card ${r.id === selectedId ? 'selected' : ''}" data-action="select" data-id="${r.id}" ${r.id === selectedId ? 'aria-current="true"' : ''}>
      <span class="record-top"><span class="record-number">${String(i + 1).padStart(2, '0')}</span>${r.example ? '<span class="example-tag">示例</span>' : ''}<span class="record-date">${dateLabel(r.updatedAt)}</span></span>
      <span class="record-title">${h(r.pattern || r.original)}</span>
      <span class="record-preview">${h(r.insight || '还没有写下心得。读懂一点，就补充一点。')}</span>
      <span class="record-bottom">${statusBadge(r.status)}<span class="record-arrow" aria-hidden="true">↗</span></span>
    </button>`).join('');
}

function detailHTML() {
  const r = selected();
  if (!r) return `<div class="detail-empty">${icon('quote')}<h2>有些句子，值得停一下。</h2><p>选择一条记录，或记下今天让你卡住的那一句。</p>${button('new', '记一句', 'plus', 'button primary')}</div>`;
  if (editing) return editorHTML(r);
  return `<div class="detail-top">${button('back', '返回列表', 'back', 'text-button mobile-back')}<span class="detail-meta">${r.example ? '示例记录 · 可自由修改或删除' : '我的阅读记录'}</span>${button('edit', '编辑笔记', 'edit', 'button quiet compact')}</div>
    <article class="note-article">
      <div class="note-kicker">${icon('quote')}<span>让我停下来的那一句</span></div>
      <h2 class="original-sentence" lang="en">${h(r.original)}</h2>
      ${r.pattern ? `<div class="pattern-line"><span>句式</span><span lang="en">${h(r.pattern)}</span></div>` : ''}
      <div class="note-tags">${r.tags.map(t => `<span class="tag">${h(t)}</span>`).join('')}</div>
      <section class="insight-block"><div class="section-label">${icon('leaf')}<h3>我的心得</h3><span>写给下一次阅读的自己</span></div>${r.insight ? `<div class="prose">${h(r.insight)}</div>` : `<p class="empty-copy">这里不需要标准答案。写下你怎样从“没读懂”走到“原来如此”。</p>${button('edit', '补充一点心得', 'edit', 'text-button')}</section>`}
      ${r.insight ? '</section>' : ''}
      <div class="supporting-notes">
        ${noteDisclosure('我的第一反应', '当时是怎么想的', r.misreading)}
        ${noteDisclosure('核对后的解释', '和自己的理解分开保存', r.explanation)}
        ${noteDisclosure('对照例句', '认出结构，而不只记住原句', r.examples)}
        ${r.source ? `<div class="source-line"><span>来源</span><span>${h(r.source)}</span></div>` : ''}
      </div>
      <section class="familiarity"><div><h3>现在再读，是什么感觉？</h3><p>不必急着熟练，理解可以慢慢发生。</p></div><div class="status-picker">${Object.entries(STATUSES).map(([k, text]) => `<button type="button" class="status-option ${r.status === k ? 'selected' : ''}" data-action="set-status" data-status="${k}" aria-pressed="${r.status === k}">${r.status === k ? icon('check') : '<span class="option-circle" aria-hidden="true"></span>'}${text}</button>`).join('')}</div></section>
      <div class="note-footer"><span>最近更新于 ${dateLabel(r.updatedAt, true)}${r.reviewCount ? ` · 已回看 ${r.reviewCount} 次` : ''}</span>${button('delete', '删除记录', 'trash', 'text-button danger')}</div>
    </article>`;
}

function noteDisclosure(title, hint, content) {
  return `<details class="note-disclosure"><summary><span>${title}<small>${hint}</small></span><span class="disclosure-plus" aria-hidden="true">＋</span></summary><div class="prose disclosure-content">${content ? h(content) : '<span class="muted">暂时留白，也没关系。可以在编辑笔记中慢慢补充。</span>'}</div></details>`;
}

function editorHTML(r) {
  const draft = state.draft?.id === r.id ? state.draft : { ...r, tags: r.tags.join('，') };
  return `<div class="detail-top">${button('back', '返回列表', 'back', 'text-button mobile-back')}<span class="detail-meta">编辑我的理解</span><span class="draft-label" role="status">${localFailed ? '本机保存失败' : '草稿保存在本机'}</span></div>
    <form id="editor-form" class="editor-form">
      <div class="editor-heading"><h2>留下一点自己的理解</h2><p>只需填写原句，其他部分可以以后再补。</p></div>
      ${textarea('original', '原句', draft.original, '粘贴让你停下来的那句英文', 'required maxlength="50000"', 'english-field', 3)}
      <label class="field"><span>句式 <small>选填</small></span><input name="pattern" value="${h(draft.pattern)}" placeholder="例如 It wasn’t until … that …" maxlength="50000" /></label>
      ${textarea('insight', '我的心得', draft.insight, '原来我是怎么想的？哪一点让我想通了？下次应该怎么读？', 'maxlength="50000"', 'insight-field', 7)}
      <details class="editor-extras" ${draft.misreading || draft.explanation || draft.examples ? 'open' : ''}><summary>更多记录 <span>第一反应、解释、例句与来源</span></summary>
        ${textarea('misreading', '我的第一反应', draft.misreading, '保留当时真实的困惑，不必整理成标准答案。', 'maxlength="50000"', '', 3)}
        ${textarea('explanation', '核对后的解释', draft.explanation, '经过核对的句式解释，与个人心得分开保存。', 'maxlength="50000"', '', 4)}
        ${textarea('examples', '对照例句', draft.examples, '写下能帮助你认出同一结构的简单例句。', 'maxlength="50000"', '', 4)}
        <label class="field"><span>来源 <small>选填</small></span><input name="source" value="${h(draft.source)}" maxlength="50000" placeholder="文章标题、书名、网址或讨论" /></label>
        <label class="field"><span>标签 <small>用逗号分隔，最多 30 个</small></span><input name="tags" value="${h(draft.tags)}" maxlength="2400" placeholder="强调句，时间表达" /></label>
      </details>
      <div class="editor-actions"><span>这是你的笔记，不需要每一栏都填满。</span><button type="submit" class="button primary">${icon('check')}完成编辑</button></div>
    </form>`;
}
function textarea(name, label, value, placeholder, attrs = '', cls = '', rows = 3) {
  return `<label class="field ${cls}"><span>${label}${name === 'original' ? ' <em>必填</em>' : ' <small>选填</small>'}</span><textarea name="${name}" rows="${rows}" placeholder="${placeholder}" ${attrs}>${h(value)}</textarea></label>`;
}

function reviewHTML() {
  if (!review.ids.length) return `<div class="review-intro"><span class="feature-mark">${icon('leaf')}</span><p class="eyebrow">让熟悉，慢慢发生</p><h1>再读一次，会不会不一样？</h1><p>先看原句，试着自己理解。<br />再展开过去的心得，看看现在的你读到了哪里。</p><div class="review-intro-actions">${button('start-review', '开始回看', 'arrow', 'button primary', state.records.length ? '' : 'disabled')}${button('notebook', '返回句式本', null, 'text-button')}</div><p class="small muted">${state.records.length ? `共 ${state.records.length} 条记录 · 优先回看仍然卡住的句子` : '还没有记录，先去记下一句吧。'}</p></div>`;
  if (review.index >= review.ids.length) return `<div class="review-intro"><span class="feature-mark">${icon('check')}</span><p class="eyebrow">给理解一点时间</p><h1>这次回看，先到这里。</h1><p>已经回看 ${review.ids.length} 条记录。<br />新的理解，也可以随时补进你的心得。</p><div class="review-intro-actions">${button('notebook', '回到句式本', 'book', 'button primary')}${button('start-review', '再看一轮', null, 'text-button')}</div></div>`;
  const r = state.records.find(n => n.id === review.ids[review.index]);
  if (!r) return `<div class="review-intro"><h1>这条记录已不在本机</h1>${button('start-review', '重新开始回看', 'leaf', 'button primary')}</div>`;
  return `<div class="review-wrap"><div class="review-top"><span>回看练习</span><span>${review.index + 1} / ${review.ids.length}</span>${button('end-review', '结束回看', 'close', 'text-button')}</div><progress aria-label="回看进度" value="${review.index}" max="${review.ids.length}"></progress>
    <article class="review-card"><p class="eyebrow">先不看答案，试着读懂</p><h1 class="original-sentence" lang="en">${h(r.original)}</h1>
      ${!review.revealed ? `<div class="reveal-area"><p>你能直接读懂，还是需要在脑中重新拼装？</p>${button('reveal', '展开我的笔记', 'book', 'button primary')}</div>` : `<div class="review-notes">${r.pattern ? `<div class="pattern-line"><span>句式</span><span>${h(r.pattern)}</span></div>` : ''}<section class="insight-block"><div class="section-label">${icon('leaf')}<h2>我的心得</h2></div><div class="prose">${h(r.insight || '这条记录还没有心得。回到句式本，可以补上这次的新理解。')}</div></section>${noteDisclosure('核对后的解释', '回想结构的意思', r.explanation)}${noteDisclosure('对照例句', '再认一次相同结构', r.examples)}
      <div class="review-rating"><h2>${review.rated ? '已记录这次的感受' : '这次读起来怎么样？'}</h2><div class="status-picker">${Object.entries(STATUSES).map(([k, label]) => `<button type="button" class="status-option ${review.rated && r.status === k ? 'selected' : ''}" data-action="rate" data-status="${k}" aria-pressed="${review.rated && r.status === k}">${label}</button>`).join('')}</div></div><div class="review-next">${button('next-review', review.index + 1 === review.ids.length ? '完成本轮回看' : '下一句', 'arrow', 'button primary', review.rated ? '' : 'disabled')}</div></div>`}
    </article></div>`;
}

function settingsHTML() {
  let recovery = false;
  try { recovery = !!localStorage.getItem(KEYS.recovery); } catch { /* Unavailable storage */ }
  return `<section class="page-heading"><div><p class="eyebrow">让笔记跟着你走</p><h1>连接与备份</h1><p class="page-subtitle">不需要另一个账号。用你自己的 GitHub 仓库保存笔记。</p></div></section>
    <div class="settings-layout">
      <section class="settings-panel"><div class="panel-heading">${icon('github')}<div><h2>连接 GitHub</h2><p>未连接时，句式本仍然可以在本机使用。</p></div></div>
        <form id="settings-form">
          <div class="field-grid"><label class="field"><span>GitHub 用户名或组织名</span><input name="owner" autocomplete="off" value="${h(config.owner)}" placeholder="你的 GitHub 用户名" required /></label><label class="field"><span>仓库名称</span><input name="repo" autocomplete="off" value="${h(config.repo)}" placeholder="例如 my-sentence-notes" required /></label></div>
          <div class="field-grid"><label class="field"><span>分支</span><input name="branch" value="${h(config.branch)}" placeholder="main" required /></label><label class="field"><span>笔记文件路径</span><input name="path" value="${h(config.path)}" placeholder="data/notes.json" required /></label></div>
          <label class="field"><span>访问令牌（Token）</span><input name="token" type="password" value="${h(token)}" autocomplete="off" spellcheck="false" placeholder="读取公开仓库可不填；保存时需要" /><small class="field-help">请使用只授权该笔记仓库的细粒度令牌，Contents 设为 Read and write。不要把令牌写进仓库或笔记。</small></label>
          <label class="checkbox-field"><input name="remember" type="checkbox" ${rememberToken ? 'checked' : ''} /><span>在这台个人设备上记住令牌<small>默认仅当前标签页保留。勾选后将明文保存在浏览器中；不要在公用电脑勾选。</small></span></label>
          <div class="settings-actions"><button type="submit" class="button primary">${icon('check')}保存连接设置</button>${button('forget-token', '清除已存令牌', null, 'text-button')}</div>
          <p class="small muted">保存设置不会上传笔记。随后使用顶部的“读取最新”或“保存到 GitHub”。</p>
        </form>
      </section>
      <aside class="setup-guide"><span class="guide-number">01 — 连接提示</span><h2>只做一次的小准备</h2><ol><li>创建一个专用仓库，并初始化 <strong>main</strong> 分支。</li><li>创建细粒度令牌，只选这个仓库，授予 <strong>Contents 读写权限</strong>。</li><li>填写连接设置。首次上传会创建笔记 JSON 文件。</li></ol><p>公开仓库中的笔记任何人都可能读到；不想公开可以使用私有仓库。</p><p>网页应部署在你信任的地址。不要在来历不明的网页输入令牌。</p><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer" class="text-link">前往 GitHub 创建令牌 ↗</a></aside>
      <section class="settings-panel backup-panel"><div class="panel-heading">${icon('down')}<div><h2>给理解留一份备份</h2><p>同步不等于备份。导出的文件不包含令牌。</p></div></div><div class="backup-actions">${button('export-json', '导出完整备份', 'down', 'button outline')}${button('export-md', '导出 Markdown', 'book', 'button outline')}${button('import', '从 JSON 恢复', null, 'button quiet')}${recovery ? button('export-recovery', '下载上次替换前的备份', null, 'text-button') : ''}${startupMessage ? button('export-raw', '导出本机原始数据', null, 'text-button') : ''}</div><p class="small muted">导入与读取替换前会保留一份本机恢复快照；只保留最近一次，请及时下载。</p></section>
    </div>`;
}

function openModal(html) {
  modalOpener = document.activeElement;
  modal.innerHTML = html;
  modal.showModal();
}
function closeModal() {
  modal.close();
  modalOpener?.focus?.();
}
modal.addEventListener('close', () => modalOpener?.focus?.());

function confirmAction({ title, body, confirm = '确认', danger = false }) {
  return new Promise(resolve => {
    openModal(`<div class="modal-head"><h2 id="modal-title">${title}</h2>${button('close-modal', '关闭', 'close', 'icon-button')}</div><div class="modal-copy">${body}</div><div class="modal-actions"><button type="button" class="button quiet" data-confirm="no">取消，保留本机</button><button type="button" class="button ${danger ? 'danger-solid' : 'primary'}" data-confirm="yes">${confirm}</button></div>`);
    let resolved = false;
    const finish = value => {
      if (resolved) return;
      resolved = true;
      modal.removeEventListener('click', click);
      modal.removeEventListener('cancel', cancel);
      modal.removeEventListener('close', closed);
      closeModal();
      resolve(value);
    };
    const click = e => {
      const b = e.target.closest('button');
      if (b?.dataset.confirm) finish(b.dataset.confirm === 'yes');
      if (b?.dataset.action === 'close-modal') finish(false);
    };
    const cancel = e => { e.preventDefault(); finish(false); };
    const closed = () => finish(false);
    modal.addEventListener('click', click);
    modal.addEventListener('cancel', cancel);
    modal.addEventListener('close', closed);
  });
}

function showNew() {
  openModal(`<form id="new-form"><div class="modal-head"><div><p class="eyebrow">新的理解，从一句话开始</p><h2 id="modal-title">记一句</h2></div>${button('close-modal', '关闭', 'close', 'icon-button')}</div>${textarea('original', '原句', '', '粘贴让你卡住的英文句子……', 'required maxlength="50000" autofocus', 'english-field', 4)}<label class="field"><span>句式 <small>选填，以后也可以补</small></span><input name="pattern" maxlength="50000" placeholder="例如 not … until …" /></label><div class="modal-actions">${button('close-modal', '稍后再记', null, 'button quiet')}<button type="submit" class="button primary">${icon('plus')}留下这句</button></div></form>`);
}

function beginEdit() {
  const r = selected();
  if (!r) return;
  if (state.draft && state.draft.id !== r.id && !commitDraft()) return;
  state.draft ||= { id: r.id, ...Object.fromEntries(TEXT_FIELDS.map(f => [f, r[f]])), tags: r.tags.join('，') };
  editing = true;
  persist();
  render();
}

function commitDraft() {
  if (!state.draft) { editing = false; return true; }
  const draft = state.draft;
  if (!draft.original.trim()) {
    toast('请保留一句非空的原句。草稿仍留在本机。', true);
    return false;
  }
  const r = state.records.find(n => n.id === draft.id);
  if (!r) return false;
  const next = {
    ...r, ...Object.fromEntries(TEXT_FIELDS.map(f => [f, draft[f]])),
    tags: [...new Set(draft.tags.split(/[,，]/).map(t => t.trim()).filter(Boolean))],
    updatedAt: new Date().toISOString(),
  };
  try {
    const nextRecords = state.records.map(n => n.id === r.id ? next : n);
    documentOf(nextRecords);
    state.records = nextRecords;
    state.draft = null;
    editing = false;
    persist();
    // A valid in-memory draft must remain exportable even if browser storage is full.
    return true;
  } catch (error) { toast(error.message, true); return false; }
}

function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
function backupName(ext = 'json') {
  return `句间备份-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.${ext}`;
}
function keepRecovery() {
  const snapshot = { ...documentOf(state.records), backedUpAt: new Date().toISOString() };
  try { localStorage.setItem(KEYS.recovery, JSON.stringify(snapshot)); }
  catch { throw new Error('无法保留替换前的本机备份，已停止替换。请先手动导出并释放存储空间。'); }
  download(backupName(), JSON.stringify(snapshot, null, 2));
}
function markSynced(sha, records) {
  state.sync = {
    target: targetKey(config), sha, fingerprint: fingerprint(records), at: new Date().toISOString(),
  };
}
function setupRequired() {
  if (configured()) return false;
  if (!commitDraft()) return true;
  route = 'settings';
  render();
  toast('先填写自己的 GitHub 仓库。未连接前，笔记继续留在本机。');
  return true;
}

async function pull() {
  if (busy || !commitDraft() || setupRequired()) return;
  busy = true;
  render();
  try {
    const remote = await createGitHub(config, token).read();
    if (!remote.exists) {
      toast('仓库和分支可访问，尚无笔记文件。点击“保存到 GitHub”可首次创建。');
      return;
    }
    const same = fingerprint(state.records) === fingerprint(remote.document.records);
    if (!same) {
      const ok = await confirmAction({
        title: '读取远端笔记？',
        body: `<p>远端有 <strong>${remote.document.records.length}</strong> 条记录，本机有 <strong>${state.records.length}</strong> 条。读取会替换本机列表，不会自动合并。</p><p>继续前会保留本机恢复快照，并下载一份备份。未上传的修改不会直接丢弃。</p>`,
        confirm: '备份本机并读取',
      });
      if (!ok) return;
      keepRecovery();
      state.records = remote.document.records;
      selectedId = state.records[0]?.id || null;
      state.draft = null;
      editing = false;
    }
    markSynced(remote.sha, state.records);
    persist();
    toast(same ? '本机和远端内容相同，已核对版本。' : '已读取 GitHub 最新笔记，替换前的本机内容已备份。');
  } catch (error) { toast(error.message, true); }
  finally { busy = false; render(); }
}

async function push() {
  if (busy || !commitDraft() || setupRequired()) return;
  if (!token.trim()) {
    route = 'settings'; render(); toast('保存到 GitHub 需要令牌，请在连接设置中填写。', true); return;
  }
  busy = true;
  render();
  const snapshot = structuredClone(state.records);
  const baseSha = currentSync()?.sha ?? null;
  try {
    const result = await createGitHub(config, token).save(snapshot, baseSha);
    markSynced(result.sha, snapshot);
    persist();
    toast(result.unchanged ? '远端内容已相同，无需重复上传。' : '已保存到 GitHub。其他设备可点击“读取最新”。');
  } catch (error) {
    if (error instanceof ConflictError) {
      await confirmAction({
        title: '远端已有其他版本',
        body: `<p>${h(error.message)}</p><p>本机的修改仍完整保留。建议先导出备份，再点击“读取最新”查看远端内容，手动整理后保存。</p>`,
        confirm: '明白，保留本机',
      });
    } else toast(error.message, true);
  } finally { busy = false; render(); }
}

async function handleAction(action, el) {
  if (busy && !['close-modal'].includes(action)) {
    toast('正在处理 GitHub 请求，请稍候。');
    return;
  }
  switch (action) {
    case 'notebook':
    case 'settings':
    case 'review':
      if (!commitDraft()) return;
      route = action; review = { ids: [], index: 0, revealed: false, rated: false }; render(); break;
    case 'new':
      if (commitDraft()) showNew(); break;
    case 'select':
      if (!commitDraft()) return;
      selectedId = el.dataset.id; mobileDetail = true; render(); break;
    case 'back':
      if (commitDraft()) { mobileDetail = false; render(); } break;
    case 'edit': beginEdit(); break;
    case 'filter':
      if (!commitDraft()) return;
      filter = el.dataset.status; route = 'notebook'; mobileDetail = false; render(); break;
    case 'clear-filter': query = ''; filter = 'all'; render(); break;
    case 'set-status':
      if (selected() && Object.hasOwn(STATUSES, el.dataset.status)) {
        selected().status = el.dataset.status;
        selected().updatedAt = new Date().toISOString();
        persist(); render();
      } break;
    case 'delete':
      if (!selected()) return;
      if (await confirmAction({ title: '删除这条记录？', body: '<p>它会从本机列表移除。GitHub 上的版本只在你主动上传后才会变化。删除前将保留本机恢复快照。</p>', confirm: '删除记录', danger: true })) {
        keepRecovery();
        state.records = state.records.filter(r => r.id !== selectedId);
        state.draft = null; editing = false; selectedId = state.records[0]?.id || null; mobileDetail = false;
        persist(); render(); toast('记录已从本机移除。');
      } break;
    case 'start-review':
      if (!commitDraft()) return;
      review = {
        ids: [...state.records].sort((a, b) => ['stuck', 'thinking', 'fluent'].indexOf(a.status) - ['stuck', 'thinking', 'fluent'].indexOf(b.status) || (a.lastReviewedAt || '').localeCompare(b.lastReviewedAt || '')).map(r => r.id),
        index: 0, revealed: false, rated: false,
      }; route = 'review'; render(); break;
    case 'end-review': review.ids = []; render(); break;
    case 'reveal': review.revealed = true; render(); break;
    case 'rate': {
      if (!review.revealed || !Object.hasOwn(STATUSES, el.dataset.status)) return;
      const r = state.records.find(r => r.id === review.ids[review.index]);
      if (!r) return;
      r.status = el.dataset.status;
      if (!review.rated) r.reviewCount++;
      r.lastReviewedAt = new Date().toISOString(); r.updatedAt = r.lastReviewedAt;
      review.rated = true; persist(); render(); break;
    }
    case 'next-review':
      if (!review.rated) return;
      review.index++; review.revealed = false; review.rated = false; render(); window.scrollTo({ top: 0, behavior: 'instant' }); break;
    case 'push': await push(); break;
    case 'pull': await pull(); break;
    case 'forget-token':
      token = ''; rememberToken = false;
      sessionStorage.removeItem(KEYS.token); localStorage.removeItem(KEYS.token);
      render(); toast('已清除本设备保存的令牌。仓库中的笔记未改变。'); break;
    case 'export-json':
    case 'export-md':
      if (!commitDraft()) return;
      download(backupName(action === 'export-md' ? 'md' : 'json'), action === 'export-md' ? markdownOf(state.records) : JSON.stringify(documentOf(state.records), null, 2), action === 'export-md' ? 'text/markdown' : 'application/json');
      render(); toast('已生成不含令牌的导出文件，请妥善保存。'); break;
    case 'import':
      if (commitDraft()) fileInput.click(); break;
    case 'export-recovery':
      download(backupName(), localStorage.getItem(KEYS.recovery) || '{}'); break;
    case 'export-raw':
      download('句间本机原始数据.json', localStorage.getItem('jujian.unreadable.v1') || startupRaw || localStorage.getItem(KEYS.state) || '{}'); break;
    case 'close-modal': closeModal(); break;
  }
}

app.addEventListener('click', e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  e.preventDefault();
  handleAction(el.dataset.action, el).catch(error => toast(error.message, true));
});
modal.addEventListener('click', e => {
  if (e.target.closest('[data-action="close-modal"]')) closeModal();
});

app.addEventListener('input', e => {
  if (e.target.id === 'search') {
    query = e.target.value;
    document.querySelector('#record-list').innerHTML = listHTML();
  }
  if (e.target.closest('#editor-form') && state.draft) {
    const { name, value } = e.target;
    if ([...TEXT_FIELDS, 'tags'].includes(name)) {
      state.draft[name] = value;
      persist();
      const label = document.querySelector('.draft-label');
      if (label) label.textContent = localFailed ? '本机保存失败，请导出' : '草稿保存在本机 · 尚未上传';
    }
  }
});

app.addEventListener('submit', e => {
  e.preventDefault();
  if (busy) { toast('正在处理 GitHub 请求，请稍后再修改设置或提交。'); return; }
  if (e.target.id === 'editor-form') {
    if (commitDraft()) {
      render();
      document.querySelector('#main')?.focus({ preventScroll: true });
      if (!localFailed) toast('笔记已保存在本机。');
    }
  }
  if (e.target.id === 'settings-form') {
    const values = Object.fromEntries(new FormData(e.target));
    try {
      const next = validateConfig(values);
      const nextToken = String(values.token || '').trim();
      const remember = values.remember === 'on';
      // Keep tokens separate from all exportable note data.
      localStorage.setItem(KEYS.config, JSON.stringify(next));
      localStorage.removeItem(KEYS.token);
      sessionStorage.removeItem(KEYS.token);
      if (nextToken) (remember ? localStorage : sessionStorage).setItem(KEYS.token, nextToken);
      config = next; token = nextToken; rememberToken = remember;
      render(); toast('连接设置已保存。还没有读取或上传笔记。');
    } catch (error) { toast(error.message, true); }
  }
});
modal.addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id !== 'new-form') return;
  const values = Object.fromEntries(new FormData(e.target));
  if (!values.original.trim()) { toast('请先填写一句英文。', true); return; }
  const r = newRecord(values.original.trim(), values.pattern.trim());
  try {
    documentOf([...state.records, r]);
    state.records.unshift(r); selectedId = r.id; mobileDetail = true; route = 'notebook';
    persist(); closeModal(); beginEdit();
    document.querySelector('[name="insight"]')?.focus();
  } catch (error) { toast(error.message, true); }
});
fileInput.addEventListener('change', async e => {
  const file = e.target.files?.[0];
  fileInput.value = '';
  if (!file || busy) return;
  try {
    if (file.size > 900_000) throw new Error('导入文件超过 900 KB，未修改本机内容。');
    let parsed;
    try { parsed = JSON.parse(await file.text()); } catch { throw new Error('无法读取 JSON 文件，请选择句间导出的完整备份。'); }
    const imported = validateDocument(parsed);
    const ok = await confirmAction({
      title: '从备份恢复？',
      body: `<p>文件含 <strong>${imported.records.length}</strong> 条记录，将替换当前本机列表。替换前会下载备份，并保留一份本机恢复快照。</p><p>此操作不会上传或修改 GitHub。</p>`,
      confirm: '备份本机并恢复',
    });
    if (!ok) return;
    keepRecovery();
    state.records = imported.records; state.sync = null; state.draft = null;
    selectedId = state.records[0]?.id || null; editing = false; mobileDetail = false; route = 'notebook';
    persist(); render(); toast('已从备份恢复到本机，尚未上传 GitHub。');
  } catch (error) { toast(error.message, true); }
});

// Do not silently replace a broken existing store during startup.
if (!startupMessage) persist();
render();
if (startupMessage) toast(startupMessage, true);
window.addEventListener('beforeunload', e => {
  if (localFailed) { e.preventDefault(); e.returnValue = ''; }
});
