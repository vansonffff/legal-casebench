/** 从共享 Hub 的 CaseBench 技能组装 DSH 随包资源。 */
import { access, cp, mkdir, readdir, rm } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';

const packageRoot = resolve(import.meta.dirname, '..');
const source = resolve(packageRoot, '../..');
const target = resolve(packageRoot, 'dist/skill');
const otherPlatformFiles = new Set([
  'references/codex-runtime.md',
  'references/expert-analysis-contract.md',
]);

function filter(path) {
  const parts = relative(source, path).split(sep);
  return !parts.some((part) => part.startsWith('.') || part === '__pycache__')
    && !path.endsWith('.pyc')
    && !otherPlatformFiles.has(parts.join('/'));
}

await Promise.all(['SKILL.md', 'skill.yaml', 'scripts/vendor/yaml'].map((path) => access(resolve(source, path))));
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
// 插件位于技能目录内，逐项复制并跳过集成目录，避免将插件打入自身资源。
for (const entry of await readdir(source)) {
  const path = resolve(source, entry);
  if (entry === 'integrations' || !filter(path)) continue;
  await cp(path, resolve(target, entry), { recursive: true, filter, dereference: true });
}
