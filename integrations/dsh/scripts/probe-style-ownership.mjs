/**
 * 面板样式表归属探针：用**内核自己的** claimStyles / removeOwnedStyles 源码，
 * 跑 casebench 真实渲染出的 <style> 元素，验证"整张 PANEL_CSS 会被无关模块摘掉"。
 *
 * 不是复刻内核逻辑：两个函数直接从已安装内核文件里抠出来求值。
 * 运行：node scripts/probe-style-ownership.mjs
 *   - 未修复（PanelStyles 不带 data-plugin）→ 退出码 1
 *   - 已修复                                → 退出码 0
 * 环境变量：
 *   CASEBENCH_KERNEL   覆盖内核 client.js 路径
 *   CASEBENCH_JSDOM    覆盖 jsdom 解析根（含 jsdom 的 package.json 路径）
 * 无 jsdom 时明确报缺失并以退出码 2 结束，**不静默通过**。
 */
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** 依次尝试若干已知位置；全部失败就报缺失，不退化成"跳过"。 */
function loadJsdom() {
  const candidates = [
    process.env.CASEBENCH_JSDOM,
    resolve(import.meta.dirname, '../../../../DSH/dsh-multi-project/package.json'),
    resolve(import.meta.dirname, '../../../DSH/dsh-multi-project/package.json'),
    resolve(process.env.HOME || '', 'Documents/DSH/dsh-multi-project/package.json'),
  ].filter(Boolean);
  for (const root of candidates) {
    if (!existsSync(root)) continue;
    try { return createRequire(root)('jsdom'); } catch { /* 试下一个 */ }
  }
  console.error('缺少 jsdom：请用 CASEBENCH_JSDOM 指向含 jsdom 的 package.json（例如 dsh-multi-project 的）。');
  console.error('已尝试：', candidates.join('\n         '));
  process.exit(2);
}
const { JSDOM } = loadJsdom();

const KERNEL = process.env.CASEBENCH_KERNEL
  ?? resolve(process.env.HOME || '', '.npm-global/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-client-modules/lib/client.js');
/** 被测对象就是本仓库的客户端 bundle：从脚本位置回推，不写死仓库绝对路径。 */
const CLIENT = resolve(import.meta.dirname, '../client.js');
const PLUGIN_ID = 'dsh-legal-casebench';
const FOREIGN_ID = '@deepseek-ai/dsh-client-ui-some-unrelated-module';

const kernel = await readFile(KERNEL, 'utf8');
const grab = (name) => {
  const start = kernel.indexOf(`const ${name} = (id) => {`);
  if (start < 0) throw new Error(`kernel: ${name} not found`);
  const end = kernel.indexOf('\n\t\t};', start);
  if (end < 0) throw new Error(`kernel: ${name} end not found`);
  return kernel.slice(start, end + 5);
};
const claimSrc = grab('claimStyles');
const removeSrc = (() => {
  const start = kernel.indexOf('function removeOwnedStyles(id) {');
  if (start < 0) throw new Error('kernel: removeOwnedStyles not found');
  const end = kernel.indexOf('\n\t\t}', start);
  return kernel.slice(start, end + 5);
})();
console.log('--- 内核源码已抠出 ---');
console.log(claimSrc.split('\n').slice(0, 3).join('\n'));
console.log(removeSrc.split('\n')[0]);

/** 用真实 client.js 渲染 PanelStyles，取回它产出的 style 元素 props。 */
let client;
const jsx = (type, props) => ({ type, props: props || {} });
const React = { Component: class {}, useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
  useRef: (v) => ({ current: v }), useEffect: () => {} };
vm.runInNewContext(await readFile(CLIENT, 'utf8'), {
  window: { __ModuleLoader__: { load: ({ factory }) => { client = factory((n) => n === 'react' ? React : { jsx, jsxs: jsx }); } } },
});
const { PanelStyles } = client.uiHelpers;
const element = PanelStyles({});
console.log('\n--- PanelStyles 真实产出 ---');
console.log('type      =', element.type);
console.log('props keys=', Object.keys(element.props));

const dom = new JSDOM('<!doctype html><html><head></head><body><div class="cb-panel"></div></body></html>');
const { document } = dom.window;

/** 把 React 元素真正挂进 DOM（模拟面板渲染）。 */
function mountPanel() {
  const el = document.createElement('style');
  for (const [k, v] of Object.entries(element.props)) {
    if (k === 'children') { el.textContent = v; continue; }
    el.setAttribute(k, v);
  }
  document.querySelector('.cb-panel').appendChild(el);
  return el;
}

function scenario(label, mutate) {
  document.querySelectorAll('style').forEach((n) => n.remove());
  const context = vm.createContext({ document, JSON });
  vm.runInContext(`${claimSrc}\n${removeSrc}\nthis.claimStyles = claimStyles; this.removeOwnedStyles = removeOwnedStyles;`, context);
  const tag = mountPanel();
  if (mutate) mutate(tag);
  const before = document.querySelectorAll('style').length;
  const claimed = context.claimStyles(FOREIGN_ID);          // 无关模块 materialize
  const stamped = tag.getAttribute('data-plugin');
  context.removeOwnedStyles(FOREIGN_ID);                   // 无关模块被 replace/prune
  const after = document.querySelectorAll('style').length;
  console.log(`\n[${label}]`);
  console.log(`  挂载后 style 数        = ${before}`);
  console.log(`  无关模块认领后的 data-plugin = ${JSON.stringify(stamped)}`);
  console.log(`  无关模块被裁剪后 style 数 = ${after}`);
  console.log(`  => 面板样式表 ${after === 0 ? '已被摘掉（裸奔）' : '存活'}`);
  return after;
}

// 修复后：属性直接来自 PanelStyles 的真实产出，不再由探针手工补写。
const surviving = scenario('修复后：PanelStyles 自带归属标记', null);
const declared = element.props['data-plugin'];
console.log('\n=== 结论 ===');
console.log(`PanelStyles 自带 data-plugin = ${JSON.stringify(declared)}`);
console.log(`无关模块裁剪后样式表：${surviving === 1 ? '存活（修复有效）' : '被摘掉（仍有问题）'}`);
process.exit(declared === PLUGIN_ID && surviving === 1 ? 0 : 1);
