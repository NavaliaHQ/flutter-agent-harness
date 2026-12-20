import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Footer } from './types'

type Status = { state: string; label: string; error?: string | null; mergePending?: boolean }
type Plan = { id: string; to: { tag: string } }

// Drawn as Pi draws it: one quiet line, which only asks for attention when an update is out.
const footer = atom({ plugin: 'flutter-agent-harness', key: 'footer' } as const, null)

const UPDATE = 'Update'
const CANCEL = 'Cancel'

// A hooks module has no Node of its own, so the shared checker runs as a child process.
async function fah($: EngineInterface, args: string[]) {
  const argv = ['node', `${$.plugin.root}/lib/fah.mjs`, ...args, '--dir', await $.session.cwd()]
  const { exitCode, stdout, stderr } = await $.process.run(argv, { timeoutMs: 180_000 })
  if (exitCode !== 0) throw new Error(stderr.trim().replace(/^fah: /, '') || 'the check failed')
  return stdout.trim()
}

async function refresh($: EngineInterface, args: string[] = []): Promise<Status> {
  const s: Status = JSON.parse(await fah($, ['status', '--json', ...args]))
  const isStale = s.state === 'behind' || s.mergePending === true
  const text = s.state === 'behind' ? `${s.label} · /fah-update` : s.label
  await update($, footer, (): Footer | null => (text ? { text, isStale } : null))
  return s
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e))

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'fah', description: 'Show the Flutter Agent Harness version and check for a new one' })
    await $.command.register({ name: 'fah-update', description: 'Preview a Flutter Agent Harness update, then apply it if you approve' })
    await $.command.register({ name: 'fah-rollback', description: 'Undo the last Flutter Agent Harness update in this repo' })
    // Not awaited, so a slow network never holds up a session.
    refresh($).catch(() => {})
    return next(e)
  })

  // A /clear starts a new session, and empty state, without another session.start.
  on('session.end', async ($, e, next) => {
    const ended = await next(e)
    if (e.reason === 'clear') refresh($).catch(() => {})
    return ended
  })

  // The check caches, so this costs a file read and lets a long session notice a new release.
  on('turn.complete', ($, e, next) => {
    refresh($).catch(() => {})
    return next(e)
  })

  // The terminal: added to the end of the status line, which the engine draws dim.
  on('ui.render', { component: 'StatusLine' }, async ($, e, next) => {
    const line = await read($, footer)
    if (!line) return next(e)
    const text = line.isStale ? `\x1b[33m${line.text}\x1b[39m` : line.text
    return next({ ...e, props: { ...e.props, text: e.props.text ? `${e.props.text}\n${text}` : text } })
  })

  // The desktop app has no status line, and its gutter beside the message box is too narrow
  // for the line. So a row above the message box, there only when something needs doing.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const line = await read($, footer)
    if (!line?.isStale || e.surface === 'terminal' || e.props.hasSurvey) return next(e)
    const { Text } = $.ui.resolve(e)
    return <Text color="text-warning">{line.text}</Text>
  })

  on('command.run', { command: 'fah' }, async $ => {
    try {
      const s = await refresh($, ['--refresh'])
      const lines = [s.label || 'Not a Flutter repo']
      if (s.error) lines.push(`Last check failed: ${s.error}`)
      if (s.state === 'behind') lines.push('Run /fah-update to see what would change')
      return { text: lines.join('\n') }
    } catch (e) {
      return { text: reason(e) }
    }
  })

  on('command.run', { command: 'fah-update' }, async $ => {
    try {
      const plan: Plan & { text: string } = JSON.parse(await fah($, ['preview', '--json']))
      // Rejects when dismissed and where there is nobody to ask, and then nothing is applied.
      const answer = await $.ui
        .ask(`${plan.text}\n\nUpdate the harness to ${plan.to.tag}?`, { header: 'Harness', options: [UPDATE, CANCEL] })
        .catch(() => CANCEL)
      if (answer !== UPDATE) return { text: `${plan.text}\n\nNothing changed.` }
      const text = await fah($, ['apply', plan.id])
      await refresh($)
      return { text: `${text}\n/fah-rollback undoes it.` }
    } catch (e) {
      return { text: reason(e) }
    }
  })

  on('command.run', { command: 'fah-rollback' }, async $ => {
    try {
      const text = await fah($, ['rollback'])
      await refresh($)
      return { text }
    } catch (e) {
      return { text: reason(e) }
    }
  })
}
