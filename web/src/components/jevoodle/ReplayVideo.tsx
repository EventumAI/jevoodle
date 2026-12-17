'use client'
import { downloadBlob } from './download'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/jevoodle/local/Button'
import type { RoundResult } from './Round'
import { makeReplayVideo, videoSupport, type VideoFormat } from './replay-video'
import { videoCaption, videoPosts, type VideoSite } from './sharing'
const sites = [
  ['x', 'X'],
  ['facebook', 'Facebook'],
  ['linkedin', 'LinkedIn'],
  ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'],
  ['whatsapp', 'WhatsApp'],
] as const
const instructions: Record<VideoSite, string> = {
  x: 'Add it to your post on X.',
  facebook: 'On Facebook, start a post, add the video and paste the caption.',
  linkedin: 'On LinkedIn, start a post, add the video and paste the caption.',
  instagram:
    'On Instagram, create a post, add the video and paste the caption.',
  tiktok: 'On TikTok, upload the video and paste the caption.',
  whatsapp: 'Pick a chat in WhatsApp and attach the video.',
}
export function ReplayVideo({
  result,
  menu = false,
  post,
}: {
  result: RoundResult
  menu?: boolean
  post?: { text: string; url: string; onPost?: (site: VideoSite) => void }
}) {
  const [supported, setSupported] = useState(false),
    [open, setOpen] = useState(false),
    [format, setFormat] = useState<VideoFormat>('vertical'),
    [progress, setProgress] = useState<number>(),
    [file, setFile] = useState<{ blob: Blob; url: string }>(),
    [error, setError] = useState(''),
    [posted, setPosted] = useState<{
      site: VideoSite
      caption: string
      copied?: boolean
    }>()
  const controller = useRef<AbortController | undefined>(undefined),
    active = useRef(true),
    postClick = useRef(0)
  const videoFile = useMemo(
    () =>
      file
        ? new File(
            [file.blob],
            `jevoodle.${file.blob.type === 'video/mp4' ? 'mp4' : 'webm'}`,
            { type: file.blob.type },
          )
        : undefined,
    [file],
  )
  const canShareFile =
      !!videoFile && !!navigator.canShare?.({ files: [videoFile] }),
    phoneShare = canShareFile && window.matchMedia('(pointer: coarse)').matches,
    caption = post ? videoCaption(post.text, post.url) : 'My Jevoodle replay'
  useEffect(() => {
    active.current = true
    void videoSupport().then((v) => {
      if (active.current) setSupported(!!v)
    })
    return () => {
      active.current = false
      controller.current?.abort()
    }
  }, [])
  useEffect(
    () => () => {
      if (file) URL.revokeObjectURL(file.url)
    },
    [file],
  )
  async function render() {
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setError('')
    setProgress(0)
    setFile(undefined)
    setPosted(undefined)
    postClick.current++
    try {
      const blob = await makeReplayVideo(
        result,
        format,
        (n) => {
          if (active.current) setProgress(n)
        },
        c.signal,
      )
      if (active.current) setFile({ blob, url: URL.createObjectURL(blob) })
    } catch (e) {
      if (
        active.current &&
        !(e instanceof DOMException && e.name === 'AbortError')
      )
        setError(
          e instanceof Error ? e.message : 'Video could not finish. Try again.',
        )
    } finally {
      if (active.current) setProgress(undefined)
    }
  }
  function download() {
    if (videoFile) downloadBlob(videoFile, videoFile.name)
  }
  function postVideo(site: VideoSite) {
    if (!post || !videoFile) return
    const click = ++postClick.current
    let copied: Promise<void> | undefined
    if (site !== 'x' && site !== 'whatsapp') {
      try {
        copied = navigator.clipboard.writeText(caption)
      } catch {
        copied = Promise.reject(new Error('Clipboard unavailable'))
      }
    }
    download()
    window.open(videoPosts(post.text, post.url)[site], '_blank', 'noopener')
    setPosted({ site, caption })
    const update = (success: boolean) => {
      if (active.current && postClick.current === click)
        setPosted({ site, caption, copied: success })
    }
    void copied?.then(
      () => update(true),
      () => update(false),
    )
    post.onPost?.(site)
  }
  async function share() {
    if (!videoFile) return
    try {
      await navigator.share({
        files: [videoFile],
        title: 'Jevoodle',
        text: caption,
      })
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        setError('Try Download video instead.')
    }
  }
  if (!supported || !result.strokes.length || result.outcome === 'voided')
    return null
  return (
    <div className="flex flex-col gap-3 jev-video">
      <Button
        variant="secondary"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {menu ? 'Download video' : 'Replay video'}
      </Button>
      {open && (
        <>
          <label className="flex flex-col gap-2">
            <span className="typ-caption">Video format</span>
            <select
              className="jev-select typ-small"
              value={format}
              disabled={progress !== undefined}
              onChange={(e) => {
                setFormat(e.target.value as VideoFormat)
                setFile(undefined)
                setPosted(undefined)
                postClick.current++
              }}
            >
              <option value="vertical">Vertical · 1080 × 1920</option>
              <option value="square">Square · 1080 × 1080</option>
            </select>
          </label>
          {progress === undefined ? (
            <Button onClick={() => void render()}>
              {file ? 'Render again' : 'Make replay video'}
            </Button>
          ) : (
            <>
              <progress value={progress} max={1} aria-label="Rendering video" />
              <p className="typ-small" role="status">
                Rendering video · {Math.round(progress * 100)}%
              </p>
              <Button
                variant="ghost"
                onClick={() => controller.current?.abort()}
              >
                Cancel video
              </Button>
            </>
          )}
          {file && (
            <>
              <video
                className="jev-video-preview"
                src={file.url}
                controls
                playsInline
                preload="metadata"
                aria-label="Your replay video"
              />
              {post && !phoneShare && (
                <div
                  role="group"
                  aria-label="Post the video"
                  className="flex flex-col gap-3"
                >
                  <p className="typ-caption">Post the video</p>
                  <p className="typ-small text-pretty">
                    Pick where to post. We&apos;ll download the video and take
                    you there to add it.
                  </p>
                  <div className="jev-share-actions">
                    {sites.map(([site, label]) => (
                      <Button
                        key={site}
                        variant="secondary"
                        iconPosition="none"
                        aria-label={`Post the video on ${label}`}
                        onClick={() => postVideo(site)}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                  <p className="typ-small text-pretty" role="status">
                    {posted && (
                      <>
                        {posted.copied === true
                          ? 'The video is downloading and your caption is copied. '
                          : 'The video is downloading. '}
                        {posted.copied === false && (
                          <>
                            Copy your caption:{' '}
                            <span className="block select-all">
                              {posted.caption}
                            </span>{' '}
                          </>
                        )}
                        {instructions[posted.site]}
                      </>
                    )}
                  </p>
                </div>
              )}
              {!phoneShare && (
                <Button onClick={download}>Download video</Button>
              )}
              {!!navigator.share && canShareFile && (
                <>
                  <Button
                    variant={phoneShare ? 'primary' : 'secondary'}
                    onClick={() => void share()}
                  >
                    Share video
                  </Button>
                  {phoneShare && (
                    <p className="typ-small text-pretty">
                      Opens your phone&apos;s share menu with the video
                      attached, for apps like Instagram, TikTok, X and WhatsApp.
                    </p>
                  )}
                </>
              )}
              {phoneShare && (
                <Button variant="secondary" onClick={download}>
                  Download video
                </Button>
              )}
            </>
          )}
          {error && (
            <p className="typ-small" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </div>
  )
}
