"""5.1业务回归：纯虚构源材料、逐源状态、五节底稿、旧案/冲突/恢复。"""
import copy
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
SCRIPTS=ROOT/'skills/legal-case-bench/common/scripts'
sys.path.insert(0,str(SCRIPTS))
import fact_source as fs
import memory
import workpaper
from memory_render import extract, issue_path
from memory_contract import safe_path
from state_update import mutate
from workspace_io import file_digest
from casebench_view import _context_view
import test_case_memory as legacy
from test_case_memory import tree, run

class V51Tests(legacy.MemoryTests):
    # 仅继承建案/候选助手，不重复运行父类的5.0版式断言。
    def enabled(self): memory.enable(self.case,'codex')
    def material_source(self, name='原始工资记录.txt', text='虚构甲公司2024年6月应付工资5000元。'):
        p=self.case/name;p.write_text(text,encoding='utf-8')
        return {'relative_path':name,'sha256':file_digest(p),'document_type':'text',
                'extraction_method':'native_text','locator':{'line':1},'origin_role':'original','quote':text,
                'high_impact_fields':['主体','期间','金额']}
    def entry(self,source=None,key='fact-1'):
        return {'matter_id':self.matter_id,'entry_id':key,'kind':'material_record','text':'工资表记载2024年6月应付工资5000元。',
                'source_party':'虚构甲公司工资表','sources':[source or self.material_source()], 'issue_refs':['ISS-0001'],'date':'2024-06'}
    def setup51(self):
        self.enabled()
        self.apply(self.payload(position='代发工资并不能单独决定用工主体。',
            facts='双方对劳动关系归属有争议。',supporting='合同载明甲公司。',counter='乙公司账户付款，不利于单一主体解释。',
            law='仅作虚构研究示范，尚未完成法律检索。',pending='谁决定考勤和工资？目的：核实实际管理主体。',
            strategy='## 主要突破方向\n调取合同及管理记录，关联本争点。\n## 需要防范的问题\n不能把代发直接等同用工。\n## 备位考虑\n若实际管理主体不同，申请调取人员安排记录后重评。'))
    def test_51_native_without_confirmation_and_original_mutation(self):
        self.setup51();p=self.entry();r=fs.register(self.case,p,'codex')
        self.assertEqual(r['source_checks'][0]['status'],'checked')
        self.assertNotIn('verification',self.state()['facts'][0])
        self.assertEqual(self.state()['issues'][0]['current_position']['approval'],'candidate')
        view=_context_view(self.case);before=tree(self.case)
        self.assertEqual(fs.register(self.case,p,'codex')['status'],'unchanged');self.assertEqual(before,tree(self.case))
        second=copy.deepcopy(p);second['entry_id']='shared-original'
        second_result=fs.register(self.case,second,'codex')
        (self.case/p['sources'][0]['relative_path']).write_text('原件替换为另一份金额记录。')
        view2=_context_view(self.case)
        self.assertNotEqual(view['state_hash'],view2['state_hash'])
        self.assertEqual(view2['facts'][0]['source_checks'][0]['status'],'pending')
        # 同一原件被多条Fact引用时，逐条失效不能相互阻断。
        fs.recheck(self.case,r['fact_id'],'codex')
        fs.recheck(self.case,second_result['fact_id'],'codex')
        self.assertIn('原件已变更',(self.case/'00-律师工作底稿.md').read_text())
    def test_51_five_parts_and_direct_questions_not_truncated(self):
        self.setup51();fs.register(self.case,self.entry(),'codex')
        doc=(self.case/'00-律师工作底稿.md').read_text()
        self.assertEqual([x for x in doc.splitlines() if x.startswith('# ')][1:],
            ['# 一、案件概况','# 二、当前进度与思路','# 三、争议焦点','# 四、诉讼策略','# 五、庭审待准备事项'])
        for text in ['谁决定考勤和工资','目的：核实实际管理主体','合同载明甲公司','乙公司账户付款','申请调取人员安排记录','2024-06（仅明确到月）','原文已核对']:
            self.assertIn(text,doc)
        self.assertNotIn('客观事实已确认',doc)
        self.assertEqual(len(self.state()['pending_items']),1)
        fifth=doc.split('# 五、庭审待准备事项')[1]
        self.assertEqual(fifth.count('- [ ]'),1)
        self.assertNotIn('尚未登记为待办',fifth)
        self.assertEqual(memory.refresh(self.case,'codex')['status'],'unchanged')
    def test_51_multisource_does_not_upgrade_all(self):
        self.enabled();original=self.material_source();other=self.material_source('OCR摘录.txt','扫描识别文字。')
        other.update(document_type='derived_excerpt',origin_role='derived_excerpt',extraction_method='ocr')
        p=self.entry(original);p['sources'].append(other);r=fs.register(self.case,p,'codex')
        self.assertEqual([s['status'] for s in r['source_checks']],['checked','pending'])
        self.assertIn('仅 OCR',(self.case/'00-律师工作底稿.md').read_text())
    def test_51_legacy_ids_kinds_and_verification_not_upgraded(self):
        self.enabled()
        legacy={'id':'F-001','text':'旧方陈述','kind':'model_inference','verification':'verified_as_party_statement','sources':['旧摘录第2页']}
        mutate(self.state_path,'codex','legacy',lambda d:d['facts'].append(copy.deepcopy(legacy)))
        before=self.state()['facts'][0]
        memory.refresh(self.case,'codex')
        self.assertEqual(self.state()['facts'][0],before)
        self.assertEqual(_context_view(self.case)['facts'][0]['source_checks'][0]['status'],'pending')
        p=self.entry();p['kind']='model_inference'
        with self.assertRaises(ValueError):fs.register(self.case,p,'codex')
    def test_51_paths_identity_and_forged_checked_rejected(self):
        self.enabled();source=self.material_source();before=tree(self.case)
        for relative in ('../原始工资记录.txt','C:/outside.txt','材料\\outside.txt','/outside.txt'):
            s=copy.deepcopy(source);s['relative_path']=relative
            with self.assertRaises(ValueError):fs.register(self.case,self.entry(s),'codex')
        outside=self.root/'outside.txt';outside.write_text('outside');(self.case/'link').symlink_to(outside)
        s=copy.deepcopy(source);s['relative_path']='link'
        with self.assertRaises(ValueError):fs.register(self.case,self.entry(s),'codex')
        p=self.entry(source);p['matter_id']='other'
        with self.assertRaises(ValueError):fs.register(self.case,p,'codex')
        s=copy.deepcopy(source);s['source_check']={'status':'checked'}
        with self.assertRaises(ValueError):fs.register(self.case,self.entry(s),'codex')
        self.assertEqual(self.state()['facts'],[])
    def test_51_user_statement_and_conflict_no_truth_promotion(self):
        self.enabled();p=self.entry();p.update(kind='user_statement',dispute_status='disputed',sources=[{'document_type':'user_statement','extraction_method':'user_input','statement_ref':'本次用户输入1'}])
        r=fs.register(self.case,p,'codex');self.assertEqual(r['source_checks'][0]['status'],'pending')
        corrected=self.entry(key='correction');corrected['supersedes']=[r['fact_id']];corrected['conflicts_with']=[r['fact_id']];corrected['dispute_status']='conflicting_sources'
        fs.register(self.case,corrected,'codex');self.assertEqual(len(self.state()['facts']),2)
        claim=self.entry(key='party-claim');claim['kind']='party_statement';claim['source_party']='虚构原告的书面主张'
        result=fs.register(self.case,claim,'codex')
        self.assertEqual(result['source_checks'][0]['status'],'checked')
        self.assertEqual(self.state()['facts'][-1]['kind'],'party_statement')
        self.assertNotIn('verification',self.state()['facts'][-1])
    def test_51_checked_time_format_not_semantic_but_risk_is(self):
        self.enabled();fs.register(self.case,self.entry(),'codex');v=_context_view(self.case)['state_hash']
        mutate(self.state_path,'codex','time-format',lambda d:d['facts'][0]['sources'][0]['source_check'].update(checked_at='2026-10-16T01:00:00Z'))
        self.assertEqual(v,_context_view(self.case)['state_hash'])
        mutate(self.state_path,'codex','risk',lambda d:d['facts'][0]['sources'][0]['source_check'].update(limitations=['金额上下文需注意']))
        self.assertNotEqual(v,_context_view(self.case)['state_hash'])
    def test_51_source_transaction_crash_and_recover(self):
        self.setup51();p=self.entry()
        with self.assertRaises(RuntimeError):fs.register(self.case,p,'codex',fail_after=1)
        with self.assertRaises(RuntimeError):memory.context(self.case)
        from memory_transaction import recover
        recover(self.case)
        self.assertEqual(len(self.state()['facts']),1)
        self.assertIn('5000元',(self.case/'00-律师工作底稿.md').read_text())
        self.assertEqual(memory.refresh(self.case,'codex')['status'],'unchanged')
    def test_51_manual_strategy_protected_and_preview_diff(self):
        self.setup51();path=self.case/'00-律师工作底稿.md'
        text=path.read_text();path.write_text(text.replace('调取合同及管理记录','律师决定先行调取人事档案'))
        before=path.read_bytes();state=self.state_path.read_bytes()
        with self.assertRaises(RuntimeError):memory.refresh(self.case,'codex')
        result=workpaper.migrate(self.case,apply=True)
        self.assertEqual(result['status'],'manual_merge_required');self.assertEqual(before,path.read_bytes());self.assertEqual(state,self.state_path.read_bytes())
        self.assertIn('律师决定先行调取人事档案',(self.case/'00-律师工作底稿.5.1-diff.txt').read_text())
    def test_51_lawyer_confirmed_strategy_not_overwritten_by_fact(self):
        self.setup51();p=self.payload('lawyer-strategy',strategy='保留已确认策略。')
        memory.capture(self.case,p,'codex');memory.confirm(self.case,p['capture_id'],'测试律师','测试明确指示','确认此策略。');memory.commit_capture(self.case,p['capture_id'],'codex')
        issue=self.case/issue_path('ISS-0001');before=issue.read_bytes()
        fs.register(self.case,self.entry(),'codex');self.assertEqual(before,issue.read_bytes())
        self.assertIn('律师已确认',(self.case/'00-律师工作底稿.md').read_text())
    def test_51_migration_preview_apply_preserve_tail_and_final(self):
        self.enabled()
        mutate(self.state_path,'codex','old',lambda d:d['memory'].update(renderer_version='5.0'))
        self.apply(self.payload());path=self.case/'00-律师工作底稿.md'
        path.write_text(path.read_text()+'\n律师手写尾段\n')
        final=self.case/'02-定稿/正式文件.txt';final.parent.mkdir(exist_ok=True);final.write_text('正式定稿只读')
        before=path.read_bytes();state=self.state_path.read_bytes()
        self.assertEqual(workpaper.migrate(self.case)['status'],'preview');self.assertEqual(before,path.read_bytes());self.assertEqual(state,self.state_path.read_bytes())
        self.assertEqual(workpaper.migrate(self.case,apply=True)['status'],'applied');self.assertIn('律师手写尾段',path.read_text());self.assertEqual(final.read_text(),'正式定稿只读')
    def test_51_concurrent_entry_retries_allocate_once(self):
        self.setup51();p=self.entry();results=[]
        def run_one():
            try:results.append(fs.register(self.case,p,'codex')['status'])
            except Exception as e:results.append(type(e).__name__)
        ts=[threading.Thread(target=run_one) for _ in range(2)]
        for t in ts:t.start()
        for t in ts:t.join()
        self.assertEqual(len(self.state()['facts']),1)
        self.assertIn('registered',results)
    def test_51_batch_reports_each_result(self):
        self.enabled();p=self.entry();bad=copy.deepcopy(p);bad['kind']='model_inference'
        inp=self.root/'batch.json';inp.write_text(json.dumps([p,bad]))
        r=run('fact_source.py','batch','--case-dir',self.case,'--input',inp)
        self.assertEqual(r.returncode,2);result=json.loads(r.stdout)
        self.assertEqual([x['status'] for x in result['results']],['registered','error'])
        self.assertEqual(len(self.state()['facts']),1)

    def pdf_source(self, name='native.pdf', page=1, mode='native_pdf', extraction='native_text'):
        for f in (ROOT/'tests/fixtures/casebench51').glob('*'):
            if f.suffix in ('.pdf','.png'): shutil.copy2(f,self.case/f.name)
        text='Fictional Alpha Co. payroll: 2024-06 salary CNY 5000.00.' if page==1 and mode!='scanned_pdf' else 'Salary due: CNY 6000.00'
        return {'relative_path':name,'sha256':file_digest(self.case/name),'document_type':mode,
                'extraction_method':extraction,'locator':{'page':page,'region':'salary row'},
                'origin_role':'original','quote':text,'high_impact_fields':['金额','期间','主体']}
    def test_51_pdf_native_ocr_and_mixed_page_scoping(self):
        self.enabled()
        a=fs.check_source(self.case,self.pdf_source(),'codex')
        self.assertEqual(a['source_check']['status'],'checked')
        self.assertEqual(a['source_check']['checked_against'],'text_layer')
        scan=self.pdf_source('scan.pdf',1,'scanned_pdf','ocr')
        self.assertEqual(fs.check_source(self.case,scan,'codex')['source_check']['status'],'pending')
        native=self.pdf_source('mixed.pdf',1,'mixed_pdf')
        self.assertEqual(fs.check_source(self.case,native,'codex')['source_check']['status'],'checked')
        scanpage=self.pdf_source('mixed.pdf',2,'mixed_pdf')
        self.assertEqual(fs.check_source(self.case,scanpage,'codex')['source_check']['status'],'pending')
        invalid=self.pdf_source('native.pdf',99)
        with self.assertRaises(ValueError):fs.check_source(self.case,invalid,'codex')
    def test_51_image_receipt_lifecycle_and_blur_block(self):
        self.enabled();scan=self.pdf_source('scan.pdf',1,'scanned_pdf','ocr')
        r=fs.register(self.case,self.entry(scan),'codex');receipt=fs.prepare_image(self.case,scan)
        # 测试仅验证受信观察提交协议，真正观看在demo验收另行记录。
        observation={'receipt':receipt['receipt'],'observation':'测试模拟：已核对工资表行及表头，金额为6000.00。',
            'quote':scan['quote'],'legible':True,'ambiguities':[],
            'field_checks':{'金额':'6000.00，CNY，逐位核对','期间':'2024-06，表头期间','主体':'Fictional Alpha Co.，雇主表头'}}
        fs.recheck(self.case,r['fact_id'],'codex',0,observation)
        check=self.state()['facts'][0]['sources'][0]['source_check']
        self.assertEqual(check['status'],'checked');self.assertEqual(check['checked_against'],'page_image')
        self.assertIn('已比对原始影像',(self.case/'00-律师工作底稿.md').read_text())
        # 缺金额复核/伪造凭据/变更原图都不能升级。
        missing=copy.deepcopy(observation);del missing['field_checks']['金额']
        with self.assertRaises(ValueError):fs.check_source(self.case,scan,'codex',missing)
        forged=copy.deepcopy(observation);forged['receipt']='0'*64
        with self.assertRaises(OSError):fs.check_source(self.case,scan,'codex',forged)
        blurred=copy.deepcopy(observation);blurred['legible']=False;blurred['ambiguities']=['关键金额无法辨认']
        self.assertEqual(fs.check_source(self.case,scan,'codex',blurred)['source_check']['status'],'blocked')
        Path(receipt['image_path']).write_bytes(b'changed image')
        with self.assertRaises(ValueError):fs.check_source(self.case,scan,'codex',observation)
    def test_51_rollback_uses_snapshot_and_refuses_later_edits(self):
        self.enabled();mutate(self.state_path,'codex','old',lambda d:d['memory'].update(renderer_version='5.0'))
        self.apply(self.payload());before=self.state_path.read_bytes();doc=(self.case/'00-律师工作底稿.md').read_bytes()
        tx=workpaper.migrate(self.case,apply=True)['transaction_id']
        workpaper.rollback(self.case,tx)
        self.assertEqual(self.state_path.read_bytes(),before);self.assertEqual((self.case/'00-律师工作底稿.md').read_bytes(),doc)
        tx=workpaper.migrate(self.case,apply=True)['transaction_id']
        path=self.case/'00-律师工作底稿.md';path.write_text(path.read_text()+'律师新增')
        with self.assertRaises(RuntimeError):workpaper.rollback(self.case,tx)


    def test_51_unavailable_and_external_material_remain_usable(self):
        self.enabled();source=self.material_source();(self.case/source['relative_path']).unlink();source.pop('sha256')
        p=self.entry(source);r=fs.register(self.case,p,'codex')
        self.assertEqual(r['source_checks'][0]['status'],'blocked')
        self.assertEqual(len(self.state()['pending_items']),1)
        self.assertIn('原件文件不可得',(self.case/'00-律师工作底稿.md').read_text())
        external={'document_type':'native_pdf','extraction_method':'native_text','external_ref':'external-document:fictional-1'}
        r=fs.register(self.case,self.entry(external,'external'),'codex')
        self.assertEqual(r['source_checks'][0]['status'],'pending')
    def test_51_text_location_and_critical_digit_ambiguity(self):
        self.enabled();source=self.material_source(text='应付5000元。\n实付4000元。')
        source.update(quote='实付4000元。',locator={'line':1})
        result=fs.check_source(self.case,source,'codex')
        self.assertEqual(result['source_check']['status'],'blocked')
        source['locator']['line']=2
        self.assertEqual(fs.check_source(self.case,source,'codex')['source_check']['status'],'checked')
    def test_51_highwater_not_reused_after_removal(self):
        self.enabled();p=self.entry();fs.register(self.case,p,'codex')
        mutate(self.state_path,'codex','fixture-remove',lambda d:d.update(facts=[]))
        p['entry_id']='next'
        self.assertEqual(fs.register(self.case,p,'codex')['fact_id'],'FACT-0002')
    def test_51_three_sessions_restore_full_questions_and_confirmations(self):
        self.setup51()
        self.apply(self.payload('B',law='B会话补入适用前提和未核限制。'))
        self.apply(self.payload('C',position='C会话判断：须结合管理记录，仍未认定事实真伪。'))
        result=memory.context(self.case,'ISS-0001')
        self.assertIn('C会话判断',result['overview']);self.assertIn('B会话补入',result['overview'])
        self.assertIn('谁决定考勤和工资',result['overview'])
        self.assertIn('申请调取人员安排记录',result['overview'])
        self.assertEqual(memory.refresh(self.case,'codex')['status'],'unchanged')
    def test_51_crlf_non_ascii_and_old_append_tail_preserved(self):
        self.setup51();path=self.case/'00-律师工作底稿.md'
        path.write_bytes((path.read_text()+'\n律师的非ASCII尾段\n').replace('\n','\r\n').encode())
        memory.refresh(self.case,'codex')
        self.assertIn('律师的非ASCII尾段',path.read_text())
        self.assertIn('工资',path.read_text())
    def test_51_json_written_first_crash_detected_and_no_manual_loss(self):
        from memory_transaction import submit, recover
        from workspace_io import workspace_lock, dump_json_bytes
        self.setup51();state=self.state();state['fixture_revision']='new'
        overview=self.case/'00-律师工作底稿.md';old=overview.read_bytes()
        with workspace_lock(self.case):
            with self.assertRaises(RuntimeError):
                submit(self.case,{'_case_state.json':dump_json_bytes(state),'00-律师工作底稿.md':old+b'\nnew-tail'},
                       {'_case_state.json':file_digest(self.state_path),'00-律师工作底稿.md':file_digest(overview)},
                       {'operation':'fixture-json-first'},fail_after=1)
        self.assertEqual(self.state()['fixture_revision'],'new')
        overview.write_bytes(old+'\n律师人工新改动'.encode())
        before=tree(self.case)
        with self.assertRaises(RuntimeError):recover(self.case)
        self.assertEqual(before,tree(self.case))
    def test_51_manual_issue_edit_blocks_source_update(self):
        self.setup51();path=self.case/issue_path('ISS-0001')
        path.write_text(path.read_text().replace('代发工资并不能','律师新改：代发工资并不能'))
        before=tree(self.case)
        with self.assertRaises(RuntimeError):fs.register(self.case,self.entry(),'codex')
        # 原始夹具文件创建是测试准备，不是业务写入；State与正文保持。
        self.assertEqual(self.state()['facts'],[])
        self.assertEqual(before[str(path.relative_to(self.case))],path.read_bytes())


    def test_51_six_issues_share_fact_without_full_paragraph_repetition(self):
        self.setup51()
        for n in range(2,7):
            added=run('issue.py','add','--case-dir',self.case,'--title',f'虚构第{n}项争议','--actor','codex')
            self.assertEqual(added.returncode,0,added.stderr)
            payload=self.payload(f'session-{n}',position=f'第{n}项须结合其适用前提分析。',pending='无新增事实调查。')
            payload['issue_id']=f'ISS-{n:04d}'
            self.apply(payload)
        p=self.entry();p['issue_refs']=[f'ISS-{n:04d}' for n in range(1,7)]
        p['text']='材料记载前提。'+'仅用于虚构材料的详细说明。'*80
        fs.register(self.case,p,'codex');doc=(self.case/'00-律师工作底稿.md').read_text()
        # 同一长事实仅概况完整保留一次，其余出处限定短引，且6个争点全部可读。
        self.assertEqual(doc.count(p['text']),1)
        for n in range(1,7):self.assertIn(f'ISS-{n:04d}',doc)
        self.assertEqual(len([l for l in doc.splitlines() if l.startswith('# ')][1:]),5)
        self.assertEqual(len(self.state()['pending_items']),1)


    def test_51_legacy_singular_source_and_explicit_current_tasks(self):
        self.setup51()
        def seed(data):
            data['facts']=[{'id':'F-001','kind':'material_record','statement':'旧书面材料记载。',
                            'source':{'file':'虚构原始通知.pdf','locator':'第2页第1段'},'verification':'verified'}]
            data['pending_items'].append({'item_id':'TASK-0010','title':'旧阶段仍需办理的任务',
                                          'priority':'medium','status':'open','issue_ref':'ISS-0001'})
            data['workpaper']={'current_task_refs':['TASK-0010']}
        mutate(self.state_path,'codex','legacy-source-fixture',seed)
        before=self.state()['facts'][0]
        memory.refresh(self.case,'codex')
        doc=(self.case/'00-律师工作底稿.md').read_text()
        self.assertIn('虚构原始通知.pdf',doc);self.assertIn('第2页第1段',doc)
        self.assertIn('来源尚待核对',doc);self.assertEqual(before,self.state()['facts'][0])
        self.assertIn('旧阶段仍需办理的任务',doc.split('# 五、庭审待准备事项')[1])


    def prepared_fixture(self):
        self.setup51()
        folder=self.case/'01-过程稿/编辑底稿';folder.mkdir(parents=True)
        body='案件名称：虚构案件\n\n# 一、案件概况\n\n## 2. 事实与时间线\n\n2024-01-01：虚构材料记载。\n\n# 二、当前进度与思路\n\n待补证。\n\n# 三、争议焦点\n\n## 1. 虚构问题\n\n### （3）法律适用\n\n**法律依据**：尚待核实。\n\n**类案检索结果**：尚未形成报告。\n\n### （4）仍需调查的事实及核实方式\n\n调取原件。\n\n# 四、诉讼策略\n\n条件成立后研究。'
        (folder/'正文.md').write_text(body)
        config={'body_path':'01-过程稿/编辑底稿/正文.md','source_paths':['03-法律问题/ISS-0001.md']}
        (folder/'输入.json').write_text(json.dumps(config))
        return '01-过程稿/编辑底稿/输入.json',folder

    def test_51_prepared_preserves_editorial_and_flags_changed_authority(self):
        config,folder=self.prepared_fixture()
        before=copy.deepcopy(self.state()['issues'])
        self.assertEqual(workpaper.migrate(self.case,apply=True,prepared=config)['status'],'applied')
        doc=(self.case/'00-律师工作底稿.md').read_text()
        self.assertIn('2024-01-01：虚构材料记载',doc)
        self.assertNotIn('需重新编排',doc);self.assertEqual(before,self.state()['issues'])
        self.assertEqual(memory.refresh(self.case,'codex')['status'],'unchanged')
        self.apply(self.payload('later',position='后续新候选'))
        doc=(self.case/'00-律师工作底稿.md').read_text()
        self.assertIn('需重新编排',doc);self.assertIn('虚构材料记载',doc)
        self.assertEqual(workpaper.migrate(self.case,apply=True,prepared=config)['status'],'applied')
        self.assertNotIn('需重新编排',(self.case/'00-律师工作底稿.md').read_text())

    def test_51_prepared_body_and_manual_overview_changes_are_protected(self):
        config,folder=self.prepared_fixture();workpaper.migrate(self.case,apply=True,prepared=config)
        p=folder/'正文.md';p.write_text(p.read_text()+'\n新编辑')
        with self.assertRaises(RuntimeError):memory.refresh(self.case,'codex')
        workpaper.migrate(self.case,apply=True,prepared=config)
        overview=self.case/'00-律师工作底稿.md';overview.write_text(overview.read_text().replace('待补证','律师改动'))
        before=self.state_path.read_bytes()
        self.assertEqual(workpaper.migrate(self.case,apply=True,prepared=config)['status'],'manual_merge_required')
        self.assertEqual(before,self.state_path.read_bytes());self.assertIn('律师改动',overview.read_text())

    def test_51_prepared_rejects_escape_missing_reports_and_unknown_tasks(self):
        config,folder=self.prepared_fixture();p=folder/'输入.json';data=json.loads(p.read_text())
        data['body_path']='../escape.md';p.write_text(json.dumps(data))
        with self.assertRaises(ValueError):workpaper.migrate(self.case,prepared=config)
        data['body_path']='01-过程稿/编辑底稿/正文.md';data['current_task_refs']=['TASK-9999'];p.write_text(json.dumps(data))
        with self.assertRaises(ValueError):workpaper.migrate(self.case,prepared=config)
        data.pop('current_task_refs');p.write_text(json.dumps(data))
        body=folder/'正文.md';body.write_text(body.read_text().replace('类案检索结果','案例'))
        with self.assertRaises(ValueError):workpaper.migrate(self.case,prepared=config)


# unittest 不收集继承的旧版版式断言；原测试模块仍独立运行43项。
for name in dir(legacy.MemoryTests):
    if name.startswith('test_') and not name.startswith('test_51_'):
        setattr(V51Tests,name,None)

if __name__=='__main__':unittest.main()
