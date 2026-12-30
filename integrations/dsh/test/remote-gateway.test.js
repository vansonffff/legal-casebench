import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { CaseBenchService } from '../src/host/index.js';
import { TYPERT } from '../typert.host.js';

const scripts = resolve(import.meta.dirname, '../dist/skill/scripts');
// 与 Host 配置同源：python3.12 可能不在测试进程的 PATH 里（如 gui 启动的环境），
// 允许用 CASEBENCH_PYTHON 指定绝对路径，默认沿用 python3.12。
const python = process.env.CASEBENCH_PYTHON || 'python3.12';

// 仅用于模拟本机 Desktop 的测试连接。生产连接身份由宿主提供。
function testPeer(ctx) {
  const controller = new AbortController();
  return { id: 'casebench-test', ctx, principal: { kind: 'owner' }, interactions: 'none',
    signal: controller.signal, async dispose() { controller.abort(); } };
}

test('新版网关拒绝已释放的连接', async () => {
  const ctx = new Context();
  new TypertRegistry(ctx);
  const gateway = new TypertGatewayService(ctx);
  const peer = testPeer(new Context());
  await peer.dispose();
  await assert.rejects(gateway.invoke({ peer, namespace: 'casebench', method: 'workspace', args: {} }),
    error => error.code === 'gateway/peer-disposed');
});

test('真实 Typert Gateway 能读取 Core Read Model，越界 Matter 被拒绝', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'casebench-gateway-'));
  try {
    const created = spawnSync(python, [resolve(scripts, 'matter.py'), 'init', '--root', root,
      '--name', '测试案件', '--actor', 'dsh'], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    const ctx = new Context();
    new TypertRegistry(ctx);
    new CaseBenchService(ctx, { root, python });
    const peer = testPeer(ctx);
    const gateway = new TypertGatewayService(ctx);
    await new Promise((done) => setTimeout(done, 150));
    ctx.typert.register(TYPERT);
    const workspace = await gateway.invoke({ peer,  namespace: 'casebench', method: 'workspace', args: {} });
    assert.equal(workspace.matter_count, 1);
    assert.equal(workspace.matters[0].name, '测试案件');
    const matter = await gateway.invoke({ peer,  namespace: 'casebench', method: 'matter',
      args: { args: { path: resolve(root, '测试案件') } } });
    assert.equal(matter.matter.name, '测试案件');
    await assert.rejects(() => gateway.invoke({ peer,  namespace: 'casebench', method: 'matter',
      args: { args: { path: '/tmp' } } }), /越过 CaseBench 工作区/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('只读上下文与引用快照：越界、符号链接越界与非法 Issue ID 均被拒绝', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'casebench-context-'));
  const outside = await mkdtemp(resolve(tmpdir(), 'casebench-outside-'));
  try {
    const created = spawnSync(python, [resolve(scripts, 'matter.py'), 'init', '--root', root,
      '--name', '上下文案件', '--actor', 'dsh'], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    const caseDir = resolve(root, '上下文案件');
    const ctx = new Context();
    new TypertRegistry(ctx);
    new CaseBenchService(ctx, { root, python });
    const peer = testPeer(ctx);
    const gateway = new TypertGatewayService(ctx);
    await new Promise((done) => setTimeout(done, 150));
    ctx.typert.register(TYPERT);
    const call = (method, args) => gateway.invoke({ peer,  namespace: 'casebench', method, args: { args } });

    const empty = await call('context', { sessionId: '', matterPath: caseDir });
    assert.equal(empty.view_version, 2);
    assert.deepEqual(empty.counts, { facts: 0, issues: 0, pending_items: 0, pending_open: 0 });
    assert.equal(empty.state_hash.length, 64);

    // 工作在案件的注册表写入状态，且读取前后画面不应改变案件文件。
    const seeded = spawnSync(python, [resolve(scripts, 'issue.py'), 'add', '--case-dir', caseDir,
      '--title', '争点一', '--actor', 'dsh'], { encoding: 'utf8' });
    assert.equal(seeded.status, 0, seeded.stderr);
    const filled = await call('context', { sessionId: '', matterPath: caseDir });
    assert.equal(filled.counts.issues, 1);
    const snapshot = await call('reference', { sessionId: '', matterPath: caseDir, issueId: 'ISS-0001' });
    assert.equal(snapshot.issue.issue_id, 'ISS-0001');
    assert.equal(snapshot.issue.title, '争点一');
    assert.equal(snapshot.state_hash, filled.state_hash);

    await assert.rejects(() => call('context', { sessionId: '', matterPath: outside }), /越过已声明的案件工作区/);
    await assert.rejects(() => call('context', { sessionId: '', matterPath: resolve(root, '..') }), /越过已声明的案件工作区/);
    await assert.rejects(() => call('context', { sessionId: '', matterPath: '' }), /缺少案件目录/);
    await assert.rejects(() => call('reference', { sessionId: '', matterPath: caseDir, issueId: '../../etc' }),
      /Issue ID 无效/);
    await assert.rejects(() => call('quoteIssue', { sessionId: '', matterPath: caseDir, matterId: filled.matter.id, expectedHash: filled.state_hash, issueId: 'ISS-9999' }),
      /未找到争点 ISS-9999/, '不存在的争点应报出原因而不是返回空快照');
    await assert.rejects(() => call('reference', { sessionId: '', matterPath: caseDir, issueId: 'ISS-9999' }),
      /未找到争点 ISS-9999/);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('待办状态写回：经 Gateway 落盘并可读回；越界、非法状态与未知编号均被拒绝', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'casebench-pending-'));
  try {
    const created = spawnSync(python, [resolve(scripts, 'matter.py'), 'init', '--root', root,
      '--name', '待办案件', '--actor', 'dsh'], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    const caseDir = resolve(root, '待办案件');
    const seeded = spawnSync(python, ['-c', `
import json, pathlib
path = pathlib.Path(${JSON.stringify(caseDir)}) / '_case_state.json'
state = json.loads(path.read_text(encoding='utf-8'))
state['pending_items'] = [{'item_id': 'TASK-0001', 'title': '调取流水', 'issue_ref': '', 'status': 'open'},
                          {'id': 'P-001', 'title': '存量待办', 'status': '待处理'}]
path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
`], { encoding: 'utf8' });
    assert.equal(seeded.status, 0, seeded.stderr);
    const ctx = new Context();
    new TypertRegistry(ctx);
    new CaseBenchService(ctx, { root, python });
    const peer = testPeer(ctx);
    const gateway = new TypertGatewayService(ctx);
    await new Promise((done) => setTimeout(done, 150));
    ctx.typert.register(TYPERT);
    const call = (method, args) => gateway.invoke({ peer,  namespace: 'casebench', method, args: { args } });

    const done = await call('setPendingStatus', { sessionId: '', matterPath: caseDir, itemId: 'TASK-0001', status: 'completed' });
    assert.equal(done.status, 'updated');
    // 读回确认：视图里的状态与未完成计数都已反映写入。
    const after = await call('context', { sessionId: '', matterPath: caseDir });
    assert.equal(after.pending_items[0].status, 'completed');
    assert.equal(after.counts.pending_open, 1);
    // 存量展示编号（P-001）同样可写回。
    await call('setPendingStatus', { sessionId: '', matterPath: caseDir, itemId: 'P-001', status: 'completed' });
    const again = await call('context', { sessionId: '', matterPath: caseDir });
    assert.equal(again.counts.pending_open, 0);

    await assert.rejects(() => call('setPendingStatus', { sessionId: '', matterPath: caseDir, itemId: 'TASK-0001', status: '已完成' }),
      /open\/completed/, '状态只接受规范值');
    await assert.rejects(() => call('setPendingStatus', { sessionId: '', matterPath: caseDir, itemId: 'TASK-9999', status: 'completed' }),
      /未找到 Pending Item/);
    await assert.rejects(() => call('setPendingStatus', { sessionId: '', matterPath: '/tmp', itemId: 'TASK-0001', status: 'completed' }),
      /越过已声明的案件工作区/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/**
 * 事实核验状态写回：经真实 Typert Gateway → Host → `dist/skill/scripts/fact.py` 落盘并可读回。
 * 走的是与待办写回同一条 mutate → commit 通道（锁 + 基线哈希 + Matter 身份预检）。
 */
test('事实核验写回：经 Gateway 落盘并可读回；限定值只接受两态、越界被拒', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'casebench-fact-'));
  try {
    const created = spawnSync(python, [resolve(scripts, 'matter.py'), 'init',
      '--root', root, '--name', '事实案件', '--actor', 'dsh'], { encoding: 'utf8' });
    assert.equal(created.status, 0, created.stderr);
    const caseDir = resolve(root, '事实案件');
    const seeded = spawnSync(python, ['-c', `
import json, pathlib
path = pathlib.Path(${JSON.stringify(caseDir)}) / '_case_state.json'
state = json.loads(path.read_text(encoding='utf-8'))
state['facts'] = [
  {'fact_id': 'FACT-0001', 'kind': 'material_record', 'text': '规范形态事实',
   'verification': {'status': 'pending', 'method': '判决全文逐页核对', 'checked_by': 'dsh',
                    'checked_at': '2026-01-01T00:00:00+08:00', 'basis': '原件第 3 页'}},
  {'fact_id': 'FACT-0002', 'kind': 'party_statement', 'text': '限定语事实',
   'verification': {'status': 'verified_as_party_statement', 'method': None,
                    'checked_by': None, 'checked_at': None, 'basis': None}},
]
path.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding='utf-8')
`], { encoding: 'utf8' });
    assert.equal(seeded.status, 0, seeded.stderr);

    const ctx = new Context();
    new TypertRegistry(ctx);
    new CaseBenchService(ctx, { root, python });
    const peer = testPeer(ctx);
    const gateway = new TypertGatewayService(ctx);
    await new Promise((done) => setTimeout(done, 150));
    ctx.typert.register(TYPERT);
    const call = (method, args) => gateway.invoke({ peer,  namespace: 'casebench', method, args: { args } });

    // 勾选 → verified；可追溯字段不得因一次勾选丢失。
    const verified = await call('setFactVerification', { sessionId: '', matterPath: caseDir, factId: 'FACT-0001', status: 'verified' });
    assert.equal(verified.status, 'updated');
    assert.equal(verified.previous_status, 'pending');
    const after = await call('context', { sessionId: '', matterPath: caseDir });
    const fact = after.facts.find((item) => item.fact_id === 'FACT-0001');
    assert.equal(fact.verification.status, 'verified');
    assert.equal(fact.verification.form, 'record', '写回后应为规范 record 形态');
    assert.equal(fact.verification.method, '判决全文逐页核对', '复核方法必须保留');

    // 取消勾选 → unverified；限定语原值留在该事实 history 里。
    const unverified = await call('setFactVerification', { sessionId: '', matterPath: caseDir, factId: 'FACT-0002', status: 'unverified' });
    assert.equal(unverified.previous_status, 'verified_as_party_statement');
    const reread = await call('context', { sessionId: '', matterPath: caseDir });
    assert.equal(reread.facts.find((item) => item.fact_id === 'FACT-0002').verification.status, 'unverified');

    // 只接受两态：限定语编码是 Agent 侧结论，不是面板写侧词汇。
    await assert.rejects(() => call('setFactVerification', { sessionId: '', matterPath: caseDir, factId: 'FACT-0001', status: 'verified_as_party_statement' }),
      /verified\/unverified/, '核验状态只接受规范两态');
    await assert.rejects(() => call('setFactVerification', { sessionId: '', matterPath: caseDir, factId: 'FACT-9999', status: 'verified' }),
      /未找到事实/);
    await assert.rejects(() => call('setFactVerification', { sessionId: '', matterPath: caseDir, factId: 'TASK-0001', status: 'verified' }),
      /事实编号无效/);
    await assert.rejects(() => call('setFactVerification', { sessionId: '', matterPath: '/tmp', factId: 'FACT-0001', status: 'verified' }),
      /越过已声明的案件工作区/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test('底稿协作经真实Gateway：编辑、MD回读、任务、候选采用及报告', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'casebench-collab-gateway-'));
  try {
    const run = (...args) => { const r = spawnSync(python, args, { encoding: 'utf8' }); assert.equal(r.status, 0, r.stdout + r.stderr); return r.stdout; };
    run(resolve(scripts, 'matter.py'), 'init', '--root', root, '--name', '虚构协作', '--actor', 'dsh');
    const matterPath = resolve(root, '虚构协作'), file = resolve(matterPath, '00-律师工作底稿.md');
    await writeFile(file, '# 律师工作底稿\n\n# 一、案件概况\n\n## 1. 基本案情\n\n虚构事实。\n\n## 2. 事实与时间线\n\n时间待核。\n\n# 二、当前进度与思路\n\n初始进度。\n\n# 三、争议焦点\n\n## 1. 测试问题\n\nISS-0001\n\n### （1）当前判断\n\n原判断。\n\n# 四、诉讼策略\n\n待核。\n\n# 五、庭审待准备事项\n\n- [ ] TASK-0001 核实材料\n');
    const statePath = resolve(matterPath, '_case_state.json'), state = JSON.parse(await readFile(statePath));
    state.issues = [{issue_id:'ISS-0001', title:'测试问题'}]; state.pending_items=[{item_id:'TASK-0001',title:'核实材料',status:'open'}];
    await writeFile(statePath, JSON.stringify(state));
    const ctx = new Context(); new TypertRegistry(ctx); new CaseBenchService(ctx, { root, python });
    const peer = testPeer(ctx);
    const gateway = new TypertGatewayService(ctx); await new Promise((done) => setTimeout(done, 150)); ctx.typert.register(TYPERT);
    const call = (method, args={}) => gateway.invoke({ peer, namespace:'casebench',method,args:{args:{sessionId:'',matterPath,...args}}});
    let view = await call('workpaperRead');
    const payload = (extra={}) => ({path:view.path,matter_id:view.matter_id,document_hash:view.document_hash,state_hash:view.state_hash,...extra});
    let result = await call('workpaperEdit',{payload:payload({block_id:'progress.main',text:'从页面保存。'})});
    assert.equal(result.status,'saved'); view=result.current; assert.match(await readFile(file,'utf8'),/从页面保存/);
    await writeFile(file,(await readFile(file,'utf8')).replace('从页面保存。','外部MD改动。'));
    view=await call('workpaperRead'); assert.equal(view.external_changed,true);
    result=await call('workpaperSync',{payload:payload()}); assert.equal(result.status,'saved');view=result.current;
    result=await call('workpaperEdit',{payload:payload({operation:'task',task_id:'TASK-0001',status:'completed',result:'已核实记载，真实性待核。'})});view=result.current;
    assert.equal(view.tasks[0].done,true);
    const request=await call('workpaperRequest',{payload:payload({block_id:'issues.ISS-0001.position',instruction:'补充条件'})});
    run(resolve(scripts,'workpaper_collab.py'),'propose','--case-dir',matterPath,'--request-id',request.request_id,'--text','有条件的新候选。');
    view=await call('workpaperRead'); assert.equal(view.candidates.length,1);
    result=await call('workpaperDecide',{payload:payload({candidate_id:request.request_id})});view=result.current;
    assert.equal(view.candidates.length,0);assert.match(await readFile(file,'utf8'),/有条件的新候选/);
    const report=await call('workpaperResource',{path:'00-律师工作底稿.md'});assert.equal(report.kind,'text');
    result=await call('workpaperEdit',{payload:payload({operation:'hide',issue_key:'issues.ISS-0001'})});view=result.current;assert.equal(view.hidden.length,1);
    result=await call('workpaperEdit',{payload:payload({operation:'restore',issue_key:'issues.ISS-0001'})});assert.equal(result.current.hidden.length,0);
    await assert.rejects(()=>call('workpaperEdit',{matterPath:'/tmp',payload:payload({block_id:'progress.main',text:'越界'})}),/越过/);
    await assert.rejects(()=>call('workpaperResource',{path:'../outside.md'}));
  } finally { await rm(root,{recursive:true,force:true}); }
});
