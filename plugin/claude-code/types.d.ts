// What the footer draws from: the line, and whether it is asking for an update.
export type Footer = { text: string; isStale: boolean }

declare module 'claude-code' {
  interface PluginState {
    'flutter-agent-harness': { footer: Footer | null }
  }
}
