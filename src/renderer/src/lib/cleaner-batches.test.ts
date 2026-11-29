import { describe, expect, it, vi } from 'vitest'
import type { CleanResult } from '@shared/types'
import { CLEANER_BATCH_SIZE } from '@shared/cleaner-limits'
import { cleanInBatches } from './cleaner-batches'

function result(overrides: Partial<CleanResult> = {}): CleanResult {
  return {
    totalCleaned: 0,
    filesDeleted: 0,
    filesSkipped: 0,
    errors: [],
    needsElevation: false,
    ...overrides
  }
}

describe('cleanInBatches', () => {
  it('splits oversized cleaner selections and aggregates every result', async () => {
    const clean = vi
      .fn()
      .mockResolvedValueOnce(result({ totalCleaned: 10, filesDeleted: 2 }))
      .mockResolvedValueOnce(
        result({
          totalCleaned: 20,
          filesDeleted: 1,
          filesSkipped: 1,
          errors: [{ path: 'C:\\protected.log', reason: 'permission-denied' }],
          needsElevation: true
        })
      )
    const ids = Array.from({ length: CLEANER_BATCH_SIZE + 1 }, (_, index) => String(index))

    const cleaned = await cleanInBatches(ids, clean)

    expect(clean).toHaveBeenCalledTimes(2)
    expect(clean.mock.calls[0][0]).toHaveLength(CLEANER_BATCH_SIZE)
    expect(clean.mock.calls[1][0]).toHaveLength(1)
    expect(cleaned).toEqual({
      result: result({
        totalCleaned: 30,
        filesDeleted: 3,
        filesSkipped: 1,
        errors: [{ path: 'C:\\protected.log', reason: 'permission-denied' }],
        needsElevation: true
      })
    })
  })

  it('preserves successful batch accounting when a later call fails', async () => {
    const failure = new Error('IPC rejected batch')
    const clean = vi
      .fn()
      .mockResolvedValueOnce(result({ totalCleaned: 42, filesDeleted: 3 }))
      .mockRejectedValueOnce(failure)
    const ids = Array.from({ length: CLEANER_BATCH_SIZE + 1 }, (_, index) => String(index))

    const cleaned = await cleanInBatches(ids, clean)

    expect(cleaned.result).toEqual(result({ totalCleaned: 42, filesDeleted: 3 }))
    expect(cleaned.error).toBe(failure)
  })
})

it('invokes the whole-bin operation once even when a Trash scan has over 250,000 IDs', async () => {
  const ids = Array<string>(CLEANER_BATCH_SIZE + 1).fill('trash-item')
  const clean = vi.fn().mockResolvedValue(result({ filesDeleted: ids.length }))
  expect((await cleanInBatches(ids, clean, true)).result.filesDeleted).toBe(ids.length)
  expect(clean).toHaveBeenCalledTimes(1)
})

it('keeps every reported error when a batch exceeds the JS argument limit', async () => {
  const errors = Array(CLEANER_BATCH_SIZE).fill({ path: 'fixture', reason: 'locked' })
  const clean = vi.fn().mockResolvedValue(result({ errors }))
  const cleaned = await cleanInBatches(['directory'], clean)
  expect(cleaned.result.errors).toHaveLength(errors.length)
  expect(cleaned.error).toBeUndefined()
})
