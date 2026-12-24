import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { TargetIcon } from '@phosphor-icons/react/dist/csr/Target'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import type { ReactElement } from 'react'

import { ActionCardIconButton } from '@velaros-ai/ui/product/layout/ActionCard'
import { InteractionSuggestionCard } from '@velaros-ai/ui/product/layout/InteractionSuggestionCard'

import styles from './GoalDockCard.module.css'

import type { GoalDockViewModel } from '#internal/goalLifecycle'

const actionIcons = { pause: PauseIcon, continue: PlayIcon, remove: TrashIcon }

export interface GoalDockCardProps {
  model: GoalDockViewModel
  busy?: boolean
  labels: Record<'title' | keyof typeof actionIcons, string>
  onAction: (action: 'pause' | 'remove') => unknown
  onContinue: () => void | Promise<void>
}

function getCardTone(
  tone: GoalDockViewModel['tone']
): 'neutral' | 'info' | 'success' | 'warning' | 'error' {
  switch (tone) {
    case 'active':
      return 'info'
    case 'paused':
      return 'warning'
    case 'complete':
      return 'success'
    case 'blocked':
      return 'error'
    case 'cancelled':
      return 'neutral'
  }
}

export function GoalDockCard({
  busy = false,
  model,
  labels,
  onAction,
  onContinue,
}: GoalDockCardProps): ReactElement {
  return (
    <InteractionSuggestionCard
      className={styles.card}
      data-goal-status={model.status}
      tone={getCardTone(model.tone)}
      icon={<TargetIcon size={14} weight="bold" />}
      title={labels.title}
      description={
        <span className={styles.description} title={model.objective}>
          {model.objective}
        </span>
      }
      actions={
        <>
          {model.actions.map((action) => {
            const Icon = actionIcons[action]
            return (
              <ActionCardIconButton
                key={action}
                label={labels[action]}
                title={labels[action]}
                disabled={busy}
                tone={action === 'remove' ? 'danger' : undefined}
                onClick={(event) => {
                  event.stopPropagation()
                  if (action === 'continue') void onContinue()
                  else void onAction(action)
                }}
              >
                <Icon size={15} weight="bold" />
              </ActionCardIconButton>
            )
          })}
        </>
      }
    />
  )
}
