const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const directory = process.argv[2]
app.setPath('userData', path.join(directory, 'user-data'))
app.dock?.hide()

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
    },
  })
  const run = (source) => window.webContents.executeJavaScript(source)
  const results = { errors: [] }
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') results.errors.push(event.message)
  })
  try {
    await window.loadFile(path.join(directory, 'dist', 'index.html'))
    await run('processedActivityProof.render("ordinary",true)')
    await run('processedActivityProof.flushFrames()')
    await run('processedActivityProof.render("ordinary",false)')
    for (let index = 0; index < 10; index += 1)
      await run(`processedActivityProof.render("ordinary",false,${index})`)
    await run('processedActivityProof.flushFrames()')
    results.completedWithoutInteraction = await run('processedActivityProof.read()')
    await run('processedActivityProof.toggle()')
    for (let index = 10; index < 20; index += 1)
      await run(`processedActivityProof.render("ordinary",false,${index})`)
    await run('processedActivityProof.flushFrames()')
    results.manualExpansionSurvivesUpdates = await run('processedActivityProof.read()')
    await run('processedActivityProof.render("ordinary",true,20)')
    await run('processedActivityProof.flushFrames()')
    await run('processedActivityProof.render("ordinary",false,21)')
    await run('processedActivityProof.flushFrames()')
    results.nextCompletionOnSameMessage = await run('processedActivityProof.read()')

    await run('processedActivityProof.render("paused",true)')
    await run('processedActivityProof.flushFrames()')
    await run('processedActivityProof.render("paused",false)')
    results.beforePausedFrames = await run('processedActivityProof.read()')
    await new Promise((resolve) => setTimeout(resolve, 1_300))
    await run('processedActivityProof.flushFrames()')
    results.resumedWithoutInteraction = await run('processedActivityProof.read()')

    await run('processedActivityProof.follow(false)')
    await run('processedActivityProof.render("reading",true)')
    await run('processedActivityProof.flushFrames()')
    await run('processedActivityProof.render("reading",false)')
    await run('processedActivityProof.flushFrames()')
    results.readerContentRemainsExpanded = await run('processedActivityProof.read()')
    await run('processedActivityProof.follow(true)')
    await run('processedActivityProof.render("reading",false,1)')
    await run('processedActivityProof.flushFrames()')
    results.readerHoldSurvivesUpdates = await run('processedActivityProof.read()')

    await run('processedActivityProof.follow(false)')
    await run('processedActivityProof.render("history",false)')
    await run('processedActivityProof.flushFrames()')
    results.historicalCompletedMount = await run('processedActivityProof.read()')
    await run('processedActivityProof.follow(true)')
    await run('processedActivityProof.renderSteps()')
    await run('processedActivityProof.flushFrames()')
    results.liveInitiallyCollapsed = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.toggle()')
    await run('processedActivityProof.flushFrames()')
    results.liveExpanded = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.renderSteps(1, false, true)')
    await run('processedActivityProof.flushFrames()')
    results.liveAppendPreservesExpansion = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.toggle()')
    await run('processedActivityProof.flushFrames()')
    await new Promise((resolve) => setTimeout(resolve, 300))
    await run('processedActivityProof.renderSteps(2, false, true)')
    results.liveManualCollapseSurvives = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.renderSteps(2, true, true)')
    results.liveSettledCollapsed = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.toggle()')
    await run('processedActivityProof.flushFrames()')
    results.settledExpanded = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.renderThinking()')
    await run('processedActivityProof.flushFrames()')
    results.thinkingInitiallyCollapsed = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.renderThinking(1)')
    results.thinkingStageCollapsed = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.toggleThinking()')
    await run('processedActivityProof.flushFrames()')
    await run('processedActivityProof.renderThinking(2)')
    results.thinkingExpandedUpdates = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.renderThinking(3, false)')
    results.thinkingExpandedAfterEnd = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.toggleThinking()')
    await run('processedActivityProof.flushFrames()')
    await new Promise((resolve) => setTimeout(resolve, 300))
    await run('processedActivityProof.renderThinking(4)')
    results.thinkingManuallyCollapsed = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.renderThinking(4, true, true)')
    await new Promise((resolve) => setTimeout(resolve, 500))
    await run('processedActivityProof.flushFrames()')
    results.thinkingBeforeTool = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.toggle(); processedActivityProof.flushFrames()')
    await run('processedActivityProof.renderThinking(5, true, true)')
    results.unifiedExpanded = await run('processedActivityProof.readSteps()')
    results.unifiedNoNestedThinking = await run('processedActivityProof.readThinking()')
    await run('processedActivityProof.renderThinking(6, true, false, true)')
    results.unifiedThinkingAgain = await run('processedActivityProof.readSteps()')

    await run('processedActivityProof.renderNestedActivities(true); processedActivityProof.toggle()')
    await run('processedActivityProof.renderNestedActivities(false); processedActivityProof.flushFrames()')
    results.nestedCollapsed = await run('processedActivityProof.readSteps()')
    await run('processedActivityProof.toggle()')
    results.nestedOpened = await run(`(() => {
      const outer = document.querySelector('[data-slot="tool-activity-disclosure"] > button')
      const body = document.getElementById(outer.getAttribute('aria-controls'))
      return {
        buttons: [...body.querySelectorAll('[data-slot="tool-activity-disclosure"] > button')]
          .map(button => ({ label: button.textContent, expanded: button.getAttribute('aria-expanded') })),
        inside: body.textContent,
        transcript: document.getElementById('root').textContent,
      }
    })()`)
    await run('processedActivityProof.toggle(1); processedActivityProof.toggle(2)')
    results.nestedToggled = await run(`({
      cards: document.querySelectorAll('[data-slot="script-execution"]').length,
      text: document.getElementById('root').textContent,
    })`)

    await run('processedActivityProof.setClock(64000); processedActivityProof.renderTimedScript(1000)')
    await run('processedActivityProof.flushFrames()')
    results.timerInitiallyExpanded = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.toggleScript()')
    await run('processedActivityProof.toggleScript()')
    results.timerAfterDetailsToggle = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.toggle()')
    results.timerCollapsed = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.setClock(130000); processedActivityProof.toggle()')
    await run('processedActivityProof.flushFrames()')
    results.timerReopened = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.renderTimedScript()')
    results.timerMissingStart = await run('processedActivityProof.readTimedScript()')
    results.runningGreen = await run(`(() => {
      const dot = document.querySelector('[data-slot="activity-running-indicator"]')
      const expected = document.createElement('span')
      dot.append(expected)
      expected.style.color = 'var(--status-green)'
      const green = getComputedStyle(dot).backgroundColor === getComputedStyle(expected).color
      expected.remove()
      return green
    })()`)
    await run('processedActivityProof.renderTimedScript(130000,"queued")')
    results.timerQueued = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.renderTimedScript(1000,"succeeded")')
    results.timerCompleted = await run('processedActivityProof.readTimedScript()')
    await run('processedActivityProof.restoreClock()')
    results.failureRows = []
    for (const debug of [false, true]) {
      await run(`processedActivityProof.renderFailedScript(${debug})`)
      const readFailure = `(() => {
        const row = document.querySelector('[data-slot="script-execution"]')
        const button = row.querySelector('button')
        return {
          expanded: button.getAttribute('aria-expanded'),
          height: button.offsetHeight,
          detailWidth: row.querySelector('[data-slot="script-language"]')?.parentElement.parentElement.offsetWidth,
          rowWidth: button.offsetWidth,
          overflow: button.scrollWidth > button.clientWidth,
          color: getComputedStyle(button.querySelector('svg')).color,
          text: row.textContent,
        }
      })()`
      const before = await run(readFailure)
      await run('processedActivityProof.toggleScript()')
      const open = await run(readFailure)
      await run('processedActivityProof.toggleScript()')
      const closed = await run(readFailure)
      results.failureRows.push({ debug, before, open, closed })
    }
    results.highlightPerformance = await run('processedActivityProof.measureExecutionHighlight()')
    results.guidanceRegression = []
    for (const withGuidance of [false, true]) {
      await run(`processedActivityProof.renderGuidanceRegression(${withGuidance})`)
      await run('processedActivityProof.flushFrames()')
      await run('processedActivityProof.toggle()')
      await run('processedActivityProof.flushFrames()')
      results.guidanceRegression.push(await run(`({
        groups: document.querySelectorAll('[data-slot="tool-activity-disclosure"]').length,
        text: document.getElementById('root').textContent,
        inlineTitles: [...document.querySelectorAll('[data-thinking-presentation="inline"]')].map(e => e.textContent)
      })`))
    }
    await run('processedActivityProof.renderGuidanceRegression(true, false)')
    results.emptyGuidanceGroups = await run(`document.querySelectorAll('[data-slot="tool-activity-disclosure"]').length`)
    results.peerOrigins = []
    for (const locale of ['zh-CN', 'en-US']) {
      for (const parent of [false, true]) {
        for (const title of [null, '来源标题']) {
          await run(`processedActivityProof.renderPeerOrigin(${parent}, ${JSON.stringify(locale)}, ${JSON.stringify(title)})`)
          results.peerOrigins.push({ locale, parent, title, text: await run('document.getElementById("root").textContent') })
        }
      }
    }
    const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'parentChildProjection.json'), 'utf8'))
    const projectedMessages = fixture.workerThreads[0].messages
    await run(`processedActivityProof.renderProjectedThread(${JSON.stringify(projectedMessages)})`)
    await run('processedActivityProof.flushFrames()')
    results.projectedThread = await run(`({ html: document.getElementById('root').innerHTML, text: document.getElementById('root').textContent, ids: [...document.querySelectorAll('[data-chat-message]')].map(e => e.getAttribute('data-chat-message')) })`)
    results.projectedThread.expectedIds = projectedMessages.map(message => message.id)
    results.projectedThread.expectedTexts = projectedMessages.map(message => message.blocks.filter(block => block.type === 'text').map(block => block.text).join(''))
    if (process.env.VELAROS_UI_PROOF_DIR) {
      fs.mkdirSync(process.env.VELAROS_UI_PROOF_DIR, { recursive: true })
      fs.writeFileSync(path.join(process.env.VELAROS_UI_PROOF_DIR, 'parent-child-dom.json'), JSON.stringify(results.projectedThread, null, 2))
      fs.writeFileSync(path.join(process.env.VELAROS_UI_PROOF_DIR, 'parent-child.png'), (await window.webContents.capturePage()).toPNG())
    }
    results.viewedImages = []
    for (const completed of [false, true]) {
      await run(`processedActivityProof.renderViewedImages(${completed})`)
      await run('processedActivityProof.flushFrames()')
      const readImages = `({
        groups: document.querySelectorAll('[data-slot="tool-activity-disclosure"]').length,
        galleries: document.querySelectorAll('[data-slot="viewed-images"]').length,
        thumbnails: document.querySelectorAll('[data-slot="viewed-images"] img').length,
        text: document.getElementById('root').textContent
      })`
      const collapsed = await run(readImages)
      await run('processedActivityProof.toggle()')
      const expanded = await run(readImages)
      await run(`document.querySelector('[data-slot="viewed-images"] > button').click()`)
      await run('processedActivityProof.flushFrames()')
      const hidden = await run(readImages)
      await run(`document.querySelector('[data-slot="viewed-images"] > button').click()`)
      await run('processedActivityProof.flushFrames()')
      const images = await run(readImages)
      await run(`document.querySelector('[data-slot="viewed-images"] img').closest('button').click()`)
      await run('processedActivityProof.flushFrames()')
      const preview = await run(`!!document.querySelector('[role="dialog"]')`)
      results.viewedImages.push({ completed, collapsed, expanded, hidden, images, preview })
    }
    fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(results, null, 2))
  } catch (error) {
    console.error(error)
    app.exit(1)
  } finally {
    window.destroy()
    app.quit()
  }
})
