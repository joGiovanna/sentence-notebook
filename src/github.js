import { MAX_BYTES, validateDocument, fingerprint } from './model.js';

export class ConflictError extends Error {
  constructor(remote) {
    super('远端已有新版本。为避免覆盖另一台设备的内容，本次上传已停止。');
    this.name = 'ConflictError';
    this.remote = remote;
  }
}

export function validateConfig(config) {
  const c = Object.fromEntries(['owner', 'repo', 'branch', 'path'].map(k => [k, String(config[k] || '').trim()]));
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,38}$/.test(c.owner)) throw new Error('请填写有效的 GitHub 用户名或组织名。');
  if (!/^[\w.-]{1,100}$/.test(c.repo) || ['.', '..'].includes(c.repo)) throw new Error('请填写仓库名称，不要粘贴整个网址。');
  if (!c.branch || c.branch.length > 200 || /[\s~^:?*[\]\\]/.test(c.branch) || c.branch.includes('..') || c.branch.startsWith('-')) {
    throw new Error('请填写有效的分支名称，例如 main。');
  }
  if (!/^[\w./-]+\.json$/i.test(c.path) || c.path.startsWith('/') || c.path.split('/').some(p => !p || p === '.' || p === '..' || p.startsWith('.'))) {
    throw new Error('请使用普通 JSON 文件路径，例如 data/notes.json；不允许隐藏目录或上级路径。');
  }
  return c;
}

export function targetKey(config) {
  const c = validateConfig(config);
  return JSON.stringify([c.owner.toLowerCase(), c.repo.toLowerCase(), c.branch, c.path]);
}

export function encodeContent(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

export function decodeContent(encoded) {
  const binary = atob(encoded.replace(/\s/g, ''));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

export function createGitHub(config, token = '', fetcher = globalThis.fetch) {
  const c = validateConfig(config);
  const repoUrl = `https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}`;
  const fileUrl = `${repoUrl}/contents/${c.path.split('/').map(encodeURIComponent).join('/')}`;

  async function request(url, { method = 'GET', body, allow404 = false } = {}) {
    let res;
    try {
      res = await fetcher(url, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
    } catch {
      throw new Error('无法连接 GitHub。请检查网络后重试；本机笔记未被删除。');
    }
    if (res.status === 404 && allow404) return null;
    if (!res.ok) {
      const messages = {
        401: 'GitHub 授权无效或已过期，请在设置中更新令牌。',
        403: 'GitHub 拒绝访问。请检查仓库 Contents 权限、组织审批或请求额度。',
        404: '找不到仓库或分支，或令牌没有访问权限。请检查连接设置。',
        409: '远端版本在上传时发生变化，本次未覆盖。请读取最新版本。',
        422: 'GitHub 未接受保存。请检查分支、路径、权限或仓库规则。',
      };
      throw new Error(messages[res.status] || `GitHub 请求失败（${res.status}）。本机笔记仍保留。`);
    }
    try { return await res.json(); } catch { throw new Error('GitHub 返回的数据无法识别。'); }
  }

  async function read() {
    const result = await request(`${fileUrl}?ref=${encodeURIComponent(c.branch)}`, { allow404: true });
    if (!result) {
      // A private repository, wrong branch and missing file all produce 404.
      // Verify the first two before ever permitting file creation.
      await request(repoUrl);
      await request(`${repoUrl}/branches/${encodeURIComponent(c.branch)}`);
      return { exists: false, sha: null, document: null };
    }
    if (Array.isArray(result) || result.type !== 'file' || typeof result.sha !== 'string') throw new Error('目标路径不是笔记文件。');
    if (result.size > MAX_BYTES || result.encoding !== 'base64' || typeof result.content !== 'string') {
      throw new Error('远端文件过大或格式不受支持（上限 900 KB）。');
    }
    let parsed;
    try { parsed = JSON.parse(decodeContent(result.content)); } catch { throw new Error('远端不是有效的 UTF-8 JSON 笔记文件，本机内容未改变。'); }
    return { exists: true, sha: result.sha, document: validateDocument(parsed) };
  }

  async function save(records, baseSha) {
    if (!token.trim()) throw new Error('保存到 GitHub 需要令牌。请先打开连接设置。');
    const document = validateDocument({ schemaVersion: 1, records });
    const remote = await read();
    if (remote.exists && fingerprint(remote.document.records) === fingerprint(document.records)) {
      return { sha: remote.sha, document, unchanged: true };
    }
    if (remote.sha !== baseSha) throw new ConflictError(remote);
    const result = await request(fileUrl, {
      method: 'PUT',
      body: {
        message: '更新句间笔记',
        content: encodeContent(JSON.stringify(document, null, 2)),
        branch: c.branch,
        ...(baseSha ? { sha: baseSha } : {}),
      },
    });
    if (!result?.content?.sha) throw new Error('未收到保存确认。请重新读取远端核实，本机笔记仍保留。');
    return { sha: result.content.sha, document, unchanged: false };
  }
  return { read, save };
}
