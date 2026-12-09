# Building Xedoc

You need **Node.js 22**, **Python 3.11** or newer and **Git**. The build is tested on Ubuntu 24.04 and 26.04 (also in WSL).

```sh
git clone https://github.com/pegkosa/xedoc.git
cd xedoc
npm ci
PLAYWRIGHT_BROWSERS_PATH=.test-build/playwright npx playwright install --with-deps chromium
npm run package
```

`npm run package` checks the code, runs all tests and creates `dist/xedoc-<version>.vsix`. It takes about 15 minutes. The tests use a fake Codex: they need no Codex CLI, no API key and no paid requests. The browser for the interface tests goes into `.test-build/playwright`; `--with-deps` also installs the system libraries it needs and can ask for your password.

Install the result with `code --install-extension dist/xedoc-<version>.vsix`, or in VS Code: **Extensions** view → **…** → **Install from VSIX…**.

To work on Xedoc, open the folder in VS Code and press **F5** (**Run Xedoc**): it builds and starts a second VS Code window with your version. `npm run build` only builds; `npm test` runs the tests.

## Release

A tag such as `v0.7.3` (the same version as in `package.json`) starts the **Release** workflow on GitHub. It builds and tests Xedoc, checks the VSIX for private words, creates a GitHub release with the VSIX and, when the upload keys exist as repository secrets, publishes it to the VS Code Marketplace (`VSCE_PAT`) and Open VSX (`OVSX_PAT`).
