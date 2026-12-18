import { describe, it, expect, vi } from 'vitest'

vi.mock('./elevation', () => ({ isAdmin: () => false }))

import {
  cleanOutput,
  computeSeverity,
  stripTrailingVersion,
  parseWingetUpgradeOutput,
  parseWingetListOutput,
  parseBrewOutdatedJson,
  parseBrewInstalledJson,
  parseAptUpgradable,
  parseDpkgInstalled,
  parseDnfCheckUpdate,
  parsePacmanQu,
  parseChocoOutdatedOutput,
  parseChocoListOutput,
  parseScoopStatus,
  parseScoopExport,
  parseNpmOutdated,
  parseNpmListGlobal,
  isValidAppId,
  isValidAppIdForSource,
  classifyScoopUpdate,
  comparePackageVersions,
  reconcileWingetUpgrades,
  displayWidth,
  groupWindowsUpdateItems,
  wingetRemedies,
  manualRemedies,
  BREW_PATH_CANDIDATES
} from './software-updater'

// ─── cleanOutput ────────────────────────────────────────────

describe('cleanOutput', () => {
  it('strips ANSI escape sequences', () => {
    expect(cleanOutput('\x1B[32mhello\x1B[0m')).toBe('hello')
  })

  it('handles carriage return (spinner overwrite)', () => {
    expect(cleanOutput('loading...\rdone')).toBe('done')
  })

  it('handles \\r\\n line endings', () => {
    expect(cleanOutput('line1\r\nline2\r\n')).toBe('line1\nline2\n')
  })

  it('returns empty for empty input', () => {
    expect(cleanOutput('')).toBe('')
  })

  it('preserves normal text', () => {
    expect(cleanOutput('hello world')).toBe('hello world')
  })
})

// ─── computeSeverity ────────────────────────────────────────

describe('computeSeverity', () => {
  it('detects major version bump', () => {
    expect(computeSeverity('1.2.3', '2.0.0')).toBe('major')
  })

  it('detects minor version bump', () => {
    expect(computeSeverity('1.2.3', '1.3.0')).toBe('minor')
  })

  it('detects patch version bump', () => {
    expect(computeSeverity('1.2.3', '1.2.4')).toBe('patch')
  })

  it('returns unknown for unparseable versions', () => {
    expect(computeSeverity('latest', 'newest')).toBe('unknown')
  })

  it('returns unknown for equal versions', () => {
    expect(computeSeverity('1.2.3', '1.2.3')).toBe('unknown')
  })

  it('handles two-segment versions', () => {
    expect(computeSeverity('1.2', '1.3')).toBe('minor')
    expect(computeSeverity('1.2', '2.0')).toBe('major')
  })

  it('handles versions with extra suffixes', () => {
    // The regex stops at digits, so "1.2.3-beta" parses as 1.2.3
    expect(computeSeverity('1.2.3-beta', '2.0.0-rc1')).toBe('major')
  })
})

// ─── stripTrailingVersion ───────────────────────────────────

describe('stripTrailingVersion', () => {
  it('strips trailing version from name', () => {
    expect(stripTrailingVersion('HandBrake 1.11.0')).toBe('HandBrake')
  })

  it('strips trailing version with v prefix', () => {
    expect(stripTrailingVersion('SomeApp v2.3.1')).toBe('SomeApp')
  })

  it('leaves names without trailing version unchanged', () => {
    expect(stripTrailingVersion('Google Chrome')).toBe('Google Chrome')
  })

  it('does not strip version-like numbers in the middle', () => {
    expect(stripTrailingVersion('Driver Booster 13')).toBe('Driver Booster')
  })

  it('leaves version-only string unchanged (no name to preserve)', () => {
    expect(stripTrailingVersion('1.2.3')).toBe('1.2.3')
  })
})

// ─── parseWingetUpgradeOutput ───────────────────────────────

describe('parseWingetUpgradeOutput', () => {
  it('parses standard winget upgrade output', () => {
    const output = [
      'Name                     Id                              Version     Available   Source',
      '----------------------------------------------------------------------------------------',
      'Google Chrome            Google.Chrome                   120.0.1     121.0.0     winget',
      'Visual Studio Code       Microsoft.VisualStudioCode      1.85.0      1.86.0      winget',
      '2 upgrades available.'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('Google.Chrome')
    expect(apps[0].currentVersion).toBe('120.0.1')
    expect(apps[0].availableVersion).toBe('121.0.0')
    expect(apps[0].severity).toBe('major')
    expect(apps[1].id).toBe('Microsoft.VisualStudioCode')
  })

  it('returns empty for no header', () => {
    expect(parseWingetUpgradeOutput('no upgrades found')).toEqual([])
  })

  it('returns empty for empty input', () => {
    expect(parseWingetUpgradeOutput('')).toEqual([])
  })

  it('handles > prefix in versions', () => {
    const output = [
      'Name    Id           Version     Available   Source',
      '------------------------------------------------------',
      'App     Some.App     > 1.0.0     > 2.0.0     winget'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(1)
    expect(apps[0].currentVersion).toBe('1.0.0')
    expect(apps[0].availableVersion).toBe('2.0.0')
  })

  it('handles < prefix in versions', () => {
    const output = [
      'Name    Id           Version        Available      Source',
      '------------------------------------------------------------',
      'App     Some.App     < 2.0.0        3.0.0          winget'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(1)
    expect(apps[0].currentVersion).toBe('2.0.0')
    expect(apps[0].availableVersion).toBe('3.0.0')
  })

  it('skips entries where < version equals available (already up to date)', () => {
    const output = [
      'Name              Id                          Version          Available        Source',
      '-----------------------------------------------------------------------------------------',
      'Driver Booster 13 IObit.DriverBooster         < 13.2.0.184     13.2.0.184       winget'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(0)
  })

  it('strips trailing version from display names', () => {
    const output = [
      'Name                Id                     Version     Available   Source',
      '--------------------------------------------------------------------------',
      'HandBrake 1.11.0    fr.handbrake.ghb       1.11.0      1.11.1      winget'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(1)
    expect(apps[0].name).toBe('HandBrake')
    expect(apps[0].currentVersion).toBe('1.11.0')
    expect(apps[0].availableVersion).toBe('1.11.1')
  })

  // #462 — the full output from the report, including the msstore row, the
  // "< version" row, and the multi-line footers after the count line.
  it('parses the full output from issue #462 including footers', () => {
    const output = [
      'Name                Id                       Version        Available       Source',
      '------------------------------------------------------------------------------------',
      'Adobe Acrobat DC    XPDP273C0XHQH2           20.006.20042    26.001.21691    msstore',
      'Antigravity 2.13.0  Google.Antigravity       2.13.0          2.15.0          winget',
      'Core FTP Pro (x64)  CoreFTP.CoreFTP          < 2.2.1960      2.2.1960        winget',
      'DLSS Updater        Recol.DLSSUpdater        5.0.1           5.0.3           winget',
      'Docker Desktop      Docker.DockerDesktop     4.55.0          4.91.0          winget',
      'EA app              ElectronicArts.EADesktop 13.788.2.6298   13.791.0.6304    winget',
      'GitHub CLI          GitHub.cli               2.100.0         2.101.0          winget',
      'GitHub Desktop      GitHub.GitHubDesktop     3.6.5           3.6.6            winget',
      'OpenCode 1.18.30    SST.OpenCodeDesktop      1.18.30         1.18.31         winget',
      'Postman x64 12.28.0 Postman.Postman          12.28.0         12.28.6         winget',
      'Sunshine            LizardByte.Sunshine      2026.516.143833 2026.914.233613 winget',
      '',
      '11 updates available.',
      '',
      '7 packages have version numbers that cannot be determined.',
      'Use --include-unknown to show all results.',
      '',
      '2 packages have updates that are blocked because the newer versions',
      'use a different installer technology than the currently installed version.',
      'Uninstall each package, then install the latest version.'
    ].join('\r\n')

    const apps = parseWingetUpgradeOutput(output)
    // Core FTP is "< 2.2.1960 → 2.2.1960": winget can't tell, so it's skipped
    expect(apps.map((a) => a.id)).toEqual([
      'XPDP273C0XHQH2',
      'Google.Antigravity',
      'Recol.DLSSUpdater',
      'Docker.DockerDesktop',
      'ElectronicArts.EADesktop',
      'GitHub.cli',
      'GitHub.GitHubDesktop',
      'SST.OpenCodeDesktop',
      'Postman.Postman',
      'LizardByte.Sunshine'
    ])
    expect(apps[0].source).toBe('msstore')
    expect(apps[8].name).toBe('Postman x64')
  })

  it('parses localised (Italian) headers by column position', () => {
    const output = [
      'Nome                Id                       Versione       Disponibile     Origine',
      '------------------------------------------------------------------------------------',
      'GitHub CLI          GitHub.cli               2.100.0        2.101.0         winget',
      'Docker Desktop      Docker.DockerDesktop     4.55.0         4.91.0          winget',
      '2 aggiornamenti disponibili.'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toMatchObject({
      id: 'GitHub.cli',
      currentVersion: '2.100.0',
      availableVersion: '2.101.0',
      source: 'winget'
    })
  })

  it('parses localised (German) headers with footers', () => {
    const output = [
      'Name                ID                       Version        Verfügbar       Quelle',
      '------------------------------------------------------------------------------------',
      'GitHub CLI          GitHub.cli               2.100.0        2.101.0         winget',
      '1 Upgrades verfügbar.',
      '3 Pakete haben Versionsnummern, die nicht ermittelt werden können.',
      'Verwenden Sie --include-unknown, um alle Ergebnisse anzuzeigen.'
    ].join('\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps.map((a) => a.id)).toEqual(['GitHub.cli'])
  })

  // Winget pads its table to terminal columns, and CJK glyphs take two of
  // them. Laying the fixture out by display column is what the real console
  // does — a parser that counts string indexes shears every later column.
  it('parses a Japanese table where headers and names are double-width', () => {
    const COLUMN_STARTS = [0, 22, 44, 60, 78]
    const row = (cells: string[]): string =>
      cells
        .reduce(
          (line, text, i) =>
            line.padEnd(COLUMN_STARTS[i] - displayWidth(line) + line.length) + text,
          ''
        )
        .trimEnd()

    const output = [
      row(['名前', 'ID', 'バージョン', '利用可能', 'ソース']),
      '-'.repeat(96),
      row(['メモ帳', 'Notepad.Notepad', '11.2401.25.0', '11.2412.16.0', 'winget']),
      row(['GitHub CLI', 'GitHub.cli', '2.100.0', '2.101.0', 'winget']),
      '2 個のアップグレードが利用可能です。'
    ].join('\r\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toMatchObject({
      id: 'Notepad.Notepad',
      name: 'メモ帳',
      currentVersion: '11.2401.25.0',
      availableVersion: '11.2412.16.0',
      source: 'winget'
    })
    expect(apps[1]).toMatchObject({ id: 'GitHub.cli', currentVersion: '2.100.0' })
  })

  it('ignores spinner noise and blank lines before the table', () => {
    const output = [
      '   \\',
      '   -\r   |\r',
      '',
      'Name    Id           Version     Available   Source',
      '------------------------------------------------------',
      'App     Some.App     1.0.0       2.0.0       winget'
    ].join('\n')

    expect(parseWingetUpgradeOutput(output).map((a) => a.id)).toEqual(['Some.App'])
  })

  it('preserves tight English columns with blank source cells', () => {
    const output = [
      'Name  Id        Version  Available Source',
      '----------------------------------------',
      'App   Some.App  1.0      2.0',
      '1 upgrades available.'
    ].join('\n')

    expect(parseWingetUpgradeOutput(output)).toMatchObject([
      { id: 'Some.App', currentVersion: '1.0', availableVersion: '2.0', source: 'winget' }
    ])
  })

  it('keeps full ids when a localised header contains spaces (Korean)', () => {
    // Korean winget (1.29) labels the Id column "장치 ID" and the Available
    // column "사용 가능" — two header tokens for one column each.
    const COLUMN_STARTS = [0, 34, 60, 73, 86]
    const row = (cells: string[]): string =>
      cells
        .reduce(
          (line, text, i) =>
            line.padEnd(COLUMN_STARTS[i] - displayWidth(line) + line.length) + text,
          ''
        )
        .trimEnd()

    const output = [
      row(['이름', '장치 ID', '버전', '사용 가능', '원본']),
      '-'.repeat(92),
      row(['Example App', 'Contoso.ExampleApp', '0.6.3.14', '0.6.3.17', 'winget']),
      row(['Sample CLI', 'Fabrikam.cli', '2.104.0', '2.105.0', 'winget']),
      row([
        'Sample Tool Suite 2.0 (64-bit)',
        'Contoso.SampleToolSuite',
        '7.1.2.34',
        '7.1.2.35',
        'winget'
      ]),
      row(['Tool', 'Tool.Tool', '23.1.5', '23.1.6', 'winget']),
      row(['샘플 메신저', 'Fabrikam.Messenger', '26.9.2.5342', '26.10.0.5364', 'winget']),
      '5 업그레이드를 사용할 수 있습니다.'
    ].join('\r\n')

    const apps = parseWingetUpgradeOutput(output)
    expect(apps.map((a) => a.id)).toEqual([
      'Contoso.ExampleApp',
      'Fabrikam.cli',
      'Contoso.SampleToolSuite',
      'Tool.Tool',
      'Fabrikam.Messenger'
    ])
    expect(apps[4]).toMatchObject({
      name: '샘플 메신저',
      currentVersion: '26.9.2.5342',
      availableVersion: '26.10.0.5364',
      source: 'winget'
    })
  })

  it('handles a spaced header when every value is shorter than the header', () => {
    const output = [
      '이름 장치 ID 버전 사용 가능 원본',
      '--------------------------------',
      'App  A.B     1.0  2.0       winget',
      '1 업그레이드를 사용할 수 있습니다.'
    ].join('\r\n')

    expect(parseWingetUpgradeOutput(output)).toMatchObject([
      { id: 'A.B', currentVersion: '1.0', availableVersion: '2.0', source: 'winget' }
    ])
  })
})

// ─── parseWingetListOutput ──────────────────────────────────

describe('parseWingetListOutput', () => {
  it('parses standard winget list output', () => {
    const output = [
      'Name              Id                    Version    Available  Source',
      '---------------------------------------------------------------------',
      'Google Chrome     Google.Chrome         121.0.0               winget',
      'Node.js           OpenJS.NodeJS         20.10.0               winget'
    ].join('\n')

    const apps = parseWingetListOutput(output)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('Google.Chrome')
    expect(apps[0].version).toBe('121.0.0')
  })

  it('skips ARP entries', () => {
    const output = [
      'Name     Id              Version  Source',
      '------------------------------------------',
      'Legacy   ARP\\LegacyApp   1.0.0    '
    ].join('\n')

    expect(parseWingetListOutput(output)).toEqual([])
  })

  it('skips Unknown versions', () => {
    const output = [
      'Name     Id          Version  Source',
      '--------------------------------------',
      'App      Some.App    Unknown  winget'
    ].join('\n')

    expect(parseWingetListOutput(output)).toEqual([])
  })

  it('parses localised headers by column position', () => {
    const output = [
      'Nome              ID                    Versione   Disponibile  Origine',
      '---------------------------------------------------------------------',
      'Google Chrome     Google.Chrome         121.0.0                 winget',
      'Node.js           OpenJS.NodeJS         20.10.0                 winget'
    ].join('\n')

    const apps = parseWingetListOutput(output)
    expect(apps.map((a) => a.id)).toEqual(['Google.Chrome', 'OpenJS.NodeJS'])
    expect(apps[1]).toMatchObject({ version: '20.10.0', source: 'winget' })
  })
})

// ─── reconcileWingetUpgrades ────────────────────────────────

describe('reconcileWingetUpgrades', () => {
  // #617: GIGABYTE Control Center's "Sidekick 26.10.21.01" and Sidekick for
  // Path of Exile 2026.10.1 both correlate to Sidekick-Poe.Sidekick. Output as
  // the reporter's French winget printed it.
  const SIDEKICK_UPGRADE = [
    'Nom                  ID                    Version     Disponible Source',
    '------------------------------------------------------------------------',
    'Sidekick 26.10.21.01 Sidekick-Poe.Sidekick 26.10.21.01 2026.10.1  winget',
    'GitHub CLI           GitHub.cli            2.100.0     2.101.0    winget',
    '2 mises à niveau disponibles.'
  ].join('\r\n')
  const SIDEKICK_LIST = [
    'Nom                  ID                    Version',
    '------------------------------------------------------',
    'Sidekick             Sidekick-Poe.Sidekick 2026.10.1',
    'Sidekick 26.10.21.01 Sidekick-Poe.Sidekick 26.10.21.01',
    'GitHub CLI           GitHub.cli            2.100.0'
  ].join('\r\n')

  it('drops an upgrade another installed entry with the same id already satisfies', () => {
    const { apps, upToDate } = reconcileWingetUpgrades(
      parseWingetUpgradeOutput(SIDEKICK_UPGRADE),
      parseWingetListOutput(SIDEKICK_LIST)
    )
    expect(apps.map((a) => a.id)).toEqual(['GitHub.cli'])
    // One up-to-date row per id: the installed package, not the stray entry.
    expect(upToDate).toEqual([
      { id: 'Sidekick-Poe.Sidekick', name: 'Sidekick', version: '2026.10.1', source: 'winget' }
    ])
  })

  it('keeps an upgrade when every installed entry is older than the available version', () => {
    const list = [
      'Name    Id        Version',
      '--------------------------',
      'App 1.0 Some.App  1.0',
      'App 1.5 Some.App  1.5'
    ].join('\n')
    const upgrade = [
      'Name    Id        Version  Available  Source',
      '---------------------------------------------',
      'App 1.0 Some.App  1.0      2.0        winget'
    ].join('\n')
    const { apps, upToDate } = reconcileWingetUpgrades(
      parseWingetUpgradeOutput(upgrade),
      parseWingetListOutput(list)
    )
    expect(apps.map((a) => a.id)).toEqual(['Some.App'])
    expect(upToDate).toEqual([])
  })

  it('keeps an upgrade when the list only has the row being upgraded', () => {
    const upgrade = parseWingetUpgradeOutput(SIDEKICK_UPGRADE)
    const { apps } = reconcileWingetUpgrades(upgrade, [
      { id: 'Sidekick-Poe.Sidekick', name: 'Sidekick', version: '26.10.21.01', source: 'winget' }
    ])
    expect(apps.map((a) => a.id)).toEqual(['Sidekick-Poe.Sidekick', 'GitHub.cli'])
  })

  it('does not guess at versions it cannot compare', () => {
    const upgrade = parseWingetUpgradeOutput(SIDEKICK_UPGRADE)
    const { apps } = reconcileWingetUpgrades(upgrade, [
      { id: 'Sidekick-Poe.Sidekick', name: 'Sidekick', version: '2026.10.1-beta', source: 'winget' }
    ])
    expect(apps.map((a) => a.id)).toContain('Sidekick-Poe.Sidekick')
  })

  it('keeps every upgrade when the list is empty (#462)', () => {
    const upgrade = parseWingetUpgradeOutput(SIDEKICK_UPGRADE)
    expect(reconcileWingetUpgrades(upgrade, []).apps).toEqual(upgrade)
  })
})

// ─── comparePackageVersions ─────────────────────────────────

describe('comparePackageVersions', () => {
  it('orders version components numerically, not lexicographically', () => {
    expect(comparePackageVersions('1.10.0.0', '1.9.0.0')).toBeGreaterThan(0)
    expect(comparePackageVersions('1.9.0.0', '1.10.0.0')).toBeLessThan(0)
    expect(comparePackageVersions('1.22.10820.0', '1.22.10820.0')).toBe(0)
  })

  it('treats missing trailing components as zero', () => {
    expect(comparePackageVersions('1.22', '1.22.0.0')).toBe(0)
    expect(comparePackageVersions('1.22.1', '1.22')).toBeGreaterThan(0)
  })

  it('sorts DesktopAppInstaller package folders newest first', () => {
    const folders = [
      'Microsoft.DesktopAppInstaller_1.9.25180.0_x64__8wekyb3d8bbwe',
      'Microsoft.DesktopAppInstaller_1.10.40010.0_x64__8wekyb3d8bbwe',
      'Microsoft.DesktopAppInstaller_1.22.10820.0_x64__8wekyb3d8bbwe'
    ]
    const version = (f: string): string => f.split('_')[1]
    const sorted = [...folders].sort((a, b) => comparePackageVersions(version(b), version(a)))
    expect(sorted.map(version)).toEqual(['1.22.10820.0', '1.10.40010.0', '1.9.25180.0'])
  })
})

// ─── displayWidth ───────────────────────────────────────────

describe('displayWidth', () => {
  it('counts CJK and fullwidth glyphs as two columns', () => {
    expect(displayWidth('Name')).toBe(4)
    expect(displayWidth('名前')).toBe(4)
    expect(displayWidth('バージョン')).toBe(10)
    expect(displayWidth('メモ帳 x')).toBe(8)
  })
})

// ─── parseBrewOutdatedJson ──────────────────────────────────

describe('parseBrewOutdatedJson', () => {
  it('parses formulae and casks', () => {
    const json = JSON.stringify({
      formulae: [{ name: 'curl', installed_versions: ['7.87.0'], current_version: '7.88.0' }],
      casks: [
        { name: 'firefox', token: 'firefox', installed_versions: '120.0', current_version: '121.0' }
      ]
    })

    const apps = parseBrewOutdatedJson(json)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('curl')
    expect(apps[0].source).toBe('brew')
    expect(apps[1].id).toBe('firefox')
  })

  it('returns empty for invalid JSON', () => {
    expect(parseBrewOutdatedJson('not json')).toEqual([])
  })

  it('handles empty formulae/casks arrays', () => {
    const json = JSON.stringify({ formulae: [], casks: [] })
    expect(parseBrewOutdatedJson(json)).toEqual([])
  })

  it('handles missing formulae/casks', () => {
    expect(parseBrewOutdatedJson('{}')).toEqual([])
  })
})

// ─── parseBrewInstalledJson ─────────────────────────────────

describe('parseBrewInstalledJson', () => {
  it('parses formulae and casks', () => {
    const json = JSON.stringify({
      formulae: [
        { name: 'curl', installed: [{ version: '7.88.0' }], versions: { stable: '7.88.0' } }
      ],
      casks: [{ token: 'firefox', installed: '121.0', version: '121.0' }]
    })

    const apps = parseBrewInstalledJson(json)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('curl')
    expect(apps[0].version).toBe('7.88.0')
    expect(apps[1].id).toBe('firefox')
  })

  it('skips entries with empty version', () => {
    const json = JSON.stringify({
      formulae: [{ name: 'empty', installed: [], versions: {} }],
      casks: []
    })
    expect(parseBrewInstalledJson(json)).toEqual([])
  })
})

// ─── BREW_PATH_CANDIDATES ───────────────────────────────────

describe('BREW_PATH_CANDIDATES', () => {
  // Regression guard for macOS GUI launches: launchd-inherited PATH does not
  // include either Homebrew install location, so both absolute paths must be
  // probed before falling back to a PATH lookup.
  it('probes both Apple Silicon and Intel brew locations', () => {
    expect(BREW_PATH_CANDIDATES).toContain('/opt/homebrew/bin/brew')
    expect(BREW_PATH_CANDIDATES).toContain('/usr/local/bin/brew')
  })

  it('prefers Apple Silicon over Intel', () => {
    const arm = BREW_PATH_CANDIDATES.indexOf('/opt/homebrew/bin/brew')
    const intel = BREW_PATH_CANDIDATES.indexOf('/usr/local/bin/brew')
    expect(arm).toBeLessThan(intel)
  })

  it('falls back to PATH lookup last', () => {
    expect(BREW_PATH_CANDIDATES[BREW_PATH_CANDIDATES.length - 1]).toBe('brew')
  })
})

// ─── parseAptUpgradable ─────────────────────────────────────

describe('parseAptUpgradable', () => {
  it('parses apt list --upgradable output', () => {
    const output = [
      'Listing... Done',
      'curl/jammy-updates 7.81.0-1ubuntu1.16 amd64 [upgradable from: 7.81.0-1ubuntu1.15]',
      'git/jammy-updates 1:2.34.1-1ubuntu1.11 amd64 [upgradable from: 1:2.34.1-1ubuntu1.10]'
    ].join('\n')

    const apps = parseAptUpgradable(output)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('curl')
    expect(apps[0].availableVersion).toBe('7.81.0-1ubuntu1.16')
    expect(apps[0].currentVersion).toBe('7.81.0-1ubuntu1.15')
    expect(apps[0].source).toBe('apt')
  })

  it('skips Listing header', () => {
    expect(parseAptUpgradable('Listing... Done\n')).toEqual([])
  })

  it('returns empty for empty input', () => {
    expect(parseAptUpgradable('')).toEqual([])
  })
})

// ─── parseDpkgInstalled ─────────────────────────────────────

describe('parseDpkgInstalled', () => {
  it('parses tab-separated dpkg output', () => {
    const output = 'curl\t7.81.0-1ubuntu1.15\ngit\t1:2.34.1-1ubuntu1.10\n'
    const apps = parseDpkgInstalled(output)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toEqual({
      id: 'curl',
      name: 'curl',
      version: '7.81.0-1ubuntu1.15',
      source: 'apt'
    })
  })

  it('returns empty for empty input', () => {
    expect(parseDpkgInstalled('')).toEqual([])
  })
})

// ─── parseDnfCheckUpdate ────────────────────────────────────

describe('parseDnfCheckUpdate', () => {
  it('parses dnf check-update output', () => {
    const output = [
      'Last metadata expiration check: 0:30:00 ago.',
      'curl.x86_64                    7.76.1-23.el9           baseos',
      'git.x86_64                     2.43.0-1.el9            appstream'
    ].join('\n')

    const apps = parseDnfCheckUpdate(output)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('curl')
    expect(apps[0].availableVersion).toBe('7.76.1-23.el9')
    expect(apps[0].source).toBe('baseos')
  })

  it('skips metadata and obsoleting lines', () => {
    const output = 'Last metadata expiration check: 0:01:00 ago.\nObsoleting Packages\n'
    expect(parseDnfCheckUpdate(output)).toEqual([])
  })

  it('returns empty for empty input', () => {
    expect(parseDnfCheckUpdate('')).toEqual([])
  })
})

// ─── parsePacmanQu ──────────────────────────────────────────

describe('parsePacmanQu', () => {
  it('parses pacman -Qu output', () => {
    const output = 'curl 7.87.0-1 -> 7.88.0-1\ngit 2.43.0-1 -> 2.44.0-1\n'
    const apps = parsePacmanQu(output)
    expect(apps).toHaveLength(2)
    expect(apps[0].id).toBe('curl')
    expect(apps[0].currentVersion).toBe('7.87.0-1')
    expect(apps[0].availableVersion).toBe('7.88.0-1')
    expect(apps[0].source).toBe('pacman')
  })

  it('returns empty for empty input', () => {
    expect(parsePacmanQu('')).toEqual([])
  })

  it('skips malformed lines', () => {
    expect(parsePacmanQu('not a valid line\n')).toEqual([])
  })
})

// ─── parseScoopStatus ──────────────────────────────────────

describe('parseScoopStatus', () => {
  it('parses scoop status table output', () => {
    const output = [
      'Name  Installed Version Latest Version Missing Dependencies Info',
      '----  ----------------- -------------- -------------------- ----',
      '7zip  23.01             24.07',
      'git   2.44.0            2.45.0'
    ].join('\n')

    const apps = parseScoopStatus(output)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toMatchObject({
      id: '7zip',
      name: '7zip',
      currentVersion: '23.01',
      availableVersion: '24.07',
      source: 'scoop',
      selected: true
    })
    expect(apps[1].id).toBe('git')
    expect(apps[1].availableVersion).toBe('2.45.0')
  })

  it('ignores trailing Missing Dependencies / Info columns', () => {
    const output = [
      'Name  Installed Version Latest Version Missing Dependencies Info',
      '----  ----------------- -------------- -------------------- ----',
      'nodejs 18.0.0           20.0.0         python               Held'
    ].join('\n')

    const apps = parseScoopStatus(output)
    expect(apps).toHaveLength(1)
    expect(apps[0].availableVersion).toBe('20.0.0')
  })

  it('returns empty when nothing is outdated (no table)', () => {
    expect(parseScoopStatus('Scoop is up to date.\n')).toEqual([])
  })

  it('returns empty for empty input', () => {
    expect(parseScoopStatus('')).toEqual([])
  })

  it('skips rows where installed equals latest', () => {
    const output = [
      'Name  Installed Version Latest Version',
      '----  ----------------- --------------',
      '7zip  24.07             24.07'
    ].join('\n')
    expect(parseScoopStatus(output)).toEqual([])
  })
})

// ─── parseScoopExport ──────────────────────────────────────

describe('parseScoopExport', () => {
  it('parses the modern { apps: [...] } JSON shape', () => {
    const json = JSON.stringify({
      apps: [
        { Source: 'main', Name: '7zip', Version: '24.07' },
        { Source: 'main', Name: 'git', Version: '2.45.0' }
      ]
    })
    const apps = parseScoopExport(json)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toEqual({ id: '7zip', name: '7zip', version: '24.07', source: 'scoop' })
  })

  it('parses a bare array shape', () => {
    const json = JSON.stringify([{ Name: 'git', Version: '2.45.0' }])
    const apps = parseScoopExport(json)
    expect(apps).toHaveLength(1)
    expect(apps[0].id).toBe('git')
  })

  it('returns empty for invalid JSON', () => {
    expect(parseScoopExport('not json')).toEqual([])
  })
})

// ─── classifyScoopUpdate ───────────────────────────────────

describe('classifyScoopUpdate', () => {
  it('treats an explicit success marker as success on clean exit', () => {
    expect(classifyScoopUpdate("'git' (2.45.0) was updated.", false)).toEqual({ success: true })
  })

  it('treats "is already installed" as success', () => {
    expect(classifyScoopUpdate("'7zip' (24.07) is already installed.", false)).toEqual({
      success: true
    })
  })

  it('assumes success only when the exit is clean and output is ambiguous', () => {
    expect(classifyScoopUpdate('Updating scoop...\nChecking repo...', false)).toEqual({
      success: true
    })
  })

  it('treats a nonzero exit with ambiguous output as failure (does not mask it)', () => {
    const res = classifyScoopUpdate(
      'Updating scoop...\nChecking repo...',
      true,
      'network unreachable'
    )
    expect(res.success).toBe(false)
    expect(res.error).toBe('network unreachable')
  })

  it('falls back to the last stdout line when a nonzero exit has no stderr', () => {
    const res = classifyScoopUpdate('Updating scoop...\naborted', true)
    expect(res).toEqual({ success: false, error: 'aborted' })
  })

  it('detects an error marker even when the exit code was zero', () => {
    const res = classifyScoopUpdate("Couldn't find manifest for 'ghost'.", false)
    expect(res.success).toBe(false)
  })

  it('truncates very long error messages', () => {
    const long = 'x'.repeat(300)
    const res = classifyScoopUpdate('progress', true, long)
    expect(res.success).toBe(false)
    expect(res.error!.length).toBe(203) // 200 + '...'
    expect(res.error!.endsWith('...')).toBe(true)
  })
})

// ─── groupWindowsUpdateItems ───────────────────────────────

describe('groupWindowsUpdateItems', () => {
  it('groups items by their manager source', () => {
    const groups = groupWindowsUpdateItems([
      { id: 'git', source: 'choco' },
      { id: 'git', source: 'scoop' },
      { id: 'vscode', source: 'winget' }
    ])
    expect(groups.get('choco')).toEqual([{ id: 'git', source: 'choco' }])
    expect(groups.get('scoop')).toEqual([{ id: 'git', source: 'scoop' }])
    expect(groups.get('winget')).toEqual([{ id: 'vscode', source: 'winget' }])
  })

  it('routes a winget-owned non-manager source (msstore) through winget but preserves the original source', () => {
    const groups = groupWindowsUpdateItems([{ id: 'SomeStoreApp', source: 'msstore' }])
    // routed under winget for the actual upgrade pipeline...
    expect(groups.has('winget')).toBe(true)
    // ...but the original source is kept so failures match the renderer's key
    expect(groups.get('winget')).toEqual([{ id: 'SomeStoreApp', source: 'msstore' }])
  })

  it('defaults an untagged/empty source to winget for both routing and reporting', () => {
    const groups = groupWindowsUpdateItems([{ id: 'legacy', source: '' }])
    expect(groups.get('winget')).toEqual([{ id: 'legacy', source: 'winget' }])
  })
})

// ─── parseNpmOutdated ──────────────────────────────────────

describe('parseNpmOutdated', () => {
  it('parses npm outdated -g --json output', () => {
    const json = JSON.stringify({
      typescript: { current: '5.3.0', wanted: '5.4.0', latest: '5.5.0' },
      eslint: { current: '8.0.0', wanted: '8.0.0', latest: '9.0.0' }
    })
    const apps = parseNpmOutdated(json)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toMatchObject({
      id: 'typescript',
      currentVersion: '5.3.0',
      availableVersion: '5.5.0',
      source: 'npm',
      severity: 'minor'
    })
    expect(apps[1].severity).toBe('major')
  })

  it('skips packages already at latest', () => {
    const json = JSON.stringify({ pkg: { current: '1.0.0', latest: '1.0.0' } })
    expect(parseNpmOutdated(json)).toEqual([])
  })

  it('returns empty for invalid or empty JSON', () => {
    expect(parseNpmOutdated('not json')).toEqual([])
    expect(parseNpmOutdated('{}')).toEqual([])
  })
})

// ─── parseNpmListGlobal ────────────────────────────────────

describe('parseNpmListGlobal', () => {
  it('parses npm ls -g --json dependencies', () => {
    const json = JSON.stringify({
      dependencies: {
        npm: { version: '10.5.0' },
        typescript: { version: '5.5.0' }
      }
    })
    const apps = parseNpmListGlobal(json)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toEqual({ id: 'npm', name: 'npm', version: '10.5.0', source: 'npm' })
  })

  it('returns empty when there are no dependencies', () => {
    expect(parseNpmListGlobal('{}')).toEqual([])
  })

  it('returns empty for invalid JSON', () => {
    expect(parseNpmListGlobal('nope')).toEqual([])
  })
})

// ─── isValidAppId ───────────────────────────────────────────

describe('isValidAppId', () => {
  const platformId =
    process.platform === 'darwin'
      ? 'google-chrome'
      : process.platform === 'linux'
        ? 'google-chrome-stable'
        : 'Google.Chrome'

  const platformIdAlt =
    process.platform === 'darwin'
      ? 'visual-studio-code'
      : process.platform === 'linux'
        ? 'code'
        : 'Microsoft.VisualStudioCode'

  it('accepts a typical package ID', () => {
    expect(isValidAppId(platformId)).toBe(true)
  })

  it('accepts another typical package ID', () => {
    expect(isValidAppId(platformIdAlt)).toBe(true)
  })

  it('rejects empty string', () => {
    expect(isValidAppId('')).toBe(false)
  })

  it('rejects strings starting with a dot', () => {
    expect(isValidAppId('.hidden')).toBe(false)
  })

  it('rejects very long IDs', () => {
    expect(isValidAppId('a'.repeat(300))).toBe(false)
  })
})

// ─── isValidAppIdForSource ─────────────────────────────────

describe('isValidAppIdForSource', () => {
  it('accepts npm scoped package names (rejected by the winget pattern)', () => {
    expect(isValidAppIdForSource('@angular/cli', 'npm')).toBe(true)
    expect(isValidAppIdForSource('typescript', 'npm')).toBe(true)
    // The winget validator would reject the scoped form (platform-independent —
    // isValidAppId delegates to the host platform's validator, which varies)
    expect(isValidAppIdForSource('@angular/cli', 'winget')).toBe(false)
  })

  it('accepts names containing + where the owning manager allows it', () => {
    expect(isValidAppIdForSource('notepad++', 'scoop')).toBe(true)
    // winget ids carry '+' too — Notepad++.Notepad++ is a real package
    expect(isValidAppIdForSource('Notepad++.Notepad++', 'winget')).toBe(true)
  })

  it('accepts typical ids for each Windows manager', () => {
    expect(isValidAppIdForSource('Google.Chrome', 'winget')).toBe(true)
    expect(isValidAppIdForSource('googlechrome', 'choco')).toBe(true)
    expect(isValidAppIdForSource('7zip', 'scoop')).toBe(true)
  })

  it('rejects injection-style ids regardless of manager', () => {
    expect(isValidAppIdForSource('--source evil', 'winget')).toBe(false)
    expect(isValidAppIdForSource('pkg; rm -rf /', 'npm')).toBe(false)
    expect(isValidAppIdForSource('a b', 'scoop')).toBe(false)
  })

  it('falls back to the platform validator for unknown sources', () => {
    expect(isValidAppIdForSource('', 'mystery')).toBe(false)
  })
})

// ─── wingetRemedies / manualRemedies ───────────────────────

describe('wingetRemedies', () => {
  it.each(['--all', 'App\"; echo injected; \"', 'App$(echo injected)', 'App\nwhoami'])(
    'omits commands for invalid IDs (%s)',
    (id) => {
      for (const code of [undefined, 0x8a150014, 0x8a15008e]) {
        expect(wingetRemedies(id, code)).toEqual([])
      }
    }
  )

  it('installs over the upgrade when winget has no applicable update', () => {
    // Both codes mean winget's *upgrade* correlation failed, not that the app
    // is current — installing pushes the newest manifest over the old copy.
    expect(wingetRemedies('Anki.Anki', 0x8a15002b)).toEqual([
      'winget install --id "Anki.Anki" --exact --force'
    ])
    expect(wingetRemedies('Gyan.FFmpeg', 0x8a150014)).toEqual([
      'winget install --id "Gyan.FFmpeg" --exact --force'
    ])
  })

  it('uninstalls then reinstalls when the install technology changed', () => {
    expect(wingetRemedies('LLVM.LLVM', 0x8a15008e)).toEqual([
      'winget uninstall --id "LLVM.LLVM" --exact',
      'winget install --id "LLVM.LLVM" --exact'
    ])
  })

  it('passes ALLUSERS=1 only for an MSI that hit the machine-scope conflict (#653)', () => {
    const machine = { kind: 'machine-scope' } as const
    expect(wingetRemedies('ArtCraft.PhotoCraft', 0x8a150049, machine)).toEqual([
      'winget upgrade --id "ArtCraft.PhotoCraft" --exact --scope machine --custom "ALLUSERS=1"'
    ])
    // Signed exit code as Node reports it
    expect(wingetRemedies('ArtCraft.PhotoCraft', 0x8a150049 | 0, machine)).toEqual([
      'winget upgrade --id "ArtCraft.PhotoCraft" --exact --scope machine --custom "ALLUSERS=1"'
    ])
    // Not an MSI: an MSI property means nothing to it
    expect(wingetRemedies('Some.App', 0x8a150006, machine)).toEqual([
      'winget upgrade --id "Some.App" --exact --interactive --scope machine'
    ])
    // MSI failures with another or no known cause keep the interactive diagnosis
    expect(wingetRemedies('Some.App', 0x8a150049)).toEqual([
      'winget upgrade --id "Some.App" --exact --interactive'
    ])
    expect(wingetRemedies('Some.App', 0x8a150049, { kind: 'busy', processes: [] })).toEqual([
      'winget upgrade --id "Some.App" --exact --interactive'
    ])
    // The cause never adds the property outside the installer-failure codes
    expect(wingetRemedies('Some.App', 1603, machine)).toEqual([
      'winget upgrade --id "Some.App" --exact'
    ])
  })

  it('runs the same upgrade by hand when there is no mapped remedy', () => {
    // Kudu runs winget silently, so the same command interactively is what
    // finally shows winget's output.
    expect(wingetRemedies('Some.App')).toEqual(['winget upgrade --id "Some.App" --exact'])
    expect(wingetRemedies('Some.App', 1603)).toEqual(['winget upgrade --id "Some.App" --exact'])
  })
})

describe('manualRemedies', () => {
  it.each(['choco', 'scoop', 'npm'] as const)('omits invalid %s IDs', (manager) => {
    for (const id of ['--all', 'app; echo injected', 'app$(echo injected)', 'app\nwhoami']) {
      expect(manualRemedies(manager, id)).toBeUndefined()
    }
  })

  it('names the manager command for the managers without exit codes', () => {
    expect(manualRemedies('choco', 'git')).toEqual(['choco upgrade git -y'])
    expect(manualRemedies('scoop', 'git')).toEqual(['scoop update git'])
    expect(manualRemedies('npm', '@angular/cli')).toEqual(['npm install -g @angular/cli@latest'])
    // winget failures always carry their own command
    expect(manualRemedies('winget', 'git')).toBeUndefined()
  })
})

// ─── parseChocoOutdatedOutput ──────────────────────────────

describe('parseChocoOutdatedOutput', () => {
  it('parses standard pipe-delimited output', () => {
    const stdout = [
      'googlechrome|125.0.6422.76|126.0.6478.57|false',
      '7zip|24.06|24.07|false'
    ].join('\n')
    const apps = parseChocoOutdatedOutput(stdout)
    expect(apps).toHaveLength(2)
    expect(apps[0]).toMatchObject({
      id: 'googlechrome',
      name: 'googlechrome',
      currentVersion: '125.0.6422.76',
      availableVersion: '126.0.6478.57',
      source: 'choco',
      selected: true
    })
    expect(apps[1]).toMatchObject({
      id: '7zip',
      currentVersion: '24.06',
      availableVersion: '24.07'
    })
  })

  it('returns empty for empty input', () => {
    expect(parseChocoOutdatedOutput('')).toEqual([])
  })

  it('skips pinned packages', () => {
    const stdout = 'firefox|130.0|131.0|true\ngooglechrome|125.0|126.0|false'
    const apps = parseChocoOutdatedOutput(stdout)
    expect(apps).toHaveLength(1)
    expect(apps[0].id).toBe('googlechrome')
  })

  it('skips lines where versions match', () => {
    const stdout = 'notepadplusplus|8.6.9|8.6.9|false'
    const apps = parseChocoOutdatedOutput(stdout)
    expect(apps).toHaveLength(0)
  })

  it('skips lines with fewer than 4 pipe-delimited fields', () => {
    const stdout = 'some random text\ngooglechrome|125.0|126.0|false'
    const apps = parseChocoOutdatedOutput(stdout)
    expect(apps).toHaveLength(1)
  })

  it('computes severity correctly', () => {
    const stdout = 'pkg|1.0.0|2.0.0|false'
    const apps = parseChocoOutdatedOutput(stdout)
    expect(apps[0].severity).toBe('major')
  })
})

// ─── parseChocoListOutput ──────────────────────────────────

describe('parseChocoListOutput', () => {
  it('parses standard pipe-delimited output', () => {
    const stdout = ['googlechrome|126.0.6478.57', '7zip|24.07', 'firefox|131.0'].join('\n')
    const apps = parseChocoListOutput(stdout)
    expect(apps).toHaveLength(3)
    expect(apps[0]).toMatchObject({
      id: 'googlechrome',
      name: 'googlechrome',
      version: '126.0.6478.57',
      source: 'choco'
    })
  })

  it('returns empty for empty input', () => {
    expect(parseChocoListOutput('')).toEqual([])
  })

  it('skips lines with fewer than 2 pipe-delimited fields', () => {
    const stdout = 'some random text\ngooglechrome|126.0'
    const apps = parseChocoListOutput(stdout)
    expect(apps).toHaveLength(1)
    expect(apps[0].id).toBe('googlechrome')
  })
})
