import { test, expect } from '@playwright/test';
import axe from 'axe-core';
import { documentOf, newRecord } from '../../src/model.js';
import { encodeContent, decodeContent } from '../../src/github.js';

const ORIGINAL = 'It wasn’t until yesterday that I understood it.';
const INSIGHT = '我应该按整个句式理解，而不是逐词翻译。';

async function addNote(page) {
  await page.getByRole('button', { name: '记一句', exact: true }).click();
  const modal = page.getByRole('dialog');
  await modal.locator('[name=original]').fill(ORIGINAL);
  await modal.locator('[name=pattern]').fill('It wasn’t until … that …');
  await modal.getByRole('button', { name: '留下这句' }).click();
  await page.locator('#editor-form [name=insight]').fill(INSIGHT);
  await page.getByRole('button', { name: '完成编辑' }).click();
}
async function openSettings(page) {
  await page.locator('.sidebar').getByRole('button', { name: '连接与备份' }).click();
}
async function configure(page, token = 'TEST_TOKEN_NOT_A_REAL_SECRET') {
  await openSettings(page);
  const form = page.locator('#settings-form');
  await form.locator('[name=owner]').fill('test-user');
  await form.locator('[name=repo]').fill('test-notes');
  await form.locator('[name=token]').fill(token);
  await form.getByRole('button', { name: '保存连接设置' }).click();
}
async function mockGitHub(page, records, sha = 'remote-sha') {
  const calls = [];
  let current = records ? documentOf(records) : null;
  let currentSha = sha;
  let version = 0;
  const handler = async route => {
    const req = route.request();
    calls.push({ method: req.method(), url: req.url(), body: req.postDataJSON() });
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, content-type, x-github-api-version',
      'access-control-allow-methods': 'GET, PUT, OPTIONS',
    };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.method() === 'PUT') {
      const body = req.postDataJSON();
      if ((current && body.sha !== currentSha) || (!current && body.sha)) return route.fulfill({ status: 409, json: {}, headers: cors });
      current = JSON.parse(decodeContent(body.content));
      currentSha = `after-save-${++version}`;
      return route.fulfill({ json: { content: { sha: currentSha } }, headers: cors });
    }
    if (req.url().includes('/contents/')) {
      return route.fulfill({
        status: current ? 200 : 404,
        json: current ? { type: 'file', sha: currentSha, encoding: 'base64', size: 1000, content: encodeContent(JSON.stringify(current)) } : {},
        headers: cors,
      });
    }
    return route.fulfill({ json: {}, headers: cors });
  };
  await page.route('https://api.github.com/**', handler);
  return { calls, document: () => current, attach: otherPage => otherPage.route('https://api.github.com/**', handler) };
}

test.beforeEach(async ({ page }) => { await page.goto('/'); });

test('新建、编辑、刷新恢复、搜索和筛选', async ({ page }) => {
  await addNote(page);
  await expect(page.locator('#detail .prose').first()).toHaveText(INSIGHT);
  await page.reload();
  await page.getByRole('searchbox').fill('逐词翻译');
  await expect(page.locator('.record-card')).toHaveCount(1);
  await page.locator('.record-card').click();
  await expect(page.locator('#detail .original-sentence')).toHaveText(ORIGINAL);
  await page.getByRole('button', { name: '已经顺畅', exact: true }).click();
  await page.getByRole('button', { name: '顺畅', exact: true }).click();
  await expect(page.locator('.record-card')).toHaveCount(1);
  await page.getByRole('searchbox').fill('没有这个词');
  await expect(page.getByText('暂时没有匹配的记录')).toBeVisible();
});

test('编辑草稿在刷新后仍可接着写', async ({ page }) => {
  await page.getByRole('button', { name: '编辑笔记' }).click();
  await page.locator('[name=insight]').fill('还没有完成的草稿');
  await page.reload();
  await expect(page.locator('[name=insight]')).toHaveValue('还没有完成的草稿');
  await page.getByRole('button', { name: '完成编辑' }).click();
  await expect(page.locator('#detail .prose').first()).toHaveText('还没有完成的草稿');
});

test('复习先隐藏笔记，自评后才能下一句，重复自评不增加次数', async ({ page }) => {
  await page.getByRole('button', { name: '回看练习', exact: true }).click();
  await page.getByRole('button', { name: '开始回看' }).click();
  await expect(page.getByRole('heading', { name: '我的心得' })).toHaveCount(0);
  await page.getByRole('button', { name: '展开我的笔记' }).click();
  await expect(page.getByRole('button', { name: '完成本轮回看' })).toBeDisabled();
  await page.getByRole('button', { name: '需要推导', exact: true }).click();
  await page.getByRole('button', { name: '已经顺畅', exact: true }).click();
  await page.getByRole('button', { name: '完成本轮回看' }).click();
  await expect(page.getByRole('heading', { name: '这次回看，先到这里。' })).toBeVisible();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('jujian.state.v1')));
  expect(stored.records[0].reviewCount).toBe(1);
});

test('JSON 导出不包含令牌，恢复前保留本机备份', async ({ page }) => {
  await configure(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出完整备份' }).click();
  const file = await downloading;
  const stream = await file.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf-8');
  expect(text).not.toContain('TEST_TOKEN');
  expect(JSON.parse(text).records).toHaveLength(1);
  const r = { ...newRecord('Imported sentence.'), insight: '恢复的心得' };
  await page.locator('#import-file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(documentOf([r]))) });
  await page.getByRole('button', { name: '备份本机并恢复' }).click();
  await expect(page.locator('#detail .original-sentence')).toHaveText('Imported sentence.');
  const recovery = await page.evaluate(() => JSON.parse(localStorage.getItem('jujian.recovery.v1')));
  expect(recovery.records[0].id).toBe('example-not-until');
});

test('拒绝损坏导入，不运行原句中的 HTML', async ({ page }) => {
  await page.locator('#import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"schemaVersion":1,"records":[{}]}') });
  await expect(page.locator('#toast')).toContainText('无效');
  await expect(page.locator('.record-card')).toHaveCount(1);
  await page.getByRole('button', { name: '记一句', exact: true }).click();
  await page.locator('#new-form [name=original]').fill('<img src=x onerror="window.HACKED=1">');
  await page.getByRole('button', { name: '留下这句' }).click();
  await page.getByRole('button', { name: '完成编辑' }).click();
  await expect(page.locator('#detail img')).toHaveCount(0);
  expect(await page.evaluate(() => window.HACKED)).toBeUndefined();
});

test('首次上传与再次读取走通模拟 GitHub API', async ({ page }) => {
  const remote = await mockGitHub(page, null);
  await configure(page);
  await page.getByRole('button', { name: '保存到 GitHub', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已保存到 GitHub');
  expect(remote.document().records).toHaveLength(1);
  expect(remote.calls.filter(c => c.method === 'PUT')).toHaveLength(1);
  const body = remote.calls.find(c => c.method === 'PUT').body;
  expect(body.sha).toBeUndefined();
  expect(decodeContent(body.content)).not.toContain('TEST_TOKEN');
  await page.getByRole('button', { name: '读取最新', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('内容相同');
});

test('未知远端版本禁止覆盖，读取需确认且先备份', async ({ page }) => {
  const r = { ...newRecord('Remote sentence.'), insight: '来自另一台设备' };
  const remote = await mockGitHub(page, [r]);
  await configure(page);
  await page.getByRole('button', { name: '保存到 GitHub', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('远端已有其他版本');
  expect(remote.calls.filter(c => c.method === 'PUT')).toHaveLength(0);
  await page.getByRole('button', { name: '明白，保留本机' }).click();
  await page.getByRole('button', { name: '读取最新', exact: true }).click();
  await page.getByRole('button', { name: '备份本机并读取' }).click();
  await page.getByRole('button', { name: '句式本', exact: true }).first().click();
  await expect(page.locator('#detail .original-sentence')).toHaveText('Remote sentence.');
});

test('令牌默认只在标签页中保存，清除不会删除笔记', async ({ page }) => {
  await configure(page);
  const secrets = await page.evaluate(() => ({
    local: localStorage.getItem('jujian.token.v1'),
    session: sessionStorage.getItem('jujian.token.v1'),
    notes: localStorage.getItem('jujian.state.v1'),
  }));
  expect(secrets.local).toBeNull();
  expect(secrets.session).toBe('TEST_TOKEN_NOT_A_REAL_SECRET');
  expect(secrets.notes).not.toContain('TEST_TOKEN');
  await page.getByRole('button', { name: '清除已存令牌' }).click();
  expect(await page.evaluate(() => sessionStorage.getItem('jujian.token.v1'))).toBeNull();
});

test('删除需确认，取消不改变数据，空列表仍可新建', async ({ page }) => {
  await page.getByRole('button', { name: '删除记录', exact: true }).click();
  await page.getByRole('button', { name: '取消，保留本机' }).click();
  await expect(page.locator('.record-card')).toHaveCount(1);
  await page.getByRole('button', { name: '删除记录', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除记录', exact: true }).click();
  await expect(page.locator('.record-card')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '记下第一句' })).toBeVisible();
});

for (const width of [375, 768, 1024, 1440]) {
  test(`${width}px 页面无水平溢出，记录与设置可用`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    if (width <= 700) await page.locator('.record-card').click();
    await expect(page.locator('#detail .original-sentence')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await page.screenshot({ path: testInfo.outputPath(`notebook-${width}.png`), fullPage: true });
    if (width <= 700) await page.locator('.mobile-nav').getByRole('button', { name: '设置', exact: true }).click();
    else await openSettings(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
    await expect(page.getByRole('button', { name: '保存连接设置' })).toBeVisible();
  });
}

test('主要页面通过 WCAG AA 自动检查，无脚本错误和资源失败', async ({ page }) => {
  const errors = [];
  const failed = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => failed.push(request.url()));
  await page.reload();
  for (const view of ['notebook', 'settings', 'review']) {
    if (view === 'settings') await openSettings(page);
    if (view === 'review') await page.getByRole('button', { name: '回看练习', exact: true }).click();
    await page.evaluate(axe.source);
    const result = await page.evaluate(async () => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }));
    expect(result.violations.map(v => ({ id: v.id, description: v.description, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
  }
  expect(errors).toEqual([]);
  expect(failed).toEqual([]);
});

test('两个隔离设备通过模拟 GitHub 交换笔记，旧设备修改不会覆盖新版本', async ({ page, browser }) => {
  const remote = await mockGitHub(page, null);
  await addNote(page);
  await configure(page);
  await page.getByRole('button', { name: '保存到 GitHub', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已保存到 GitHub');
  const secondContext = await browser.newContext({ viewport: { width: 1200, height: 1000 } });
  try {
    const other = await secondContext.newPage();
    await remote.attach(other);
    await other.goto(page.url());
    await configure(other);
    await other.getByRole('button', { name: '读取最新', exact: true }).click();
    await other.getByRole('button', { name: '备份本机并读取' }).click();
    await other.locator('.sidebar').getByRole('button', { name: '句式本', exact: true }).click();
    await other.getByRole('button', { name: '编辑笔记' }).click();
    await other.locator('[name=insight]').fill('第二台设备补充的新心得');
    await other.getByRole('button', { name: '完成编辑' }).click();
    await other.getByRole('button', { name: '保存到 GitHub', exact: true }).click();
    await expect(other.locator('#toast')).toContainText('已保存到 GitHub');
    await page.locator('.sidebar').getByRole('button', { name: '句式本', exact: true }).click();
    await page.getByRole('button', { name: '编辑笔记' }).click();
    await page.locator('[name=insight]').fill('旧设备尚未上传的理解');
    await page.getByRole('button', { name: '完成编辑' }).click();
    await page.getByRole('button', { name: '保存到 GitHub', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('远端已有其他版本');
    expect(remote.calls.filter(c => c.method === 'PUT')).toHaveLength(2);
    await page.getByRole('button', { name: '明白，保留本机' }).click();
    await expect(page.locator('#detail .prose').first()).toHaveText('旧设备尚未上传的理解');
    expect(remote.document().records[0].insight).toBe('第二台设备补充的新心得');
  } finally { await secondContext.close(); }
});

test('本机空间不足时不虚报保存成功，仍可导出页面中的新心得', async ({ page }) => {
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'jujian.state.v1') throw new DOMException('Full', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await page.getByRole('button', { name: '编辑笔记' }).click();
  await page.locator('[name=insight]').fill('空间不足时仍在内存中的心得');
  await page.getByRole('button', { name: '完成编辑' }).click();
  await expect(page.locator('#toast')).toContainText('本机保存失败');
  await openSettings(page);
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出完整备份' }).click();
  const stream = await (await downloading).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  expect(Buffer.concat(chunks).toString('utf-8')).toContain('空间不足时仍在内存中的心得');
});

test('同网站另一标签页的新数据不会被当前旧页面覆盖', async ({ page }) => {
  await page.evaluate(() => {
    const value = JSON.parse(localStorage.getItem('jujian.state.v1'));
    value.records[0].insight = '另一标签页已经保存的内容';
    localStorage.setItem('jujian.state.v1', JSON.stringify(value));
  });
  await page.getByRole('button', { name: '编辑笔记' }).click();
  await page.locator('[name=insight]').fill('当前旧页面的内容');
  await page.getByRole('button', { name: '完成编辑' }).click();
  await expect(page.locator('#toast')).toContainText('另一标签页');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('jujian.state.v1')));
  expect(stored.records[0].insight).toBe('另一标签页已经保存的内容');
});

test('键盘能新建和关闭对话框，编辑页及对话框通过自动可访问性检查', async ({ page }) => {
  const add = page.getByRole('button', { name: '记一句', exact: true });
  await add.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('#new-form [name=original]')).toBeFocused();
  await page.evaluate(axe.source);
  let result = await page.evaluate(async () => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }));
  expect(result.violations.map(v => v.id)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(add).toBeFocused();
  await page.getByRole('button', { name: '编辑笔记' }).click();
  await page.evaluate(axe.source);
  result = await page.evaluate(async () => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }));
  expect(result.violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) }))).toEqual([]);
});
