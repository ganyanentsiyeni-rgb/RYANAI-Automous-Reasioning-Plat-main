import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = readFileSync(new URL('../.github/workflows/desktop-build.yml', import.meta.url), 'utf8');
const smoke = readFileSync(new URL('./smoke-test-windows-installer.ps1', import.meta.url), 'utf8');

for (const arch of ['x86', 'x64']) {
  assert.match(workflow, new RegExp('Expected both ' + arch + ' MSI and EXE installers'));
  assert.match(workflow, new RegExp('SHA256SUMS\\.txt'));
  assert.match(workflow, new RegExp('ryanai-windows-' + arch + '-installers-\\$\\{\\{ github\\.sha \\}\\}'));
  assert.match(workflow, new RegExp('smoke-test-windows-installer\\.ps1 -InstallerPath \\$installer\\.FullName -InstallerType nsis -Architecture ' + arch));
  assert.match(workflow, new RegExp('smoke-test-windows-installer\\.ps1 -InstallerPath \\$installer\\.FullName -InstallerType msi -Architecture ' + arch));
}
assert.match(smoke, /Start-Process -FilePath 'msiexec\.exe'/);
assert.match(smoke, /MSI product remains registered after uninstall/);
assert.match(smoke, /NSIS uninstall\.exe was not found/);
assert.match(smoke, /Installed RyanAI remained running/);
console.log('Windows x86/x64 MSI+NSIS build, SHA-256, launch and uninstall contracts: PASS');
