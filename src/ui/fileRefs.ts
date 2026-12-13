/** 0.7.4: a file named in inline code (`src/app.ts`, `README.md:12`, `jn-config.service`) can be clicked like a link. */
export interface FileLocation { line?: number; column?: number; endLine?: number }
export interface FileReference extends FileLocation { path: string }

// path:12, path:12:5 (column), path:60-80 (lines), path:L12 (0.8.0), path#L12, path#L12C5, path#L60-L80
const LOCATION = /(?::L?(\d+)(?:-L?(\d+)|:(\d+))?|#L(\d+)(?:C(\d+))?(?:-L(\d+))?)$/;
/** 0.7.5: splits the line part from a path; lines 60-80 become line 60 and endLine 80. */
export function splitLocation(value: string): FileReference {
  const match = LOCATION.exec(value); if (!match) return { path: value };
  const line = Number(match[1] ?? match[4]) || undefined, column = Number(match[3] ?? match[5]) || undefined, end = Number(match[2] ?? match[6]) || undefined;
  return { path: value.slice(0, match.index), ...(line ? { line } : {}), ...(column ? { column } : {}), ...(line && end && end > line ? { endLine: end } : {}) };
}
/** 0.7.5: the line part shown in a link's text: ":50" or ":60-80". */
export function locationLabel(location: FileLocation): string {
  return location.line ? `:${location.line}${location.endLine ? `-${location.endLine}` : ''}` : '';
}

// Only well-known file types count, so code such as `process.env` or `vscode.window` stays plain text.
const EXTENSIONS = new Set(`c h cc cpp cxx hpp hh hxx m mm s asm py pyi ipynb js mjs cjs jsx ts mts cts tsx vue svelte
json jsonc json5 yaml yml toml ini cfg conf config properties xml xsd html htm css scss sass less md markdown rst txt adoc
tex csv tsv log sh bash zsh fish ps1 psm1 bat cmd java kt kts scala groovy gradle go rs rb php cs fs vb swift dart lua pl pm
r sql proto mk cmake make ninja in am ac spec bb bbappend bbclass inc dts dtsi dtso its service target socket timer mount
slice network netdev rules desktop patch diff lock pdf png jpg jpeg gif svg ico webp zip tar gz tgz xz bz2 so a o ko bin img
hex elf ld lds j2 jinja jinja2 tmpl tpl scc wks dtb inl ipp tpp cu cuh pyx pxd qml pri qrc nix tf hcl gni bzl bazel zig
exs erl clj sv vhd vhdl graphql gql prisma jsonl ndjson orig rej`.split(/\s+/));
const NAMES = new Set(`makefile dockerfile containerfile jenkinsfile gemfile rakefile license readme changelog kconfig kbuild
.gitignore .gitattributes .gitmodules .env .editorconfig .npmrc .nvmrc .prettierrc .eslintrc .bashrc .profile .vscodeignore
.dockerignore vagrantfile procfile justfile podfile brewfile .config`.split(/\s+/));

export function fileReference(text: string): FileReference | undefined {
  // 0.8.0: a trailing colon or comma (`src/app.ts:42:`) is punctuation, not part of the path.
  const value = text.trim().replace(/[:,;]+$/, '');
  if (!value || value.length > 260 || /\s/.test(value) || /^[a-z][\w+.-]*:\/\//i.test(value)) return undefined;
  const { path, ...location } = splitLocation(value);
  // 0.8.0: % is allowed, for names such as recipe_%.bbappend.
  if (!/^(?:[A-Za-z]:)?[\w.~@+%\-\\/]+$/.test(path) || /^[.~\\/]+$/.test(path)) return undefined;
  const name = path.split(/[\\/]/).pop() ?? '';
  const explicit = /^(?:\/|~\/|\.\.?[\\/]|[A-Za-z]:[\\/])/.test(path);
  const extension = /.\.([A-Za-z][A-Za-z0-9_-]{0,11})$/.exec(name)?.[1]?.toLowerCase();
  if (!explicit && !(extension && EXTENSIONS.has(extension)) && !NAMES.has(name.toLowerCase()) && !/(?:^|_)defconfig$/i.test(name)) return undefined;
  return { path, ...location };
}

/** The glob that finds a file by its name (or by the end of its path) anywhere below a folder. */
export function fileSearchGlob(path: string): string {
  return '**/' + path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/[[\]{}*?!]/g, '?');
}

/** 0.8.0: other spellings of a path to try when it is not found as written: Codex's diff prefixes (a/src/app.ts,
 *  b/src/app.ts) and the same Windows drive seen from WSL (D:\\x <-> /mnt/d/x). */
export function pathAlternatives(path: string, platform: string = process.platform): string[] {
  const result: string[] = [];
  const diff = /^[ab][\\/](.+)$/.exec(path); if (diff) result.push(diff[1]!);
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(path);
  if (drive && platform !== 'win32') result.push(`/mnt/${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/')}`);
  const mount = /^\/mnt\/([a-z])\/(.*)$/.exec(path);
  if (mount && platform === 'win32') result.push(`${mount[1]!.toUpperCase()}:\\${mount[2]!.replace(/\//g, '\\')}`);
  return result;
}
