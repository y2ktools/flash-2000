// Writes licenses.js: the copyright and license notices of the open-source code that ships inside
// the app, shown under settings > licenses. Run before every release, and after adding or
// updating a library:
//
//   npx expo prebuild --platform android   (if android/ is missing)
//   node scripts/licenses.js
//
// What it covers:
//  1. JavaScript: every package that ends up in the release bundle (read from its source map),
//     with the license file from the package itself.
//  2. Android libraries: every Maven artifact on the release runtime classpath, with the license
//     from its POM checked against MAVEN below (an artifact it doesn't know stops the script),
//     and any NOTICE file in its jar. Local Gradle projects (Expo modules) are npm packages: their
//     license files are used.
//  3. C/C++ libraries compiled into React Native and the Android libraries (NATIVE below, kept by hand).
// License texts are reflowed into paragraphs so they wrap on a phone screen.

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'licenses.js');
const GRADLE_CACHE = path.join(os.homedir(), '.gradle', 'caches', 'modules-2', 'files-2.1');

// Maven group → who holds the copyright and which license its POM must name. Group prefixes,
// longest match wins. `npm` means the artifact is the native half of an npm package already listed.
// Artifacts an npm package ships prebuilt in its own local-maven-repo/ (most Expo modules) are found
// on their own and need no entry.
const MAVEN = {
  'androidx': { holder: 'The Android Open Source Project', license: 'Apache-2.0' },
  'com.facebook.fbjni': { holder: 'Meta Platforms, Inc. and affiliates', license: 'Apache-2.0' },
  'com.facebook.fresco': { holder: 'Meta Platforms, Inc. and affiliates', license: 'MIT' },
  'com.facebook.infer.annotation': { holder: 'Meta Platforms, Inc. and affiliates', license: 'MIT' },
  'com.facebook.react': { npm: 'react-native' }, // react-android and hermes-android
  'com.facebook.soloader': { holder: 'Meta Platforms, Inc. and affiliates', license: 'Apache-2.0' },
  'com.facebook.yoga': { holder: 'Meta Platforms, Inc. and affiliates', license: 'MIT' },
  'com.google.code.findbugs': { holder: 'The JSR-305 Expert Group', license: 'Apache-2.0' },
  'com.google.code.gson': { holder: 'Google Inc.', license: 'Apache-2.0' },
  'com.google.guava': { holder: 'The Guava Authors', license: 'Apache-2.0' },
  'com.parse.bolts': { holder: 'Facebook, Inc.', license: 'BSD-3-Clause' },
  'com.squareup': { holder: 'Square, Inc.', license: 'Apache-2.0' },
  'commons-codec': { holder: 'The Apache Software Foundation', license: 'Apache-2.0' },
  'commons-io': { holder: 'The Apache Software Foundation', license: 'Apache-2.0' },
  'io.github.expo': { holder: '650 Industries, Inc. (aka Expo)', license: 'MIT' },
  'javax.inject': { holder: 'The JSR-330 Expert Group', license: 'Apache-2.0' },
  'org.brotli': { holder: 'the Brotli Authors', license: 'MIT' },
  'org.jetbrains': { holder: 'JetBrains s.r.o. and contributors', license: 'Apache-2.0' },
  'org.jspecify': { holder: 'The JSpecify Authors', license: 'Apache-2.0' },
};

// C/C++ code compiled into the native libraries above, which no POM or package lists.
// React Native's: node_modules/react-native/third-party-podspecs (the same set is built for Android).
const NATIVE = [
  { name: 'folly (in React Native)', holder: 'Meta Platforms, Inc. and affiliates', license: 'Apache-2.0' },
  { name: 'glog (in React Native)', holder: 'Google Inc.', license: 'BSD-3-Clause' },
  { name: 'double-conversion (in React Native)', holder: 'the V8 project authors', license: 'BSD-3-Clause' },
  { name: 'fmt (in React Native)', holder: 'Victor Zverovich and {fmt} contributors', license: 'MIT' },
  { name: 'fast_float (in React Native)', holder: 'The fast_float authors', license: 'MIT' },
  { name: 'Boost (in React Native)', holder: null, license: 'BSL-1.0' },
  { name: 'zstd (in zstd-kmp)', holder: 'Meta Platforms, Inc. and affiliates', license: 'BSD-3-Clause' },
  {
    name: 'Public Suffix List (in OkHttp)',
    text:
      'The Public Suffix List, maintained by Mozilla and the community, is subject to the Mozilla ' +
      'Public License, version 2.0. A copy of the license and the list itself are available at ' +
      'https://mozilla.org/MPL/2.0/ and https://publicsuffix.org/.',
  },
];

const TEMPLATES = {
  MIT: (holder) =>
    `Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`,
  'BSD-3-Clause': (holder) =>
    `Copyright (c) ${holder.replace(/\.$/, '')}. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`,
  'BSL-1.0': () =>
    `Boost Software License - Version 1.0 - August 17th, 2003

Permission is hereby granted, free of charge, to any person or organization obtaining a copy of the software and accompanying documentation covered by this license (the "Software") to use, reproduce, display, distribute, execute, and transmit the Software, and to prepare derivative works of the Software, and to permit third-parties to whom the Software is furnished to do so, all subject to the following:

The copyright notices in the Software and this entire statement, including the above license grant, this restriction and the following disclaimer, must be included in all copies of the Software, in whole or in part, and all derivative works of the Software, unless such copies or derivative works are solely in the form of machine-executable object code generated by a source language processor.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT SHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE FOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`,
  // Apache 2.0 is long: each component says it is under it, and the full text is printed once, last.
  'Apache-2.0': (holder) =>
    `Copyright ${holder}\n\nLicensed under the Apache License, Version 2.0 (the full text is at the end of this list).`,
};

function fail(message) {
  console.error(`licenses: ${message}`);
  process.exit(1);
}

// License files hard-wrap at ~80 columns. Join the lines of each paragraph so the text wraps to the
// screen; keep line breaks before list items and indented lines.
function reflow(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split('\n')
        .map((l) => l.trim())
        .reduce((acc, line) => {
          if (!acc) return line;
          const listItem = /^([-*•]|\(?[0-9a-z]{1,2}[.)])\s/.test(line);
          return listItem ? `${acc}\n${line}` : `${acc} ${line}`;
        }, ''),
    )
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

function licenseFile(dir) {
  const names = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying)(\.(md|txt))?$/i.test(f) || /^licen[cs]e-mit/i.test(f));
  return names.length ? fs.readFileSync(path.join(dir, names[0]), 'utf8') : null;
}

// 1. JavaScript packages in the release bundle.
function jsPackages() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'licenses-'));
  try {
    execSync(`npx expo export --platform android --source-maps --output-dir "${outDir}"`, {
      cwd: ROOT,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    const jsDir = path.join(outDir, '_expo', 'static', 'js', 'android');
    const map = fs.readdirSync(jsDir).find((f) => f.endsWith('.map'));
    if (!map) fail('no source map in the export');
    const { sources } = JSON.parse(fs.readFileSync(path.join(jsDir, map), 'utf8'));
    const dirs = new Set();
    for (const source of sources) {
      const m = source.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
      if (m) dirs.add(path.join(ROOT, m[1]));
    }
    return dirs;
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

// 2. Android: the release runtime classpath.
function androidDependencies() {
  const android = path.join(ROOT, 'android');
  if (!fs.existsSync(android)) fail('android/ is missing: run npx expo prebuild --platform android first');
  const gradlew = process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew';
  const out = execSync(`${gradlew} :app:dependencies --configuration releaseRuntimeClasspath -q --console=plain`, {
    cwd: android,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const maven = new Map(); // "group:artifact" → version
  const projects = new Set();
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.replace(/^[\s|\\+-]*/, '').replace(/\s*\((\*|c|n)\)$/, '');
    let m = line.match(/^project :(\S+)/);
    if (m) {
      projects.add(m[1]);
      continue;
    }
    m = line.match(/^([\w.-]+):([\w.-]+)(?::([\w.+-]+))?(?: -> ([\w.+-]+))?/);
    if (m && (m[3] || m[4])) maven.set(`${m[1]}:${m[2]}`, m[4] || m[3]);
  }
  if (!maven.size) fail('found no Android dependencies; did the Gradle task fail?');
  return { maven, projects };
}

function pomPath(group, artifact, version) {
  const dir = path.join(GRADLE_CACHE, group, artifact, version);
  if (!fs.existsSync(dir)) return null;
  for (const hash of fs.readdirSync(dir)) {
    const p = path.join(dir, hash, `${artifact}-${version}.pom`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// The license names in a POM, following parent POMs when it has none of its own.
function pomLicenses(group, artifact, version, depth = 0) {
  const p = pomPath(group, artifact, version);
  if (!p || depth > 5) return [];
  const xml = fs.readFileSync(p, 'utf8');
  const block = xml.match(/<licenses>([\s\S]*?)<\/licenses>/);
  if (block) return [...block[1].matchAll(/<name>\s*([^<]+?)\s*<\/name>/g)].map((m) => m[1]);
  const parent = xml.match(/<parent>([\s\S]*?)<\/parent>/);
  if (!parent) return [];
  const tag = (t) => (parent[1].match(new RegExp(`<${t}>\\s*([^<]+?)\\s*</${t}>`)) || [])[1];
  return pomLicenses(tag('groupId'), tag('artifactId'), tag('version'), depth + 1);
}

function spdx(name) {
  if (/apache/i.test(name)) return 'Apache-2.0';
  if (/\bmit\b/i.test(name)) return 'MIT';
  if (/bsd/i.test(name)) return 'BSD-3-Clause';
  return name;
}

// A jar's META-INF/NOTICE, which Apache 2.0 asks to pass on. Jars are zip files: read the central
// directory and inflate the one entry, with no unzip tool needed.
function jarNotice(group, artifact, version) {
  const dir = path.join(GRADLE_CACHE, group, artifact, version);
  if (!fs.existsSync(dir)) return null;
  for (const hash of fs.readdirSync(dir)) {
    const jar = path.join(dir, hash, `${artifact}-${version}.jar`);
    if (!fs.existsSync(jar)) continue;
    const buf = fs.readFileSync(jar);
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) return null;
    let at = buf.readUInt32LE(eocd + 16);
    const count = buf.readUInt16LE(eocd + 10);
    for (let i = 0; i < count; i++) {
      const method = buf.readUInt16LE(at + 10);
      const size = buf.readUInt32LE(at + 20);
      const nameLen = buf.readUInt16LE(at + 28);
      const extraLen = buf.readUInt16LE(at + 30);
      const commentLen = buf.readUInt16LE(at + 32);
      const local = buf.readUInt32LE(at + 42);
      const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
      if (/^META-INF\/NOTICE(\.txt|\.md)?$/i.test(name)) {
        const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const data = buf.subarray(start, start + size);
        return (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
      }
      at += 46 + nameLen + extraLen + commentLen;
    }
  }
  return null;
}

// An npm package's folder, found the way Node finds it: some of Expo's sit in
// node_modules/expo/node_modules rather than at the top.
function packageDir(name) {
  try {
    const json = require.resolve(`${name}/package.json`, {
      paths: [ROOT, path.join(ROOT, 'node_modules', 'expo')],
    });
    return path.dirname(json);
  } catch {
    return null;
  }
}

// "group:artifact" → the npm package that ships it prebuilt in local-maven-repo/ (Expo modules).
function localMavenArtifacts() {
  const found = new Map();
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const pkg = path.join(dir, e.name);
      if (e.name.startsWith('@')) {
        walk(pkg, depth);
        continue;
      }
      const repo = path.join(pkg, 'local-maven-repo');
      if (fs.existsSync(repo)) {
        // local-maven-repo/<group as folders>/<artifact>/<version>/<artifact>-<version>.pom
        const poms = [];
        const find = (d) => {
          for (const f of fs.readdirSync(d, { withFileTypes: true })) {
            if (f.isDirectory()) find(path.join(d, f.name));
            else if (f.name.endsWith('.pom')) poms.push(path.join(d, f.name));
          }
        };
        find(repo);
        for (const pom of poms) {
          const parts = path.relative(repo, pom).split(path.sep);
          const artifact = parts[parts.length - 3];
          const group = parts.slice(0, -3).join('.');
          found.set(`${group}:${artifact}`, pkg);
        }
      }
      walk(path.join(pkg, 'node_modules'), depth + 1);
    }
  };
  walk(path.join(ROOT, 'node_modules'), 0);
  return found;
}

function main() {
  // The app imports licenses.js, so the export below needs one to exist: an empty list will do.
  if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, 'export default [];\n');
  const sections = []; // { title, text }
  const npmDirs = jsPackages();
  const alsoNamed = new Map(); // npm package folder → Maven artifacts it covers (react-android, hermes-android)
  const { maven, projects } = androidDependencies();

  // Local Gradle projects are npm packages (Expo modules, safe-area-context); torch is ours.
  for (const p of projects) {
    if (p === 'torch') continue;
    // Gradle names some after the package's folder: expo-dom-webview is @expo/dom-webview.
    const dir = packageDir(p) || packageDir(p.replace(/^expo-/, '@expo/'));
    if (!dir) fail(`Gradle project :${p} isn't an installed npm package`);
    npmDirs.add(dir);
  }

  const local = localMavenArtifacts();
  const native = new Map(); // "holder|license" → { holder, license, artifacts: [], notices: Set }
  for (const [ga, version] of maven) {
    const [group, artifact] = ga.split(':');
    if (local.has(ga)) {
      npmDirs.add(local.get(ga));
      continue;
    }
    const key = Object.keys(MAVEN)
      .filter((k) => group === k || group.startsWith(`${k}.`) || group.startsWith(`${k}:`))
      .sort((a, b) => b.length - a.length)[0];
    if (!key) fail(`no entry in MAVEN for ${ga}: add who holds its copyright and its license`);
    const entry = MAVEN[key];
    if (entry.npm) {
      const dir = packageDir(entry.npm);
      if (!dir) fail(`${ga} should be the native half of npm package ${entry.npm}, which isn't installed`);
      npmDirs.add(dir);
      if (!alsoNamed.has(dir)) alsoNamed.set(dir, []);
      alsoNamed.get(dir).push(artifact);
      continue;
    }
    const pom = pomLicenses(group, artifact, version).map(spdx);
    if (pom.length && !pom.includes(entry.license)) {
      fail(`${ga}:${version}'s POM says ${pom.join(' / ')}, MAVEN says ${entry.license}: check and update MAVEN`);
    }
    const k = `${entry.holder}|${entry.license}`;
    if (!native.has(k)) native.set(k, { ...entry, artifacts: [], notices: new Set() });
    const n = native.get(k);
    n.artifacts.push(ga);
    const notice = jarNotice(group, artifact, version);
    if (notice) n.notices.add(reflow(notice));
  }

  // npm packages: group packages whose license files are identical (Expo's, React Native's).
  const byText = new Map();
  for (const dir of npmDirs) {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    let text = licenseFile(dir);
    // React Native's own packages (@react-native/*) ship without a license file: theirs is the
    // repository's, the same as react-native's.
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || '';
    if (!text && /github\.com\/(facebook|react)\/react-native(\.git)?$/.test(repo)) text = licenseFile(packageDir('react-native'));
    if (!text) {
      const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
      const author = typeof pkg.author === 'string' ? pkg.author.replace(/\s*[<(].*$/, '') : pkg.author?.name;
      if (!TEMPLATES[license] || !author) fail(`${pkg.name} has no license file and no usable license/author in package.json`);
      text = TEMPLATES[license](author);
      console.warn(`licenses: ${pkg.name} has no license file; used the ${license} text with "${author}"`);
    }
    text = reflow(text);
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text).push(pkg.name, ...(alsoNamed.get(dir) || []));
  }
  for (const [text, names] of byText) {
    sections.push({ title: [...new Set(names)].sort().join(', '), text });
  }

  for (const n of native.values()) {
    const groups = new Map();
    for (const ga of n.artifacts.sort()) {
      const [g, a] = ga.split(':');
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(a);
    }
    const title = [...groups].map(([g, as]) => `${g} (${as.join(', ')})`).join(', ');
    const text = [TEMPLATES[n.license](n.holder), ...n.notices].join('\n\n');
    sections.push({ title, text });
  }

  for (const n of NATIVE) {
    sections.push({ title: n.name, text: n.text || TEMPLATES[n.license](n.holder) });
  }

  sections.sort((a, b) => a.title.localeCompare(b.title));
  const apache = fs.readFileSync(path.join(ROOT, 'node_modules', 'typescript', 'LICENSE.txt'), 'utf8');
  sections.push({ title: 'Apache License, Version 2.0', text: reflow(apache) });

  const body =
    '// Generated by scripts/licenses.js: do not edit. Run it again before a release.\n' +
    `export default ${JSON.stringify(sections, null, 1)};\n`;
  fs.writeFileSync(OUT, body);
  console.log(`licenses: ${sections.length} sections, ${Math.round(body.length / 1024)} KB → licenses.js`);
}

main();
