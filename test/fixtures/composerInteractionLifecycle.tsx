import React from 'react'
import { createRoot } from 'react-dom/client'

import { ChatComposer } from '../../src/conversation/composer/ChatComposer'
import { ConversationComposerPortProvider, emptyConversationComposerPort } from '../../src/conversation/composer/conversationComposerPort'
import { ConversationLocalizationProvider } from '../../src/conversation/i18n'

const root = createRoot(document.getElementById('root')!)
const scene = { value: '@sample', disabled: false, acceptsFiles: true, running: false, files: [] as File[], thinking: false, setup: false }
const fileReferenceHint = 'Use @ to reference files'
let selected: string[] = []
let fileChanges = 0
let sends = 0
let directSends = 0
let settingsOpens = 0

function Harness(): React.ReactElement {
  return <ConversationLocalizationProvider value={{ locale: 'en-US', setLocale: async () => {}, t: (key, params) => key === 'chat.runningInputShortcuts' ? `Shift+Enter · ${params?.modifier}+Enter` : key }}>
    <ConversationComposerPortProvider value={emptyConversationComposerPort}>
      <ChatComposer control={{
        modelSetup: scene.setup ? { onOpen: () => { settingsOpens++ } } : undefined,
        input: {
        input: { value: scene.value, placeholder: fileReferenceHint, disabled: scene.disabled, onValueChange: (value) => { scene.value = value; render() }, onSend: (draft) => { sends++; if (draft?.sendWithoutGuidance) directSends++ } },
        queue: { canEnqueue: scene.running },
        attachments: { files: scene.files, onFilesChange: scene.acceptsFiles ? (files) => { fileChanges++; scene.files = files; render() } : undefined },
        thinkingVisibility: { value: scene.thinking, onChange: (thinking) => { scene.thinking = thinking; render() } },
        features: { voiceInput: false, mentionables: {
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
    expect(textarea().placeholder === fileReferenceHint, 'An idle composer must show the file reference hint')
    await update({ value: '@sample' })
    keydown('ArrowDown')
    await settle()
    keydown('Enter')
    await settle()
    expect(selected.join() === 'first,second', 'Normal arrow navigation and Enter must still select a mention')
    passed.push('mention modifiers preserve editing and ordinary navigation still selects')

    for (const [platform, modifier, keyLabel] of [['Win32', 'ctrlKey', 'Ctrl'], ['MacIntel', 'metaKey', 'Cmd']] as const) {
      Object.defineProperty(navigator, 'platform', { configurable: true, value: platform })
      await update({ running: true, value: '' })
      expect(textarea().placeholder === `${fileReferenceHint} · Shift+Enter · ${keyLabel}+Enter`, `${platform} must show both file references and shortcuts`)
      await update({ running: true, value: '@sample' })
      const previousSends = directSends
      expect(!keydown('Enter', { shiftKey: true }).defaultPrevented, 'A running composer must allow a native newline')
      const event = keydown('Enter', { [modifier]: true })
      await settle()
      expect(event.defaultPrevented && directSends === previousSends + 1, `${platform} must submit an independent message with the mention menu open`)
      expect(selected.join() === 'first,second', 'Direct send must bypass mention selection')
    }
    Reflect.deleteProperty(navigator, 'platform')
    await update({ running: false })
    passed.push('Windows and Mac expose independent sending during a run')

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
