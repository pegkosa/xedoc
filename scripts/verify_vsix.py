#!/usr/bin/env python3
"""Verify a small, universal Xedoc VSIX contains current assets and no native CLI."""
import hashlib
import json
import re
from pathlib import Path, PurePosixPath
import sys
import xml.etree.ElementTree as ET
import zipfile
import tomllib

ROOT = Path(__file__).resolve().parent.parent
MAX_BYTES = 5 * 1024 * 1024
NATIVE_MAGIC = (b'\x7fELF', b'MZ', b'\xfe\xed\xfa\xce', b'\xce\xfa\xed\xfe',
                b'\xfe\xed\xfa\xcf', b'\xcf\xfa\xed\xfe', b'\xca\xfe\xba\xbe', b'\xbe\xba\xfe\xca',
                b'\xca\xfe\xba\xbf', b'\xbf\xba\xfe\xca')


def local_mcp_names(config=None):
    """Read names only; never modify or copy the personal profile (Codex's and Xedoc's own)."""
    configs = [Path(config)] if config else [Path.home() / '.codex/config.toml', Path.home() / '.xedoc/config.toml']
    names = []
    for path in configs:
        if path.exists():
            with path.open('rb') as source:
                names += [name for name in tomllib.load(source).get('mcp_servers', {}) if name not in names]
    return names


def private_names(path=None):
    """Personal words that must never ship. They live outside the published sources: a local file that is not
    published (one word per line) or, on GitHub, the hidden secret XEDOC_PRIVATE_WORDS (one word per line), so the
    check itself reveals nothing."""
    import os
    words = [word.strip() for word in re.split(r'[\n,]', os.environ.get('XEDOC_PRIVATE_WORDS', '')) if word.strip() and not word.strip().startswith('#')]
    path = Path(path) if path else ROOT / '.dev' / 'private_words.txt'
    if path.exists():
        words += [line.strip() for line in path.read_text().splitlines() if line.strip() and not line.lstrip().startswith('#')]
    return list(dict.fromkeys(words))


# "Import from Claude" (MCP settings of Claude Code and Claude Desktop) may name those products; every other use of the
# private words stays blocked, and authorship lines are always blocked.
ALLOWED_PRODUCT_NAMES = re.compile(rb'Claude (?:Code|Desktop|MCP)\b|from Claude\b|\.claude\.json|["\']Claude["\']', re.I)
AUTHORSHIP = re.compile(rb'Generated with|Co-Authored-By', re.I)


def word_patterns(words):
    return [re.compile(rb'(?<![A-Za-z0-9_])' + re.escape(word.encode()) + rb'(?![A-Za-z0-9_])', re.I) for word in words]


def verify(filename, *, check_sources=True, forbidden_servers=None, forbidden_words=None):
    filename = Path(filename)
    servers = local_mcp_names() if forbidden_servers is None else forbidden_servers
    personal = private_names() if forbidden_words is None else forbidden_words
    private_words = word_patterns(servers)
    personal_words = word_patterns(personal)
    assert filename.stat().st_size < MAX_BYTES, 'Universal VSIX must stay below 5 MiB'
    with zipfile.ZipFile(filename) as archive:
        names = archive.namelist()
        assert len(names) == len(set(names)), 'Duplicate ZIP entries'
        identity = ET.fromstring(archive.read('extension.vsixmanifest')).find('.//{*}Identity')
        assert identity is not None and 'TargetPlatform' not in identity.attrib, 'VSIX must be universal'
        packaged = json.loads(archive.read('extension/package.json'))
        assert not packaged.get('os') and not packaged.get('cpu'), 'Platform restricted package'
        assert not packaged.get('extensionDependencies'), 'Another extension must not supply Codex'
        for name in names:
            parts = PurePosixPath(name).parts
            assert 'docs' not in parts, 'Internal docs must not ship: ' + name
            allowed = name in {'[Content_Types].xml', 'extension.vsixmanifest', 'extension/package.json',
                               'extension/readme.md', 'extension/changelog.md', 'extension/LICENSE.txt',
                               'extension/THIRD_PARTY_NOTICES.md'} or name.startswith(('extension/media/', 'extension/dist/'))
            assert allowed, 'Unexpected package file: ' + name
            assert not name.startswith('/') and '..' not in parts and '\\' not in name, 'Unsafe ZIP path: ' + name
            assert not set(parts) & {'bin', 'node_modules', '.dev', '.bundle-cache', 'tests'}, 'Forbidden payload: ' + name
            assert not name.startswith('extension/vendor/codex/'), 'Bundled CLI notices: ' + name
            assert not name.startswith('extension/scripts/'), 'Build/download scripts must not ship: ' + name
            assert PurePosixPath(name).name not in {'auth.json', 'codex-bundles.lock.json'}, 'Private/obsolete payload: ' + name
            assert not name.lower().endswith(('.exe', '.dll', '.so', '.dylib')), 'Native library/executable: ' + name
            data = archive.read(name)
            material = name.encode() + b'\n' + data
            words_material = ALLOWED_PRODUCT_NAMES.sub(b' ', material)
            assert not any(pattern.search(words_material) for pattern in personal_words), 'Private word in package: ' + name
            assert not AUTHORSHIP.search(material), 'Authorship line in package: ' + name
            assert b'/home/' not in material and b'/tmp/' not in material, 'Private absolute path in package: ' + name
            assert not any(pattern.search(material) for pattern in private_words), 'Local MCP server name in package: ' + name
            if name.endswith(('.js', '.cjs')):
                assert b'__xedocCoverage' not in data and b'__xedocInteraction' not in data, 'Test instrumentation: ' + name
            assert not any(data.startswith(magic) for magic in NATIVE_MAGIC), 'Native executable: ' + name
            assert not PurePosixPath(name).name.lower().startswith(('codex-', 'codex.')) and PurePosixPath(name).name != 'codex', 'Codex executable: ' + name
        if check_sources:
            current = json.loads((ROOT / 'package.json').read_text())
            for field in ['name', 'version', 'contributes', 'icon', 'extensionKind', 'activationEvents']:
                assert packaged[field] == current[field], 'Stale package manifest: ' + field
            assets = ['README.md', 'CHANGELOG.md', 'LICENSE', 'THIRD_PARTY_NOTICES.md',
                      'media/chat.css', 'media/sidebar.css', 'media/pages.css', 'media/controls.css', 'media/xedoc-icon.png', 'media/xedoc-icon-E.svg', 'media/xedoc-tab-light.svg', 'media/xedoc-tab-dark.svg',
                      'dist/extension.cjs', 'dist/webview.js', 'dist/account.js', 'dist/sidebar.js', 'dist/mcp.js',
                      'dist/codicons/codicon.css', 'dist/codicons/codicon.ttf']
            assets += [str(path.relative_to(ROOT)) for path in sorted((ROOT / 'media/sounds').glob('*.wav'))]
            for asset in assets:
                packed = 'extension/' + {'README.md': 'readme.md', 'CHANGELOG.md': 'changelog.md', 'LICENSE': 'LICENSE.txt'}.get(asset, asset)
                assert archive.read(packed) == (ROOT / asset).read_bytes(), 'Stale/missing asset: ' + asset
        return {'file': filename.name, 'version': packaged['version'], 'target': 'universal',
                'bytes': filename.stat().st_size, 'sha256': hashlib.sha256(filename.read_bytes()).hexdigest(),
                'entries': names, 'nativeFiles': 0, 'binEntries': 0, 'docsEntries': 0, 'privateMarkers': 0, 'localMcpNamesChecked': len(servers), 'privateWordsChecked': len(personal)}


def fixed_times(filename):
    """True when scripts/normalize_vsix.py gave every file the fixed time and mode (the build time stays private)."""
    with zipfile.ZipFile(filename) as archive:
        return all(info.date_time == (1980, 1, 1, 0, 0, 0) and info.external_attr >> 16 == 0o100644 for info in archive.infolist())


def main():
    # --packed-only: check only the VSIX itself (the GitHub privacy job has no build output to compare with).
    args = sys.argv[1:]
    packed_only = args[:1] == ['--packed-only']
    if packed_only:
        args = args[1:]
    assert len(args) == 1, 'Usage: python3 scripts/verify_vsix.py [--packed-only] dist/xedoc-<version>.vsix'
    report = verify(args[0], check_sources=not packed_only)
    assert fixed_times(args[0]), 'Every file in the VSIX must have the fixed time and mode (scripts/normalize_vsix.py)'
    if packed_only:
        print(f"PASS VSIX content: {len(report['entries'])} entries; {report['privateWordsChecked']} private words checked. SHA256 {report['sha256']}")
        return
    directory = Path(args[0]).parent
    (directory / ('M' + report['version'].removeprefix('0.').replace('.', '_') + '_BUILD_REPORT.json')).write_text(json.dumps(report, indent=2) + '\n')
    (directory / ('SHA256SUMS-' + report['version'])).write_text(report['sha256'] + '  ' + report['file'] + '\n')
    print(f"PASS universal VSIX: {report['bytes']} bytes; {len(report['entries'])} entries; no bin/, native executables, CLI notices or platform target. Current assets match. SHA256 {report['sha256']}")


if __name__ == '__main__':
    main()
