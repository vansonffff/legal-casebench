"""虚构 Matter 验证跨会话底稿、确认边界、事务恢复与兼容。"""
from __future__ import annotations

import copy
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'skills/legal-case-bench/common/scripts'
sys.path.insert(0, str(SCRIPTS))
import memory
from memory_contract import digest
from memory_render import issue_path
from state_update import commit as state_commit, snapshot
from workspace_io import file_digest


def run(script, *args):
    return subprocess.run([sys.executable, str(SCRIPTS / script), *map(str, args)], capture_output=True, text=True)


def tree(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}


class MemoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        init = run('matter.py', 'init', '--root', self.root, '--name', '虚构合同争议', '--actor', 'codex')
        self.assertEqual(init.returncode, 0, init.stderr)
        self.case = self.root / '虚构合同争议'
        self.state_path = self.case / '_case_state.json'
        added = run('issue.py', 'add', '--case-dir', self.case, '--title', '解除通知是否到达', '--actor', 'codex')
        self.assertEqual(added.returncode, 0, added.stderr)
        self.source = self.case / '材料.txt'
        self.source.write_text('纯虚构测试输入：甲方称周一发出通知，乙方否认收到。尚未核验原件。', encoding='utf-8')
        self.matter_id = self.state()['matter_id']

    def tearDown(self):
        self.temp.cleanup()

    def state(self):
        return json.loads(self.state_path.read_text())

    def payload(self, identifier='session-1', **sections):
        return {'schema_version': 1, 'capture_id': identifier, 'matter_id': self.matter_id,
                'issue_id': 'ISS-0001', 'session_ref': identifier, 'kind': 'analysis',
                'summary': '通知到达仍待核，区分发出与到达。',
                'changes': [{'section': key, 'text': value, 'reason': '根据当前输入修订；原件未核。',
                             'sources': [{'kind': 'material', 'relative_path': '材料.txt', 'locator': '第1段',
                                          'verification': 'unverified', 'sha256': file_digest(self.source)}]}
                            for key, value in (sections or {'position': '发出不能单独证明到达；暂保留解除成立观点。'}).items()]}

    def enabled(self):
        memory.enable(self.case, 'codex')
        # 本套保留5.0旧底稿回归；5.1新启用与五节行为由test_casebench51覆盖。
        from state_update import mutate
        mutate(self.state_path, 'codex', 'legacy-render-fixture', lambda d: d['memory'].update(renderer_version='5.0'))

    def apply(self, payload):
        memory.capture(self.case, payload, 'codex')
        return memory.commit_capture(self.case, payload['capture_id'], 'codex')

    def event_payload(self, identifier='events-1'):
        p = self.payload(identifier, facts='通知事件需区分发出与到达；日期以材料为准。')
        p['changes'][0]['events'] = [
            {'date': '2025-05-03', 'text': '甲方称发出通知。', 'kind': 'party_statement', 'source_indices': [0]},
            {'date': None, 'text': '乙方称收到日期不明。', 'kind': 'party_statement', 'source_indices': [0]},
            {'date': '2024-12', 'text': '材料记载双方签约|原件待核。', 'kind': 'material_record', 'source_indices': [0]},
        ]
        return p

    def test_timeline_orders_event_dates_and_keeps_sources_and_uncertainty(self):
        self.enabled()
        self.assertEqual(self.apply(self.event_payload())['status'], 'committed')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertLess(overview.index('| 2024-12'), overview.index('| 2025-05-03'))
        self.assertIn('2024-12（仅明确到月）', overview)
        self.assertIn('| 时间待核 | 乙方称收到日期不明。', overview)
        self.assertIn('材料.txt', overview)
        self.assertIn('第1段（未核验）', overview)
        self.assertIn('当事人陈述', overview)
        self.assertIn('签约\\|原件', overview)
        issue = (self.case / issue_path('ISS-0001')).read_text()
        self.assertIn('2024-12', issue)
        self.assertEqual(self.state()['facts'], [])
        self.assertEqual(len(self.state()['issues'][0]['memory']['timeline_events']), 3)

    def test_bad_events_are_rejected_without_writes(self):
        self.enabled()
        before = tree(self.case)
        for patch in ({'date': '2025-02-30'}, {'date': '2025-13'}, {'date': '0000'},
                      {'date': '下周一'}, {'date': True}, {'source_indices': [1]},
                      {'source_indices': [True]}, {'source_indices': []}, {'source_indices': [0, 0]},
                      {'kind': 'model_inference'}, {'fact_refs': ['FACT-0999']},
                      {'text': '<!-- cb:facts:begin -->'}, {'approval': 'lawyer_confirmed'}):
            p = self.event_payload()
            p['changes'][0]['events'][0].update(patch)
            with self.subTest(patch=patch), self.assertRaises(ValueError):
                memory.capture(self.case, p, 'codex')
            self.assertEqual(tree(self.case), before)
        p = self.event_payload()
        p['changes'][0]['section'] = 'position'
        with self.assertRaises(ValueError):
            memory.capture(self.case, p, 'codex')
        self.assertEqual(tree(self.case), before)

    def test_timeline_cannot_silently_drift_from_replaced_facts(self):
        self.enabled()
        self.apply(self.event_payload())
        before = tree(self.case)
        with self.assertRaisesRegex(ValueError, '完整 events'):
            memory.capture(self.case, self.payload('text-only', facts='更新了事实正文'), 'codex')
        self.assertEqual(tree(self.case), before)
        p = self.event_payload('remove-events')
        p['changes'][0]['events'] = []
        self.assertEqual(self.apply(p)['status'], 'committed')
        self.assertNotIn('| 2025-05-03', (self.case / '00-律师工作底稿.md').read_text())

    def test_confirmed_events_require_new_instruction_to_change(self):
        self.enabled()
        p = self.event_payload()
        memory.capture(self.case, p, 'codex')
        memory.confirm(self.case, p['capture_id'], '测试律师', '指示1', '确认此事件整理，原件仍须核对。')
        memory.commit_capture(self.case, p['capture_id'], 'codex')
        p2 = self.event_payload('date-change')
        p2['changes'][0]['events'][0]['date'] = '2025-05-04'
        memory.capture(self.case, p2, 'codex')
        before = tree(self.case)
        self.assertEqual(memory.commit_capture(self.case, p2['capture_id'], 'codex')['status'], 'needs_confirmation')
        self.assertEqual(tree(self.case), before)
        self.assertIn('2025-05-03', (self.case / '00-律师工作底稿.md').read_text())

    def test_event_transaction_recovery_keeps_overview_and_issue_consistent(self):
        self.enabled()
        p = self.event_payload()
        memory.capture(self.case, p, 'codex')
        with self.assertRaises(RuntimeError):
            memory.commit_capture(self.case, p['capture_id'], 'codex', fail_after=1)
        recovered = run('memory.py', 'recover', '--case-dir', self.case)
        self.assertEqual(recovered.returncode, 0, recovered.stdout + recovered.stderr)
        view = memory.context(self.case, 'ISS-0001')
        self.assertEqual(view['issue']['metadata']['timeline_events'], p['changes'][0]['events'])
        self.assertIn('| 2025-05-03', view['overview'])
        self.assertIn('| 2025-05-03', view['issue']['body'])

    def test_legacy_facts_summary_explicitly_does_not_claim_timeline(self):
        self.enabled()
        self.apply(self.payload(facts='材料叙述中提到的日期不得自动提取为已确认事件。'))
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('尚未登记有明确日期的事件', overview)
        self.assertIn('按法律问题关联的事实摘要', overview)
        self.assertIn('不得自动提取', overview)

    def test_three_sessions_fourth_recovers_without_chat(self):
        self.enabled()
        scenarios = json.loads((ROOT / 'tests/fixtures/case_memory/sessions.json').read_text())
        for scenario in scenarios:
            payload = self.payload(scenario['capture_id'], **scenario['sections'])
            payload['kind'] = scenario['kind']
            self.assertEqual(self.apply(payload)['status'], 'committed')
        before = tree(self.case)
        fourth = run('memory.py', 'context', '--case-dir', self.case, '--issue-id', 'ISS-0001')
        self.assertEqual(fourth.returncode, 0, fourth.stdout + fourth.stderr)
        view = json.loads(fourth.stdout)
        body = view['issue']['body']
        for text in ('当前无法判断', '发出记录仅支持', '对方否认收到', '暂不采用', '核对原始回执'):
            self.assertIn(text, body)
        self.assertLessEqual(view['read_file_count'], 5)
        self.assertEqual(tree(self.case), before)
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('当前无法判断', overview)
        self.assertNotIn('暂倾向通知可能到达', overview)
        self.assertTrue(list((self.case / '_memory/revisions').rglob('old-*')))
        self.assertNotIn('memory', self.state()['facts'])

    def test_disabled_read_is_byte_identical(self):
        before = tree(self.case)
        self.assertFalse(memory.context(self.case)['enabled'])
        self.assertEqual(tree(self.case), before)
        with self.assertRaises(ValueError):
            memory.capture(self.case, self.payload(), 'codex')

    def test_empty_and_malformed_inputs_zero_writes(self):
        self.enabled()
        before = tree(self.case)
        cases = [None, {}, self.payload() | {'changes': []}, self.payload() | {'matter_id': 'other'},
                 self.payload() | {'approval': 'lawyer_confirmed'}, self.payload() | {'kind': 'confirmed_decision'}]
        for value in cases:
            with self.subTest(value=value), self.assertRaises((ValueError, TypeError)):
                memory.capture(self.case, value, 'codex')
            self.assertEqual(tree(self.case), before)

    def test_duplicate_id_and_replay_do_not_write(self):
        self.enabled()
        p = self.payload()
        memory.capture(self.case, p, 'codex')
        before = tree(self.case)
        self.assertEqual(memory.capture(self.case, p, 'codex')['status'], 'duplicate')
        self.assertEqual(tree(self.case), before)
        memory.commit_capture(self.case, p['capture_id'], 'codex')
        before = tree(self.case)
        self.assertEqual(memory.commit_capture(self.case, p['capture_id'], 'codex')['status'], 'already_committed')
        self.assertEqual(tree(self.case), before)
        with self.assertRaises(RuntimeError):
            memory.capture(self.case, p | {'summary': '同键不同内容'}, 'codex')

    def test_same_content_new_id_no_business_change(self):
        self.enabled()
        p = self.payload()
        self.apply(p)
        p['capture_id'] = 'same-content'
        memory.capture(self.case, p, 'codex')
        before = tree(self.case)
        self.assertEqual(memory.commit_capture(self.case, p['capture_id'], 'codex')['status'], 'unchanged')
        self.assertEqual(tree(self.case), before)

    def test_confirmation_is_separate_from_verification(self):
        self.enabled()
        p = self.payload()
        memory.capture(self.case, p, 'codex')
        memory.confirm(self.case, p['capture_id'], '测试律师', '本任务用户指示#1', '保留此倾向，原件仍待核。')
        memory.commit_capture(self.case, p['capture_id'], 'codex')
        issue = self.state()['issues'][0]
        self.assertEqual(issue['memory']['confirmations']['position']['level'], 'lawyer_confirmed')
        p2 = self.payload('challenge', position='新候选倾向相反，不能直接覆盖律师确认。')
        memory.capture(self.case, p2, 'codex')
        before = tree(self.case)
        self.assertEqual(memory.commit_capture(self.case, 'challenge', 'codex')['status'], 'needs_confirmation')
        self.assertEqual(tree(self.case), before)
        memory.confirm(self.case, 'challenge', '测试律师', '本任务用户指示#2', '同意本候选替换原倾向。')
        self.assertEqual(memory.commit_capture(self.case, 'challenge', 'codex')['status'], 'committed')
        body = (self.case / issue_path('ISS-0001')).read_text()
        self.assertIn('未核验', body)
        self.assertEqual(self.state()['facts'], [])

    def test_counterargument_preserves_confirmed_position_and_flags_review(self):
        self.enabled()
        p = self.payload()
        memory.capture(self.case, p, 'codex')
        memory.confirm(self.case, p['capture_id'], '测试律师', '用户指示#1', '确认当前倾向')
        memory.commit_capture(self.case, p['capture_id'], 'codex')
        old_position = self.state()['issues'][0]['current_position']
        p2 = self.payload('counter', counter='相反材料待原件核对。')
        p2['kind'] = 'counterargument'
        self.apply(p2)
        issue = self.state()['issues'][0]
        self.assertEqual(issue['current_position'], old_position)
        self.assertEqual(issue['memory']['research_status'], 'awaiting_verification')

    def test_stale_manual_change_returns_diff_and_preserves_bytes(self):
        self.enabled()
        self.apply(self.payload())
        p = self.payload('stale', position='候选替代判断')
        memory.capture(self.case, p, 'codex')
        path = self.case / issue_path('ISS-0001')
        path.write_text(path.read_text().replace('发出不能单独证明到达', '律师人工修订：仍须核验'))
        before = tree(self.case)
        result = memory.commit_capture(self.case, 'stale', 'codex')
        self.assertEqual(result['status'], 'conflict')
        self.assertTrue(result['diff'])
        self.assertEqual(tree(self.case), before)

    def test_handwritten_area_preserved_and_managed_area_not_adopted(self):
        self.enabled()
        self.apply(self.payload())
        issue = self.case / issue_path('ISS-0001')
        overview = self.case / '00-律师工作底稿.md'
        for path in (issue, overview):
            path.write_text(path.read_text() + '\n律师手工文字：请保留本行。\n')
        self.apply(self.payload('manual-preserve', pending='补取回执原件。'))
        for path in (issue, overview):
            self.assertIn('请保留本行', path.read_text())
        overview.write_text(overview.read_text().replace('一、案件概要', '一、人工重写案件概要'))
        before = tree(self.case)
        with self.assertRaises(RuntimeError):
            memory.context(self.case)
        self.assertEqual(tree(self.case), before)

    def test_same_issue_parallel_only_one_wins(self):
        self.enabled()
        for i in range(2):
            memory.capture(self.case, self.payload(f'parallel-{i}', position=f'候选 {i}'), 'codex')
        results = []
        def worker(i):
            results.append(memory.commit_capture(self.case, f'parallel-{i}', 'codex')['status'])
        threads = [threading.Thread(target=worker, args=(i,)) for i in range(2)]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(sorted(results), ['committed', 'conflict'])

    def test_different_issues_merge_without_lost_update(self):
        self.enabled()
        self.assertEqual(run('issue.py', 'add', '--case-dir', self.case, '--title', '损失范围', '--actor', 'codex').returncode, 0)
        first = self.payload('first')
        second = self.payload('second', position='损失仍须证明。') | {'issue_id': 'ISS-0002'}
        for p in (first, second): memory.capture(self.case, p, 'codex')
        for p in (first, second): self.assertEqual(memory.commit_capture(self.case, p['capture_id'], 'codex')['status'], 'committed')
        self.assertEqual(len(self.state()['memory']['committed']), 2)
        body = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('ISS-0001', body)
        self.assertIn('ISS-0002', body)

    def test_crashes_at_each_file_boundary_recover(self):
        self.enabled()
        for index in range(4):
            p = self.payload(f'crash-{index}', position=f'第 {index} 次测试输入，仍待核。')
            memory.capture(self.case, p, 'codex')
            with self.assertRaises(RuntimeError):
                memory.commit_capture(self.case, p['capture_id'], 'codex', fail_after=index)
            with self.assertRaises(RuntimeError): memory.context(self.case)
            snap = snapshot(self.state_path)
            with self.assertRaises(RuntimeError): state_commit(self.state_path, snap['sha256'], snap['data'], 'codex')
            old_view = run('casebench_view.py', 'context', '--case-dir', self.case)
            self.assertEqual(old_view.returncode, 2)
            recovered = run('memory.py', 'recover', '--case-dir', self.case)
            self.assertEqual(recovered.returncode, 0, recovered.stdout + recovered.stderr)
            self.assertEqual(json.loads(recovered.stdout)['status'], 'recovered')
            self.assertEqual(memory.commit_capture(self.case, p['capture_id'], 'codex')['status'], 'already_committed')
        self.assertEqual(memory.context(self.case)['issues'][0]['research_status'], 'awaiting_verification')

    def test_recovery_refuses_external_edit(self):
        self.enabled()
        memory.capture(self.case, self.payload(), 'codex')
        with self.assertRaises(RuntimeError): memory.commit_capture(self.case, 'session-1', 'codex', fail_after=1)
        overview = self.case / '00-律师工作底稿.md'
        overview.write_text('律师在中断期间的人工文字')
        before = tree(self.case)
        result = run('memory.py', 'recover', '--case-dir', self.case)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(tree(self.case), before)

    def test_cross_case_path_escape_and_symlinks_refused(self):
        self.enabled()
        before = tree(self.case)
        p = self.payload()
        for path in ('../other.txt', '/tmp/other.txt', 'linked/source.txt'):
            if path.startswith('linked'):
                (self.case / 'linked').symlink_to(self.root, target_is_directory=True)
            p['changes'][0]['sources'][0]['relative_path'] = path
            with self.assertRaises(ValueError): memory.capture(self.case, p, 'codex')
            if (self.case / 'linked').is_symlink(): (self.case / 'linked').unlink()
        self.assertEqual(tree(self.case), before)
        other = self.payload() | {'matter_id': 'another-matter'}
        with self.assertRaises(ValueError): memory.capture(self.case, other, 'codex')

    def test_source_change_after_capture_stops_commit(self):
        self.enabled()
        memory.capture(self.case, self.payload(), 'codex')
        self.source.write_text('新证据版本')
        before = tree(self.case)
        with self.assertRaises(ValueError): memory.commit_capture(self.case, 'session-1', 'codex')
        self.assertEqual(tree(self.case), before)

    def test_unknown_fields_existing_note_and_deliverables_preserved(self):
        state = self.state()
        state['custom_extension'] = {'foo': [1, 2]}
        state['issues'][0]['note'] = '历史 note 中存在的限定条件。'
        self.state_path.write_text(json.dumps(state))
        note = self.case / '00-案件笔记.md'
        final = self.case / '02-定稿/人工定稿.md'
        final.write_text('定稿保持不变。')
        originals = {p: p.read_bytes() for p in (note, final, self.case / 'matter.yaml')}
        self.enabled()
        self.apply(self.payload())
        self.assertEqual(self.state()['custom_extension'], {'foo': [1, 2]})
        self.assertEqual(self.state()['schema_version'], 4)
        for path, content in originals.items(): self.assertEqual(path.read_bytes(), content)
        self.assertIn('历史 note', (self.case / issue_path('ISS-0001')).read_text())
        self.assertFalse((self.root / '_methods').exists())
        self.assertFalse((self.root / '_practice').exists())
        memory.enable(self.case, 'codex', False)
        self.assertFalse(memory.context(self.case)['enabled'])

    def test_source_cannot_be_promoted_verified_by_candidate(self):
        self.enabled()
        p = self.payload()
        p['changes'][0]['sources'][0]['verification'] = 'verified'
        before = tree(self.case)
        with self.assertRaises(ValueError): memory.capture(self.case, p, 'codex')
        self.assertEqual(tree(self.case), before)

    def test_existing_unmanaged_file_not_overwritten(self):
        self.enabled()
        path = self.case / '03-法律问题/ISS-0001.md'
        path.parent.mkdir()
        path.write_text('律师原有正文')
        before = tree(self.case)
        with self.assertRaises(RuntimeError): memory.capture(self.case, self.payload(), 'codex')
        self.assertEqual(tree(self.case), before)

    def test_identity_change_blocks_new_entry(self):
        self.enabled()
        memory.capture(self.case, self.payload(), 'codex')
        state = self.state()
        state['matter_id'] = '00000000-0000-4000-8000-000000000001'
        self.state_path.write_text(json.dumps(state))
        before = tree(self.case)
        with self.assertRaises(ValueError): memory.commit_capture(self.case, 'session-1', 'codex')
        self.assertEqual(tree(self.case), before)

    def test_committed_source_change_is_reported_without_rewrite(self):
        self.enabled()
        self.apply(self.payload())
        self.source.write_text('测试来源已经更新，不自动认定旧论证仍适用。')
        before = tree(self.case)
        view = memory.context(self.case, 'ISS-0001')
        self.assertTrue(view['source_warnings'])
        self.assertEqual(view['source_warnings'][0]['status'], 'source_changed_or_missing')
        self.assertEqual(tree(self.case), before)

    def test_missing_capture_field_rejected_even_with_optional_session(self):
        self.enabled()
        p = self.payload()
        del p['kind']
        before = tree(self.case)
        with self.assertRaises(ValueError): memory.capture(self.case, p, 'codex')
        self.assertEqual(tree(self.case), before)

    def test_read_model_new_commands(self):
        self.enabled()
        self.apply(self.payload())
        for command, extra in [('memory-overview', []), ('memory-issue', ['--issue-id', 'ISS-0001'])]:
            before = tree(self.case)
            viewed = run('casebench_view.py', command, '--case-dir', self.case, *extra)
            self.assertEqual(viewed.returncode, 0, viewed.stdout + viewed.stderr)
            self.assertEqual(tree(self.case), before)

    def test_overview_keeps_short_labels_and_avoids_per_row_repetition(self):
        """入口版式：未登记短名时回退完整标题，使往下读时不必回头查编号。"""

        self.enabled()
        self.apply(self.payload(definition='解除通知是否到达用人单位。',
                                facts='（一）发出记录存在。（二）到达记录缺失。',
                                supporting='发出记录仅支持发出行为。',
                                counter='对方否认收到。'))
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('| 编号 | 争点 | 状态 | 更新时间 |', overview)
        # 未登记 short_title：回退完整标题，而不是只剩编号。
        self.assertIn('### [ISS-0001](03-法律问题/ISS-0001.md)｜解除通知是否到达｜待核实', overview)
        self.assertNotIn('（AI 候选，待律师确认；', overview)
        self.assertIn('未另标注者均为 AI 候选，待律师确认。', overview)
        # 事实摘要按分点成行，便于扫读，且不冒充事件时间线。
        self.assertIn('- （一）发出记录存在。', overview)
        self.assertIn('- （二）到达记录缺失。', overview)

    def test_empty_sections_say_their_own_thing_without_grouping_preamble(self):
        """空章节各自说实话，不承诺一个并不存在的"按争点分组"。

        原实现三节共用一句"尚未研究／待确认"，对交付成果节是错的；且空章节
        仍打印分组前言，读者会以为下面有分组，其实什么都没有。
        """

        self.enabled()
        # 只登记立场，登记策略与交付成果都不提交。
        self.apply(self.payload(supporting='支持要点。'))
        overview = (self.case / '00-律师工作底稿.md').read_text()
        external = overview.split('## 六、重要交付成果及内部关联', 1)[1]
        self.assertIn('尚未登记交付成果或内部关联。', external)
        # 交付成果节不得出现"待研究"这类不成立的说法，也不得出现分组前言。
        self.assertNotIn('尚未研究', external)
        self.assertNotIn('下列按争点分组', external)
        # 第四节同理：只说尚未登记策略，且不打印分组前言。
        strategy = overview.split('## 四、诉讼策略、论点取舍与主要风险', 1)[1]
        strategy = strategy.split('## 五、', 1)[0]
        self.assertIn('尚未登记诉讼策略、论点取舍与主要风险', strategy)
        self.assertNotIn('下列按争点分组', strategy)
        # 有内容时分组前言仍然要在——否则读者不知道下面的摘要是候选。
        self.assertIn('下列按争点分组', overview.split('## 三、', 1)[1])
        # 三节都不得只剩一个没有内容的光标题。
        for title in ['## 一、案件概要及办案目标', '## 二、关键事实与时间线',
                      '## 三、核心法律问题与当前判断', '## 四、诉讼策略、论点取舍与主要风险',
                      '## 五、待核实事项与下一步工作', '## 六、重要交付成果及内部关联']:
            body = overview.split(title, 1)[1].split('\n## ', 1)[0]
            self.assertTrue(body.strip(), f'{title} 是空章节')

    def test_empty_undated_subsection_collapses_to_one_line(self):
        """无日期不明事件时，"时间待核"不占标题＋说明＋占位三段。

        收起后仍要保留两件事：已经查过（不是漏渲染），以及不得把日期不明的事实补成某一日。
        """

        self.enabled()
        self.apply(self.payload(supporting='支持要点。'))
        overview = (self.case / '00-律师工作底稿.md').read_text()
        undated = overview.split('### 时间待核', 1)[1].split('### ', 1)[0]
        self.assertIn('暂无已登记的日期不明事件', undated)
        self.assertIn('不得补成某一日', undated)
        # 旧版的独立说明段与占位段各占一段；收起后这一小节只剩正文一行。
        self.assertNotIn('日期不明的事件单独列出', undated)
        self.assertEqual([x for x in undated.split('\n\n') if x.strip()], ['暂无已登记的日期不明事件；日期不明的事实不得补成某一日。'])

    def test_short_title_is_used_in_headings_but_not_in_index(self):
        """登记 short_title 后：正文标题用短名，索引表仍列完整问题本身。

        索引表是「编号代表什么」的权威对照表；若叠加短名会变成
        「短名（完整问题）」的嵌套括号，反而更难读。
        """

        from state_update import mutate
        self.enabled()
        self.apply(self.payload(definition='解除通知是否到达', supporting='支持要点。'))
        def seed(data):
            data['issues'][0]['short_title'] = '通知到达'
        mutate(self.state_path, 'codex', 'test-short-title', seed)
        self.assertEqual(memory.refresh(self.case, 'codex')['status'], 'refreshed')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        # 索引表只出完整问题，不叠加短名、不产生嵌套括号。
        self.assertIn('| [ISS-0001](03-法律问题/ISS-0001.md) | 解除通知是否到达 | 待核实 |', overview)
        self.assertNotIn('通知到达（解除通知是否到达）', overview)
        self.assertNotIn('（解除通知是否到达）', overview)
        # 正文标题用短名，往下读时不必回头查编号。
        self.assertIn('### [ISS-0001](03-法律问题/ISS-0001.md)｜通知到达｜待核实', overview)
        # 短名不是身份：issue_id 与 State 不变。
        self.assertEqual(self.state()['issues'][0]['issue_id'], 'ISS-0001')

    def test_timeline_groups_by_year_and_hides_full_paths(self):
        self.enabled()
        p = self.event_payload()
        p['changes'][0]['sources'][0]['relative_path'] = '10-中间转换/材料摘录.txt'
        target = self.case / '10-中间转换'
        target.mkdir()
        shutil.copyfile(self.source, target / '材料摘录.txt')
        p['changes'][0]['sources'][0]['sha256'] = file_digest(target / '材料摘录.txt')
        self.assertEqual(self.apply(p)['status'], 'committed')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('**2024 年**', overview)
        self.assertIn('**2025 年**', overview)
        # 行内只显示文件名，完整路径仍在链接目标里，来源未核验逐条保留。
        self.assertIn('| 时间 | 事件 | 来源 |', overview)
        self.assertIn('(10-%E4%B8%AD%E9%97%B4%E8%BD%AC%E6%8D%A2/%E6%9D%90%E6%96%99%E6%91%98%E5%BD%95.txt)', overview)
        self.assertEqual(overview.count('（未核验）'), 3)
        self.assertNotIn('关联与确认', overview)

    def test_proceeding_events_are_merged_into_timeline(self):
        """proceedings.events 是已结构化、带确切日期的程序事件，须并入时间线。

        它们没有来源字段，不得冒充已核验的材料记载；核验程度按 status 如实标注。
        """

        from state_update import mutate
        self.enabled()
        self.apply(self.payload(definition='程序事件并入时间线。'))
        def seed(data):
            data['proceedings'] = [{
                'proceeding_id': 'PROC-0001', 'name': '虚构合同争议（一审）',
                'case_number': '（2026）沪0000民初1号',
                'events': [
                    {'event_id': 'EVT-0001', 'type': 'filing', 'at': '2026-03-05T00:00:00+08:00', 'status': 'verified'},
                    {'event_id': 'EVT-0002', 'type': 'hearing', 'at': '2026-05-20T13:45:00+08:00',
                     'location': '第一法庭', 'status': 'claimed-by-manager-report'},
                ]}]
        mutate(self.state_path, 'codex', 'test-seed-proceedings', seed)
        self.assertEqual(memory.refresh(self.case, 'codex')['status'], 'refreshed')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('**2026 年**', overview)
        self.assertIn('起诉立案（程序记录）', overview)
        self.assertIn('开庭（程序记录）', overview)
        # 只取日期，不把占位时分 00:00 或传票时刻写进时间线。
        self.assertIn('| 2026-03-05 |', overview)
        self.assertNotIn('00:00', overview)
        # 核验程度与所属程序如实标注；无来源不得伪装成已核验材料。
        self.assertIn('已核验', overview)
        self.assertIn('仅管理人报告称，未回源', overview)
        self.assertIn('（2026）沪0000民初1号', overview)
        self.assertIn('程序记录来自', overview)
        # 程序事件没有来源链接，不能被当成带 SHA256 的材料摘录。
        self.assertNotIn('（未核验）｜SHA256', overview)

    def test_short_title_rejects_overlong_and_identity_values(self):
        from matter_io import SHORT_TITLE_LIMIT, MatterInvalid, new_issue
        self.assertEqual(len(new_issue('ISS-0001', '标题', short_title='短名')['short_title']), 2)
        with self.assertRaises(MatterInvalid):
            new_issue('ISS-0001', '标题', short_title='长' * (SHORT_TITLE_LIMIT + 1))

    def test_issue_rename_sets_short_title_without_touching_identity(self):
        self.enabled()
        added = run('issue.py', 'add', '--case-dir', self.case, '--title', '备位请求能否准许',
                    '--short-title', '备位请求', '--actor', 'codex')
        self.assertEqual(added.returncode, 0, added.stdout + added.stderr)
        second = json.loads(added.stdout)['issue_id']
        self.assertEqual(self.state()['issues'][1]['short_title'], '备位请求')
        renamed = run('issue.py', 'rename', '--case-dir', self.case, '--issue-id', second,
                      '--short-title', '备位请求范围', '--actor', 'codex')
        self.assertEqual(renamed.returncode, 0, renamed.stdout + renamed.stderr)
        issue = self.state()['issues'][1]
        self.assertEqual(issue['short_title'], '备位请求范围')
        self.assertEqual(issue['title'], '备位请求能否准许')
        rejected = run('issue.py', 'rename', '--case-dir', self.case, '--issue-id', second,
                       '--short-title', '长' * 40, '--actor', 'codex')
        self.assertEqual(rejected.returncode, 2)
        self.assertEqual(self.state()['issues'][1]['short_title'], '备位请求范围')

    def test_refresh_rerenders_layout_without_touching_bodies_or_confirmations(self):
        self.enabled()
        self.apply(self.payload(definition='解除通知是否到达用人单位。'))
        p = self.payload('confirmed')
        memory.capture(self.case, p, 'codex')
        memory.confirm(self.case, p['capture_id'], '测试律师', '指示1', '确认此倾向。')
        memory.commit_capture(self.case, p['capture_id'], 'codex')
        issue = self.case / issue_path('ISS-0001')
        before_issue = issue.read_bytes()
        # 模拟旧版渲染留下的长卡片（超过入口摘要上限）。
        state = self.state()
        state['issues'][0]['memory']['cards']['definition'] = '长' * 900
        self.state_path.write_text(json.dumps(state))
        result = memory.refresh(self.case, 'codex')
        self.assertEqual(result['status'], 'refreshed')
        self.assertEqual(issue.read_bytes(), before_issue)
        self.assertEqual(self.state()['issues'][0]['memory']['confirmations']['position']['level'], 'lawyer_confirmed')
        card = json.loads(self.state_path.read_text())['issues'][0]['memory']['cards']['definition']
        self.assertEqual(card, '解除通知是否到达用人单位。')
        self.assertEqual(memory.refresh(self.case, 'codex')['status'], 'unchanged')

    def test_refresh_refuses_when_issue_body_edited_by_hand(self):
        self.enabled()
        self.apply(self.payload())
        issue = self.case / issue_path('ISS-0001')
        issue.write_text(issue.read_text().replace('发出不能单独证明到达', '律师人工修订'))
        before = tree(self.case)
        with self.assertRaises(RuntimeError):
            memory.refresh(self.case, 'codex')
        self.assertEqual(tree(self.case), before)

    def test_overview_card_excerpt_stops_at_sentence_boundary(self):
        """入口摘要按句收口：句界够远就在句号断开，否则以省略号收尾，都不硬截半句。"""

        from memory_render import CARD_LIMIT, excerpt
        long_first = '甲' * 200 + '。' + '乙' * 400
        self.assertEqual(excerpt(long_first), '甲' * 200 + '。')
        late = '第一句内容完整。' + '续写' * 400
        value = excerpt(late)
        self.assertLessEqual(len(value), CARD_LIMIT)
        self.assertTrue(value.endswith('…'), value[-8:])
        self.enabled()
        self.apply(self.payload(definition=long_first))
        card = self.state()['issues'][0]['memory']['cards']['definition']
        self.assertEqual(card, '甲' * 200 + '。')

    def test_point_split_never_breaks_legal_citations(self):
        """（一）（二）只在段首或句末分点；法条名与条文引用必须整条保留。

        真实案件正文实测有 27 处这类引用（解释（一）／解释（三）／第（五）项／
        与（二）（三）），误切会直接把法律依据拦腰截断。
        """

        from memory_render import splittable
        text = ('（一）依《最高人民法院关于审理劳动争议案件适用法律问题的解释（一）》第1条第（五）项，'
                '劳动者以用人单位未办理社保手续为由请求赔偿的，应予受理。\n\n'
                '（二）依《企业破产法》第113条第1款第1项，欠发工资属职工债权。\n\n'
                '（三）该表述与（二）（三）相矛盾。')
        parts = splittable(text)
        self.assertEqual(len(parts), 3)
        self.assertIn('解释（一）》第1条第（五）项', parts[0])
        self.assertIn('第113条第1款第1项', parts[1])
        self.assertIn('与（二）（三）相矛盾', parts[2])
        # 保留（一）（二）编号，使正文交叉引用仍可对应；且不产生只有编号的空条目。
        self.assertTrue(parts[0].startswith('（一）'), parts[0][:6])
        self.assertGreater(len(parts[2]), 12)

    def test_action_list_is_flat_and_ordered_by_priority_then_due(self):
        """第五节是完整行动清单：不按 ISS 分组，按优先级与期限排序，条目可勾选。"""

        from state_update import mutate
        self.enabled()
        self.apply(self.payload(position='待核。'))
        def seed(data):
            data['pending_items'] = [
                {'item_id': 'TASK-0001', 'title': '低优先级无期限事项', 'issue_ref': 'ISS-0001',
                 'status': 'open', 'priority': 'medium'},
                {'item_id': 'TASK-0002', 'title': '紧急且有期限事项', 'issue_ref': 'ISS-0001',
                 'status': 'open', 'priority': 'urgent', 'due': '2026-10-17'},
                {'item_id': 'TASK-0003', 'title': '已完成事项不应出现', 'issue_ref': 'ISS-0001',
                 'status': 'completed', 'priority': 'urgent'},
                {'item_id': 'TASK-0004', 'title': '高优先级事项', 'issue_ref': 'ISS-0001',
                 'status': 'open', 'priority': 'high', 'note': '须与破产案口径统一'},
            ]
        mutate(self.state_path, 'codex', 'test-seed-pending', seed)
        self.assertEqual(memory.refresh(self.case, 'codex')['status'], 'refreshed')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        section = overview.split('## 五、待核实事项与下一步工作')[1].split('## 六、')[0]
        self.assertIn('未完成 3／4 条', section)
        self.assertNotIn('已完成事项不应出现', section)
        # 清单条目为可勾选行，且不按 ISS 分组（不分组的判据：清单内无 ### 标题）。
        self.assertIn('- [ ] 紧急且有期限事项（紧急 · 期限 2026-10-17 · ISS-0001）', section)
        self.assertNotIn('###', section)
        self.assertLess(section.index('紧急且有期限事项'), section.index('高优先级事项'))
        self.assertLess(section.index('高优先级事项'), section.index('低优先级无期限事项'))
        self.assertIn('条目备注', section)
        self.assertIn('须与破产案口径统一', section)

    def test_action_list_surfaces_pending_items_not_registered_as_todo(self):
        """争点提出但未登记进 pending_items 的待核事项须单列，不静默丢失。"""

        self.enabled()
        self.apply(self.payload(facts='事实待核。', pending='（一）须调取官方社保明细。（二）须核实代缴状态。'))
        overview = (self.case / '00-律师工作底稿.md').read_text()
        self.assertIn('尚未登记为待办条目的待核事项', overview)
        self.assertIn('须调取官方社保明细。', overview)
        self.assertIn('须核实代缴状态。', overview)

    def test_action_list_accepts_legacy_field_names(self):
        """待办字段名在各案不统一（title／item、item_id／id、origin），按探测读取。"""

        from state_update import mutate
        self.enabled()
        self.apply(self.payload(position='待核。'))
        def seed(data):
            data['pending_items'] = [
                {'id': 'P-001', 'item': '调取 300 万元进账凭证。', 'status': 'pending',
                 'origin': 'case-init扫描', 'priority': 'P0'},
            ]
        mutate(self.state_path, 'codex', 'test-legacy-pending', seed)
        memory.refresh(self.case, 'codex')
        overview = (self.case / '00-律师工作底稿.md').read_text()
        section = overview.split('## 五、待核实事项与下一步工作')[1].split('## 六、')[0]
        self.assertIn('- [ ] 调取 300 万元进账凭证。（紧急）', section)
        # origin 是来源出处，不是备注，不得混入。
        self.assertNotIn('条目备注', section)
        self.assertNotIn('case-init扫描', section)


if __name__ == '__main__':
    unittest.main()
