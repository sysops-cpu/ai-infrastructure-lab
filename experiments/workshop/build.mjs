// Only local source files are bundled. No packages or build-time web requests.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = (name) =>
  readFileSync(new URL(name, import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n')
    .trimEnd();
const digest = (text) => createHash('sha256').update(text).digest('base64');
const css = read('workshop.css');
const logic = read('core.mjs').replace(/^export /gm, '');
const app = read('ui.mjs').replace(/^import\s+\{[^}]*\}\s+from\s+['"]\.\/core\.mjs['"];?/, '');
const source = "(function(){\n'use strict'\n" + logic + '\n' + app + '\n})()';
if (/<\/script|^\s*(?:import|export)\s/im.test(source) || /<\/style/i.test(css))
  throw Error('Cannot inline dependency');
const bundled = read('page.html')
  .replace('__SCRIPT__', () => source)
  .replace('__CSS__', () => css);
const html = bundled
  .replace('__HASH__', digest(bundled.split('<script>')[1].split('</script>')[0]))
  .replace('__STYLE_HASH__', digest(bundled.split('<style>')[1].split('</style>')[0]));
if (/__[A-Z_]+__/.test(html)) throw Error('Unresolved field');
const output = '../../docs/fleet/workshop.html';
if (process.argv.includes('--check')) {
  if (read(output) !== html) throw Error('Rebuild the workshop from source');
  console.log('Offline workshop matches source');
} else writeFileSync(new URL(output, import.meta.url), html + '\n');
