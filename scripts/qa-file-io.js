const assert = require('assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const vm = require('vm');

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'shiyue-io-'));
  const electron = {
    app: { disableHardwareAcceleration() {}, getPath: () => root, whenReady: () => ({ then() {} }), on() {} },
    ipcMain: { handle() {}, on() {} }
  };
  const context = vm.createContext({
    require: name => name === 'electron' ? electron : name === './online' ? { registerOnline() {} } : require(name),
    __dirname: path.resolve(__dirname, '..'), process, TextDecoder
  });
  vm.runInContext(await fs.readFile(path.join(__dirname, '../main.js'), 'utf8'), context);
  for (const [name, bytes, encoding] of [
    ['utf8', Buffer.from('中文测试\u0000', 'utf8'), 'UTF-8'],
    ['utf16', Buffer.concat([Buffer.from([255, 254]), Buffer.from('中文测试', 'utf16le')]), 'UTF-16 LE'],
    ['gb', Buffer.from([0xd6, 0xd0, 0xce, 0xc4]), 'GB18030']
  ]) {
    context.fixture = path.join(root, `${name}.txt`);
    await fs.writeFile(context.fixture, bytes);
    const book = await vm.runInContext('importTxt(fixture)', context);
    assert.equal(book.encoding, encoding);
    assert.ok(book.text.startsWith('中文') && !book.text.includes('\u0000'));
    const reopened = await vm.runInContext(`readLibraryBook(${JSON.stringify(book.id)})`, context);
    assert.equal(reopened.text, book.text);
    assert.equal((await vm.runInContext('importTxt(fixture)', context)).id, book.id);
  }
  assert.equal((await vm.runInContext('listLibrary()', context)).length, 3);
  context.fixture = path.join(root, 'empty.txt');
  await fs.writeFile(context.fixture, '  ');
  await assert.rejects(vm.runInContext('importTxt(fixture)', context), /没有可阅读/);
  await assert.rejects(vm.runInContext("importTxt('invalid.pdf')", context), /TXT/);
  console.log('PASS: UTF-8, UTF-16 LE, GB18030, NUL removal, reopen, duplicate import, empty file, invalid extension.');
})().catch(error => { console.error(error); process.exitCode = 1; });
