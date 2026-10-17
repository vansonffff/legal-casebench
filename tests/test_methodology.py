"""纯虚构数据验证方法论审批隔离、不可变发布及只读迁移预览。"""
from __future__ import annotations

import copy
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / 'skills/legal-case-bench/common/scripts'
sys.path.insert(0, str(SCRIPTS))
import methodology as methods
from workspace_io import dump_json_bytes, file_digest


def tree(root):
    return {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file() and not p.is_symlink()}


def run(script, *args):
    return subprocess.run([sys.executable, str(SCRIPTS / script), *map(str, args)], capture_output=True, text=True)


class MethodologyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.payload = json.loads((ROOT / 'tests/fixtures/methodology/abstract-method.json').read_text())

    def tearDown(self):
        self.temp.cleanup()

    def propose(self, payload=None, operation='test-1', identifier=None):
        return methods.propose(self.root, payload or self.payload, operation, 'codex', identifier)

    def decision(self, proposed=None):
        proposed = proposed or self.propose()
        item = methods.review(self.root, proposed['id'], proposed['version'])
        return {'schema_version': 1, 'candidate_sha256': item['candidate_sha256'],
                'reviewer': '虚构审核律师', 'reviewed_at': '2026-10-15T12:00:00+08:00',
                'instruction_ref': 'synthetic-user-confirmation-1',
                'checks': {key: True for key in methods.REVIEW_CHECKS}}

    def approved(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        methods.approve(self.root, proposal['id'], proposal['version'], decision, 'codex')
        return proposal, decision

    def test_empty_library_reads_zero_writes(self):
        before = tree(self.root)
        self.assertEqual(methods.search(self.root)['methods'], [])
        self.assertEqual(methods.legacy_preview(self.root)['notes'], [])
        self.assertEqual(tree(self.root), before)
        self.assertFalse((self.root / '_methods').exists())

    def test_candidate_not_listed_searchable_or_callable(self):
        proposal = self.propose()
        self.assertFalse(proposal['callable'])
        self.assertEqual(methods.search(self.root)['methods'], [])
        self.assertEqual(methods.search(self.root, '证据')['methods'], [])
        with self.assertRaisesRegex(ValueError, 'MethodNotApproved'):
            methods.show(self.root, proposal['id'])
        self.assertEqual(methods.review(self.root, proposal['id'], 1)['method'], self.payload)

    def test_full_approval_and_replay_zero_changes(self):
        proposal, decision = self.approved()
        before = tree(self.root)
        self.assertEqual(methods.approve(self.root, proposal['id'], 1, decision, 'codex')['status'], 'already_approved')
        self.assertEqual(tree(self.root), before)
        results = methods.search(self.root, '证据 矛盾')
        self.assertEqual(results['total'], 1)
        self.assertNotIn('body', results['methods'][0])
        shown = methods.show(self.root, proposal['id'])
        self.assertEqual(shown['method'], self.payload)
        self.assertIn('分析步骤', shown['body'])
        self.assertEqual(shown['version'], 1)
        self.assertEqual(tree(self.root), before)

    def test_approval_requires_all_checks(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        for key in methods.REVIEW_CHECKS:
            bad = copy.deepcopy(decision)
            bad['checks'][key] = False
            before = tree(self.root)
            with self.assertRaisesRegex(ValueError, 'MethodReviewIncomplete'):
                methods.approve(self.root, proposal['id'], 1, bad, 'codex')
            self.assertEqual(tree(self.root), before)
        self.assertEqual(methods.search(self.root)['total'], 0)

    def test_approval_not_in_candidate_and_missing_review_rejected(self):
        for extra in ({'approval': 'approved'}, {'origin': {'matter_name': '私有虚构案'}}):
            before = tree(self.root)
            with self.assertRaises(ValueError): self.propose(self.payload | extra)
            self.assertEqual(tree(self.root), before)
        proposal = self.propose()
        before = tree(self.root)
        with self.assertRaises(ValueError): methods.approve(self.root, proposal['id'], 1, {}, 'codex')
        self.assertEqual(tree(self.root), before)

    def test_screening_blocks_obvious_case_and_private_data_before_save(self):
        texts = ['（2026）示民初123号', '虚构示例科技有限公司', '13800000000', 'sample@example.test',
                 '2026-10-15已支付', '已支付50万元', '已支付500元', '甲方已经收到款项', '本案认为通知已到达', '判决如下：支持原告',
                 '应当认定合同无效', '../私有材料.txt', 'https://private.example.test/item',
                 'api_key=synthetic-secret', '![原文](private.png)']
        for text in texts:
            with self.subTest(text=text):
                payload = self.payload | {'purpose': text}
                before = tree(self.root)
                with self.assertRaisesRegex(ValueError, 'MethodContentBlocked'): self.propose(payload)
                self.assertEqual(tree(self.root), before)

    def test_screening_does_not_claim_semantic_safety(self):
        report = methods.inspect_content(self.payload)
        self.assertFalse(report['blocked'])
        self.assertTrue(report['semantic_review_required'])
        self.assertEqual(set(report['required_checks']), set(methods.REVIEW_CHECKS))

    def test_malformed_payloads_zero_write(self):
        invalid = [None, [], {}, self.payload | {'schema_version': True}, self.payload | {'schema_version': 9},
                   self.payload | {'steps': []}, self.payload | {'scope': '不是数组'},
                   self.payload | {'checklist': ['重复', '重复']}, self.payload | {'title': ''}]
        for value in invalid:
            before = tree(self.root)
            with self.assertRaises(ValueError): methods.propose(self.root, value, 'bad', 'codex')
            self.assertEqual(tree(self.root), before)

    def test_stale_review_hash_and_modified_candidate_stop(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        bad = decision | {'candidate_sha256': '0' * 64}
        before = tree(self.root)
        with self.assertRaisesRegex(RuntimeError, 'MethodReviewStale'):
            methods.approve(self.root, proposal['id'], 1, bad, 'codex')
        self.assertEqual(tree(self.root), before)
        path = self.root / '_methods/candidates/METHOD-0001.v1.json'
        path.write_text(path.read_text().replace('矛盾', '改动'))
        before = tree(self.root)
        with self.assertRaises(ValueError): methods.approve(self.root, proposal['id'], 1, decision, 'codex')
        self.assertEqual(tree(self.root), before)

    def test_propose_idempotency_and_collision(self):
        proposal = self.propose()
        before = tree(self.root)
        self.assertEqual(self.propose()['status'], 'duplicate')
        self.assertEqual(tree(self.root), before)
        with self.assertRaises(RuntimeError): self.propose(self.payload | {'title': '另一标题'})
        self.assertEqual(tree(self.root), before)
        self.assertEqual(proposal['id'], 'METHOD-0001')

    def test_version_two_candidate_cannot_replace_approved_one(self):
        proposal, _ = self.approved()
        old = methods.show(self.root, proposal['id'])
        payload = self.payload | {'title': '证据核查与替代解释的分析步骤'}
        newer = self.propose(payload, 'version-2', proposal['id'])
        self.assertEqual(newer['version'], 2)
        self.assertEqual(methods.show(self.root, proposal['id']), old)
        self.assertEqual(methods.search(self.root)['methods'][0]['version'], 1)
        methods.approve(self.root, proposal['id'], 2, self.decision(newer), 'codex')
        self.assertEqual(methods.show(self.root, proposal['id'])['version'], 2)
        self.assertEqual((self.root / '_methods/METHOD-0001.md').read_text(), old['body'])

    def test_old_candidate_cannot_roll_back_active_version(self):
        proposal = self.propose()
        newer = self.propose(self.payload | {'title': '更新方法步骤'}, 'version-2', proposal['id'])
        methods.approve(self.root, proposal['id'], 2, self.decision(newer), 'codex')
        before = tree(self.root)
        with self.assertRaisesRegex(RuntimeError, 'MethodApprovalStale'):
            methods.approve(self.root, proposal['id'], 1, self.decision(proposal), 'codex')
        self.assertEqual(tree(self.root), before)

    def test_unchanged_revision_no_write(self):
        proposal, _ = self.approved()
        before = tree(self.root)
        self.assertEqual(self.propose(operation='same-content', identifier=proposal['id'])['status'], 'unchanged')
        self.assertEqual(tree(self.root), before)

    def test_manual_approved_markdown_blocks_show_and_search(self):
        proposal, _ = self.approved()
        path = self.root / '_methods/METHOD-0001.md'
        path.write_text(path.read_text() + '\n律师人工增加的文字不能未经审核调用。')
        before = tree(self.root)
        for call in (lambda: methods.show(self.root, proposal['id']), lambda: methods.search(self.root)):
            with self.assertRaisesRegex(RuntimeError, 'MethodFileConflict'): call()
            self.assertEqual(tree(self.root), before)

    def test_propose_after_index_failure_can_retry(self):
        original = methods.atomic_write
        def fail_index(path, *args, **kwargs):
            if Path(path).name == '_index.json': raise OSError('模拟候选已写但索引未提交')
            return original(path, *args, **kwargs)
        with patch.object(methods, 'atomic_write', side_effect=fail_index):
            with self.assertRaises(OSError): self.propose()
        self.assertEqual(methods.search(self.root)['methods'], [])
        proposal = self.propose()
        self.assertEqual(proposal['id'], 'METHOD-0001')
        self.assertEqual(proposal['version'], 1)

    def test_approve_after_index_failure_never_exposes_new_method(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        original = methods.atomic_write
        def fail_index(path, *args, **kwargs):
            if Path(path).name == '_index.json': raise OSError('模拟正文已写但索引未发布')
            return original(path, *args, **kwargs)
        with patch.object(methods, 'atomic_write', side_effect=fail_index):
            with self.assertRaises(OSError): methods.approve(self.root, proposal['id'], 1, decision, 'codex')
        self.assertEqual(methods.search(self.root)['methods'], [])
        with self.assertRaises(ValueError): methods.show(self.root, proposal['id'])
        self.assertEqual(methods.approve(self.root, proposal['id'], 1, decision, 'codex')['status'], 'approved')

    def test_concurrent_proposals_keep_unique_sequence(self):
        outcomes = []
        def worker(number):
            outcomes.append(self.propose(self.payload | {'title': f'证据核对方法 {number}'}, f'op-{number}'))
        threads = [threading.Thread(target=worker, args=(i,)) for i in range(2)]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(sorted(item['id'] for item in outcomes), ['METHOD-0001', 'METHOD-0002'])
        self.assertEqual(methods.load_index(self.root)['sequence'], 2)

    def test_symlink_directory_or_file_refused(self):
        outside = self.root / 'outside'
        outside.mkdir()
        (self.root / '_methods').symlink_to(outside, target_is_directory=True)
        with self.assertRaises(ValueError): self.propose()
        self.assertEqual(list(outside.iterdir()), [])
        (self.root / '_methods').unlink()
        proposal = self.propose()
        candidate = self.root / '_methods/candidates/METHOD-0001.v1.json'
        copy_path = outside / 'candidate.json'
        copy_path.write_bytes(candidate.read_bytes())
        candidate.unlink()
        candidate.symlink_to(copy_path)
        with self.assertRaises(ValueError): methods.review(self.root, proposal['id'], 1)

    def test_id_escape_and_unknown_schema_refused(self):
        for identifier in ('../other', '/tmp/other', 'METHOD-0001/../x', 'PN-000001'):
            with self.assertRaises(ValueError): methods.show(self.root, identifier)
        self.propose()
        index = methods.load_index(self.root)
        index['schema_version'] = 99
        (self.root / '_methods/_index.json').write_bytes(dump_json_bytes(index))
        before = tree(self.root)
        with self.assertRaises(ValueError): methods.search(self.root)
        self.assertEqual(tree(self.root), before)

    def legacy(self):
        folder = self.root / '_practice/notes'
        folder.mkdir(parents=True)
        legacy = {'schema_version': 1, 'note_sequence': 1, 'authority_sequence': 0, 'authorities': [],
                  'notes': [{'id': 'PN-000001', 'title': '虚构旧案立场', 'matter_id': 'fictional-origin'}]}
        (folder.parent / '_index.json').write_bytes(dump_json_bytes(legacy))
        (folder / 'PN-000001.md').write_text('---\nid: PN-000001\ntitle: 虚构旧案立场\norigin:\n  matter_name: 隔离测试甲案\n  matter_id: fictional-origin\nauthorities: []\n---\n本案认为通知已经到达，这是旧案结论，不得跨案复制。\n')

    def test_legacy_preview_is_readonly_and_does_not_echo_case_text(self):
        self.legacy()
        before = tree(self.root)
        preview = methods.legacy_preview(self.root)
        self.assertEqual(tree(self.root), before)
        self.assertFalse((self.root / '_methods').exists())
        self.assertTrue(preview['dry_run'])
        self.assertFalse(preview['write_performed'])
        rendered = json.dumps(preview, ensure_ascii=False)
        for private in ('隔离测试甲案', 'fictional-origin', '通知已经到达', '虚构旧案立场'):
            self.assertNotIn(private, rendered)
        self.assertTrue(preview['notes'][0]['origin_metadata_present'])
        self.assertFalse(preview['notes'][0]['automatic_migration_allowed'])

    def test_legacy_symlink_or_apply_mode_not_permitted(self):
        self.legacy()
        note = self.root / '_practice/notes/PN-000001.md'
        other = self.root / 'outside-note.md'
        note.rename(other)
        note.symlink_to(other)
        with self.assertRaises(ValueError): methods.legacy_preview(self.root)
        before = tree(self.root)
        result = run('methodology.py', 'legacy-preview', '--root', self.root, '--apply')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(tree(self.root), before)

    def test_a_to_b_only_abstract_framework_is_returned(self):
        self.legacy()
        proposal, _ = self.approved()
        for name in ('虚构甲案', '虚构乙案'):
            result = run('matter.py', 'init', '--root', self.root, '--name', name, '--actor', 'codex')
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        before = tree(self.root)
        fetched = run('methodology.py', 'show', '--root', self.root, '--id', proposal['id'])
        self.assertEqual(fetched.returncode, 0, fetched.stdout + fetched.stderr)
        for text in ('隔离测试甲案', 'fictional-origin', '通知已经到达', 'matter_id'):
            self.assertNotIn(text, fetched.stdout)
        self.assertIn('核对', fetched.stdout)
        self.assertEqual(tree(self.root), before)

    def test_review_records_cannot_embed_case_origin(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        for bad in (decision | {'origin': 'private'}, decision | {'instruction_ref': 'https://private.test/x'},
                    decision | {'instruction_ref': 'ISS-0001'}, decision | {'reviewed_at': '2026-10-15'}):
            before = tree(self.root)
            with self.assertRaises(ValueError): methods.approve(self.root, proposal['id'], 1, bad, 'codex')
            self.assertEqual(tree(self.root), before)

    def test_deleted_method_does_not_reuse_highwater_id(self):
        self.propose()
        index = methods.load_index(self.root)
        index['methods'] = []
        index['operations'] = {}
        (self.root / '_methods/_index.json').write_bytes(dump_json_bytes(index))
        proposal = self.propose(operation='new-after-delete')
        self.assertEqual(proposal['id'], 'METHOD-0002')

    def test_failed_v2_approval_preserves_old_callable_version(self):
        first, _ = self.approved()
        original_view = methods.show(self.root, first['id'])
        second = self.propose(self.payload | {'title': '修订的证据核对方法'}, 'next-version', first['id'])
        decision = self.decision(second)
        original_write = methods.atomic_write
        def fail_index(path, *args, **kwargs):
            if Path(path).name == '_index.json': raise OSError('模拟新版索引未提交')
            return original_write(path, *args, **kwargs)
        with patch.object(methods, 'atomic_write', side_effect=fail_index):
            with self.assertRaises(OSError): methods.approve(self.root, first['id'], 2, decision, 'codex')
        self.assertEqual(methods.show(self.root, first['id']), original_view)
        self.assertEqual(methods.search(self.root)['methods'][0]['version'], 1)
        methods.approve(self.root, first['id'], 2, decision, 'codex')
        self.assertEqual(methods.show(self.root, first['id'])['version'], 2)

    def test_two_approvals_of_same_candidate_are_idempotent(self):
        proposal = self.propose()
        decision = self.decision(proposal)
        results = []
        def worker():
            results.append(methods.approve(self.root, proposal['id'], 1, decision, 'codex')['status'])
        threads = [threading.Thread(target=worker) for _ in range(2)]
        for thread in threads: thread.start()
        for thread in threads: thread.join()
        self.assertEqual(sorted(results), ['already_approved', 'approved'])

    def test_read_model_approved_only_and_readonly(self):
        proposal = self.propose()
        for command in ('method-list', 'method-search'):
            before = tree(self.root)
            result = run('casebench_view.py', command, '--root', self.root, '--query', '矛盾')
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(json.loads(result.stdout)['methods'], [])
            self.assertEqual(tree(self.root), before)
        methods.approve(self.root, proposal['id'], 1, self.decision(proposal), 'codex')
        before = tree(self.root)
        shown = run('casebench_view.py', 'method-show', '--root', self.root, '--id', proposal['id'])
        self.assertEqual(shown.returncode, 0, shown.stdout + shown.stderr)
        self.assertEqual(json.loads(shown.stdout)['id'], proposal['id'])
        self.assertEqual(tree(self.root), before)

    def test_limit_search_and_unrelated_missing_methods_do_not_read_legacy(self):
        self.approved()
        self.legacy()
        (self.root / '_practice/_index.json').write_text('损坏的旧库，与纯方法检索无关。')
        before = tree(self.root)
        self.assertEqual(methods.search(self.root, '不存在的主题')['total'], 0)
        self.assertEqual(methods.search(self.root, '矛盾', limit=1)['total'], 1)
        self.assertEqual(tree(self.root), before)


if __name__ == '__main__':
    unittest.main()
