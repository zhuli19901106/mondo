/**
 * Build the Windows NSIS installer for Mondo.
 *
 * Pipeline:
 *   1. electron-vite build -> out/main, out/preload, out/renderer
 *   2. Stage ONLY runtime files into build/pack/app:
 *      out/, minimal package.json, node_modules/lamejs runtime files
 *   3. Source-guard the staged app directory
 *   4. Package with electron-builder into release/Mondo-Setup-<version>.exe
 *
 * No raw application source (src/, electron/, tests/, scripts/, docs/,
 * sourcemaps, tsconfig, etc.) is placed in the staged app.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const packDir = path.join(root, 'build', 'pack');
const stageApp = path.join(packDir, 'app');
const stageExtra = path.join(packDir, 'extra');
const releaseDir = path.join(root, 'release');

const FORBIDDEN_APP_TOP_LEVEL = new Set([
  'src',
  'electron',
  'tests',
  'scripts',
  'docs',
  'resources',
  'release',
  'data',
  '.git',
  'tsconfig.json',
  'electron.vite.config.ts',
  'electron-builder.config.cjs',
  'package.json.bak',
]);
const FORBIDDEN_APP_SUFFIXES = new Set([
  '.ts',
  '.tsx',
  '.map',
  '.py',
  '.pyc',
  '.pyx',
  '.pxd',
  '.h',
  '.cc',
  '.cpp',
]);
const LAMEJS_FILES = ['package.json', 'lame.all.js', 'LICENSE'];

function log(message) {
  process.stdout.write(`[build-installer] ${message}\n`);
}

function run(command, args, options = {}) {
  log(`$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, {
    cwd: options.cwd || root,
    stdio: 'inherit',
    env: { ...process.env, ...(options.env || {}) },
    shell: options.shell === true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}`);
  }
}

function copyFileIfExists(source, target) {
  if (!fs.existsSync(source)) return false;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  return true;
}

function copyDir(source, target) {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function readRootPackage() {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
}

function stageApplication(pkg) {
  fs.rmSync(stageApp, { recursive: true, force: true });
  fs.rmSync(stageExtra, { recursive: true, force: true });
  fs.mkdirSync(stageApp, { recursive: true });
  fs.mkdirSync(stageExtra, { recursive: true });

  const outDir = path.join(root, 'out');
  if (!fs.existsSync(path.join(outDir, 'main', 'index.js'))) {
    throw new Error('out/main/index.js 不存在，请先执行 pnpm build');
  }
  if (!fs.existsSync(path.join(outDir, 'preload', 'index.js'))) {
    throw new Error('out/preload/index.js 不存在，请先执行 pnpm build');
  }
  if (!fs.existsSync(path.join(outDir, 'renderer', 'index.html'))) {
    throw new Error('out/renderer/index.html 不存在，请先执行 pnpm build');
  }
  copyDir(outDir, path.join(stageApp, 'out'));

  // Main-process MP3 encoder loads lamejs from extraResources/lamejs in the
  // packaged app (kept outside app.asar/node_modules as a runtime data file).
  const lameSource = path.join(root, 'node_modules', 'lamejs');
  for (const file of LAMEJS_FILES) {
    const source = path.join(lameSource, file);
    if (!fs.existsSync(source)) {
      throw new Error(`缺少运行期 MP3 依赖文件：node_modules/lamejs/${file}（请先 pnpm install）`);
    }
    copyFileIfExists(source, path.join(stageExtra, 'lamejs', file));
  }

  // R2-A：FFmpeg/ffprobe 侧车二进制（GPLv3 构建）+ 许可/来源说明随 extraResources 打包，
  // 主进程 resolveMediaToolPaths 优先读取 resources/media-tools/win32-x64/。
  const mediaToolsTarget = path.join(stageExtra, 'media-tools', 'win32-x64');
  const requireFromRoot = createRequire(path.join(root, 'package.json'));
  const toolSources = [
    { module: '@ffmpeg-installer/ffmpeg', file: 'ffmpeg.exe' },
    { module: '@ffprobe-installer/ffprobe', file: 'ffprobe.exe' },
  ];
  for (const tool of toolSources) {
    let toolPath = '';
    try {
      toolPath = String(requireFromRoot(tool.module).path || '');
    } catch {
      toolPath = '';
    }
    if (!toolPath || !fs.existsSync(toolPath)) {
      throw new Error(`缺少媒体工具链二进制：${tool.module} ${tool.file}（请先 pnpm install）`);
    }
    copyFileIfExists(toolPath, path.join(mediaToolsTarget, tool.file));
  }
  const noticeSource = path.join(root, 'resources', 'media-tools', 'LICENSE-NOTICE.txt');
  if (!fs.existsSync(noticeSource)) {
    throw new Error('缺少 resources/media-tools/LICENSE-NOTICE.txt 许可说明');
  }
  copyFileIfExists(noticeSource, path.join(stageExtra, 'media-tools', 'LICENSE-NOTICE.txt'));
  const gplSource = path.join(root, 'resources', 'media-tools', 'COPYING-GPL-3.0.txt');
  if (!fs.existsSync(gplSource)) {
    throw new Error('缺少 resources/media-tools/COPYING-GPL-3.0.txt GPLv3 全文');
  }
  copyFileIfExists(gplSource, path.join(stageExtra, 'media-tools', 'COPYING-GPL-3.0.txt'));

  // Minimal runtime package.json: no dependencies/scripts/dev files.
  const runtimePackage = {
    name: pkg.name,
    productName: 'Mondo',
    version: pkg.version,
    description: pkg.description,
    author: pkg.author || { name: 'Mondo' },
    private: true,
    main: 'out/main/index.js',
  };
  fs.writeFileSync(
    path.join(stageApp, 'package.json'),
    `${JSON.stringify(runtimePackage, null, 2)}\n`,
    'utf-8',
  );
}

function findForbiddenInStage() {
  const found = [];
  const allowedTop = new Set(['out', 'package.json']);
  for (const name of fs.readdirSync(stageApp)) {
    if (!allowedTop.has(name) || FORBIDDEN_APP_TOP_LEVEL.has(name)) {
      found.push(name);
    }
  }
  const walk = (directory, relativeBase) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      const rel = relativeBase ? path.join(relativeBase, entry.name) : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (FORBIDDEN_APP_SUFFIXES.has(path.extname(entry.name).toLowerCase())) {
        found.push(rel);
      }
    }
  };
  walk(stageApp, '');
  return found;
}

function assertStagedAppClean() {
  const topLevel = fs.readdirSync(stageApp).sort();
  log(`staged app top-level: ${topLevel.join(', ')}`);
  const unexpected = topLevel.filter((name) => !['out', 'package.json'].includes(name));
  if (unexpected.length > 0) {
    throw new Error(`暂存目录出现未允许的顶层文件：${unexpected.join(', ')}`);
  }
  const forbidden = findForbiddenInStage();
  if (forbidden.length > 0) {
    throw new Error(`暂存目录包含裸源码或非运行期文件：${forbidden.slice(0, 8).join(', ')}`);
  }
  const mainJs = fs.readFileSync(path.join(stageApp, 'out', 'main', 'index.js'), 'utf-8');
  if (!mainJs.includes('mondo-media') || !mainJs.includes('project:save')) {
    throw new Error('打包后的主进程入口缺少预期的运行时代码');
  }
  if (fs.existsSync(path.join(stageApp, 'out', 'main', 'index.js.map'))) {
    throw new Error('暂存目录不应包含 sourcemap');
  }
  if (!fs.existsSync(path.join(stageExtra, 'lamejs', 'lame.all.js'))) {
    throw new Error('暂存 extraResources 缺少 lamejs/lame.all.js');
  }
  for (const tool of ['ffmpeg.exe', 'ffprobe.exe']) {
    const file = path.join(stageExtra, 'media-tools', 'win32-x64', tool);
    if (!fs.existsSync(file) || fs.statSync(file).size < 1024 * 1024) {
      throw new Error(`暂存 extraResources 缺少有效媒体工具：media-tools/win32-x64/${tool}`);
    }
  }
  if (!fs.existsSync(path.join(stageExtra, 'media-tools', 'LICENSE-NOTICE.txt'))) {
    throw new Error('暂存 extraResources 缺少 media-tools/LICENSE-NOTICE.txt');
  }
  const gplFile = path.join(stageExtra, 'media-tools', 'COPYING-GPL-3.0.txt');
  if (!fs.existsSync(gplFile) || fs.statSync(gplFile).size < 30000) {
    throw new Error('暂存 extraResources 缺少完整 media-tools/COPYING-GPL-3.0.txt');
  }
  const extraTop = fs.readdirSync(stageExtra).sort();
  if (extraTop.length !== 2 || extraTop[0] !== 'lamejs' || extraTop[1] !== 'media-tools') {
    throw new Error(`extraResources 暂存目录异常：${extraTop.join(', ')}`);
  }
  log('staged app guard passed (compiled runtime only; lamejs + media-tools in extraResources)');
}

function firstExisting(paths) {
  return paths.find((candidate) => fs.existsSync(candidate));
}

function main() {
  const skipBuild = process.argv.includes('--skip-build');
  const stageOnly = process.argv.includes('--stage-only');
  const pkg = readRootPackage();
  log(`Mondo v${pkg.version} packaging`);

  if (!skipBuild) {
    if (process.platform === 'win32') {
      run(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'pnpm build']);
    } else {
      run('pnpm', ['build']);
    }
  }

  stageApplication(pkg);
  assertStagedAppClean();

  if (stageOnly) {
    log('stage-only completed');
    return;
  }

  fs.rmSync(releaseDir, { recursive: true, force: true });
  const cli = firstExisting([
    path.join(root, 'node_modules', 'electron-builder', 'cli.js'),
    path.join(root, 'node_modules', '.bin', 'electron-builder.cmd'),
    path.join(root, 'node_modules', '.bin', 'electron-builder'),
  ]);
  if (!cli) throw new Error('未找到 electron-builder，请先执行 pnpm install');

  run(process.execPath, [cli, '--win', 'nsis', '--config', 'electron-builder.config.cjs'], {
    env: {
      ELECTRON_BUILDER_BINARIES_MIRROR:
        process.env.ELECTRON_BUILDER_BINARIES_MIRROR ||
        'https://npmmirror.com/mirrors/electron-builder-binaries/',
      ELECTRON_MIRROR:
        process.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/',
    },
  });

  const artifact = path.join(releaseDir, `Mondo-Setup-${pkg.version}.exe`);
  if (!fs.existsSync(artifact)) {
    throw new Error(`未生成预期安装包：${artifact}`);
  }
  const sizeMb = (fs.statSync(artifact).size / 1024 / 1024).toFixed(1);
  log(`installer ready: ${path.relative(root, artifact)} (${sizeMb} MB)`);
}

main();
