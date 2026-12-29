import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron'
import type { PlatformConnectivityResult } from '@shared/platformConnectivity'

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
const probeAccountPlatformConnectivityDeduped = vi.hoisted(() =>
  vi.fn<(accountId: string, platformId: string) => Promise<PlatformConnectivityResult>>()
)

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      handlers.set(channel, fn)
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel)
    }
  },
  shell: { openExternal: vi.fn() }
}))
vi.mock('./museSessionManager', () => ({
  MuseSessionManager: class {
    onEvent() {}
    destroyAll() {}
    pauseAccountProxy() {
      return () => {}
    }
    isLoginInFlight() {
      return false
    }
  }
}))
vi.mock('../webContentsViewManager', () => ({ WebContentsViewManager: class {} }))
vi.mock('./accountProxy', () => ({
  assignProxyPoolToAccounts: vi.fn(),
  clearProxyPool: vi.fn(),
  getProxyView: vi.fn(),
  importProxyPool: vi.fn(),
  listProxyPool: vi.fn(),
  removeProxyPoolItem: vi.fn(),
  saveProxyConfig: vi.fn(),
  testAccountProxy: vi.fn(),
  testProxyPoolItems: vi.fn()
}))
vi.mock('../grok/grokWatchManager', () => ({ rebindGrokAccountWatch: vi.fn() }))
vi.mock('../dot/dotClient', () => ({ rebindDotAccountNetwork: vi.fn() }))
vi.mock('../hark/harkClient', () => ({ cancelHarkWatch: vi.fn() }))
vi.mock('../platformConnectivityProbe', () => ({ probeAccountPlatformConnectivityDeduped }))

import { MUSE_CHANNELS } from '@shared/ipc'
import { attachMuseSessionManager, disposeAllMuseManagers, registerMuseIpc } from './museIpc'

const mainFrame = { id: 1, name: 'main' }
const webContents = { id: 42, mainFrame, isDestroyed: () => false, send: vi.fn() }
let closedListeners: Array<() => void> = []
const win = {
  webContents,
  isDestroyed: () => false,
  on: (event: string, listener: () => void) => {
    if (event === 'closed') closedListeners.push(listener)
  }
} as unknown as BrowserWindow

const okResult: PlatformConnectivityResult = {
  ok: true,
  platformId: 'grok',
  targetHost: 'api2.cursor.sh',
  egress: 'proxy',
  rttMs: 87,
  statusCode: 404,
  statusClass: '4xx',
  checkedAt: 1
}

function invokeConnectivity(event: unknown, accountId: unknown = 'acc-1', platformId: unknown = 'grok'): Promise<unknown> {
  const handler = handlers.get(MUSE_CHANNELS.testPlatformConnectivity)
  if (!handler) throw new Error('testPlatformConnectivity handler not registered')
  return Promise.resolve().then(() => handler(event, accountId, platformId))
}

describe('museIpc testPlatformConnectivity sender guard', () => {
  beforeAll(() => {
    registerMuseIpc()
  })

  beforeEach(() => {
    closedListeners = []
    probeAccountPlatformConnectivityDeduped.mockReset()
    probeAccountPlatformConnectivityDeduped.mockResolvedValue(okResult)
    attachMuseSessionManager(win, {} as never)
  })

  afterEach(() => {
    for (const listener of closedListeners) listener()
    disposeAllMuseManagers()
  })

  it('rejects a foreign sender, a subframe, a null senderFrame, and an undefined event with zero probes executed', async () => {
    const invalidEvents: Array<[string, unknown]> = [
      ['foreign sender', { sender: { id: 999 }, senderFrame: mainFrame }],
      ['foreign sender spoofing the window id', { sender: { id: webContents.id }, senderFrame: mainFrame }],
      ['subframe', { sender: webContents, senderFrame: { id: 7, name: 'iframe' } }],
      ['null senderFrame', { sender: webContents, senderFrame: null }],
      ['undefined event', undefined]
    ]
    for (const [label, event] of invalidEvents) {
      await expect(invokeConnectivity(event), label).rejects.toThrow('Desktop window required')
    }
    expect(probeAccountPlatformConnectivityDeduped).not.toHaveBeenCalled()
  })

  it('runs the deduped probe for the primary window main frame and validates arguments', async () => {
    const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
    await expect(invokeConnectivity(event, 'acc-1', 'grok')).resolves.toEqual(okResult)
    expect(probeAccountPlatformConnectivityDeduped).toHaveBeenCalledWith('acc-1', 'grok')

    probeAccountPlatformConnectivityDeduped.mockClear()
    await expect(invokeConnectivity(event, '', 'grok')).rejects.toThrow(TypeError)
    await expect(invokeConnectivity(event, 'acc-1', 123)).rejects.toThrow(TypeError)
    await expect(invokeConnectivity(event, 'a'.repeat(257), 'grok')).rejects.toThrow(TypeError)
    expect(probeAccountPlatformConnectivityDeduped).not.toHaveBeenCalled()
  })

  it('rejects probes after the owning window has closed', async () => {
    for (const listener of closedListeners) listener()
    const event = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent
    await expect(invokeConnectivity(event)).rejects.toThrow('Desktop window required')
    expect(probeAccountPlatformConnectivityDeduped).not.toHaveBeenCalled()
  })
})
