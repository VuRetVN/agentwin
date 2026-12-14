import type { CheckResult, SystemProbe } from '../types.js';

export async function runRuntimeAndWslChecks(probe: SystemProbe): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  const isWin = probe.platform === 'win32';

  // 14. runtime.toolchain
  const [nodeBins, pythonBins, uvBins, gitBins] = await Promise.all([
    probe.whereAll('node'),
    probe.whereAll('python'),
    probe.whereAll('uv'),
    probe.whereAll('git'),
  ]);

  const foundRuntimes: string[] = [];
  const missingCore: string[] = [];

  if (nodeBins.length > 0) {
    const nv = await probe.runExec(nodeBins[0], ['--version']);
    foundRuntimes.push(`node ${nv.code === 0 ? nv.stdout.trim() : 'present'}`);
  } else {
    missingCore.push('node');
  }

  if (gitBins.length > 0) {
    foundRuntimes.push('git');
  } else {
    missingCore.push('git');
  }

  if (pythonBins.length > 0) {
    const pv = await probe.runExec(pythonBins[0], ['--version']);
    foundRuntimes.push(pv.code === 0 && pv.stdout.trim() ? pv.stdout.trim().toLowerCase() : 'python');
  }

  if (uvBins.length > 0) {
    foundRuntimes.push('uv');
  }

  if (missingCore.length > 0) {
    results.push({
      id: 'runtime.toolchain',
      category: 'runtime',
      title: 'Core Agent Toolchain (Node / Git / Python / uv)',
      severity: 'fail',
      summary: `Missing required runtime(s) on PATH: ${missingCore.join(', ')}`,
      details: [`Detected: ${foundRuntimes.length > 0 ? foundRuntimes.join(', ') : 'none'}`],
      remediation: 'Install Node.js >=20 and Git for Windows and ensure both are on PATH.',
    });
  } else {
    const optionalMissing: string[] = [];
    if (pythonBins.length === 0) optionalMissing.push('python');
    if (uvBins.length === 0) optionalMissing.push('uv');

    results.push({
      id: 'runtime.toolchain',
      category: 'runtime',
      title: 'Core Agent Toolchain (Node / Git / Python / uv)',
      severity: 'pass',
      summary: `Detected: ${foundRuntimes.join(', ')}${
        optionalMissing.length > 0 ? ` (optional not on PATH: ${optionalMissing.join(', ')})` : ''
      }`,
    });
  }

  // 15. wsl.interop
  if (!isWin) {
    const isWsl = Boolean(probe.env.WSL_DISTRO_NAME || probe.env.WSL_INTEROP);
    results.push({
      id: 'wsl.interop',
      category: 'wsl',
      title: 'WSL2 / Windows Interop Bridge',
      severity: isWsl ? 'info' : 'pass',
      summary: isWsl
        ? `Running inside WSL distro "${probe.env.WSL_DISTRO_NAME ?? 'unknown'}"; ensure /mnt/c paths are translated for native Windows MCP servers`
        : 'Native POSIX environment (WSL interop not applicable)',
    });
  } else {
    const wslBins = await probe.whereAll('wsl');
    const cwdInWslMount = probe.cwd.startsWith('\\\\wsl$\\') || probe.cwd.startsWith('\\\\wsl.localhost\\');
    if (cwdInWslMount) {
      results.push({
        id: 'wsl.interop',
        category: 'wsl',
        title: 'WSL2 / Windows Interop Bridge',
        severity: 'warn',
        summary: `Current workspace is on a WSL network mount (${probe.cwd}) — file watching and native Windows tools degrade`,
        details: [
          'Running Windows agents against \\\\wsl.localhost paths suffers high I/O latency and broken filesystem watchers.',
        ],
        remediation: 'Clone repositories onto a native NTFS drive (e.g. C:\\dev\\...) or run the agent inside WSL2 directly.',
      });
    } else if (wslBins.length > 0) {
      results.push({
        id: 'wsl.interop',
        category: 'wsl',
        title: 'WSL2 / Windows Interop Bridge',
        severity: 'pass',
        summary: `WSL CLI available (${wslBins[0]}) and workspace is on native Windows filesystem`,
      });
    } else {
      results.push({
        id: 'wsl.interop',
        category: 'wsl',
        title: 'WSL2 / Windows Interop Bridge',
        severity: 'info',
        summary: 'WSL2 is not installed (optional; native Windows workspace detected)',
      });
    }
  }

  return results;
}
