import { access, open, readdir, realpath, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CODEX_INSTALL_HELP } from './cli';

const execute = promisify(execFile);

export interface CodexLocation { path: string; source: 'setting' | 'PATH' | 'npm' }
export interface DiscoveryOptions {
  path?: string; platform?: string; arch?: string; npmPrefix?: string; home?: string;
}

export async function codexVersion(executable: string): Promise<string> {
  const { stdout } = await execute(executable, ['--version'], { timeout: 10000, windowsHide: true });
  return /codex-cli\s+(\S+)/.exec(stdout)?.[1] ?? stdout.trim();
}

/** Never depends on npm or node being present in the VS Code server's PATH. */
export async function discoverCodex(configured = '', options: DiscoveryOptions = {}): Promise<string> {
  return (await resolveCodex(configured, options)).path;
}

export async function resolveCodex(configured = '', options: DiscoveryOptions = {}): Promise<CodexLocation> {
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const home = options.home ?? homedir();
  const executable = platform === 'win32' ? 'codex.exe' : 'codex';
  const pathDirectories = (options.path ?? process.env.PATH ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  async function usable(path: string): Promise<boolean> {
    try { await access(path, platform === 'win32' ? constants.F_OK : constants.X_OK); return (await stat(path)).isFile(); }
    catch { return false; }
  }
  async function nativePackage(packageRoot: string): Promise<string | undefined> {
    const packageName = `codex-${platform}-${arch}`;
    const roots = [join(packageRoot, 'node_modules/@openai', packageName), join(dirname(packageRoot), packageName), packageRoot];
    for (const root of roots) {
      const vendor = join(root, 'vendor');
      const triples: Record<string, RegExp> = { 'linux-x64': /^x86_64-unknown-linux-(?:musl|gnu)$/, 'linux-arm64': /^aarch64-unknown-linux-(?:musl|gnu)$/, 'darwin-x64': /^x86_64-apple-darwin$/, 'darwin-arm64': /^aarch64-apple-darwin$/, 'win32-x64': /^x86_64-pc-windows-msvc$/, 'win32-arm64': /^aarch64-pc-windows-msvc$/ };
      for (const target of await readdir(vendor).catch(() => [])) {
        if (!triples[`${platform}-${arch}`]?.test(target)) continue;
        for (const folder of ['bin', 'codex']) {
          const binary = join(vendor, target, folder, executable);
          if (await usable(binary)) return binary;
        }
      }
    }
    return undefined;
  }
  async function nativePrefix(prefix: string): Promise<string | undefined> {
    for (const modules of ['lib/node_modules', 'node_modules']) {
      const native = await nativePackage(join(prefix, modules, '@openai/codex'));
      if (native) return native;
    }
    return undefined;
  }
  async function nodeLauncher(path: string): Promise<boolean> {
    const resolved = await realpath(path).catch(() => path);
    if (/\.(?:cmd|bat|[cm]?js)$/i.test(resolved)) return true;
    let file;
    try {
      file = await open(resolved, 'r'); const header = Buffer.alloc(256); const result = await file.read(header, 0, 256, 0);
      return /^#![^\n]*\bnode\b/.test(header.subarray(0, result.bytesRead).toString('utf8'));
    } catch { return false; } finally { await file?.close(); }
  }
  async function nativeForLauncher(path: string): Promise<string | undefined> {
    if (!await nodeLauncher(path)) return undefined;
    const resolved = await realpath(path).catch(() => path);
    if (resolved.endsWith('/bin/codex.js') || resolved.endsWith('\\bin\\codex.js')) {
      const native = await nativePackage(dirname(dirname(resolved)));
      if (native) return native;
    }
    for (const prefix of [dirname(path), dirname(dirname(path))]) {
      const native = await nativePrefix(prefix); if (native) return native;
    }
    return undefined;
  }
  if (configured) {
    if (await stat(configured).then(value => value.isFile()).catch(() => false)) {
      const native = await nativeForLauncher(configured); if (native) return { path: native, source: 'setting' };
      if (await usable(configured)) return { path: configured, source: 'setting' };
    }
    throw new Error('Configured xedoc.codexPath was not found or cannot be executed. Choose Set Codex path… and select the native executable on this VS Code host.');
  }
  const launchers: string[] = [];
  for (const directory of pathDirectories) {
    for (const name of platform === 'win32' ? [executable, 'codex.cmd'] : [executable]) {
      const path = join(directory, name);
      if (!await usable(path)) continue;
      const native = await nativeForLauncher(path); if (native) return { path: native, source: 'npm' };
      if (!await nodeLauncher(path)) return { path, source: 'PATH' };
      if (!path.endsWith('.cmd')) launchers.push(path);
    }
  }
  const prefixes = new Set<string>([
    ...(options.npmPrefix ? [options.npmPrefix] : []),
    join(home, '.local/node'), join(home, '.local'), join(home, '.npm-global'),
    ...(platform === 'win32' ? [join(home, 'AppData/Roaming/npm')] : ['/usr/local', '/usr']),
  ]);
  // npm is only an optional final lookup. Known user prefixes work without it.
  if (options.npmPrefix === undefined) {
    const npmPrefix = await execute('npm', ['prefix', '-g'], { timeout: 5000, windowsHide: true }).then(result => result.stdout.trim()).catch(() => '');
    if (npmPrefix) prefixes.add(npmPrefix);
  }
  for (const prefix of prefixes) {
    const native = await nativePrefix(prefix); if (native) return { path: native, source: 'npm' };
  }
  if (launchers[0]) return { path: launchers[0], source: 'PATH' };
  for (const prefix of prefixes) {
    for (const candidate of [join(prefix, 'bin', executable), join(prefix, executable)]) if (await usable(candidate)) return { path: candidate, source: 'npm' };
  }
  throw new Error(`Codex CLI not found. ${CODEX_INSTALL_HELP}`);
}
