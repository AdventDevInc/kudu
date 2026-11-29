import type { DirectFileMatch } from '../platform/types'

export function findDirectFiles(
  basePaths: string[],
  match: DirectFileMatch,
  isExcluded?: (path: string) => boolean
): Promise<{
  files: Array<{ path: string; size: number; lastModified: number }>
  cutoff: number
  hasMore: boolean
}>
