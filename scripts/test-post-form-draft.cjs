const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const babel = require('@babel/core');

async function run() {
  const saved = new Map();
  const media = new Map();
  const storage = {
    setItem: async (key, value) => saved.set(key, value),
    getItem: async (key) => saved.get(key) || null,
  };
  const mediaStore = {
    isIdbMediaUri: (uri) => typeof uri === 'string' && uri.startsWith('idb-media:'),
    storeWebUriToIdbMedia: async (uri) => { const id = `idb-media:${media.size}`; media.set(id, uri); return id; },
    resolveIdbMediaUriToObjectUrl: async (uri) => media.get(uri) || null,
  };
  const source = fs.readFileSync('utils/postFormDraft.js', 'utf8');
  const compiled = babel.transformSync(source, { plugins: ['@babel/plugin-transform-modules-commonjs'] }).code;
  const module = { exports: {} };
  vm.runInNewContext(compiled, {
    module, exports: module.exports,
    require: (name) => name === '@react-native-async-storage/async-storage' ? { default: storage, __esModule: true }
      : name === 'react-native' ? { Platform: { OS: 'web' } } : mediaStore,
  });
  const { savePostFormDraft, loadPostFormDraft } = module.exports;
  const draft = { title: 'News', images: ['blob:photo'], audio: { voiceUri: 'blob:voice' } };
  await savePostFormDraft('user-a', draft);
  assert(!saved.get('user-a').includes('blob:photo'));
  assert.strictEqual(JSON.stringify(await loadPostFormDraft('user-a')), JSON.stringify(draft));
  assert.strictEqual(await loadPostFormDraft('user-b'), null);
  media.clear();
  await assert.rejects(() => loadPostFormDraft('user-a'), /could not be restored/);
  console.log('Post draft persistence checks passed.');
}

run().catch((error) => { console.error(error); process.exitCode = 1; });
