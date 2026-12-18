import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockLookup = vi.hoisted(() => vi.fn())
vi.mock('dns/promises', () => ({ lookup: mockLookup }))

import { isNonPublicAddress, assertPublicUrl } from './url-safety'

describe('isNonPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '127.0.0.2',
    '127.255.255.254',
    '0.0.0.0',
    '0.1.2.3',
    '10.1.2.3',
    '100.64.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '[::1]',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:a9fe:a9fe',
    '::ffff:c0a8:101',
    '0:0:0:0:0:ffff:7f00:2',
    '64:ff9b::7f00:1',
    'not-an-ip'
  ])('blocks %s', (ip) => {
    expect(isNonPublicAddress(ip)).toBe(true)
  })

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '100.128.0.1',
    '2606:4700:4700::1111',
    '::ffff:808:808',
    '::ffff:8.8.8.8'
  ])('allows %s', (ip) => {
    expect(isNonPublicAddress(ip)).toBe(false)
  })
})

describe('assertPublicUrl', () => {
  beforeEach(() => {
    mockLookup.mockReset()
    mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
  })

  it('accepts a public https URL', async () => {
    await expect(assertPublicUrl('https://cdn.example.com/x.json')).resolves.toBeUndefined()
    expect(mockLookup).toHaveBeenCalledWith('cdn.example.com', { all: true, verbatim: true })
  })

  it.each([
    'http://127.0.0.2/',
    'http://127.1/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::]/',
    'http://169.254.169.254/latest/meta-data/',
    'http://localhost/',
    'http://foo.localhost/'
  ])('rejects canonicalised loopback/private literal %s', async (url) => {
    await expect(assertPublicUrl(url)).rejects.toThrow(/not allowed/)
    expect(mockLookup).not.toHaveBeenCalled()
  })

  it('rejects when any resolved record is private', async () => {
    mockLookup.mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 }
    ])
    await expect(assertPublicUrl('https://rebind.example/')).rejects.toThrow(/DNS rebinding/)
  })

  it('enforces https when requested', async () => {
    await expect(
      assertPublicUrl('http://cdn.example.com/', { requireHttps: true })
    ).rejects.toThrow(/HTTPS/)
  })

  it('rejects non-http schemes', async () => {
    await expect(assertPublicUrl('file:///etc/passwd')).rejects.toThrow(/HTTP/)
  })

  it('rejects malformed URLs', async () => {
    await expect(assertPublicUrl('not a url')).rejects.toThrow(/Invalid URL/)
  })
})
