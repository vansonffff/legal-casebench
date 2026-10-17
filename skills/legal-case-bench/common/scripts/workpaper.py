#!/usr/bin/env python3
"""五部分底稿保守迁移：默认preview＋diff；--apply显式切换，人工冲突零覆盖。"""
from __future__ import annotations
import argparse
import copy
import difflib
import json
from pathlib import Path
from memory_contract import load_case, safe_path
from memory_render import OVERVIEW, block, extract, sha, overview_document, replace
from memory_transaction import submit
from workspace_io import atomic_write, dump_json_bytes, file_digest, workspace_lock
from workpaper_render import render


def migrate(case_dir, actor='codex', apply=False, prepared=None):
    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        root, matter, state = load_case(root)
        path=safe_path(root,OVERVIEW)
        before=path.read_text(encoding='utf-8') if path.exists() else ''
        baseline=file_digest(path); state_baseline=file_digest(root/'_case_state.json')
        data=copy.deepcopy(state)
        if prepared:
            from workpaper_editorial import prepare
            data['workpaper']=prepare(root,data,prepared)
        generated=render(root,data,matter)
        proposed=f"# {matter['matter']['name']}｜律师工作底稿\n\n> 内部工作文件｜来源核对仅指原文一致；判断、策略逐项标注确认等级。\n\n"+block('overview',generated)+'\n'
        conflict=False
        if before:
            try: conflict=sha(extract(before,'overview')) != state.get('memory',{}).get('overview_block_hash')
            except RuntimeError: conflict=True
        if before and not conflict:
            proposed=replace(before,'overview',generated)
        preview=safe_path(root,'00-律师工作底稿.5.1-preview.md')
        diff='\n'.join(difflib.unified_diff(before.splitlines(),proposed.splitlines(),fromfile=OVERVIEW,tofile=preview.name,lineterm=''))+'\n'
        atomic_write(preview,proposed.encode())
        atomic_write(safe_path(root,'00-律师工作底稿.5.1-diff.txt'),diff.encode())
        if not apply or conflict:
            return {'status':'manual_merge_required' if conflict else 'preview', 'preview':str(preview),
                    'notice':'本地人工改动待合并；主文件及权威对象保持原文' if conflict else '原文件未替换；--apply 显式切换'}
        if not data.get('memory',{}).get('enabled'): raise ValueError('先显式启用案件记忆')
        data['memory']['renderer_version']='5.1'
        document,overview_hash=overview_document(root,data,matter)
        if document==before and data==state: return {'status':'unchanged'}
        data['memory']['overview_block_hash']=overview_hash
        tx=submit(root,{OVERVIEW:document.encode(),'_case_state.json':dump_json_bytes(data)},
                  {OVERVIEW:baseline,'_case_state.json':state_baseline}, {'operation':'workpaper-5.1-migration'})
        return {'status':'applied','transaction_id':tx,'preview':str(preview),
                'rollback':'事务 journal 的 entries[].backup 保存原版，恢复前须检查当前文件hash并持同案锁'}


def rollback(case_dir, transaction_id):
    import re
    if not re.fullmatch('[a-f0-9]{32}', transaction_id): raise ValueError('事务编号无效')
    root, _, _ = load_case(case_dir)
    with workspace_lock(root):
        root, matter, _ = load_case(root)
        journal=json.loads(safe_path(root,f'_memory/transactions/{transaction_id}.json').read_text())
        if journal.get('status')!='complete' or journal.get('audit',{}).get('operation')!='workpaper-5.1-migration':
            raise ValueError('仅支持回滚已完成的底稿5.1迁移')
        if file_digest(root/'matter.yaml') != journal.get('matter_hash'):
            raise RuntimeError('Matter 配置已变化，停止回滚')
        outputs={};expected={}
        for entry in journal['entries']:
            rel=entry['path']
            if rel not in (OVERVIEW,'_case_state.json') or not entry.get('backup'):
                raise ValueError('迁移前无完整快照，不能安全回滚')
            if file_digest(safe_path(root,rel))!=entry['new_hash']:
                raise RuntimeError('迁移后文件已变化，禁止回滚覆盖人工或研究增量')
            content=safe_path(root,entry['backup']).read_bytes()
            import hashlib
            if hashlib.sha256(content).hexdigest()!=entry['expected']:
                raise ValueError('回滚快照损坏')
            outputs[rel]=content;expected[rel]=entry['new_hash']
        tx=submit(root,outputs,expected,{'operation':'workpaper-rollback','reverts':transaction_id})
        return {'status':'rolled_back','transaction_id':tx}


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('--case-dir',required=True)
    p.add_argument('--prepared',help='同案编辑输入JSON相对路径'); p.add_argument('--apply',action='store_true'); p.add_argument('--rollback'); p.add_argument('--actor',default='codex',choices=['codex','dsh','workbuddy','myagents'])
    a=p.parse_args(argv)
    try:
        result=rollback(Path(a.case_dir),a.rollback) if a.rollback else migrate(Path(a.case_dir),a.actor,a.apply,a.prepared)
        print(json.dumps(result,ensure_ascii=False,indent=2));return 2 if result['status']=='manual_merge_required' else 0
    except (ValueError,RuntimeError,OSError,TypeError,KeyError) as exc:
        print(json.dumps({'error':str(exc)},ensure_ascii=False));return 2
if __name__=='__main__': raise SystemExit(main())
