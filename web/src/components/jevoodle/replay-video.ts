import { guessSpeech } from './sharing'
import type { RoundResult } from './Round'
import { partial } from './strokes'
export type VideoFormat = 'vertical' | 'square'
const FPS = 24
const BITRATE = 1800000
const pause = (ms = 0) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms))
const webmType = () =>
  ['video/webm;codecs=vp9', 'video/webm;codecs=vp8'].find((type) =>
    MediaRecorder.isTypeSupported(type),
  )
export async function videoSupport(): Promise<'mp4' | 'webm' | null> {
  if (typeof VideoEncoder !== 'undefined')
    try {
      if (
        (
          await VideoEncoder.isConfigSupported({
            codec: 'avc1.420033',
            width: 1080,
            height: 1920,
            bitrate: BITRATE,
            framerate: FPS,
          })
        ).supported
      )
        return 'mp4'
    } catch {}
  if (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
    webmType()
  )
    return 'webm'
  return null
}
export function replayDuration(result: RoundResult) {
  return (
    Math.min(
      6500,
      Math.max(1000, result.elapsed, ...result.strokes.flatMap((s) => s.t)),
    ) + 1500
  )
}
export function videoFrame(
  canvas: HTMLCanvasElement,
  result: RoundResult,
  at: number,
  format: VideoFormat,
) {
  const w = 1080,
    h = format === 'vertical' ? 1920 : 1080
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const c = canvas.getContext('2d')!,
    total = replayDuration(result),
    drawingMs = total - 1500
  const source = Math.max(
    1,
    result.elapsed,
    ...result.strokes.flatMap((s) => s.t),
  )
  const t = Math.min(source, (at / drawingMs) * source),
    final = at >= drawingMs
  c.fillStyle = '#f0f3f7'
  c.fillRect(0, 0, w, h)
  const family =
    getComputedStyle(document.documentElement)
      .getPropertyValue('--font-primary')
      .trim() || 'sans-serif'
  const text = (
    value: string,
    x: number,
    y: number,
    size: number,
    color = '#110828',
    max = 960,
  ) => {
    c.fillStyle = color
    c.font = `600 ${size}px ${family}`
    c.fillText(value, x, y, max)
  }
  text('Jevoodle.', 60, 105, 60, '#f35e5c')
  text(result.word, 60, format === 'vertical' ? 225 : 180, 52)
  const size = format === 'vertical' ? 930 : 540,
    x = (w - size) / 2,
    y = format === 'vertical' ? 320 : 220
  c.fillStyle = '#fff'
  c.fillRect(x, y, size, size)
  c.strokeStyle = '#110828'
  c.lineWidth = 3
  c.strokeRect(x, y, size, size)
  c.save()
  c.translate(x, y)
  c.scale(size / 1000, size / 1000)
  c.strokeStyle = '#110828'
  c.lineWidth = 7
  c.lineCap = 'round'
  c.lineJoin = 'round'
  for (const s of partial(result.strokes, t)) {
    c.beginPath()
    s.x.forEach((v, i) => (i ? c.lineTo(v, s.y[i]) : c.moveTo(v, s.y[i])))
    c.stroke()
  }
  c.restore()
  const guess = (result.lookLog || []).filter((g) => g.at <= t).at(-1)?.label
  const bubble = final
    ? result.outcome === 'won'
      ? guessSpeech(result.word, true)
      : 'You stumped Jev.'
    : guess
      ? guessSpeech(guess)
      : 'A fresh canvas. A fresh chance.'
  const by = format === 'vertical' ? 1330 : 815
  c.fillStyle = final && result.outcome === 'won' ? '#f35e5c' : '#fff'
  c.strokeStyle = '#110828'
  c.beginPath()
  c.roundRect(60, by - 55, 960, 85, 12)
  c.fill()
  c.stroke()
  text(bubble, 85, by, 38, '#110828', 910)
  if (final)
    text(
      `${(result.elapsed / 1000).toFixed(1)} s · ${(result.end.score ?? 0).toLocaleString('en-US')} points`,
      60,
      format === 'vertical' ? 1535 : 920,
      format === 'vertical' ? 64 : 40,
    )
  text('jevoodle.com', 60, h - 110, 40)
  text('Built by Eventum,', 60, h - 65, 24)
  text('a TypeSafe implementation partner', 60, h - 30, 24)
}
// MediaRecorder timestamps use wall time. Scale its WebM clock after recording
// requested frames at twice playback speed; compressed frame bytes stay intact.
function retimeWebM(bytes: Uint8Array, duration: number) {
  let scaleAt = -1,
    scaleSize = 0,
    last = 0,
    count = 0,
    cluster = 0,
    recordedDuration = 0
  function vint(at: number, keep = false) {
    let n = 1,
      mask = 128
    while (n <= 8 && !(bytes[at] & mask)) {
      mask >>= 1
      n++
    }
    let value = keep ? bytes[at] : bytes[at] & (mask - 1)
    for (let i = 1; i < n; i++) value = value * 256 + bytes[at + i]
    return { n, value }
  }
  function walk(start: number, end: number) {
    for (let at = start; at < end;) {
      const id = vint(at, true),
        size = vint(at + id.n),
        body = at + id.n + size.n,
        stop = Math.min(end, body + size.value)
      if (stop <= body || body > end) break
      if (id.value === 0x2ad7b1) {
        scaleAt = body
        scaleSize = stop - body
      }
      if (id.value === 0x4489 && [4, 8].includes(stop - body)) {
        const view = new DataView(
          bytes.buffer,
          bytes.byteOffset + body,
          stop - body,
        )
        recordedDuration =
          stop - body === 4 ? view.getFloat32(0) : view.getFloat64(0)
      }
      if (id.value === 0xe7) {
        cluster = 0
        for (let i = body; i < stop; i++) cluster = cluster * 256 + bytes[i]
      }
      if (id.value === 0xa3 || id.value === 0xa1) {
        const track = vint(body),
          offset = body + track.n
        let time = bytes[offset] * 256 + bytes[offset + 1]
        if (time > 32767) time -= 65536
        last = Math.max(last, cluster + time)
        count++
      }
      if ([0x18538067, 0x1549a966, 0x1f43b675, 0xa0].includes(id.value))
        walk(body, stop)
      at = stop
    }
  }
  walk(0, bytes.length)
  if (scaleAt < 0 || count < 2)
    throw new Error('The browser did not record enough video frames.')
  const ticks =
    recordedDuration > last ? recordedDuration : last + last / (count - 1)
  const scale = Math.round((duration / ticks) * 1000000)
  if (scale >= 256 ** scaleSize)
    throw new Error('This browser cannot finish the video clock.')
  let value = scale
  for (let i = scaleSize - 1; i >= 0; i--) {
    bytes[scaleAt + i] = value % 256
    value = Math.floor(value / 256)
  }
  return bytes
}
export async function makeReplayVideo(
  result: RoundResult,
  format: VideoFormat,
  onProgress: (n: number) => void,
  signal: AbortSignal,
  force?: 'mp4' | 'webm',
) {
  const support = force || (await videoSupport())
  if (!support) throw new Error('Video export is unavailable in this browser.')
  await document.fonts.ready
  const canvas = document.createElement('canvas'),
    duration = replayDuration(result),
    frames = Math.ceil((duration / 1000) * FPS)
  videoFrame(canvas, result, 0, format)
  const check = () => {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError')
  }
  let blob: Blob
  if (support === 'mp4') {
    const { Muxer, ArrayBufferTarget } =
      await import('./vendor/mp4-muxer/mp4-muxer.mjs')
    const target = new ArrayBufferTarget(),
      muxer = new Muxer({
        target,
        video: {
          codec: 'avc',
          width: canvas.width,
          height: canvas.height,
          frameRate: FPS,
        },
        fastStart: 'in-memory',
      })
    let failure: Error | undefined
    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => {
        failure = e
      },
    })
    try {
      encoder.configure({
        codec: 'avc1.420033',
        width: canvas.width,
        height: canvas.height,
        bitrate: BITRATE,
        framerate: FPS,
        latencyMode: 'quality',
      })
      for (let i = 0; i < frames; i++) {
        check()
        if (failure) throw failure
        videoFrame(canvas, result, (i / FPS) * 1000, format)
        const frame = new VideoFrame(canvas, {
          timestamp: Math.round((i / FPS) * 1e6),
          duration: Math.round(1e6 / FPS),
        })
        encoder.encode(frame, { keyFrame: i % FPS === 0 })
        frame.close()
        onProgress((i + 1) / frames)
        if (encoder.encodeQueueSize > 8) await encoder.flush()
        else if (i % 4 === 0) await pause()
      }
      await encoder.flush()
      if (failure) throw failure
      muxer.finalize()
      blob = new Blob([target.buffer], { type: 'video/mp4' })
    } finally {
      if (encoder.state !== 'closed') encoder.close()
    }
  } else {
    const stream = canvas.captureStream(0),
      track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack
    const chunks: Blob[] = [],
      recorder = new MediaRecorder(stream, {
        mimeType: webmType(),
        videoBitsPerSecond: BITRATE,
      })
    const stopped = new Promise<void>((resolve, reject) => {
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data)
      }
      recorder.onstop = () => resolve()
      recorder.onerror = () => reject(new Error('Video recording failed.'))
    })
    try {
      recorder.start()
      const started = performance.now()
      // MediaRecorder timestamps are wall time. Use the same clock to paint
      // at twice playback speed, rather than accumulating per-frame work on
      // top of fixed sleeps and shortening the final hold when retimed.
      for (;;) {
        check()
        const at = Math.min(duration, (performance.now() - started) * 2)
        videoFrame(canvas, result, at, format)
        track.requestFrame()
        onProgress(at / duration)
        await pause(1000 / FPS / 2)
        if (at >= duration) break
      }
      recorder.stop()
      await stopped
      const bytes = retimeWebM(
        new Uint8Array(await new Blob(chunks).arrayBuffer()),
        (frames / FPS) * 1000,
      )
      blob = new Blob([bytes as Uint8Array<ArrayBuffer>], {
        type: 'video/webm',
      })
    } finally {
      if (recorder.state !== 'inactive') recorder.stop()
      stream.getTracks().forEach((t) => t.stop())
    }
  }
  check()
  if (blob.size >= 4 * 1024 * 1024)
    throw new Error('This replay exceeded 4 MB. Try the square format.')
  return blob
}
