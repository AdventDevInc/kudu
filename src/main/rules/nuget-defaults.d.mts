export function isNuGetDefaultCache(
  path: string,
  platform: 'win32' | 'linux' | 'darwin',
  home: string,
  env: NodeJS.ProcessEnv
): boolean
