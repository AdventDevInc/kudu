import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../../shared/channels'

const mocks = vi.hoisted(() => ({
  processes: vi.fn(),
  memory: vi.fn(),
  temperatures: vi.fn(),
  disk: vi.fn(),
  diskLayout: vi.fn()
}))
vi.mock('./perf-temperatures', () => ({ collectTemperatures: mocks.temperatures }))
vi.mock('./perf-disk', () => ({
  collectDiskThroughput: mocks.disk
}))
vi.mock('systeminformation', () => ({
  diskLayout: mocks.diskLayout,
  processes: mocks.processes,
  currentLoad: async () => ({ currentLoad: 2, cpus: [{ load: 2 }] }),
  disksIO: async () => ({ rIO_sec: 0, wIO_sec: 0 }),
  networkStats: async () => [],
  mem: async () => ({ total: 4096, available: 2048, cached: 0, active: 2048 }),
  time: () => ({ uptime: 100 })
}))
vi.mock('./perf-memory', () => ({ collectWindowsMemory: mocks.memory }))
vi.mock('./perf-posix-processes', () => ({
  PosixProcessSampler: class {
    collect = async () => {
      const data = await mocks.processes()
      return {
        totalCount: data.all,
        processes: data.list.map((p: any) => ({ ...p, memBytes: p.memRss * 1024 }))
      }
    }
  },
  getPosixProcessIdentity: vi.fn()
}))
import { PerfMonitorService } from './perf-monitor'

describe('disk power-on hours', () => {
  it.each([
    [{ power_on_time: { hours: 1234 } }, 1234],
    [{ nvme_smart_health_information_log: { power_on_hours: 5678 } }, 5678],
    [{ power_on_time: { hours: 0 } }, 0],
    [{ power_on_time: { hours: -1 } }, null],
    [{ power_on_time: { hours: '123' } }, null],
    [{ power_on_time: { hours: Infinity } }, null],
    [undefined, null]
  ])(
    'uses valid SMART hours when storage counters are unavailable (%j)',
    async (smartData, expected) => {
      const service = new PerfMonitorService()
      vi.spyOn(service as any, 'getStorageReliability').mockResolvedValue(new Map())
      mocks.diskLayout.mockResolvedValue([{ device: 'disk0', smartData }])
      expect((await service.getDiskHealth())[0].powerOnHours).toBe(expected)
      vi.restoreAllMocks()
    }
  )

  it('prefers storage counter hours, including zero', async () => {
    const service = new PerfMonitorService()
    vi.spyOn(service as any, 'getStorageReliability').mockResolvedValue(
      new Map([['0', { powerOnHours: 0 }]])
    )
    mocks.diskLayout.mockResolvedValue([
      { device: 'disk0', smartData: { power_on_time: { hours: 1234 } } }
    ])
    expect((await service.getDiskHealth())[0].powerOnHours).toBe(0)
    vi.restoreAllMocks()
  })
})

describe('monitor process collection lifecycle', () => {
  let service: PerfMonitorService
  const sender = () => ({ isDestroyed: () => false, send: vi.fn() })
  const data = {
    all: 125,
    list: Array.from({ length: 125 }, (_, pid) => ({
      pid,
      parentPid: 1,
      name: 'app',
      memRss: 1024,
      cpu: 1,
      started: '2026-01-01'
    }))
  }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    service = new PerfMonitorService()
    mocks.processes.mockResolvedValue(data)
    mocks.memory.mockResolvedValue(null)
    mocks.disk.mockResolvedValue({ readBytesPerSec: 1024, writeBytesPerSec: 2048 })
    mocks.temperatures.mockResolvedValue({
      sampledAt: Date.now(),
      cpuCelsius: 55,
      cpuMaxCelsius: 60,
      gpus: []
    })
  })
  afterEach(() => {
    service.stopMonitoring()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
  it('samples Windows disk counters every five seconds while sending one-second snapshots', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(12000)
    expect(mocks.disk).toHaveBeenCalledTimes(3)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots).toHaveLength(13)
    expect(snapshots.at(-1)![1].disk).toEqual({ readBytesPerSec: 1024, writeBytesPerSec: 2048 })
    service.stopMonitoring()
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.disk).toHaveBeenCalledTimes(3)
  })

  it('expires a hung Windows disk sample without blocking snapshots or overlapping polls', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(1000)
    mocks.disk.mockReturnValue(new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(20000)
    expect(mocks.disk).toHaveBeenCalledTimes(2)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots.length).toBeGreaterThan(20)
    expect(snapshots.at(-1)![1].disk).toEqual({ readBytesPerSec: 0, writeBytesPerSec: 0 })
  })

  it('ignores old disk queries after restarting and polls the new session immediately', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    let resolveOld!: (value: { readBytesPerSec: number; writeBytesPerSec: number }) => void
    mocks.disk.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve
      })
    )
    await service.startMonitoring(sender() as unknown as Electron.WebContents)
    service.stopMonitoring()
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(1000)
    resolveOld({ readBytesPerSec: 999, writeBytesPerSec: 999 })
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.disk).toHaveBeenCalledTimes(2)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots.at(-1)![1].disk).toEqual({ readBytesPerSec: 1024, writeBytesPerSec: 2048 })
  })

  it.each(['linux', 'darwin'] as const)(
    'keeps disk samples on the fast cadence on %s',
    async (platform) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
      await service.startMonitoring(sender() as unknown as Electron.WebContents)
      await vi.advanceTimersByTimeAsync(3000)
      expect(mocks.disk).toHaveBeenCalledTimes(4)
    }
  )

  it('polls sensors every five seconds without blocking snapshots and expires hung readings', async () => {
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(1000)
    expect(target.send).toHaveBeenCalledWith(
      IPC.PERF_SNAPSHOT,
      expect.objectContaining({
        disk: { readBytesPerSec: 1024, writeBytesPerSec: 2048 },
        temperatures: expect.objectContaining({ cpuCelsius: 55 })
      })
    )
    mocks.temperatures.mockReturnValue(new Promise(() => {}))
    await vi.advanceTimersByTimeAsync(20000)
    expect(mocks.temperatures).toHaveBeenCalledTimes(2)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots.length).toBeGreaterThan(15)
    expect(snapshots.at(-1)![1].temperatures).toBeUndefined()
  })

  it('polls temperatures after restarting even when the old query never settles', async () => {
    mocks.temperatures.mockReturnValueOnce(new Promise(() => {}))
    await service.startMonitoring(sender() as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.temperatures).toHaveBeenCalledTimes(1)
    service.stopMonitoring()
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(1000)
    expect(mocks.temperatures).toHaveBeenCalledTimes(2)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots.at(-1)![1].temperatures.cpuCelsius).toBe(55)
  })

  it('discards old temperature results without releasing the restarted query guard', async () => {
    let resolve!: (value: unknown) => void
    let resolveRestarted!: (value: unknown) => void
    mocks.temperatures.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    mocks.temperatures.mockReturnValueOnce(
      new Promise((done) => {
        resolveRestarted = done
      })
    )
    await service.startMonitoring(sender() as unknown as Electron.WebContents)
    service.stopMonitoring()
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    resolve({ sampledAt: Date.now(), cpuCelsius: 99, cpuMaxCelsius: 99, gpus: [] })
    await vi.advanceTimersByTimeAsync(10000)
    expect(mocks.temperatures).toHaveBeenCalledTimes(2)
    const snapshots = target.send.mock.calls.filter(([channel]) => channel === IPC.PERF_SNAPSHOT)
    expect(snapshots.every(([, sample]) => sample.temperatures === undefined)).toBe(true)
    resolveRestarted({ sampledAt: Date.now(), cpuCelsius: 55, cpuMaxCelsius: 60, gpus: [] })
    await vi.advanceTimersByTimeAsync(1000)
    expect(target.send).toHaveBeenCalledWith(
      IPC.PERF_SNAPSHOT,
      expect.objectContaining({
        temperatures: expect.objectContaining({ cpuCelsius: 55 })
      })
    )
    await vi.advanceTimersByTimeAsync(5000)
    expect(mocks.temperatures).toHaveBeenCalledTimes(3)
  })
  it('refuses a command fallback if the PID changed after the first termination attempt', async () => {
    vi.spyOn(process, 'kill').mockImplementation(() => {
      throw new Error('process exited')
    })
    vi.spyOn(service, 'getProcessIdentity').mockResolvedValue({
      name: 'replacement',
      birthToken: 'new'
    })
    expect(await service.killProcess(1234, 'old')).toMatchObject({
      success: false,
      error: expect.stringContaining('Process changed')
    })
  })
  it('sends the complete inventory and corrected bytes without waiting for a timer', async () => {
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(0)
    const payload = target.send.mock.calls.find(
      ([channel]) => channel === IPC.PERF_PROCESS_LIST
    )?.[1]
    expect(payload.processes).toHaveLength(125)
    expect(payload.processes[124].memBytes).toBe(1024 ** 2)
    expect(payload.totalCount).toBe(125)
  })
  it('reports sampling failure and retries on the next slow tick', async () => {
    mocks.processes.mockRejectedValueOnce(new Error('unavailable'))
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(0)
    expect(target.send).toHaveBeenCalledWith(
      IPC.PERF_PROCESS_LIST,
      expect.objectContaining({ error: true })
    )
    await vi.advanceTimersByTimeAsync(10_000)
    expect(target.send).toHaveBeenCalledWith(
      IPC.PERF_PROCESS_LIST,
      expect.objectContaining({ totalCount: 125 })
    )
  })
  it('treats SI resolved-empty provider failures as unavailable, not a fresh empty inventory', async () => {
    mocks.processes.mockResolvedValueOnce({ all: 0, list: [] })
    const target = sender()
    await service.startMonitoring(target as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(0)
    expect(target.send).toHaveBeenCalledWith(
      IPC.PERF_PROCESS_LIST,
      expect.objectContaining({ error: true })
    )
    expect(
      target.send.mock.calls.filter(
        ([channel, sample]) => channel === IPC.PERF_PROCESS_LIST && !sample.error
      )
    ).toHaveLength(0)
  })
  it('does not overlap a hung collector or publish old results after stop and restart', async () => {
    let resolve!: (value: typeof data) => void
    mocks.processes.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      })
    )
    const first = sender()
    await service.startMonitoring(first as unknown as Electron.WebContents)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(mocks.processes).toHaveBeenCalledTimes(1)
    service.stopMonitoring()
    const second = sender()
    await service.startMonitoring(second as unknown as Electron.WebContents)
    resolve(data)
    await vi.advanceTimersByTimeAsync(0)
    expect(first.send.mock.calls.some(([channel]) => channel === IPC.PERF_PROCESS_LIST)).toBe(false)
    expect(second.send.mock.calls.some(([channel]) => channel === IPC.PERF_PROCESS_LIST)).toBe(
      false
    )
    await vi.advanceTimersByTimeAsync(10_000)
    expect(second.send).toHaveBeenCalledWith(
      IPC.PERF_PROCESS_LIST,
      expect.objectContaining({ totalCount: 125 })
    )
  })
})
