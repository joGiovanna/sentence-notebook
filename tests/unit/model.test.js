import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newRecord, seedRecords, documentOf, validateDocument, fingerprint, filterRecords, escapeHTML, markdownOf } from '../../src/model.js';

test('示例可完整导出和恢复，中文与换行不丢失', () => {
  const records = seedRecords();
  assert.deepEqual(validateDocument(JSON.parse(JSON.stringify(documentOf(records)))).records, records);
  assert.match(records[0].insight, /要到/);
});
test('原句必填，其余文字可以留白', () => {
  assert.equal(documentOf([newRecord('A sentence.')]).records.length, 1);
  assert.throws(() => documentOf([newRecord('  ')]), /原句/);
});
test('拒绝错误版本、重复编号与未知熟悉程度', () => {
  const r = newRecord('A sentence.');
  assert.throws(() => validateDocument({ schemaVersion: 2, records: [] }), /不.*支持/);
  assert.throws(() => documentOf([r, r]), /重复/);
  assert.throws(() => documentOf([{ ...r, status: '__proto__' }]), /熟悉程度/);
});
test('拒绝无效日期、超长字段与过多标签', () => {
  const r = newRecord('Hello.');
  assert.throws(() => documentOf([{ ...r, createdAt: 'bad' }]), /日期/);
  assert.throws(() => documentOf([{ ...r, insight: 'a'.repeat(50_001) }]), /过长/);
  assert.throws(() => documentOf([{ ...r, tags: Array(31).fill('x') }]), /标签/);
});
test('总文件上限按 UTF-8 字节检查', () => {
  const records = Array.from({ length: 7 }, () => ({ ...newRecord('例句'), insight: '中'.repeat(49_000) }));
  assert.throws(() => documentOf(records), /900 KB/);
});
test('导出只保留笔记白名单，不夹带令牌或连接参数', () => {
  const r = { ...newRecord('Hello.'), token: 'SECRET', owner: 'private' };
  const result = JSON.stringify(documentOf([r]));
  assert.ok(!result.includes('SECRET'));
  assert.ok(!result.includes('private'));
});
test('搜索覆盖心得、原句和标签，支持多个关键词及状态筛选', () => {
  const records = seedRecords();
  assert.equal(filterRecords(records, '1920s').length, 1);
  assert.equal(filterRecords(records, '强调句 要到').length, 1);
  assert.equal(filterRecords(records, '强调句', 'stuck').length, 0);
  assert.equal(filterRecords(records, '不存在').length, 0);
});
test('渲染用转义，不把导入内容当作 HTML', () => {
  assert.equal(escapeHTML('<img src=x onerror="bad">'), '&lt;img src=x onerror=&quot;bad&quot;&gt;');
});
test('指纹对导出恢复稳定，对心得修改敏感', () => {
  const r = newRecord('Hello.');
  assert.equal(fingerprint([r]), fingerprint(documentOf([r]).records));
  assert.notEqual(fingerprint([r]), fingerprint([{ ...r, insight: 'new' }]));
});
test('Markdown 保留心得而转义不可信 HTML', () => {
  const result = markdownOf([{ ...newRecord('<script>alert(1)</script>'), insight: '我的心得\n\n新的一段' }]);
  assert.match(result, /我的心得\n\n新的一段/);
  assert.ok(!result.includes('<script>'));
});
