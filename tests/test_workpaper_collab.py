"""底稿协作的真实文件回归；夹具为虚构案件。"""
import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];SCRIPTS=ROOT/'skills/legal-case-bench/common/scripts';sys.path.insert(0,str(SCRIPTS))
import workpaper_collab as w
from memory_render import block,extract,sha
from memory_transaction import recover
from workspace_io import file_digest

BODY='''# 一、案件概况

## 1. 基本案情

虚构争议的基本经过。

## 2. 事实与时间线

2024-01：材料记载收到通知。

# 二、当前进度与思路

核实送达资料。

# 三、争议焦点

## 1. 通知是否到达

关联研究：ISS-0001。

### （1）当前判断

已有线索，仍需核实。

### （2）事实依据

有一份摘录，未重核原件。

### （3）法律适用

**法律依据**：虚构研究。

**类案检索结果**：[示例报告](01-过程稿/报告.md)。

### （4）仍需调查的事实及核实方式

调取收件凭证。

## 2. 请求范围

关联研究：ISS-0002。

### （1）当前判断

请求尚需明确。

### （2）事实依据

申请书记载。

### （3）法律适用

规则适用前提待核。

### （4）仍需调查的事实及核实方式

询问请求内容。

# 四、诉讼策略

## 1. 调查送达

### （1）主要突破方向

先核凭证。

# 五、庭审待准备事项

- [ ] TASK-0001｜核实送达
- [ ] TASK-0002｜请求明细
'''
class CollaborationTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name)
  r=subprocess.run([sys.executable,str(SCRIPTS/'matter.py'),'init','--root',str(self.root),'--name','虚构协作案','--actor','codex'],capture_output=True,text=True);self.assertEqual(r.returncode,0,r.stdout+r.stderr)
  self.case=self.root/'虚构协作案';self.main=self.case/w.MAIN
  self.main.write_text('# 律师工作底稿\n\n'+block('overview',BODY)+'\n')
  self.sp=self.case/'_case_state.json';s=json.loads(self.sp.read_text());s['issues']=[{'issue_id':'ISS-0001','title':'通知是否到达'},{'issue_id':'ISS-0002','title':'请求范围'}];s['pending_items']=[{'item_id':'TASK-0001','title':'核实送达','status':'open','issue_ref':'ISS-0001'},{'id':'P-002','item_id':'TASK-0002','item':'请求明细','status':'open','issue_ref':'ISS-0002'}];self.sp.write_text(json.dumps(s,ensure_ascii=False))
  (self.case/'01-过程稿').mkdir(exist_ok=True);(self.case/'01-过程稿/报告.md').write_text('# 虚构报告\n\n仅作测试。')
 def tearDown(self):self.tmp.cleanup()
 def payload(self,**kw):
  v=w.read(self.case);return {'path':v['path'],'matter_id':v['matter_id'],'document_hash':v['document_hash'],'state_hash':v['state_hash'],**kw}
 def edit(self,**kw):return w.edit(self.case,self.payload(**kw))
 def state(self):return json.loads(self.sp.read_text())
 def test_read_zero_write_six_modules_and_local_report(self):
  before={str(p):p.read_bytes() for p in self.case.rglob('*') if p.is_file()};v=w.read(self.case)
  self.assertTrue({'overview','timeline','progress','issues','strategy'}<=set(b['module'] for b in v['blocks']))
  self.assertEqual(len(v['tasks']),2);self.assertTrue(any(l.get('path')=='01-过程稿/报告.md' for l in v['links']))
  self.assertEqual(before,{str(p):p.read_bytes() for p in self.case.rglob('*') if p.is_file()})
 def test_edit_preserves_iss_facts_and_ids_and_conflicts(self):
  old=self.state();payload=self.payload(block_id='issues.ISS-0001.position',text='新的条件判断。');self.assertEqual(w.edit(self.case,payload)['status'],'saved')
  self.assertIn('新的条件判断',self.main.read_text());self.assertEqual(old['facts'],self.state()['facts']);self.assertTrue(self.state()['issues'][0]['source_review']['required'])
  before=self.main.read_bytes();self.assertEqual(w.edit(self.case,payload)['status'],'conflict');self.assertEqual(before,self.main.read_bytes())
 def test_external_md_and_checkbox_reconcile(self):
  self.edit(block_id='issues.ISS-0001.position',text='本轮判断。')
  self.main.write_text(self.main.read_text().replace('本轮判断。','文件中的新判断。').replace('- [ ] **TASK-0002**','- [x] **TASK-0002**'))
  v=w.read(self.case);self.assertTrue(v['external_changed']);r=w.reconcile(self.case,self.payload());self.assertEqual(r['status'],'saved')
  self.assertEqual(self.state()['pending_items'][1]['status'],'completed');self.assertIn('external_md',json.dumps(self.state()))
  self.assertNotIn('verification',self.state()['pending_items'][1])
 def test_remove_restore_keeps_research_and_pending(self):
  before=copy.deepcopy(self.state());self.edit(operation='hide',issue_key='issues.ISS-0001');v=w.read(self.case)
  self.assertFalse(any(b['id']=='issues.ISS-0001.title' for b in v['blocks']));self.assertEqual(len(v['hidden']),1)
  self.assertEqual(before['issues'],self.state()['issues']);self.assertEqual(before['pending_items'],self.state()['pending_items'])
  self.edit(operation='restore',issue_key='issues.ISS-0001');self.assertIn('调取收件凭证',self.main.read_text());self.assertEqual(w.read(self.case)['hidden'],[])
 def test_candidate_is_not_applied_until_accepted_and_stale_detected(self):
  r=w.request(self.case,self.payload(block_id='issues.ISS-0001.position',instruction='明确条件'));key=r['request_id'];before=self.main.read_bytes()
  w.propose(self.case,key,'完整的新候选。');self.assertEqual(before,self.main.read_bytes());self.edit(block_id='issues.ISS-0001.position',text='律师先行修改。')
  r=w.decide(self.case,self.payload(candidate_id=key));self.assertEqual(r['status'],'conflict');self.assertIn('律师先行修改',self.main.read_text())
  r=w.decide(self.case,self.payload(candidate_id=key,resolved=True,text='经比较采用的判断。'));self.assertEqual(r['status'],'saved');self.assertIn('经比较采用',self.main.read_text());self.assertEqual(w.read(self.case)['candidates'],[])
 def test_task_result_reopen_and_stable_legacy_id(self):
  self.edit(operation='task',task_id='TASK-0002',status='completed',result='取得明细，真实性仍待核。',source='报告第2段')
  self.assertIn('- [x] **TASK-0002**',self.main.read_text());self.edit(operation='task',task_id='P-002',status='open')
  t=self.state()['pending_items'][1];self.assertEqual(t['status'],'open');self.assertIn('真实性仍待核',t['workpaper_result'])
 def test_resource_and_matter_boundaries(self):
  self.assertEqual(w.resource(self.case,'01-过程稿/报告.md')['kind'],'text')
  with self.assertRaises(ValueError):w.resource(self.case,'../outside.md')
  with self.assertRaises(ValueError):w.edit(self.case,{**self.payload(),'matter_id':'wrong','block_id':'issues.ISS-0001.position','text':'x'})
  with self.assertRaises(ValueError):w.propose(self.case,'../evil','候选')
 def test_existing_memory_cache_and_refresh_keeps_body(self):
  s=self.state();s['memory']={'schema_version':1,'enabled':True,'renderer_version':'5.1','overview_block_hash':sha(extract(self.main.read_text(),'overview'))};self.sp.write_text(json.dumps(s,ensure_ascii=False))
  self.edit(block_id='issues.ISS-0001.position',text='人工当前口径。')
  from memory_render import overview_document
  from matter_io import load_matter
  result,_=overview_document(self.case,self.state(),load_matter(self.case/'matter.yaml'))
  self.assertEqual(result.count('# 五、'),1);self.assertIn('人工当前口径',result)
 def test_unmapped_tasks_and_manual_notes_survive_other_edit(self):
  self.main.write_text(self.main.read_text().replace('- [ ] TASK-0001｜核实送达','办理说明：保留人工备注。\n\n- [ ] 手工未编号事项\n- [ ] TASK-0001｜核实送达'))
  self.edit(block_id='progress.main',text='新的进度。')
  self.assertIn('手工未编号事项',self.main.read_text());self.assertIn('保留人工备注',self.main.read_text())
 def test_external_result_text_is_synced_instead_of_overwritten(self):
  self.edit(operation='task',task_id='TASK-0001',status='completed',result='旧结果',source='旧来源')
  self.main.write_text(self.main.read_text().replace('核实结果：旧结果','核实结果：外部新结果').replace('来源：旧来源','来源：新来源'))
  w.reconcile(self.case,self.payload())
  self.assertEqual(self.state()['pending_items'][0]['workpaper_result'],'外部新结果')
  self.assertEqual(self.state()['pending_items'][0]['workpaper_source'],'新来源')
 def test_partial_candidate_has_atomic_decision_and_remaining_base(self):
  self.edit(block_id='issues.ISS-0001.position',text='甲。\n\n乙。')
  key=w.request(self.case,self.payload(block_id='issues.ISS-0001.position',instruction='改两段'))['request_id']
  w.propose(self.case,key,'甲改。\n\n乙改。')
  w.decide(self.case,self.payload(candidate_id=key,text='甲手改。\n\n乙。',candidate_text='甲手改。\n\n乙改。',complete=False))
  candidate=w.read(self.case)['candidates'][0];self.assertEqual(candidate['base_text'],'甲手改。\n\n乙。');self.assertEqual(candidate['text'],'甲手改。\n\n乙改。')
  self.assertEqual(self.state()['issues'][0]['workpaper_amendments'][-1]['origin'],'ai_adopt')
  journals=[json.loads(p.read_text()) for p in (self.case/'_memory/transactions').glob('*.json')]
  self.assertTrue(any(any('/candidates/' in e['path'] for e in j['entries']) for j in journals))
  w.decide(self.case,self.payload(candidate_id=key,text='甲改。\n\n乙改。'))
  self.assertEqual(w.read(self.case)['candidates'],[])
 def test_missing_external_markers_stop_without_state_write(self):
  self.edit(block_id='progress.main',text='基线。');before=self.sp.read_bytes()
  self.main.write_text(self.main.read_text().replace('<!-- cbw:progress.main:end -->',''))
  with self.assertRaises(ValueError):w.reconcile(self.case,self.payload())
  self.assertEqual(before,self.sp.read_bytes())
 def test_child_document_stays_in_same_matter(self):
  sub=self.case/'虚构子案';sub.mkdir();(sub/w.MAIN).write_text(BODY)
  v=w.read(self.case,'虚构子案/'+w.MAIN);payload={'path':v['path'],'matter_id':v['matter_id'],'document_hash':v['document_hash'],'state_hash':v['state_hash'],'block_id':'progress.main','text':'子案进度。'}
  before=self.main.read_bytes();self.assertEqual(w.edit(self.case,payload)['status'],'saved');self.assertEqual(before,self.main.read_bytes());self.assertIn('子案进度',(sub/w.MAIN).read_text())
if __name__=='__main__':unittest.main()
