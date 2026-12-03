import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub, validateConfig, targetKey, encodeContent, decodeContent, ConflictError } from '../../src/github.js';
import { documentOf, newRecord } from '../../src/model.js';

const config = { owner: 'test-user', repo: 'notes', branch: 'main', path: 'data/notes.json' };
function response(body, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }); }
function remote(records, sha = 'sha-1') {
  return { type: 'file', sha, encoding: 'base64', size: 1000, content: encodeContent(JSON.stringify(documentOf(records))) };
}
function queue(responses) {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, ...init });
    const result = responses.shift();
    assert.ok(result, '不应产生额外网络请求');
    return result;
  };
  return { fetcher, calls };
}
test('中文、emoji 和换行经过 Base64 可完整还原', () => {
  const text = '心得：直到……才……\n🌱';
  assert.equal(decodeContent(encodeContent(text)), text);
});
test('校验目标只允许明确仓库内的普通 JSON 路径', () => {
  assert.deepEqual(validateConfig(config), config);
  for (const path of ['../secret.json', '.github/workflows/x.json', '/data/x.json', 'data//x.json', 'notes.js']) {
    assert.throws(() => validateConfig({ ...config, path }), /路径/);
  }
  assert.throws(() => validateConfig({ ...config, owner: 'https://evil.test' }));
  assert.equal(targetKey(config), targetKey({ ...config, owner: 'TEST-USER' }));
});
test('读取笔记校验格式，只向 GitHub 固定域名发送令牌', async () => {
  const r = newRecord('Hello.');
  const q = queue([response(remote([r]))]);
  const data = await createGitHub(config, 'secret', q.fetcher).read();
  assert.deepEqual(data.document.records, [r]);
  assert.equal(q.calls[0].headers.Authorization, 'Bearer secret');
  assert.equal(new URL(q.calls[0].url).origin, 'https://api.github.com');
  assert.equal(q.calls[0].redirect, 'error');
});
test('文件 404 后必须确认仓库和分支可访问', async () => {
  const q = queue([response({}, 404), response({}), response({})]);
  assert.equal((await createGitHub(config, 'secret', q.fetcher).read()).exists, false);
  assert.equal(q.calls.length, 3);
  assert.match(q.calls[2].url, /\/branches\/main$/);
});
test('仓库不可访问时绝不把 404 当作可以新建文件', async () => {
  const q = queue([response({}, 404), response({}, 404)]);
  await assert.rejects(createGitHub(config, 'secret', q.fetcher).save([newRecord('Hello.')], null), /找不到仓库/);
  assert.equal(q.calls.filter(c => c.method === 'PUT').length, 0);
});
test('首次创建不带 sha，中文内容经过 UTF-8 编码', async () => {
  const r = { ...newRecord('Hello.'), insight: '理解了' };
  const q = queue([response({}, 404), response({}), response({}), response({ content: { sha: 'created' } }, 201)]);
  const result = await createGitHub(config, 'secret', q.fetcher).save([r], null);
  const body = JSON.parse(q.calls[3].body);
  assert.equal(result.sha, 'created');
  assert.ok(!Object.hasOwn(body, 'sha'));
  assert.equal(JSON.parse(decodeContent(body.content)).records[0].insight, '理解了');
});
test('已知基线相同才更新，并发送相应 sha', async () => {
  const r = newRecord('Hello.');
  const changed = { ...r, insight: '新理解' };
  const q = queue([response(remote([r])), response({ content: { sha: 'sha-2' } })]);
  await createGitHub(config, 'secret', q.fetcher).save([changed], 'sha-1');
  assert.equal(JSON.parse(q.calls[1].body).sha, 'sha-1');
});
test('未知远端或旧版本遇到新 sha 时停止写入', async () => {
  for (const base of [null, 'old']) {
    const q = queue([response(remote([newRecord('Remote.')], 'new'))]);
    await assert.rejects(createGitHub(config, 'secret', q.fetcher).save([newRecord('Local.')], base), ConflictError);
    assert.equal(q.calls.length, 1);
  }
});
test('内容已相同则只核对版本，不制造多余提交', async () => {
  const r = newRecord('Hello.');
  const q = queue([response(remote([r]))]);
  const result = await createGitHub(config, 'secret', q.fetcher).save([r], null);
  assert.equal(result.unchanged, true);
  assert.equal(q.calls.length, 1);
});
test('上传竞争的 409、无效授权和网络失败提供可读错误', async () => {
  const r = newRecord('Hello.');
  const q = queue([response(remote([r])), response({}, 409)]);
  await assert.rejects(createGitHub(config, 'secret', q.fetcher).save([{ ...r, insight: 'new' }], 'sha-1'), /发生变化/);
  await assert.rejects(createGitHub(config, 'secret', queue([response({}, 401)]).fetcher).read(), /已过期/);
  await assert.rejects(createGitHub(config, 'secret', async () => { throw new Error('raw SECRET'); }).read(), /无法连接/);
});
test('不发送无授权写请求，不接受损坏的远端文件', async () => {
  const q = queue([]);
  await assert.rejects(createGitHub(config, '', q.fetcher).save([newRecord('Hello.')], null), /需要令牌/);
  assert.equal(q.calls.length, 0);
  const bad = { ...remote([]), content: encodeContent('not json') };
  await assert.rejects(createGitHub(config, '', queue([response(bad)]).fetcher).read(), /JSON/);
});
