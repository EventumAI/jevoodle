'use client'
import { ReplayVideo } from './ReplayVideo'
import { downloadBlob } from './download'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/jevoodle/local/Button'
import { api, ApiError, clientId } from './api'
import {
  PUBLIC_BASE,
  intents,
  publicShareUrl,
  shareCopy,
  type PublicShare,
  type ShareEvent,
} from './sharing'
import { shareEvent } from './share-events'
import { toPublicCard, type Card } from './card-data'
export function ShareMenu({
  result,
  card,
  onPublic,
  label,
  autoOpen = 0,
}: {
  result: Card
  card?: { blob: Blob; url: string }
  onPublic: (data: PublicShare) => void
  label: string
  autoOpen?: number
}) {
  const [open, setOpen] = useState(false),
    [waiting, setWaiting] = useState(false),
    [shared, setShared] = useState<{ id: string; data: PublicShare }>(),
    [message, setMessage] = useState('')
  const started = useRef(false)
  const url = shared ? publicShareUrl(shared.id) : PUBLIC_BASE,
    text = shareCopy(shared?.data || toPublicCard(result)),
    links = intents(text, url)
  useEffect(() => {
    if (autoOpen && card) void show(true)
    // Each selected doodle opens once; card generation may finish later.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, card])
  async function show(forceOpen = false) {
    setOpen((v) => forceOpen || !v)
    if (started.current) return
    started.current = true
    if (!result.request) {
      setMessage(
        'This drawing was not saved, so it cannot have a public link. You can still download it or copy the text.',
      )
      return
    }
    setWaiting(true)
    try {
      const created = await api.share({
        ...result.request,
        client_id: clientId(),
      })
      const data = await api.shared(created.share_id)
      setShared({ id: created.share_id, data })
      onPublic(data)
    } catch (error) {
      setMessage(
        error instanceof ApiError
          ? error.body.message ||
              'The link could not be made. You can still download the image or copy the text.'
          : 'The link could not be made. You can still download the image or copy the text.',
      )
    } finally {
      setWaiting(false)
    }
  }
  function event(name: ShareEvent) {
    if (shared) shareEvent(shared.id, name)
  }
  async function copy(linkOnly = false) {
    try {
      await navigator.clipboard.writeText(
        linkOnly
          ? url
          : (shared?.data || toPublicCard(result)).kind === 'daily'
            ? text
            : `${text} ${url}`,
      )
      event(linkOnly ? 'copy_link' : 'copy_text')
      setMessage('Copied. Go show off.')
    } catch {
      setMessage('Select and copy the text below.')
    }
  }
  function download() {
    if (!card) return
    downloadBlob(card.blob, 'jevoodle.png')
    event('download')
  }
  async function native() {
    if (!card || !shared) return
    const file = new File([card.blob], 'jevoodle.png', { type: 'image/png' })
    try {
      await navigator.share({
        title: 'Jevoodle',
        text,
        url,
        ...(navigator.canShare?.({ files: [file] }) ? { files: [file] } : {}),
      })
      event('native')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        setMessage('Try a link above, or download the image.')
    }
  }
  return (
    <div className="flex flex-col gap-4">
      <Button
        size="large"
        onClick={() => void show()}
        aria-expanded={open}
        disabled={!card}
      >
        {label}
      </Button>
      {open && (
        <div
          className="jev-share-menu flex flex-col gap-3"
          aria-label="Share options"
          role="group"
        >
          {waiting && (
            <p className="typ-small" role="status">
              Making your link…
            </p>
          )}
          <div className="jev-share-actions">
            {(
              [
                ['x', 'Post on X'],
                ['facebook', 'Share on Facebook'],
                ['whatsapp', 'WhatsApp'],
                ['linkedin', 'LinkedIn'],
              ] as const
            ).map(([key, title]) => (
              <Button
                key={key}
                variant="secondary"
                disabled={waiting || !shared}
                onClick={() => {
                  window.open(links[key], '_blank', 'noopener')
                  event(key)
                }}
              >
                {title}
              </Button>
            ))}
            <Button
              variant="secondary"
              disabled={waiting || !shared}
              onClick={() => void copy(true)}
            >
              Copy link
            </Button>
            <Button
              variant="secondary"
              disabled={waiting || !card}
              onClick={download}
            >
              Download image
            </Button>
            {typeof navigator !== 'undefined' && !!navigator.share && (
              <Button
                variant="secondary"
                disabled={waiting || !shared || !card}
                onClick={() => void native()}
              >
                More…
              </Button>
            )}
          </div>
          {'replay' in result && result.replay && (
            <ReplayVideo
              result={result.replay}
              menu
              post={{
                text,
                url,
                onPost: (site) => {
                  if (site !== 'instagram' && site !== 'tiktok') event(site)
                },
              }}
            />
          )}
          <p
            className="typ-small text-pretty select-text"
            data-testid="share-text"
          >
            {text} {url}
          </p>
          <Button
            variant="ghost"
            disabled={waiting}
            onClick={() => void copy()}
          >
            Copy text
          </Button>
          <p className="typ-tiny text-pretty" role="status">
            {message}
          </p>
        </div>
      )}
    </div>
  )
}
