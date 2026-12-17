import { overlay } from 'overlay-kit'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

import { Modal, ModalAction } from './modal'

type TextInputModalProps = {
  title: string
  description?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  cancelLabel?: string
  onClose?: (value: string | null) => void
}

function TextInputModal({
  title,
  description,
  placeholder,
  defaultValue = '',
  confirmLabel = 'OK',
  cancelLabel = 'Cancel',
  onClose,
}: Readonly<TextInputModalProps>) {
  const [value, setValue] = useState(defaultValue)
  const inputRef = useRef<HTMLInputElement>(null)
  const trimmedValue = value.trim()

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const handleSubmit = () => {
    if (!trimmedValue) {
      return
    }

    onClose?.(trimmedValue)
  }

  return (
    <>
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-semibold">{title}</h2>
          {description ? (
            <p className="text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>

        <Input
          ref={inputRef}
          aria-label={title}
          value={value}
          placeholder={placeholder}
          onChange={(event) => {
            setValue(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              handleSubmit()
            }
          }}
        />
      </div>

      <ModalAction>
        <Button variant="outline" onClick={() => onClose?.(null)}>
          {cancelLabel}
        </Button>
        <Button onClick={handleSubmit} disabled={!trimmedValue}>
          {confirmLabel}
        </Button>
      </ModalAction>
    </>
  )
}

type ShowTextInputModalOptions = {
  title: string
  description?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  cancelLabel?: string
}

export const showTextInputModal = async ({
  title,
  description,
  placeholder,
  defaultValue,
  confirmLabel,
  cancelLabel,
}: ShowTextInputModalOptions): Promise<string | null> => {
  return overlay.openAsync<string | null>(({ isOpen, close, unmount }) => (
    <Modal isOpen={isOpen} onExit={unmount}>
      <TextInputModal
        title={title}
        description={description}
        placeholder={placeholder}
        defaultValue={defaultValue}
        confirmLabel={confirmLabel}
        cancelLabel={cancelLabel}
        onClose={close}
      />
    </Modal>
  ))
}
