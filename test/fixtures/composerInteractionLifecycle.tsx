import React from 'react'
import { createRoot } from 'react-dom/client'

import { ChatComposer } from '../../src/conversation/composer/ChatComposer'
import { ConversationComposerPortProvider, emptyConversationComposerPort } from '../../src/conversation/composer/conversationComposerPort'
import type { ChatSuggestionItem } from '../../src/conversation/contracts'
import { ConversationLocalizationProvider } from '../../src/conversation/i18n'

const root = createRoot(document.getElementById('root')!)
const scene = { value: '@sample', disabled: false, acceptsFiles: true, running: false, files: [] as File[], thinking: false, setup: false, showSuggestion: false, goalMode: false, planMode: false, featureIds: [] as string[] }
const fileReferenceHint = 'Use @ to reference files'
const followUpPrompt = 'Review the existing sample'
const secondFollowUpPrompt = 'Write tests for the sample'
const followUpOptions: ChatSuggestionItem[] = [
  { id: 'review', title: 'Review', prompt: followUpPrompt, reason: '', confidence: 1 },
  { id: 'tests', title: 'Tests', prompt: secondFollowUpPrompt, reason: '', confidence: 0.9 },
]
const featureGeneration = '622111bc-06b1-475d-8923-1fce928aa91d'
const availableFeatures = [
  { id: featureGeneration, label: 'Project tools' },
  ...Array.from({ length: 18 }, (_, index) => ({ id: `feature-${index}`, label: `Feature ${index}` })),
]
let selected: string[] = []
const fileActions: string[] = []
let fileChanges = 0
let sends = 0
let directSends = 0
let settingsOpens = 0
let pendingSend: Promise<void> | undefined
let submittedValue: string | undefined

function Harness(): React.ReactElement {
  return <ConversationLocalizationProvider value={{ locale: 'en-US', setLocale: async () => {}, t: (key) => key }}>
    <ConversationComposerPortProvider value={emptyConversationComposerPort}>
      <ChatComposer control={{
        modelSetup: scene.setup ? { onOpen: () => { settingsOpens++ } } : undefined,
        input: {
        input: {
          value: scene.value,
          placeholder: fileReferenceHint,
          disabled: scene.disabled,
          suggestion: scene.showSuggestion ? { options: followUpOptions } : undefined,
          onValueChange: (value) => { scene.value = value; render() },
          onSend: (draft) => { sends++; submittedValue = draft?.value; if (draft?.sendWithoutGuidance) directSends++; return pendingSend },
        },
        queue: { canEnqueue: scene.running },
        execution: {
          goalMode: scene.goalMode,
          onGoalModeChange: (goalMode) => { scene.goalMode = goalMode; render() },
          planMode: scene.planMode,
          onPlanModeChange: (planMode) => { scene.planMode = planMode; render() },
        },
        attachments: { files: scene.files,
          fileActions: (file) => ({
            open: () => fileActions.push(`open:${  file.name}`),
            reveal: () => fileActions.push(`reveal:${  file.name}`),
          }),
          onFilesChange: scene.acceptsFiles ? (files) => { fileChanges++; scene.files = files; render() } : undefined },
        thinkingVisibility: { value: scene.thinking, onChange: (thinking) => { scene.thinking = thinking; render() } },
        features: { voiceInput: false, availableFeatures, selectedFeatureIds: scene.featureIds,
          onSelectedFeatureIdsChange: (ids) => { scene.featureIds = ids; render() }, mentionables: {
          available: [{ id: 'first', label: 'sample.ts', body: 'First file' }, { id: 'second', label: 'second-sample.ts', body: 'Second file' }],
          selectedIds: selected,
          onToggleSelected: (id, enabled) => { selected = enabled ? [...selected, id] : selected.filter((item) => item !== id); render() },
          onDelete: () => {},
        } },
        },
      }} />
    </ConversationComposerPortProvider>
  </ConversationLocalizationProvider>
}

function render(): void { root.render(<Harness />) }
async function settle(): Promise<void> {
  for (let index = 0; index < 3; index++) await new Promise(requestAnimationFrame)
}
async function update(next: Partial<typeof scene>): Promise<void> { Object.assign(scene, next); render(); await settle() }
const textarea = (): HTMLTextAreaElement => document.querySelector('textarea')!
const inputRoot = (): HTMLElement => document.querySelector('[data-chat-input-root]')!
const hasOverlay = (): boolean => inputRoot().textContent!.includes('chat.dropFilesHere')
const expect = (condition: boolean, message: string): void => { if (!condition) throw Error(message) }
function keydown(key: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, ...modifiers, bubbles: true, cancelable: true })
  textarea().dispatchEvent(event)
  return event
}
function drag(type: string, transfer: DataTransfer): void {
  inputRoot().dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }))
}

Object.assign(window, {
  async runComposerInteractionRegression(): Promise<string[]> {
    const passed: string[] = []
    render()
    await settle()
    for (const key of ['Enter', 'ArrowDown', 'ArrowUp']) {
      const event = keydown(key, { shiftKey: true })
      await settle()
      expect(!event.defaultPrevented, `The mention menu consumed Shift+${key}`)
      expect(scene.value === '@sample' && selected.length === 0 && sends === 0, `Shift+${key} changed the draft or mention selection`)
    }
    keydown('Enter')
    await settle()
    expect(selected.join() === 'first' && scene.value === '' && sends === 0, 'Normal Enter must select the original highlighted mention')
    expect(textarea().placeholder.includes('chat.composerNewlineShortcut') && textarea().placeholder.includes('chat.composerSlashShortcut'), 'An idle composer must show newline and command shortcuts')
    await update({ value: '@sample' })
    keydown('ArrowDown')
    await settle()
    keydown('Enter')
    await settle()
    expect(selected.join() === 'first,second', 'Normal arrow navigation and Enter must still select a mention')
    passed.push('mention modifiers preserve editing and ordinary navigation still selects')

    const loops: string[] = []
    const observeError = (event: ErrorEvent) => {
      if (event.message.startsWith('ResizeObserver loop')) loops.push(event.message)
    }
    window.addEventListener('error', observeError)
    await update({ value: 'word '.repeat(30) })
    const input = textarea()
    input.style.setProperty('width', '500px', 'important')
    await settle()
    const wide = input.clientHeight
    input.style.setProperty('width', '200px', 'important')
    await settle()
    expect(input.clientHeight > wide, 'Narrowing the composer must wrap the draft and increase its height')
    input.style.removeProperty('width')
    await settle()
    window.removeEventListener('error', observeError)
    expect(loops.length === 0, loops.join(', '))

    for (const [platform, modifier] of [['Win32', 'ctrlKey'], ['MacIntel', 'metaKey'], ['MacIntel', 'ctrlKey']] as const) {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform })
      await update({ running: true, value: '' })
      expect(textarea().placeholder.includes('chat.composerDirectSendShortcut'), `${platform} must show the direct-send shortcut`)
      await update({ running: true, value: '@sample' })
      const previousSends = directSends
      expect(!keydown('Enter', { shiftKey: true }).defaultPrevented, 'A running composer must allow a native newline')
      const event = keydown('Enter', { [modifier]: true })
      await settle()
      expect(event.defaultPrevented && directSends === previousSends + 1, `${platform} must request direct submission with the mention menu open`)
      expect(selected.join() === 'first,second', 'Direct send must bypass mention selection')
    }
    Reflect.deleteProperty(navigator, 'platform')
    await update({ running: false })
    passed.push('Windows and Mac support direct sending during a run')

    await update({ value: '/' })
    const slashList = inputRoot().querySelector<HTMLElement>('[role="listbox"]')!
    const options = Array.from(slashList.querySelectorAll('[role="option"]'))
    const scrollArea = options[0].parentElement!
    expect(slashList.textContent!.includes('/goal') && slashList.textContent!.includes('/plan'), 'The menu must show short goal and plan commands')
    expect(!slashList.textContent!.includes(featureGeneration) && !slashList.textContent!.includes('/feature-0'), 'The menu must hide internal feature IDs')
    for (const option of options) {
      keydown('ArrowDown')
      await settle()
      expect(option.getBoundingClientRect().bottom <= scrollArea.getBoundingClientRect().bottom + 1, 'Navigating down must keep the highlighted option visible')
    }
    expect(scrollArea.scrollTop > 0, 'The list must scroll to its lower options')
    keydown('ArrowDown')
    await settle()
    expect(scrollArea.scrollTop < 10, 'Wrapping to the first option must scroll back up')
    keydown('ArrowUp')
    await settle()
    expect(options.at(-1)!.getBoundingClientRect().bottom <= scrollArea.getBoundingClientRect().bottom + 1, 'Wrapping upward must reveal the final option')
    const sendsBeforeCommands = sends
    await update({ value: '/goal' })
    keydown('Enter')
    await settle()
    expect(scene.goalMode && textarea().value === '', 'The goal command must enable goal mode and clear the query')
    await update({ value: '/plan' })
    keydown('Enter')
    await settle()
    expect(scene.planMode && scene.featureIds.length === 0 && textarea().value === '' && sends === sendsBeforeCommands, 'The plan command must enable plan mode without selecting a feature or sending the draft')
    const addMenu = document.querySelector<HTMLButtonElement>('[data-tour-id="chat-add-menu-trigger"]')!
    addMenu.click()
    await settle()
    const planSwitch = Array.from(document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
      .find((button) => button.textContent?.includes('chat.composerPlanMode'))
    expect(planSwitch?.getAttribute('aria-pressed') === 'true', 'The add menu must show the plan switch as enabled')
    planSwitch?.click()
    await settle()
    expect(!scene.planMode, 'The plan switch must disable the mode selected through the slash menu')
    if (addMenu.getAttribute('aria-expanded') === 'true') addMenu.click()
    await update({ value: '/plan' })
    keydown('Enter')
    await settle()
    expect(scene.planMode, 'The slash command must turn plan mode back on')
    await update({ value: '/plan' })
    keydown('Enter')
    await settle()
    expect(!scene.planMode && textarea().value === '', 'The plan command must also turn off plan mode')
    await update({ goalMode: false })
    passed.push('slash options show short commands and stay visible during keyboard navigation')

    await update({ value: 'draft to submit' })
    let settleSend!: () => void
    pendingSend = new Promise((resolve) => { settleSend = resolve })
    document.querySelector<HTMLButtonElement>('button[aria-label="chat.sendMessage"]')!.click()
    await settle()
    expect(submittedValue === 'draft to submit' && textarea().value === '' && textarea().placeholder === '', 'Clicking send must clear the field while delivery is pending')
    settleSend()
    await settle()
    expect(textarea().value === 'draft to submit', 'If the host retains the draft after failed delivery, it must be visible again')
    pendingSend = new Promise((resolve) => { settleSend = resolve })
    keydown('Enter')
    await settle()
    expect(textarea().value === '', 'Keyboard sending must also clear the field while delivery is pending')
    await update({ value: '', showSuggestion: true })
    expect(!inputRoot().textContent!.includes(followUpPrompt), 'Suggestions must stay hidden while delivery is pending')
    settleSend()
    pendingSend = undefined
    await settle()
    expect(textarea().value === '' && textarea().placeholder === '', 'After delivery, a follow-up suggestion must leave the draft empty')
    passed.push('sending clears text immediately and retained drafts reappear after failed delivery')

    expect(inputRoot().textContent!.includes(followUpPrompt), 'An empty composer must show the first follow-up suggestion')
    keydown('ArrowDown')
    await settle()
    expect(inputRoot().textContent!.includes(secondFollowUpPrompt), 'ArrowDown must show the next suggestion')
    keydown('Escape')
    await settle()
    expect(!inputRoot().textContent!.includes(secondFollowUpPrompt), 'Escape must hide the current suggestion')
    keydown('ArrowUp')
    await settle()
    expect(inputRoot().textContent!.includes(secondFollowUpPrompt), 'ArrowUp must restore the current suggestion')
    const previousSends = sends
    keydown('Tab')
    await settle()
    expect(textarea().value === secondFollowUpPrompt && sends === previousSends, 'Tab must fill the draft without sending the suggestion')
    await update({ value: 'Review' })
    expect(textarea().value === 'Review' && inputRoot().textContent!.includes(followUpPrompt), 'A matching draft must show the remaining suggestion text')
    await update({ value: '', showSuggestion: false })
    passed.push('follow-up suggestions render, cycle, restore, and accept with Tab')

    const transfer = new DataTransfer()
    transfer.items.add(new File(['attachment'], 'proof.txt', { type: 'text/plain' }))
    drag('dragenter', transfer)
    drag('dragenter', transfer)
    await settle()
    expect(hasOverlay(), 'File drag must show the overlay')
    await update({ disabled: true })
    expect(!hasOverlay(), 'Revoking file admission must release the drag overlay')
    drag('drop', transfer)
    await settle()
    expect(fileChanges === 0 && scene.files.length === 0, 'A disabled drop must not attach files')
    await update({ disabled: false })
    drag('dragenter', transfer)
    await settle()
    drag('dragleave', transfer)
    await settle()
    expect(!hasOverlay(), 'A new drag must start with no depth left from revoked admission')
    passed.push('disabled admission cancels nested drag state and rejects the drop')

    drag('dragenter', transfer)
    await settle()
    await update({ acceptsFiles: false })
    expect(!hasOverlay(), 'Removing the attachment handler must cancel drag state')
    drag('drop', transfer)
    await settle()
    expect(fileChanges === 0, 'A drop without an attachment handler must remain rejected')
    await update({ acceptsFiles: true })
    drag('dragenter', transfer)
    drag('dragenter', transfer)
    drag('dragleave', transfer)
    await settle()
    expect(hasOverlay(), 'Leaving one nested drag target must keep the active drag')
    drag('drop', transfer)
    await settle()
    expect(!hasOverlay() && fileChanges === 1 && scene.files[0].name === 'proof.txt', 'An admitted drop must attach once and release drag state')
    const filename = inputRoot().querySelector<HTMLElement>('[title="proof.txt"]')!
    const chip = filename.closest('button')!
    expect(chip.textContent === 'proof.txt', 'A file preview must not show file size metadata')
    const reveal = inputRoot().querySelector<HTMLButtonElement>('[aria-label="chat.openContainingFolder"]')!
    if (matchMedia('(hover: hover)').matches) {
      const width = chip.parentElement!.getBoundingClientRect().width
      expect(getComputedStyle(reveal).position === 'absolute', 'The folder button must not reserve layout space')
      expect(getComputedStyle(reveal).pointerEvents === 'none', 'The hidden folder button must not intercept clicks')
      reveal.focus()
      expect(getComputedStyle(reveal).pointerEvents === 'auto', 'Keyboard focus must expose the folder action')
      expect(chip.parentElement!.getBoundingClientRect().width === width, 'Focusing the action must not resize the file chip')
      reveal.blur()
    }
    chip.click()
    reveal.click()
    expect(fileActions.join(',') === 'open:proof.txt,reveal:proof.txt', 'Opening a file and locating it must be separate actions')
    expect(scene.files.length === 1, 'Neither file action removes the attachment')
    passed.push('handler removal cancels the drag and accepted nested drops still work')

    document.querySelector<HTMLButtonElement>('[data-tour-id="chat-add-menu-trigger"]')!.click()
    await settle()
    expect(!document.body.textContent!.includes('chat.composerThinkingVisibility'), 'The add menu must not contain the thinking switch')
    document.querySelector<HTMLButtonElement>('[data-tour-id="chat-add-menu-trigger"]')!.click()
    const modelButton = (): HTMLButtonElement => document.querySelector('[data-tour-id="chat-model-run-controls"]')!
    modelButton().click()
    await settle()
    const thinking = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tour-id="chat-model-run-menu"] button'))
      .find((button) => button.textContent === 'chat.composerThinkingVisibility')
    expect(!!thinking?.querySelector('[data-slot="switch"]') && !thinking.querySelector('svg'), 'The model menu must show the original switch row')
    thinking?.click()
    await settle()
    expect(scene.thinking, 'The model-menu switch must update reasoning visibility')
    await update({ setup: true })
    modelButton().click()
    await settle()
    expect(settingsOpens === 1 && !document.querySelector('[data-tour-id="chat-model-run-menu"]'), 'The unconfigured model button must go straight to settings')
    passed.push('thinking stays in the model menu and setup opens settings directly')
    root.unmount()
    return passed
  },
})
