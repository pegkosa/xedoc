import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('verify_vsix', ROOT / 'scripts/verify_vsix.py')
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)
normalize_spec = importlib.util.spec_from_file_location('normalize_vsix', ROOT / 'scripts/normalize_vsix.py')
normalizer = importlib.util.module_from_spec(normalize_spec)
normalize_spec.loader.exec_module(normalizer)


class UniversalPackageTests(unittest.TestCase):
    def verify_fixture(self, *, target='', extra=None, forbidden_servers=(), forbidden_words=()):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-build') as directory:
            path = Path(directory) / 'fixture.vsix'
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('extension.vsixmanifest', '<PackageManifest><Identity Id="xedoc"' + target + '/></PackageManifest>')
                archive.writestr('extension/package.json', json.dumps({'name': 'xedoc', 'version': '0.5.0'}))
                for name, data in (extra or {}).items():
                    archive.writestr('extension/' + name, data)
            return verifier.verify(path, check_sources=False, forbidden_servers=forbidden_servers, forbidden_words=forbidden_words)

    def test_universal_javascript_passes(self):
        report = self.verify_fixture(extra={'dist/extension.cjs': b'module.exports = {};', 'media/icon.png': b'\x89PNG'})
        self.assertEqual(report['target'], 'universal')
        self.assertEqual(report['nativeFiles'], 0)
        self.assertRegex(report['sha256'], '^[0-9a-f]{64}$')

    def test_platform_vsix_is_rejected(self):
        with self.assertRaisesRegex(AssertionError, 'universal'):
            self.verify_fixture(target=' TargetPlatform="linux-x64"')

    def test_cli_binaries_libraries_and_notices_are_rejected(self):
        for name, data in [('bin/linux-x64/codex', b'cli'), ('vendor/codex/NOTICE', b'cli'),
                           ('codex', b'cli'), ('resources/codex-code-mode-host', b'cli'),
                           ('resources/helper', b'\x7fELF'), ('helper', b'MZ'),
                           ('helper', b'\xcf\xfa\xed\xfe'), ('helper.dll', b'library')]:
            with self.subTest(name=name), self.assertRaises(AssertionError):
                self.verify_fixture(extra={name: data})

    def test_build_and_private_material_are_rejected(self):
        for name in ['scripts/download.mjs', 'node_modules/native/data', '.dev/logs/run', 'auth.json', '../escaped']:
            with self.subTest(name=name), self.assertRaises(AssertionError):
                self.verify_fixture(extra={name: b'unwanted'})

    def test_internal_docs_and_private_content_are_rejected_in_any_asset(self):
        for name, data in [('docs/notes.md', b'internal'), ('dist/private.cjs', b'/* Examplename */'),
                           ('media/style.css', b'/* /home/private/file */'),
                           ('readme.md', b'/tmp/private/file'), ('dist/config.js', b'"private-mcp-example"')]:
            with self.subTest(name=name), self.assertRaises(AssertionError):
                self.verify_fixture(extra={name: data}, forbidden_servers=['private-mcp-example'], forbidden_words=['examplename'])
        self.verify_fixture(extra={'dist/code.js': b'function unwrapped() {}'}, forbidden_servers=['wrap'], forbidden_words=['wrap'])

    def test_import_product_names_are_allowed_but_other_uses_and_authorship_lines_are_not(self):
        allowed = b'Import from Claude; Claude Code and Claude Desktop; ~/.claude.json; join(h,"Claude","x")'
        self.verify_fixture(extra={'dist/extension.cjs': allowed}, forbidden_words=['claude'])
        for data in [b'Built by Claude.', b'/* claude */']:
            with self.subTest(data=data), self.assertRaisesRegex(AssertionError, 'Private word'):
                self.verify_fixture(extra={'dist/extension.cjs': data}, forbidden_words=['claude'])
        for data in [b'Co-Authored-By: someone', b'Generated with a tool']:
            with self.subTest(data=data), self.assertRaisesRegex(AssertionError, 'Authorship'):
                self.verify_fixture(extra={'readme.md': data})

    def test_local_profile_name_scan_is_read_only(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-build') as directory:
            config = Path(directory) / 'config.toml'
            data = b'[mcp_servers.private_example]\ncommand="not-executed"\n'
            config.write_bytes(data)
            self.assertEqual(verifier.local_mcp_names(config), ['private_example'])
            self.assertEqual(config.read_bytes(), data)


    def test_normalized_vsix_has_one_fixed_time_and_is_the_same_every_time(self):
        with tempfile.TemporaryDirectory(dir=ROOT / '.test-build') as directory:
            files = {'extension/readme.md': b'# Xedoc', '[Content_Types].xml': b'<Types/>', 'extension/dist/a.js': b'a();',
                     'extension.vsixmanifest': b'<PackageManifest/>'}
            copies = []
            for index, when in enumerate([(2026, 12, 7, 15, 44, 40), (2025, 1, 2, 3, 4, 6)]):
                path = Path(directory) / f'build{index}.vsix'
                with zipfile.ZipFile(path, 'w') as archive:
                    for name, data in (files.items() if index == 0 else reversed(files.items())):
                        info = zipfile.ZipInfo(name, when)
                        info.external_attr = 0o100664 << 16
                        archive.writestr(info, data)
                self.assertFalse(verifier.fixed_times(path), 'a build time is visible before normalizing')
                normalizer.normalize(str(path))
                self.assertTrue(verifier.fixed_times(path))
                with zipfile.ZipFile(path) as archive:
                    self.assertEqual(archive.namelist(), ['extension.vsixmanifest', '[Content_Types].xml', 'extension/dist/a.js', 'extension/readme.md'])
                    self.assertEqual({name: archive.read(name) for name in archive.namelist()}, files)
                copies.append(path.read_bytes())
            self.assertEqual(copies[0], copies[1], 'other times and order give byte-identical packages')


if __name__ == '__main__':
    unittest.main()
