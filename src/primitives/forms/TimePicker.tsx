/**
 * 时间选择器。
 *
 * 样式：`.velar-time-picker-option` · 见 styles/components/。
 */
import { type ComponentPropsWithoutRef, forwardRef, memo, type ReactElement, useRef, useState } from 'react'
import { ClockIcon } from '@phosphor-icons/react'

import { useUiLocalization } from '../../i18n/UiLocalizationProvider'
import { cn } from '../../lib/cn'
import { Popover, PopoverAnchor, PopoverContent } from '../overlays/Popover'

export interface TimePickerProps extends Omit<
  ComponentPropsWithoutRef<'button'>,
  'disabled' | 'onChange' | 'type' | 'value'
> {
  disabled?: boolean
  onChange: (value: string) => void
  placeholder?: string
  size?: 'default' | 'sm'
  value?: string
  variant?: 'default' | 'ghost'
}

const HourValues = Array.from({ length: 24 }, (_entry, index) => String(index).padStart(2, '0'))
const MinuteValues = Array.from({ length: 60 }, (_entry, index) => String(index).padStart(2, '0'))
const TimeValuePattern = /^(?<hour>\d{2}):(?<minute>\d{2})$/u

function getTimeParts(value: LooseOptional<string>): { hour: string; minute: string } {
  const match = value?.match(TimeValuePattern)
  const hour = match?.groups?.hour
  const minute = match?.groups?.minute

  return {
    hour: HourValues.includes(hour ?? '') ? (hour as string) : '00',
    minute: MinuteValues.includes(minute ?? '') ? (minute as string) : '00',
  }
}

export const TimePicker = memo(
  forwardRef<HTMLButtonElement, TimePickerProps>(function TimePicker(
    {
      className,
      disabled = false,
      onChange,
      placeholder = '--:--',
      size = 'default',
      value = '',
      variant = 'default',
      ...props
    },
    ref
  ): ReactElement {
    const localization = useUiLocalization()
    const [open, setOpen] = useState(false)
    const panel = useRef<HTMLDivElement>(null)
    const timeParts = getTimeParts(value)
    const displayValue = value.trim() || placeholder

    const handleHourChange = (hour: string): void => {
      onChange(`${hour}:${timeParts.minute}`)
    }

    const handleMinuteChange = (minute: string): void => {
      onChange(`${timeParts.hour}:${minute}`)
    }

    const renderOption = (kind: 'hour' | 'minute', optionValue: string): ReactElement => {
      const selected =
        kind === 'hour' ? optionValue === timeParts.hour : optionValue === timeParts.minute
      const label =
        kind === 'hour'
          ? localization.hourOption(optionValue)
          : localization.minuteOption(optionValue)

      return (
        <button
          key={optionValue}
          type="button"
          role="option"
          aria-label={label}
          aria-selected={selected}
          tabIndex={selected ? 0 : -1}
          onKeyDown={(event) => {
            const { key, currentTarget } = event
            if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return
            event.preventDefault()
            const values = kind === 'hour' ? HourValues : MinuteValues
            const index = Number(optionValue)
            const next = key === 'Home' ? 0 : key === 'End' ? values.length - 1
              : (index + (key === 'ArrowDown' ? 1 : -1) + values.length) % values.length
            const option = currentTarget.parentElement?.children.item(next) as Nullable<HTMLButtonElement>
            option?.focus()
            option?.click()
          }}
          className={cn(
            'velar-time-picker-option',
            selected && 'velar-time-picker-option-selected'
          )}
          onClick={() => {
            if (kind === 'hour') {
              handleHourChange(optionValue)
              return
            }

            handleMinuteChange(optionValue)
          }}
        >
          {optionValue}
        </button>
      )
    }

    return (
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          if (!disabled) setOpen(nextOpen)
        }}
      >
        <PopoverAnchor asChild>
          <button
            ref={ref}
            type="button"
            className={cn(
              'velar-time-picker-root',
              `velar-time-picker-size-${size}`,
              `velar-time-picker-variant-${variant}`,
              !value.trim() && 'velar-time-picker-placeholder',
              className
            )}
            data-open={open}
            disabled={disabled}
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            {...props}
          >
            <span className="velar-time-picker-trigger">{displayValue}</span>
            <ClockIcon className="velar-time-picker-icon" aria-hidden size={15} />
          </button>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={6}
          className="velar-time-picker-popover"
          widthStrategy="anchor"
          onOpenAutoFocus={() => {
            const selected = panel.current?.querySelectorAll<HTMLButtonElement>('[aria-selected="true"]')
            // 只滚动各自的时、分列，不带动外层表单。
            selected?.forEach((option) => {
              const column = option.parentElement
              if (!column) return
              column.scrollTop += option.getBoundingClientRect().top - column.getBoundingClientRect().top
                - (column.clientHeight - option.offsetHeight) / 2
            })
            selected?.[0]?.focus({ preventScroll: true })
          }}
        >
          <div ref={panel} className="velar-time-picker-panel" aria-label={localization.chooseTime}>
            <div className="velar-time-picker-column" role="listbox" aria-label={localization.hour}>
              {HourValues.map((hour) => renderOption('hour', hour))}
            </div>
            <div
              className="velar-time-picker-column"
              role="listbox"
              aria-label={localization.minute}
            >
              {MinuteValues.map((minute) => renderOption('minute', minute))}
            </div>
          </div>
        </PopoverContent>
      </Popover>
    )
  })
)

TimePicker.displayName = 'TimePicker'
