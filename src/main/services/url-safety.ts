import { isIP } from 'net'
import { lookup } from 'dns/promises'

/**
 * SSRF guard for URLs that arrive from the cloud channel (blacklist / YARA
 * update commands) or that the agent talks to itself.
 *
 * Addresses are compared numerically against CIDR ranges rather than by
 * string prefix, because WHATWG URL parsing canonicalises hosts: `127.1`
 * becomes `127.0.0.1`, `[::ffff:127.0.0.1]` becomes `[::ffff:7f00:1]`, etc.
 */

type Range = { base: bigint; bits: number }

const V4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // RFC 1918
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata)
  ['172.16.0.0', 12], // RFC 1918
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.168.0.0', 16], // RFC 1918
  ['198.18.0.0', 15], // benchmarking
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4] // reserved + broadcast
]

const V6_BLOCKED: Array<[string, number]> = [
  ['::', 128], // unspecified
  ['::1', 128], // loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // deprecated site-local
  ['ff00::', 8] // multicast
]

function parseV4(ip: string): bigint {
  return ip.split('.').reduce((acc, part) => (acc << 8n) | BigInt(Number(part)), 0n)
}

function parseV6(ip: string): bigint {
  let addr = ip
  // Trailing dotted-quad (e.g. ::ffff:1.2.3.4) → two hex groups
  const dotted = addr.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (dotted) {
    const v4 = parseV4(dotted[2])
    addr = `${dotted[1]}${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`
  }
  const [head, tail] = addr.split('::')
  const headParts = head ? head.split(':') : []
  const tailParts = tail !== undefined && tail !== '' ? tail.split(':') : []
  const fill = addr.includes('::') ? 8 - headParts.length - tailParts.length : 0
  const groups = [...headParts, ...Array(fill).fill('0'), ...tailParts]
  return groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g || '0', 16)), 0n)
}

function toRanges(list: Array<[string, number]>, parse: (s: string) => bigint): Range[] {
  return list.map(([ip, bits]) => ({ base: parse(ip), bits }))
}

const V4_RANGES = toRanges(V4_BLOCKED, parseV4)
const V6_RANGES = toRanges(V6_BLOCKED, parseV6)

function inRanges(value: bigint, width: number, ranges: Range[]): boolean {
  return ranges.some(({ base, bits }) => {
    const shift = BigInt(width - bits)
    return value >> shift === base >> shift
  })
}

/** True for loopback, private, link-local, CGNAT, multicast, reserved and unspecified addresses. */
export function isNonPublicAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').replace(/%.*$/, '') // strip brackets + zone id
  const family = isIP(ip)
  if (family === 4) return inRanges(parseV4(ip), 32, V4_RANGES)
  if (family !== 6) return true // not an IP — fail closed

  const v6 = parseV6(ip)
  // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96) — judge the embedded IPv4
  const high = v6 >> 32n
  if (high === 0xffffn || high === 0n) {
    if (high === 0n && v6 <= 1n) return true // :: and ::1
    return inRanges(v6 & 0xffffffffn, 32, V4_RANGES)
  }
  // NAT64 well-known prefix (64:ff9b::/96) — judge the embedded IPv4
  if (v6 >> 32n === parseV6('64:ff9b::') >> 32n) {
    return inRanges(v6 & 0xffffffffn, 32, V4_RANGES)
  }
  return inRanges(v6, 128, V6_RANGES)
}

/**
 * Reject URLs whose host is (or currently resolves to) a non-public address.
 * Every resolved record is checked, not just the first. Throws on failure.
 */
export async function assertPublicUrl(
  urlStr: string,
  opts: { requireHttps?: boolean } = {}
): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(urlStr)
  } catch {
    throw new Error('Invalid URL format')
  }
  if (opts.requireHttps) {
    if (parsed.protocol !== 'https:') throw new Error('Only HTTPS URLs allowed')
  } else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP(S) URLs allowed')
  }
  if (parsed.username || parsed.password) throw new Error('Credentials in URL not allowed')

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Private/loopback URLs not allowed')
  }

  if (isIP(host)) {
    if (isNonPublicAddress(host)) throw new Error('Private/loopback URLs not allowed')
    return
  }

  let records: Array<{ address: string }>
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch {
    // Unresolvable — the fetch itself will fail; nothing to connect to.
    return
  }
  const bad = records.find((r) => isNonPublicAddress(r.address))
  if (bad) {
    throw new Error(`DNS rebinding blocked: ${host} resolved to private address ${bad.address}`)
  }
}
