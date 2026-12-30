import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, realpath, rm, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Context } from '@deepseek-ai/cordis';
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry';
import { CaseBenchService } from '../src/host/index.js';

test('项目入口只信已核验候选，阻止越权、跨案、过期写入和重复登记', async () => {
  const temp=await realpath(await mkdtemp(join(tmpdir(),'cb-project-')));
  const root=join(temp,'library'), other=join(temp,'other');
  const python=process.env.CASEBENCH_PYTHON || 'python3.12';
  try {
    for (const path of [root,other]) {
      await mkdir(path);
      const r=spawnSync(python,[join(import.meta.dirname,'../dist/skill/scripts/matter.py'),'init','--root',path,'--name','示例案','--actor','dsh']);
      assert.equal(r.status,0);
    }
    const ctx=new Context();
    new TypertRegistry(ctx);
    const service=new CaseBenchService(ctx,{root,python});
    assert.equal((await service.remoteProject({action:'capabilities'})).version,0);
    let binding;
    const folder=join(other,'示例案');
    const file=join(folder,'00-律师工作底稿.md');
    await writeFile(file, '# 律师工作底稿\n\n# 一、案件概况\n\n## 1. 基本案情\n\n虚构事实。\n\n## 2. 事实与时间线\n\n时间待核。\n\n# 二、当前进度与思路\n\n初始进度。\n\n# 三、争议焦点\n\n## 1. 测试问题\n\nISS-0001\n\n### （1）当前判断\n\n原判断。\n\n# 四、诉讼策略\n\n待核。\n\n# 五、庭审待准备事项\n\n- [ ] TASK-0001 核实材料\n');
    const statePath=join(folder,'_case_state.json');
    const state=JSON.parse(await readFile(statePath));
    state.pending_items=[{item_id:'TASK-0001',title:'核实材料',status:'open',workpaper_source:'虚构回单',workpaper_result:'待复核'}];
    await writeFile(statePath,JSON.stringify(state));
    let paths=[folder];
    ctx.provide('sessions',{get:()=>({header:{cwd:folder},snapshotEvents:()=>[]})});
    ctx.provide('workspaceRegistry',{resolveBySession:()=>({id:'w',defaultEnvironmentId:'env'}),
      environments:{get:()=>({resources:paths.map(path=>({kind:'dir',path}))})}});
    const plugin=ctx.inject([],scoped=>{
      scoped.provide('workplaceCases',{version:1,run:async(_,fn)=>fn({binding,path:folder,sessionId:'s',
        replace:(expected,target)=>{assert.equal(expected,binding?.id??null);binding=target?{...target,id:'v'}:undefined;}})});
    });
    await new Promise(r=>setImmediate(r));
    const run=(action,fields={})=>service.remoteProject({workspaceId:'w',projectId:'p',action,expected:binding?.id??null,...fields});
    const {rows}=await run('list');
    assert.equal(rows.length,2);
    const {ticket}=rows.find(x=>x.exact);
    await assert.rejects(run('bind',{ticket}),/核对/);
    await assert.rejects(run('check',{ticket,projectId:'q'}),/失效/);
    await run('check',{ticket});
    await run('bind',{ticket});
    assert.equal((await run('context',{input:{matterPath:join(root,'示例案')}})).matter.path,folder);
    await assert.rejects(run('workpaperEdit',{input:{payload:{matter_id:'other'}}}),/不一致/);
    const view=await run('workpaperRead');
    const input={payload:{path:view.path,matter_id:view.matter_id,document_hash:view.document_hash,
      state_hash:view.state_hash,block_id:'progress.main',text:'虚构项目交接。'}};
    const result=await run('workpaperEdit',{input});
    assert.equal(result.status,'saved');
    assert.equal((await run('workpaperEdit',{input:{payload:{...input.payload,text:'过期稿'}}})).status,'conflict');
    const applyTask=(v,status)=>run('workpaperEdit',{input:{payload:{operation:'task',task_id:'TASK-0001',status,
      path:v.path,matter_id:v.matter_id,document_hash:v.document_hash,state_hash:v.state_hash}}});
    const done=await applyTask(result.current,'completed');
    assert.equal(done.status,'saved');
    assert.equal((await run('workpaperRead')).tasks[0].done,true);
    assert.match(await readFile(file,'utf8'),/\[x\] \*\*TASK-0001/);
    assert.equal((await applyTask(result.current,'open')).status,'conflict');
    const reopened=await applyTask(done.current,'open');
    assert.equal(reopened.current.tasks[0].done,false);
    assert.equal(reopened.current.tasks[0].result,'待复核');
    assert.equal(reopened.current.tasks[0].source,'虚构回单');
    assert.equal(JSON.parse(await readFile(statePath)).pending_items.length,1);
    const finalDir=join(folder,'02-定稿'), draftDir=join(folder,'01-过程稿');
    await mkdir(finalDir,{recursive:true}); await mkdir(draftDir,{recursive:true});
    const finalFile=join(finalDir,'代理词定稿.docx');
    const draftNew=join(draftDir,'核实报告.md');
    const draftOld=join(draftDir,'旧草稿.md');
    await writeFile(finalFile,'final'); await writeFile(draftNew,'draft'); await writeFile(draftOld,'old');
    await writeFile(join(draftDir,'~$临时锁.docx'),'lock');
    await writeFile(join(draftDir,'.隐藏.md'),'hidden');
    await writeFile(join(draftDir,'预览-preview.md'),'preview');
    await writeFile(join(draftDir,'比对.diff.txt'),'diff');
    await writeFile(join(draftDir,'缓存.tmp'),'tmp');
    await utimes(draftOld,new Date('2026-01-01T00:00:00Z'),new Date('2026-01-01T00:00:00Z'));
    await utimes(draftNew,new Date('2026-06-01T00:00:00Z'),new Date('2026-06-01T00:00:00Z'));
    await utimes(finalFile,new Date('2026-12-01T00:00:00Z'),new Date('2026-12-01T00:00:00Z'));
    const sum=await run('summary');
    assert.deepEqual(sum.recent_artifacts.map(x=>[x.title,x.kind,x.path]),[
      ['代理词定稿','final','02-定稿/代理词定稿.docx'],
      ['核实报告.md','draft','01-过程稿/核实报告.md'],
      ['旧草稿.md','draft','01-过程稿/旧草稿.md'],
    ]);
    paths=[];
    assert.equal((await run('state')).paused,true);
    await assert.rejects(run('context'),/权限/);
    paths=[folder];
    await writeFile(join(root,'_registry.json'),JSON.stringify({schema_version:2,matters:[{matter_id:binding.matterId,product_dir:'副本'}]}));
    assert.equal((await run('state')).paused,true);
    await run('unlink');
    await assert.rejects(run('workpaperSync',{expected:'v'}),/更新/);
    await plugin.dispose();
    assert.equal((await service.remoteProject({action:'capabilities'})).version,0);
  } finally { await rm(temp,{recursive:true,force:true}); }
});
