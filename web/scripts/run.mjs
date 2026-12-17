import { spawn } from 'node:child_process'
import { startShareMock } from '../src/components/jevoodle/e2e/share-mock-server.mjs'
const mock = (process.env.NEXT_PUBLIC_JEVOODLE_API || 'mock') === 'mock'
const server = mock ? await startShareMock(4311) : undefined
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1' },
})
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', code => { server?.close(); process.exit(code ?? 1) })
