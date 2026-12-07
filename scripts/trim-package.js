const fs = require('fs/promises');
const path = require('path');

module.exports = async ({ appOutDir }) => {
  const root = path.resolve(appOutDir);
  const allowed = ['dist', 'dist-release'].map(dir => path.resolve(__dirname, '..', dir, 'win-unpacked'));
  if (!allowed.includes(root)) throw new Error(`Unexpected packaging directory: ${root}`);
  // Trim only generated distribution files; keep Chromium's licenses and
  // runtime DLLs, including software-rendering fallbacks.
  const locales = path.join(root, 'locales');
  for (const entry of await fs.readdir(locales, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.pak') && !['zh-CN.pak', 'en-US.pak'].includes(entry.name)) {
      await fs.unlink(path.join(locales, entry.name));
    }
  }
  await fs.rm(path.join(root, 'resources/default_app.asar'), { force: true });
  // Fail the build instead of publishing a recursively copied distribution.
  const executables = (await fs.readdir(root)).filter(name => name.endsWith('.exe'));
  if (executables.length !== 1) throw new Error('Expected exactly one application executable');
};
