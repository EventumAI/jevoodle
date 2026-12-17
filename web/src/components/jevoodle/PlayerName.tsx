'use client'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Button } from '@/components/jevoodle/local/Button'
import { ApiError } from './api'
import { competition } from './competition-api'

const NameContext = createContext<{
  saved?: string
  setSaved: (name: string) => void
  editor: string | null
  setEditor: (id: string | null) => void
} | null>(null)

// The player's name shows on several boards at once. A saved name replaces it on all of them
// without loading the boards again, and only one board has its editor open.
export function PlayerNameProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string>()
  const [editor, setEditor] = useState<string | null>(null)
  return (
    <NameContext.Provider value={{ saved, setSaved, editor, setEditor }}>
      {children}
    </NameContext.Provider>
  )
}
export const usePlayerName = () => useContext(NameContext)!

// `editorId` names the board this copy of the name is on.
export function PlayerName({
  name: loaded,
  editorId,
}: {
  name: string
  editorId: string
}) {
  const { saved, setSaved, editor, setEditor } = usePlayerName()
  const name = saved ?? loaded
  const editing = editor === editorId
  const [text, setText] = useState(name)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const sending = useRef(false)
  const closed = useRef(false)
  const noteId = useId()
  const errorId = useId()
  useEffect(() => {
    if (editing) {
      field.current?.focus()
      field.current?.select()
    } else if (closed.current) {
      closed.current = false
      button.current?.focus()
    }
  }, [editing])
  function open() {
    setText(name)
    setMessage('')
    setDone(false)
    setEditor(editorId)
  }
  function close() {
    closed.current = true
    setEditor(null)
  }
  async function save() {
    const value = text.trim()
    if (sending.current || value.length < 2) return
    if (value === name) return close()
    sending.current = true
    setBusy(true)
    setMessage('')
    try {
      setSaved((await competition.name(value)).name)
      setDone(true)
      close()
    } catch (error) {
      setMessage(
        (error instanceof ApiError && error.body.message) ||
          'That didn’t save. Try again.',
      )
      field.current?.focus()
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return (
    <>
      {editing ? (
        <form
          className="jev-player-editor"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) close()
          }}
        >
          <input
            ref={field}
            className="jev-select typ-regular"
            aria-label="Your name"
            aria-describedby={message ? `${errorId} ${noteId}` : noteId}
            aria-invalid={!!message}
            value={text}
            maxLength={20}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="done"
            readOnly={busy}
            onChange={(e) => {
              setText(e.target.value)
              setMessage('')
            }}
          />
          {message && (
            <p
              id={errorId}
              role="alert"
              className={`${message === 'STOP BEING SO NAUGHTY!' ? 'typ-h6' : 'typ-small'} text-pretty text-text-coral`}
            >
              {message}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              iconPosition="none"
              disabled={busy || text.trim().length < 2}
            >
              {busy ? 'Checking…' : 'Save'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              iconPosition="none"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
          </div>
          <p id={noteId} className="typ-tiny text-pretty">
            Everyone can see it, with your scores and Daily drawings.
          </p>
        </form>
      ) : (
        <>
          <button
            ref={button}
            type="button"
            className="jev-player-name"
            aria-label={`${name}, change your name`}
            onClick={open}
          >
            <span>{name}</span>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              aria-hidden="true"
            >
              <path d="m15 5 4 4M4 20l5-1L20 8a2.8 2.8 0 0 0-4-4L5 15l-1 5Z" />
            </svg>
          </button>{' '}
          (you)
        </>
      )}
      <span className="sr-only" role="status">
        {done ? 'Name saved.' : ''}
      </span>
    </>
  )
}
