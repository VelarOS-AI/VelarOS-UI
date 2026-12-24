import * as engine from '@velaros-ai/engineering/guard'
import {
  codeStyleChecks,
  createCodeStyleDefaults,
} from '@velaros-ai/engineering/guard/checks/code-style'
import { codeStyleConfig } from '@velaros-ai/engineering/archGuard'
import { codeStyleChecks as extendedChecks } from '@velaros-ai/arch-guard/checks/code-style'

// UI 的扩展规则保留原扫描面，重叠项使用经过行为回归验证的共享实现。
const rules = new Map(extendedChecks.map((check) => [check.id, check]))
for (const check of codeStyleChecks) rules.set(check.id, check)

export default codeStyleConfig(
  engine,
  { createCodeStyleDefaults },
  {
    name: 'velaros-ui-code-style',
    checks: [...rules.values()],

    scope: {
      scanRoots: ['src'],
      // src 全是运行时业务代码；测试与验收目录已被下面的 excludePatterns 挡掉。
      runtimeRoots: ['src/'],
      // React 面：JSX 类规则只扫这里。
      frontendRoots: ['src/'],
      skipPatterns: [],
    },
    perCheck: {
      // 零依赖的浏览器库 html-artifacts 自带一份守卫实现（不能 import core），
      // 守卫本体只能用 typeof 判定，不能套用「改用 isFunction」的自身 autofix。
      'code-style/forbid-raw-runtime-type-guards': {
        allowFiles: ['src/html-artifacts/utils/runtime-guards.ts'],
      },
      'code-style/forbid-console': {
        allowFiles: ['src/conversation/internal/runtime.ts'],
      },
    },
  }
)
