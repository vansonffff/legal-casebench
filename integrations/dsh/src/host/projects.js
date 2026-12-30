import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, resolve, relative, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { latestReferences } from './references.js';

const inside = (base, path) => {
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../');
};
const operations = new Set(['summary','matter','context','quoteIssue','workpaperRead','workpaperEdit',
  'workpaperSync','workpaperRequest','workpaperDecide','workpaperResource','setPendingStatus','setFactVerification']);
const canonical = path => realpath(path).catch(()=>null);
const OUTPUT_DIRS = [{ dir: '02-定稿', kind: 'final' }, { dir: '01-过程稿', kind: 'draft' }];
const ignoredOutput = name => name.startsWith('.') || name.startsWith('_') || name.startsWith('~$')
  || name.endsWith('.diff.txt') || name.endsWith('-preview.md') || name.endsWith('.tmp');
const relInside = (base, path) => {
  if (!path) return '';
  if (!isAbsolute(path)) return path.replace(/\\/g, '/').replace(/^\.\//, '');
  const rel = relative(base, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('../') ? rel.replace(/\\/g, '/') : '';
};

async function scanCaseOutputs(matterPath) {
  const results = [];
  const walk = async (dirPath, kind, depth) => {
    if (depth > 3) return;
    let entries = [];
    try { entries = await readdir(dirPath, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      if (ignoredOutput(entry.name)) continue;
      const fullPath = resolve(dirPath, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, kind, depth + 1);
      } else if (entry.isFile()) {
        try {
          const st = await stat(fullPath);
          const relPath = relative(matterPath, fullPath).replace(/\\/g, '/');
          results.push({
            id: `file:${relPath}`,
            title: basename(fullPath),
            kind,
            at: new Date(st.mtimeMs).toISOString(),
            path: relPath,
          });
        } catch { /* 单个文件读取失败时跳过 */ }
      }
    }
  };
  for (const { dir, kind } of OUTPUT_DIRS) {
    await walk(resolve(matterPath, dir), kind, 1);
  }
  return results;
}

async function index(root) {
  const file = resolve(root,'_registry.json');
  const actual=await canonical(file);
  if (actual && actual!==file) throw new Error('登记表路径无效');
  const data = await readFile(file,'utf8').catch(e=>{ if(e.code!=='ENOENT') throw e; });
  if (!data) return [];
  const doc = JSON.parse(data);
  if (doc.schema_version !== 2 || !Array.isArray(doc.matters)) throw new Error('案件登记表不可用');
  return doc.matters.filter(x=>x?.matter_id && typeof x.product_dir==='string' && x.product_dir)
    .map(x=>({matterId:x.matter_id,name:x.name,path:resolve(root,x.product_dir),source:'registry'}))
    .filter(x=>inside(root,x.path));
}

/** 候选只在本次项目、会话和关联版本中有效，不能由浏览器指定任意案件路径。 */
export function projectHandler({ service, getProjects, roots, boundaries, inspect }) {
  const tickets = new Map();
  return async args => {
    const projects = getProjects();
    if (args?.action==='capabilities') return { version:projects?.version===1 ? 1 : 0 };
    if (!projects || projects.version!==1) throw new Error('项目服务未启用');
    return projects.run(args,async project=>{
      const { binding, sessionId } = project;
      const version = binding?.id ?? null;
      const scope = JSON.stringify([args.workspaceId,args.projectId,sessionId,version,project.path]);
      if (args.action!=='state' && args.expected!==version) throw new Error('关联已更新，请重新打开项目');
      if (args.action==='unlink') { project.replace(version,null); return { linked:false }; }
      async function resolveScope() {
        const configured = (await Promise.all(roots.map(canonical))).filter(Boolean);
        const {shared,info,registered} = await boundaries(sessionId,true);
        if (sessionId && registered?.id!==args.workspaceId) throw new Error('当前会话不属于该工作区');
        const dirs = (await Promise.all((shared?.dirs || []).map(canonical))).filter(Boolean);
        const refs = latestReferences(info.events);
        const lists = await Promise.all(configured.map(index));
        const entries = lists.flat();
        const permitted = path=>[...configured,...dirs].some(root=>inside(root,path));
        const validate = async candidate=>{
          const path = await canonical(candidate.path);
          if (!path || path!==candidate.path || !permitted(path)) throw new Error('目录已变化或访问权限不足');
          if (await canonical(resolve(path,'matter.yaml'))!==resolve(path,'matter.yaml')) throw new Error('案件目录无效');
          const actual = await inspect(path);
          if (candidate.matterId && actual.matterId!==candidate.matterId) throw new Error('案件身份已改变');
          const matches = entries.filter(row=>row.path===path || row.matterId===actual.matterId);
          if (matches.some(row=>row.path!==path || row.matterId!==actual.matterId) ||
            (candidate.source==='registry' && !matches.length)) throw new Error('登记缺失或存在案件副本冲突');
          return {...actual,source:matches.length?'registry':'directory'};
        };
        return {dirs,entries,refs,permitted,validate,cwd:info.header?.cwd};
      }
      if (args.action==='state' && binding) {
        try {
          if (project.moved) throw new Error();
          const {validate,refs} = await resolveScope();
          const matter = await validate(binding);
          const conflict = refs.some(r=>r.matterId ? r.matterId!==matter.matterId : r.matterPath!==matter.path);
          return {version,matter,conflict,sessionId:conflict?undefined:sessionId};
        } catch {return {version,paused:true};}
      }
      const {dirs,entries,refs,permitted,validate,cwd} = await resolveScope();
      if (args.action==='state') {
        const exact = permitted(project.path) && await stat(resolve(project.path,'matter.yaml')).then(f=>f.isFile(),()=>false);
        return {version,exact};
      }
      if (args.action==='list') {
        const candidates = new Map();
        for (const path of [project.path,...dirs,cwd,...refs.map(r=>r.matterPath)]) {
          if (!path || !isAbsolute(path) || !permitted(path) || candidates.has(path) || await canonical(path)!==path) continue;
          if (!await stat(resolve(path,'matter.yaml')).then(f=>f.isFile(),()=>false)) continue;
          try { candidates.set(path,await validate({path})); } catch { /* 不列入无效目录 */ }
        }
        for (const entry of entries) if (!candidates.has(entry.path)) candidates.set(entry.path,entry);
        const search = String(args.query||'').trim().toLowerCase();
        const rows = [...candidates.values()].filter(x=>[x.name,x.matterId,x.path].join(' ').toLowerCase().includes(search));
        for (const [id,t] of tickets) if (t.until<Date.now() || t.scope===scope) tickets.delete(id);
        return {total:rows.length,rows:rows.slice(0,80).map(row=>{
          const ticket = randomUUID();
          tickets.set(ticket,{scope,row,until:Date.now()+300000});
          return {...row,ticket,exact:row.path===project.path};
        })};
      }
      if (args.action==='check' || args.action==='bind') {
        const t = tickets.get(args.ticket);
        if (!t || t.scope!==scope || t.until<Date.now()) throw new Error('选择已失效，请重新搜索');
        const matter = await validate(t.row);
        if (args.action==='check') { t.checked=matter; return {matter}; }
        if (JSON.stringify(t.checked)!==JSON.stringify(matter)) throw new Error('请重新核对目标案件');
        tickets.delete(args.ticket);
        project.replace(version,matter);
        return {linked:true};
      }
      if (!binding || project.moved || !operations.has(args.action)) throw new Error('当前项目未关联可用案件');
      const matter = await validate(binding);
      if (['quoteIssue','workpaperRequest'].includes(args.action) &&
        (!sessionId || refs.some(r=>r.matterId ? r.matterId!==matter.matterId : r.matterPath!==matter.path)))
        throw new Error('请先切换到本案会话');
      if (args.action==='summary') {
        const detail=await service.remoteMatter({sessionId,path:matter.path});
        let pending_items=[];
        try {
          const ctxView=await service.remoteContext({sessionId,matterPath:matter.path,matterId:matter.matterId});
          const settled=new Set(['done','completed','closed','cancelled','已完成','已关闭','已取消']);
          pending_items=(ctxView.pending_items || [])
            .map(item=>{
              const status=String(item.status || '').trim();
              const done=settled.has(status.toLowerCase());
              return {
                id:item.item_id,
                title:item.title || '待核事项',
                done,
                ...(status ? {status} : {}),
                ...(item.issue_ref ? {issueRef:item.issue_ref} : {}),
                ...(item.due ? {due:String(item.due)} : {}),
              };
            })
            .sort((a,b)=>Number(a.done)-Number(b.done))
            .slice(0,50);
        } catch { /* 待核摘要不可用时降级为空，不阻断主摘要 */ }
        const registered=(detail.recent_artifacts || []).map((item,idx)=>({
          id:item.artifact_id || String(idx),
          title:item.title || '成果',
          ...(item.kind ? {kind:item.kind} : {}),
          ...(item.at ? {at:String(item.at)} : {}),
          ...(item.path ? {path:relInside(matter.path,item.path) || item.path} : {}),
        }));
        const scanned=await scanCaseOutputs(matter.path);
        const merged=new Map();
        const ts=v=>{ const n=Date.parse(String(v || '')); return Number.isFinite(n)?n:0; };
        for (const item of registered) {
          const key=relInside(matter.path,item.path) || `id:${item.id}`;
          merged.set(key,item);
        }
        for (const item of scanned) {
          const existing=merged.get(item.path);
          if (!existing) { merged.set(item.path,item); continue; }
          const newer=ts(item.at) > ts(existing.at) ? item.at : existing.at;
          merged.set(item.path,{...existing,...(newer ? {at:newer} : {})});
        }
        const recent_artifacts=[...merged.values()]
          .sort((a,b)=>ts(b.at)-ts(a.at))
          .slice(0,5);
        return {
          ...detail.counts,
          proceedings:detail.proceeding_count,
          next_event:detail.next_event ? {
            at:String(detail.next_event.at || ''),
            ...(detail.next_event.location ? {location:detail.next_event.location} : {}),
            ...(detail.next_event.title ? {title:detail.next_event.title} : {}),
          } : null,
          recent_artifacts,
          pending_items,
        };
      }
      const name = 'remote'+args.action[0].toUpperCase()+args.action.slice(1);
      const input = {...args.input, sessionId, matterPath:matter.path, matterId:matter.matterId};
      if (args.action==='matter') input.path=matter.path;
      if (input.payload && input.payload.matter_id!==matter.matterId) throw new Error('底稿案件身份不一致');
      return service[name](input);
    });
  };
}
