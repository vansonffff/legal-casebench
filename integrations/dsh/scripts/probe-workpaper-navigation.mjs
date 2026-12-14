/** 真实 React 组件的隔离浏览器验收；只用虚构数据，不连接日常 profile。 */
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(process.env.CASEBENCH_PLAYWRIGHT || 'playwright');
const { build } = await import(process.env.CASEBENCH_ESBUILD || 'esbuild');
const reactRoot = process.env.CASEBENCH_REACT_ROOT;
assert.ok(reactRoot, 'CASEBENCH_REACT_ROOT 必须指向含 react、react-dom 的 node_modules');
const output = resolve(process.argv[2] || await mkdtemp(join(tmpdir(), 'casebench-navigation-')));
await mkdir(output, { recursive: true });
const source = await readFile(new URL('../client.js', import.meta.url), 'utf8');
const entry = `
import React from ${JSON.stringify(resolve(reactRoot,'react/index.js'))};
import {createRoot} from ${JSON.stringify(resolve(reactRoot,'react-dom/client.js'))};
import {jsx,jsxs} from ${JSON.stringify(resolve(reactRoot,'react/jsx-runtime.js'))};
let helpers;
window.__ModuleLoader__={load:({factory})=>{helpers=factory(n=>n==='react'?React:{jsx,jsxs}).uiHelpers;}};
${source}
const view={status:'ready',path:'00-律师工作底稿.md',documents:[],matter_id:'fictional',document_hash:'d1',state_hash:'s1',hidden:[],history:[],requests:[],tasks:[{id:'TASK-0001',title:'核对虚构材料的付款期间和用途',done:false,result:'',source:''}],links:[],blocks:[{id:'issues.ISS-0001.position',kind:'body',module:'issues',label:'当前判断',text:'虚构案件待核判断。\\n\\n'+('本段仅用于验证滚动和草稿恢复。'.repeat(50)),issue_refs:['ISS-0001']}]};
const matter={id:'fictional',name:'虚构导航验收案',path:'/fictional',type:'litigation',role:'plaintiff',stage:'trial'};
window.probe={writes:[],fail:false};
const remote={workspace:async()=>({matters:[{...matter,status:'ok'}]}),followSession:async()=>({status:'ready',context:{matter,counts:{issues:1},issues:[],facts:[],pending_items:[]}}),matter:async()=>({matter,recent_artifacts:[{title:'虚构最近工作',path:'报告.md'}],final_artifacts:[],authority_refs:[],proceedings:[]}),context:async()=>({matter,counts:{issues:1},issues:[],facts:[],pending_items:[]}),workpaperRead:async()=>structuredClone(view),workpaperEdit:async({payload})=>{window.probe.writes.push(payload);if(window.probe.fail)throw Error('模拟保存失败');view.document_hash='d'+(window.probe.writes.length+1);if(payload.operation==='task'){const task=view.tasks[0];task.done=payload.status==='completed';if(Object.hasOwn(payload,'result'))task.result=payload.result;if(Object.hasOwn(payload,'source'))task.source=payload.source;}return{status:'saved',current:structuredClone(view)};}};
window.previewHelpers=helpers;
const props={remote,sessionId:'browser-fictional',useTabInfo:()=>({tab:{}})};
createRoot(document.getElementById('root')).render(jsx(helpers.CaseBenchBody,props));
`;
const bundled = await build({stdin:{contents:entry,resolveDir:reactRoot,loader:'js'},bundle:true,write:false,format:'iife',platform:'browser'});
await writeFile(join(output,'preview.js'),bundled.outputFiles[0].contents);
await writeFile(join(output,'preview.html'),`<!doctype html><html lang="zh"><meta charset="utf-8"><title>CaseBench 窄屏验收（虚构）</title><style>html,body{margin:0;height:100%;background:#fff}#root{height:800px;width:100%}*{box-sizing:border-box}body.dark{background:#181818;--dsw-alias-label-primary:#eee;--dsw-alias-label-secondary:#bbb;--dsw-alias-label-tertiary:#999;--dsw-alias-border-l3:#444;--dsw-alias-surface-l1:#252525}body.large .cbw-tab{font-size:21px!important}body.large .cb-tab{font-size:21px!important}</style><div id="root"></div><script src="/preview.js"></script></html>`);
const server=createServer(async(req,res)=>{try{res.setHeader('Content-Type',req.url==='/preview.js'?'text/javascript':'text/html');res.end(await readFile(join(output,req.url==='/preview.js'?'preview.js':'preview.html')));}catch{res.statusCode=500;res.end('读取失败');}});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
let browser,page;const errors=[],results=[];
try {
  browser=await chromium.launch({headless:true,...(process.env.CASEBENCH_CHROME?{executablePath:process.env.CASEBENCH_CHROME}:{})});
  page=await browser.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
  const url=`http://127.0.0.1:${server.address().port}`;
  for(const width of (process.env.CASEBENCH_FAST ? [] : [240,280,320,800]))for(const theme of ['light','dark'])for(const large of [false,true]) {
    await page.setViewportSize({width,height:900});await page.goto(url);await page.locator('.cbw-tabs').waitFor();
    await page.evaluate(({theme,large})=>{document.body.className=(theme==='dark'?'dark ':'')+(large?'large':'');},{theme,large});
    await page.waitForTimeout(120);
    const rail=page.locator('.cbw-tabs');
    const overflowing=await rail.evaluate(el=>el.scrollWidth>el.clientWidth+1);
    if(overflowing) {
      await rail.evaluate(el=>{el.scrollLeft=0;});await page.waitForTimeout(80);
      console.log(JSON.stringify({width,theme,large,edge:await rail.evaluate(el=>({left:el.scrollLeft,width:el.clientWidth,total:el.scrollWidth}))}));
      assert.equal(await page.getByRole('button',{name:'向左滚动底稿标签'}).count(),0);
      await page.getByRole('button',{name:'向右滚动底稿标签'}).click();await page.waitForTimeout(400);
      assert.ok(await rail.evaluate(el=>el.scrollLeft>0),'箭头应滚动');
      await rail.evaluate(el=>{el.scrollLeft=el.scrollWidth;});await page.waitForTimeout(100);
      assert.equal(await page.getByRole('button',{name:'向右滚动底稿标签'}).count(),0);
      assert.equal(await page.getByRole('button',{name:'向左滚动底稿标签'}).count(),1);
    } else assert.equal(await page.locator('.cbw-tab-arrow').count(),0);
    await rail.getByRole('tab',{name:'庭审准备'}).click();
    const tab=rail.getByRole('tab',{name:'庭审准备'});
    const visible=await tab.evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1;});assert.ok(visible,'当前标签完整可见');
    const check=page.getByRole('checkbox',{name:'核对虚构材料的付款期间和用途'});await check.check();await page.getByRole('button',{name:'补充结果'}).waitFor();
    assert.equal(await page.getByLabel('核实结果',{exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>Object.hasOwn(window.probe.writes[0],'result')),false);
    await page.getByRole('button',{name:'补充结果'}).click();
    const height=await page.getByLabel('核实结果',{exact:true}).evaluate(el=>el.getBoundingClientRect().height);assert.equal(height,64);
    await page.getByRole('button',{name:'保存结果'}).click();await page.getByRole('button',{name:'补充结果'}).waitFor();
    assert.equal(await page.evaluate(()=>window.probe.writes[1].result),'');
    await page.getByRole('tab',{name:'案件资料',exact:true}).click();
    assert.equal(await page.getByText('案件上下文',{exact:true}).count(),0);await page.getByText('虚构最近工作',{exact:true}).waitFor();
    await page.getByRole('tab',{name:'律师工作底稿',exact:true}).click();await page.getByRole('button',{name:'补充结果'}).waitFor();
    const noOverflow=await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth);assert.ok(noOverflow,'页面不得横向溢出');
    // 检查鼠标悬停和真实按住，不把 click 后截图当作 active 状态。
    for(const target of [page.getByRole('tab',{name:'律师工作底稿',exact:true}),tab,...(await page.locator('.cbw-tab-arrow').count()?[page.locator('.cbw-tab-arrow').first()]:[])]) {
      await target.hover();const box=await target.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
      const style=await target.evaluate(el=>({active:el.matches(':active'),bg:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage,shadow:getComputedStyle(el).boxShadow}));
      await page.mouse.up();assert.equal(style.active,true);assert.equal(style.bg,'rgba(0, 0, 0, 0)');assert.equal(style.image,'none');assert.equal(style.shadow,'none');
    }
    results.push({width,theme,large,overflowing,resultHeight:height,noOverflow});
    if(width===280&&theme==='light'&&!large)await page.screenshot({path:join(output,'280px.png'),fullPage:true});
  }
  // 同一实例内验证键盘、容器收缩、草稿及阅读位置恢复，而非靠重新加载规避状态问题。
  await page.setViewportSize({width:800,height:900});await page.goto(url);await page.locator('.cbw-tabs').waitFor();
  const selected=page.locator('.cbw-tab[aria-selected="true"]');
  await selected.focus();await selected.press('End');await page.getByRole('button',{name:'补充结果'}).count();
  await page.waitForTimeout(80);assert.equal(await page.locator('.cbw-tab[aria-selected="true"]').innerText(),'庭审准备');
  await page.setViewportSize({width:240,height:900});await page.waitForTimeout(120);
  assert.ok(await page.locator('.cbw-tab[aria-selected="true"]').evaluate(el=>{const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1;}));
  await page.locator('.cbw-tab[aria-selected="true"]').press('Home');await page.waitForTimeout(80);
  assert.equal(await page.locator('.cbw-tab[aria-selected="true"]').innerText(),'案件概况');
  await page.getByRole('tab',{name:'争议焦点',exact:true}).click();await page.getByRole('button',{name:'编辑',exact:true}).click();
  await page.getByLabel('编辑当前判断',{exact:true}).fill('未保存的虚构律师草稿');
  await page.getByRole('tab',{name:'案件资料',exact:true}).click();await page.getByText('虚构最近工作',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'律师工作底稿',exact:true}).click();
  assert.equal(await page.getByLabel('编辑当前判断',{exact:true}).inputValue(),'未保存的虚构律师草稿');
  await page.getByRole('button',{name:'取消',exact:true}).click();
  await page.locator('.cbw-reading').evaluate(el=>{el.scrollTop=140;});await page.waitForTimeout(80);
  const position=await page.locator('.cbw-reading').evaluate(el=>el.scrollTop);
  await page.getByRole('tab',{name:'案件资料',exact:true}).click();await page.getByText('虚构最近工作',{exact:true}).waitFor();
  await page.getByRole('tab',{name:'律师工作底稿',exact:true}).click();await page.getByRole('button',{name:'编辑',exact:true}).waitFor();
  assert.equal(await page.locator('.cbw-reading').evaluate(el=>el.scrollTop),position);
  await page.getByRole('tab',{name:'庭审准备',exact:true}).click();
  console.log('additional checks: keyboard, resize, draft and scroll restored');
  await page.evaluate(()=>{window.probe.fail=true;});
  await page.getByRole('checkbox').click();await page.getByRole('alert').filter({hasText:'模拟保存失败'}).waitFor();
  assert.equal(await page.getByRole('checkbox').isChecked(),false);
  await page.evaluate(()=>{window.probe.fail=false;});
  await page.getByRole('tab',{name:'案件资料',exact:true}).click();await page.getByText('虚构最近工作',{exact:true}).waitFor();
  await page.getByRole('button',{name:'← 返回',exact:true}).click();await page.getByRole('textbox',{name:'搜索案件'}).waitFor();
  assert.equal(await page.getByRole('tab',{name:'律师工作底稿',exact:true}).count(),0);
  assert.deepEqual(errors,[]);await writeFile(join(output,'browser-results.json'),JSON.stringify({results,errors,additional:['keyboard','container-resize','draft-restore','scroll-restore','failed-write','materials-back-to-list']},null,2));
  console.log(JSON.stringify({scenarios:results.length,errors,output}));
}catch(error){if(page){await page.screenshot({path:join(output,'failure.png'),fullPage:true});await writeFile(join(output,'failure.txt'),await page.locator('body').innerText());}throw error;}finally{await browser?.close();await new Promise(done=>server.close(done));}
