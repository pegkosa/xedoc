#!/usr/bin/env python3
"""Give every file in the VSIX the same fixed time, the same file mode and a fixed order.

The same sources then always make the same VSIX, on any PC, and the package does not show when it was built."""
import os
import sys
import zipfile

FIXED_TIME = (1980, 1, 1, 0, 0, 0)  # the earliest time a ZIP file can store
FILE_MODE = 0o100644                 # a normal file, readable by everyone
FIRST = ['extension.vsixmanifest', '[Content_Types].xml']  # vsce writes these two first


def normalize(path):
    with zipfile.ZipFile(path) as source:
        entries = {info.filename: source.read(info) for info in source.infolist()}
    names = [name for name in FIRST if name in entries] + sorted(name for name in entries if name not in FIRST)
    temporary = f'{path}.normalizing'
    with zipfile.ZipFile(temporary, 'w') as target:
        for name in names:
            info = zipfile.ZipInfo(name, FIXED_TIME)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = FILE_MODE << 16
            target.writestr(info, entries[name], compresslevel=9)
    os.replace(temporary, path)


if __name__ == '__main__':
    assert len(sys.argv) == 2, 'Usage: python3 scripts/normalize_vsix.py dist/xedoc-<version>.vsix'
    normalize(sys.argv[1])
