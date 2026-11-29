import { vacuumDatabase } from '../services/database-vacuum'
import Database from 'better-sqlite3'
import { basename, dirname, isAbsolute, normalize, relative } from 'path'

// One database per process. The parent can kill a stuck native SQLite call;
// a Promise timeout or worker-thread termination cannot reliably interrupt it.
try {
  const file = process.argv[2]
  if (process.argv[3] === 'validate-pre-commit') {
    const directory = dirname(file)
    const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 250 })
    try {
      for (const row of db.prepare('SELECT path FROM repos').iterate() as Iterable<{
        path: string
      }>) {
        if (
          typeof row.path !== 'string' ||
          !isAbsolute(row.path) ||
          normalize(row.path) !== row.path ||
          relative(directory, dirname(row.path)) !== '' ||
          !/^repo[\w-]+$/.test(basename(row.path))
        ) {
          throw new Error(
            'The pre-commit database references a different cache. Scan with its original location.'
          )
        }
      }
    } finally {
      db.close()
    }
    process.stdout.write(JSON.stringify({ valid: true }) + '\n')
  } else if (process.argv[3] === undefined) {
    const reclaimed = vacuumDatabase(file)
    process.stdout.write(JSON.stringify({ reclaimed }) + '\n')
  } else {
    throw new Error('Unknown database operation')
  }
} catch (error) {
  const err = error as { code?: string; message?: string }
  process.stdout.write(
    JSON.stringify({
      error: { code: err.code, message: err.message || 'Database optimization failed' }
    }) + '\n'
  )
}
