import { expect, test } from 'claude-code/testing'

const PLAN = { id: 'abc123', to: { tag: '1.5.0' }, text: '1.4.0 -> 1.5.0\n  ~ AGENTS.md' }
const BEHIND = { state: 'behind', label: 'FAH 1.4.0 · update available (1.5.0)' }
const CURRENT = { state: 'current', label: 'FAH 1.5.0 · current' }
const NONE = { state: 'none', label: '' }
const run = (command: string) => ({ command, args: '', origin: { kind: 'human' }, presentation: 'run' }) as never

const STATUS_LINE = { plugin: 'flutter-agent-harness', component: 'StatusLine', props: { text: 'my line', isManaged: false, isWorking: false, maxRows: 5, columns: 120 } } as const
const BAND = { plugin: 'flutter-agent-harness', component: 'AbovePrompt', props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10 } } as const

// Stands in for the engine and for fah.mjs, which has its own tests.
function host(on: any, { status = BEHIND, answer }: { status?: object; answer?: string } = {}) {
  const ran: string[] = []
  const drawn: { line?: string | null } = {}
  let now: object = status
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('command.register', (_: unknown, e: { name: string }) => ({ value: { command: e.name } }))
  // The engine draws the status line's text itself, escape sequences included.
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    if (e.component === 'StatusLine') drawn.line = e.props.text
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_: unknown, e: any) => {
    if (answer === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [e.questions[0].question]: answer } } }
  })
  on('process.run', (_: unknown, e: { argv: string[] }) => {
    const command = e.argv[2]!
    ran.push(command)
    if (command === 'apply') now = CURRENT
    const stdout = { status: JSON.stringify(now), preview: JSON.stringify(PLAN), apply: 'Updated to 1.5.0.', rollback: 'Rolled back.' }[command]
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return { ran, drawn }
}

async function line($: any, drawn: { line?: string | null }) {
  const ui = await $.ui.mount({ ...STATUS_LINE, surface: 'terminal' })
  await ui.unmount()
  return drawn.line
}

async function band($: any, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface })
  const text = (await ui.find({ type: 'Text' }))?.text
  await ui.unmount()
  return text
}

test('adds the status, and the action, to the end of the status line', async ($, on) => {
  const { ran, drawn } = host(on)
  await $.command.run(run('fah'))
  expect(ran).toEqual(['status'])
  expect(await line($, drawn)).toBe('my line\n\x1b[33mFAH 1.4.0 · update available (1.5.0) · /fah-update\x1b[39m')
})

test('checks again after /clear, which starts a session without session.start', async ($, on) => {
  const { ran } = host(on)
  on('session.end', (_: unknown, e: { sessionId: string }) => ({ sessionId: e.sessionId }))
  await $.session.end({ reason: 'clear', sessionId: 'old', resume: {} } as never)
  for (let i = 0; i < 50 && !ran.length; i++) await Promise.resolve()
  expect(ran).toEqual(['status'])
})

test('says current without asking for attention', async ($, on) => {
  const { drawn } = host(on, { status: CURRENT })
  await $.command.run(run('fah'))
  expect(await line($, drawn)).toBe('my line\nFAH 1.5.0 · current')
})

test('leaves the status line alone outside a Flutter repo', async ($, on) => {
  const { drawn } = host(on, { status: NONE })
  await $.command.run(run('fah'))
  expect(await line($, drawn)).toBe('my line')
})

test('asks for attention above the message box in the desktop app, and only there', async ($, on) => {
  host(on)
  await $.command.run(run('fah'))
  expect(await band($, 'desktop')).toBe('FAH 1.4.0 · update available (1.5.0) · /fah-update')
  expect(await band($, 'terminal')).toBe('engine')
})

test('keeps the desktop band empty while the harness is current', async ($, on) => {
  host(on, { status: CURRENT })
  await $.command.run(run('fah'))
  expect(await band($, 'desktop')).toBe('engine')
})

test('applies the previewed plan once approved', async ($, on) => {
  const { ran, drawn } = host(on, { answer: 'Update' })
  const { text } = await $.command.run(run('fah-update'))
  expect(ran).toEqual(['preview', 'apply', 'status'])
  expect(text).toMatch(/Updated to 1.5.0/)
  expect(await line($, drawn)).toBe('my line\nFAH 1.5.0 · current')
})

for (const answer of ['Cancel', 'what does this change?', undefined]) {
  test(`applies nothing when the answer is ${answer}`, async ($, on) => {
    const { ran } = host(on, { answer })
    const { text } = await $.command.run(run('fah-update'))
    expect(ran).toEqual(['preview'])
    expect(text).toMatch(/Nothing changed/)
  })
}
