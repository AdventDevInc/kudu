import { describe, it, expect, vi, afterAll, afterEach, beforeAll } from 'vitest'
import {
  validateRuleBundle,
  computeBundleHash,
  fetchAndCacheRules,
  getRulesMetadata,
  getCachedRulePaths,
  type YaraRuleFile
} from './yara-rules-store'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { isPackaged: true, getPath: () => paths.userData } }))

const MAX_RULE_CONTENT_BYTES = 5 * 1024 * 1024

describe('validateRuleBundle', () => {
  const validBundle = {
    version: '1.0.0',
    updatedAt: '2026-03-28T12:00:00Z',
    sha256: 'abc123',
    rules: [{ filename: 'miners.yar', content: 'rule Test { condition: true }' }]
  }

  it('accepts a valid bundle', () => {
    expect(validateRuleBundle(validBundle)).not.toBeNull()
  })

  it('returns correct fields', () => {
    const result = validateRuleBundle(validBundle)!
    expect(result.version).toBe('1.0.0')
    expect(result.updatedAt).toBe('2026-03-28T12:00:00Z')
    expect(result.sha256).toBe('abc123')
    expect(result.rules).toHaveLength(1)
    expect(result.rules[0].filename).toBe('miners.yar')
  })

  it('rejects null', () => {
    expect(validateRuleBundle(null)).toBeNull()
  })

  it('rejects arrays', () => {
    expect(validateRuleBundle([1, 2, 3])).toBeNull()
  })

  it('rejects non-objects', () => {
    expect(validateRuleBundle('string')).toBeNull()
    expect(validateRuleBundle(42)).toBeNull()
  })

  it('rejects missing version', () => {
    const { version, ...rest } = validBundle
    expect(validateRuleBundle(rest)).toBeNull()
  })

  it('rejects empty version', () => {
    expect(validateRuleBundle({ ...validBundle, version: '' })).toBeNull()
  })

  it('rejects missing updatedAt', () => {
    const { updatedAt, ...rest } = validBundle
    expect(validateRuleBundle(rest)).toBeNull()
  })

  it('rejects missing sha256', () => {
    const { sha256, ...rest } = validBundle
    expect(validateRuleBundle(rest)).toBeNull()
  })

  it('rejects empty rules array', () => {
    expect(validateRuleBundle({ ...validBundle, rules: [] })).toBeNull()
  })

  it('rejects non-array rules', () => {
    expect(validateRuleBundle({ ...validBundle, rules: 'not an array' })).toBeNull()
  })

  it('rejects rules without .yar extension', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'test.txt', content: 'rule Test { condition: true }' }]
      })
    ).toBeNull()
  })

  it('rejects rules with empty content', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'test.yar', content: '' }]
      })
    ).toBeNull()
  })

  it('rejects path traversal in filename', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: '../evil.yar', content: 'rule X { condition: true }' }]
      })
    ).toBeNull()
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'sub/test.yar', content: 'rule X { condition: true }' }]
      })
    ).toBeNull()
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'sub\\test.yar', content: 'rule X { condition: true }' }]
      })
    ).toBeNull()
  })

  it('rejects rules exceeding content size limit', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'big.yar', content: 'x'.repeat(MAX_RULE_CONTENT_BYTES + 1) }]
      })
    ).toBeNull()
  })

  it('accepts the 1.3 MB aggregated driver-signature file size from the cloud feed', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [
          {
            filename: 'sig_base_yara-rules_vuln_drivers_strict.yar',
            content: 'x'.repeat(1_305_834)
          }
        ]
      })
    ).not.toBeNull()
  })

  it('enforces the content limit in UTF-8 bytes', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'big.yar', content: '\u00e9'.repeat(MAX_RULE_CONTENT_BYTES / 2 + 1) }]
      })
    ).toBeNull()
  })

  it('accepts rules at the content size limit', () => {
    expect(
      validateRuleBundle({
        ...validBundle,
        rules: [{ filename: 'big.yar', content: 'x'.repeat(MAX_RULE_CONTENT_BYTES) }]
      })
    ).not.toBeNull()
  })
})

// ─── computeBundleHash ───────────────────────────────────────

describe('computeBundleHash', () => {
  it('produces consistent hashes for the same content', () => {
    const rules: YaraRuleFile[] = [
      { filename: 'a.yar', content: 'rule A { condition: true }' },
      { filename: 'b.yar', content: 'rule B { condition: true }' }
    ]
    expect(computeBundleHash(rules)).toBe(computeBundleHash(rules))
  })

  it('sorts by filename before hashing (order-independent)', () => {
    const rules1: YaraRuleFile[] = [
      { filename: 'b.yar', content: 'rule B { condition: true }' },
      { filename: 'a.yar', content: 'rule A { condition: true }' }
    ]
    const rules2: YaraRuleFile[] = [
      { filename: 'a.yar', content: 'rule A { condition: true }' },
      { filename: 'b.yar', content: 'rule B { condition: true }' }
    ]
    expect(computeBundleHash(rules1)).toBe(computeBundleHash(rules2))
  })

  it('produces different hashes for different content', () => {
    const rules1: YaraRuleFile[] = [{ filename: 'a.yar', content: 'rule A { condition: true }' }]
    const rules2: YaraRuleFile[] = [{ filename: 'a.yar', content: 'rule B { condition: false }' }]
    expect(computeBundleHash(rules1)).not.toBe(computeBundleHash(rules2))
  })

  it('returns a valid SHA-256 hex string', () => {
    const rules: YaraRuleFile[] = [
      { filename: 'test.yar', content: 'rule Test { condition: true }' }
    ]
    const hash = computeBundleHash(rules)
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
  })
})

// ─── Integrity verification ──────────────────────────────────

describe('bundle integrity verification', () => {
  it('validates correctly when sha256 matches computed hash', () => {
    const rules: YaraRuleFile[] = [
      { filename: 'test.yar', content: 'rule Test { condition: true }' }
    ]
    const sha256 = computeBundleHash(rules)
    const bundle = validateRuleBundle({
      version: '1.0.0',
      updatedAt: '2026-03-28T12:00:00Z',
      sha256,
      rules
    })
    expect(bundle).not.toBeNull()
    expect(computeBundleHash(bundle!.rules)).toBe(sha256)
  })

  it('detects tampered content via hash mismatch', () => {
    const rules: YaraRuleFile[] = [
      { filename: 'test.yar', content: 'rule Test { condition: true }' }
    ]
    const sha256 = computeBundleHash(rules)
    // Tamper with the content
    const tamperedRules: YaraRuleFile[] = [
      { filename: 'test.yar', content: 'rule Malicious { condition: true }' }
    ]
    expect(computeBundleHash(tamperedRules)).not.toBe(sha256)
  })
})

describe('caching large cloud rule files', () => {
  beforeAll(() => {
    paths.userData = mkdtempSync(join(tmpdir(), 'kudu-yara-642-'))
  })
  afterEach(() => vi.unstubAllGlobals())
  afterAll(() => rmSync(paths.userData, { recursive: true, force: true }))

  it('downloads, verifies, and caches a rule larger than the former 1 MB limit', async () => {
    const content = '// ' + 'x'.repeat(1_305_834) + '\nrule DriverSignature { condition: false }'
    const rules = [{ filename: 'drivers.yar', content }]
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            version: '1.2.34',
            updatedAt: '2026-12-08T00:00:00Z',
            sha256: computeBundleHash(rules),
            rules
          })
        )
      )
    )
    expect(await fetchAndCacheRules('https://cloud.example/api/yara-rules')).toEqual({
      success: true,
      stats: { rulesCount: 1, version: '1.2.34' }
    })
    expect(getRulesMetadata()?.rulesCount).toBe(1)
    expect(readFileSync(getCachedRulePaths()[0], 'utf8')).toBe(content)

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            version: '1.2.35',
            updatedAt: '2026-12-08T00:00:00Z',
            sha256: '0'.repeat(64),
            rules
          })
        )
      )
    )
    expect(await fetchAndCacheRules('https://cloud.example/api/yara-rules')).toEqual({
      success: false,
      error: 'Integrity check failed: SHA-256 mismatch'
    })
    expect(getRulesMetadata()?.version).toBe('1.2.34')
    expect(readFileSync(getCachedRulePaths()[0], 'utf8')).toBe(content)
  })
})

// ─── Metadata validation ─────────────────────────────────────

describe('metadata validation', () => {
  function validateMetadata(raw: unknown): boolean {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return false
    const obj = raw as Record<string, unknown>
    return (
      typeof obj.version === 'string' &&
      obj.version.length > 0 &&
      obj.version.length <= 100 &&
      typeof obj.updatedAt === 'string' &&
      obj.updatedAt.length > 0 &&
      obj.updatedAt.length <= 100 &&
      typeof obj.rulesCount === 'number' &&
      obj.rulesCount >= 0 &&
      typeof obj.sha256 === 'string' &&
      obj.sha256.length > 0 &&
      obj.sha256.length <= 128
    )
  }

  it('accepts valid metadata', () => {
    expect(
      validateMetadata({
        version: '1.0.0',
        updatedAt: '2026-03-28T12:00:00Z',
        rulesCount: 50,
        sha256: 'abc123'
      })
    ).toBe(true)
  })

  it('rejects null', () => {
    expect(validateMetadata(null)).toBe(false)
  })

  it('rejects missing version', () => {
    expect(
      validateMetadata({
        updatedAt: '2026-03-28T12:00:00Z',
        rulesCount: 50,
        sha256: 'abc123'
      })
    ).toBe(false)
  })

  it('rejects empty version', () => {
    expect(
      validateMetadata({
        version: '',
        updatedAt: '2026-03-28T12:00:00Z',
        rulesCount: 50,
        sha256: 'abc123'
      })
    ).toBe(false)
  })

  it('rejects negative rulesCount', () => {
    expect(
      validateMetadata({
        version: '1.0.0',
        updatedAt: '2026-03-28T12:00:00Z',
        rulesCount: -1,
        sha256: 'abc123'
      })
    ).toBe(false)
  })

  it('rejects non-number rulesCount', () => {
    expect(
      validateMetadata({
        version: '1.0.0',
        updatedAt: '2026-03-28T12:00:00Z',
        rulesCount: '50',
        sha256: 'abc123'
      })
    ).toBe(false)
  })
})
