import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
const electronPath =
  process.env.VELAROS_UI_ELECTRON_PATH ||
  (existsSync(join(dirname(require.resolve('electron/package.json')), 'path.txt'))
    ? require('electron')
    : null)

void test(
  'mounted completed activity collapses without input after updates and paused frames',
  {
    timeout: 30_000,
    skip: !electronPath && 'Set VELAROS_UI_ELECTRON_PATH to reuse an installed Electron runtime',
  },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-processed-activity-'))
    let child
    let timeout
    try {
      await writeFile(
        join(directory, 'index.html'),
        `<html><body><div id="root"></div><script type="module" src="${join(root, 'test/fixtures/processedActivityLifecycle.tsx').replaceAll('\\', '/')}"></script></body></html>`
      )
      await build({
        configFile: false,
        root: directory,
        base: './',
        publicDir: false,
        logLevel: 'silent',
        resolve: { dedupe: ['react', 'react-dom'] },
        build: {
          outDir: join(directory, 'dist'),
          emptyOutDir: true,
          cssMinify: false,
        },
      })
      const environment = { ...process.env }
      delete environment.ELECTRON_RUN_AS_NODE
      child = spawn(
        electronPath,
        [join(root, 'test/fixtures/processedActivityLifecycleElectron.cjs'), directory],
        { env: environment, stdio: ['ignore', 'ignore', 'pipe'] }
      )
      let errors = ''
      child.stderr.on('data', (chunk) => {
        errors += chunk.toString()
      })
      timeout = setTimeout(() => child.kill('SIGKILL'), 30_000)
      const code = await new Promise((resolveExit, reject) => {
        child.once('error', reject)
        child.once('exit', resolveExit)
      })
      assert.equal(code, 0, errors)
      const report = JSON.parse(await readFile(join(directory, 'report.json'), 'utf8'))
      for (const entry of report.viewedImages) {
        assert.equal(entry.collapsed.groups, 1)
        assert.equal(entry.collapsed.galleries, entry.completed ? 0 : 1)
        assert.equal(entry.collapsed.thumbnails, entry.completed ? 0 : 4)
        assert.match(entry.collapsed.text, /最终结果保留在外面/)
        assert.equal(entry.expanded.groups, entry.completed ? 2 : 1)
        assert.equal(entry.expanded.galleries, 1)
        assert.equal(entry.expanded.thumbnails, 4)
        assert.equal(entry.hidden.thumbnails, 0)
        assert.match(entry.expanded.text, /已查看 4 张图像/)
        assert.equal(entry.images.thumbnails, 4)
        assert.equal(entry.preview, true)
      }
      assert.equal(report.emptyGuidanceGroups, 0)
      for (const entry of report.guidanceRegression) {
        assert.equal(entry.groups, 1)
        assert.match(entry.text, /真实思考正文保留/)
        assert.match(entry.text, /继续执行正文保留/)
        assert.match(entry.text, /思考过程/)
      }
      assert.match(report.guidanceRegression[1].text, /继续/)
      console.info(JSON.stringify(report.peerOrigins))
      assert.equal(report.peerOrigins.length, 8)
      for (const entry of report.peerOrigins) {
        const label = entry.locale === 'zh-CN'
          ? (entry.parent ? '来自父会话' : '来自同组会话')
          : (entry.parent ? 'From parent session' : 'From peer session')
        assert.ok(entry.text.includes(`${label  } ${  entry.title ?? 'source-id'}`))
        assert.match(entry.text, /通信正文保留/)
      }
      assert.deepEqual(report.projectedThread.ids, report.projectedThread.expectedIds)
      let previousPosition = -1
      for (const text of report.projectedThread.expectedTexts) {
        const position = report.projectedThread.text.indexOf(text)
        assert.ok(position > previousPosition, text)
        previousPosition = position
      }
      assert.equal(report.projectedThread.text.match(/来自父会话/g)?.length, 2)
      assert.deepEqual(report.errors, [])
      for (const key of [
        'completedWithoutInteraction',
        'nextCompletionOnSameMessage',
        'resumedWithoutInteraction',
        'historicalCompletedMount',
      ]) {
        assert.equal(report[key].expanded, 'false', key)
        assert.equal(report[key].hasSummary, true, key)
      }
      for (const key of [
        'manualExpansionSurvivesUpdates',
        'beforePausedFrames',
        'readerContentRemainsExpanded',
        'readerHoldSurvivesUpdates',
      ])
        assert.equal(report[key].expanded, 'true', key)
      for (const key of ['liveInitiallyCollapsed', 'liveManualCollapseSurvives', 'liveSettledCollapsed']) {
        assert.equal(report[key].expanded, 'false', key)
        assert.equal(report[key].cards, 0, key)
        assert.equal(report[key].groups, 1, key)
      }
      assert.match(report.liveInitiallyCollapsed.label, /运行中.*运行检查 0/u)
      assert.match(report.liveManualCollapseSurvives.label, /运行中.*运行检查 2/u)
      assert.equal(report.liveSettledCollapsed.label, '1 项已取消 · 共 3 项操作')
      for (const [key, cards] of [['liveExpanded', 2], ['liveAppendPreservesExpansion', 3], ['settledExpanded', 3]]) {
        assert.equal(report[key].expanded, 'true', key)
        assert.equal(report[key].cards, cards, key)
      }
      assert.equal(report.liveAppendPreservesExpansion.hasText, true)
      assert.equal(report.liveSettledCollapsed.hasText, true)
      for (const key of ['thinkingInitiallyCollapsed', 'thinkingStageCollapsed', 'thinkingManuallyCollapsed']) {
        assert.equal(report[key].expanded, 'false', key)
        assert.equal(report[key].text, null, key)
      }
      assert.match(report.thinkingInitiallyCollapsed.label, /思考中/u)
      assert.match(report.thinkingStageCollapsed.label, /检查配置/u)
      assert.doesNotMatch(report.thinkingStageCollapsed.label, /思考正文/u)
      for (const key of ['thinkingExpandedUpdates', 'thinkingExpandedAfterEnd']) {
        assert.equal(report[key].expanded, 'true', key)
        assert.match(report[key].text, /思考正文/u)
      }
      assert.equal(report.thinkingBeforeTool.expanded, 'false')
      assert.equal(report.thinkingBeforeTool.groups, 1)
      assert.match(report.thinkingBeforeTool.label, /执行/u)
      for (const key of ['unifiedExpanded', 'unifiedThinkingAgain']) {
        assert.equal(report[key].expanded, 'true', key)
        assert.equal(report[key].groups, 1, key)
      }
      assert.equal(report.unifiedExpanded.cards, 1)
      assert.equal(report.unifiedNoNestedThinking.expanded, null)
      assert.match(report.unifiedThinkingAgain.label, /思考/u)
      assert.match(report.nestedCollapsed.label, /^已处理/u)
      assert.equal(report.nestedCollapsed.expanded, 'false')
      assert.equal(report.nestedCollapsed.groups, 1)
      assert.equal(report.nestedOpened.buttons.length, 2)
      assert.equal(report.nestedOpened.buttons[0].expanded, 'true')
      assert.deepEqual(report.nestedOpened.buttons[1], { label: '思考过程', expanded: 'false' })
      assert.match(report.nestedOpened.inside, /检查配置/u)
      assert.match(report.nestedOpened.inside, /阶段汇报.*检查配置/u)
      assert.doesNotMatch(report.nestedOpened.inside, /已处理|继续检查的思考正文|最终答复/u)
      assert.match(report.nestedOpened.transcript, /已处理.*阶段汇报.*最终答复/u)
      assert.equal(report.nestedToggled.cards, 0)
      assert.match(report.nestedToggled.text, /继续检查的思考正文/u)
      assert.equal(report.timerInitiallyExpanded.elapsed, '1分3秒')
      assert.equal(report.timerAfterDetailsToggle.elapsed, '1分3秒')
      assert.equal(report.timerCollapsed.cards, 0, '折叠应真正卸载卡片，而不是保活来掩盖计时问题')
      assert.equal(report.timerReopened.elapsed, '2分9秒', '重挂载后继续从真实执行起点计时，包含折叠期间')
      assert.equal(report.timerMissingStart.elapsed, null)
      assert.match(report.timerMissingStart.cardText, /运行中/u)
      assert.equal(report.runningGreen, true)
      assert.equal(report.timerQueued.elapsed, null)
      assert.match(report.timerQueued.cardText, /排队中/u)
      assert.equal(report.timerCompleted.elapsed, null)
      assert.match(report.timerCompleted.cardText, /2秒/u)
      for (const { before, open, closed } of report.failureRows) {
        assert.equal(before.height, 28)
        assert.equal(before.overflow, false)
        assert.equal(before.expanded, 'false')
        assert.doesNotMatch(before.text, /Connection closed/)
        assert.doesNotMatch(before.text, /at run:7:12/)
        assert.equal(open.expanded, 'true')
        assert.match(open.text, /at run:7:12/)
        assert.equal(open.text.match(/Connection closed/g)?.length, 1)
        assert.doesNotMatch(open.text, /代码|输出|错误/u)
        assert.match(open.text, /Python.*run\(\)/u)
        assert.equal(open.detailWidth, open.rowWidth)
        assert.deepEqual(closed, before)
      }
      assert.notEqual(report.failureRows[0].before.color, report.failureRows[1].before.color)
      assert.equal(report.highlightPerformance.preserved, true)
      console.info('Execution highlight timings (ms):', JSON.stringify(report.highlightPerformance))
    } finally {
      clearTimeout(timeout)
      if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await rm(directory, { recursive: true, force: true })
    }
  }
)
