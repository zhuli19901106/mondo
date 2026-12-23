/**
 * electron-builder configuration for Mondo (Windows NSIS installer).
 *
 * The app directory is the staging folder created by scripts/build-installer.cjs:
 * only electron-vite compiled output (out/), the minimal runtime entry in
 * package.json and the lamejs runtime needed by the main-process MP3 encoder
 * are packaged into app.asar. No source/tests/docs are copied.
 *
 * Installer update behavior: electron-builder's NSIS assisted installer checks
 * the registry for an existing installation and switches to update mode while
 * keeping user data under the user's appData/home directories.
 */
module.exports = {
  appId: 'com.mondo.daw',
  productName: 'Mondo',
  copyright: 'Mondo',
  directories: {
    app: 'build/pack/app',
    output: 'release',
    buildResources: 'resources',
  },
  files: ['**/*'],
  asar: true,
  // All renderer dependencies are bundled by electron-vite. Returning false
  // prevents electron-builder from copying the whole project node_modules.
  beforeBuild: async () => false,
  compression: 'normal',
  extraResources: [
    {
      from: 'resources/icon.png',
      to: 'icon.png',
    },
    {
      from: 'build/pack/extra/lamejs',
      to: 'lamejs',
    },
    {
      from: 'build/pack/extra/media-tools',
      to: 'media-tools',
    },
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'resources/icon.ico',
    artifactName: 'Mondo-Setup-${version}.${ext}',
    requestedExecutionLevel: 'asInvoker',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Mondo',
    uninstallDisplayName: 'Mondo',
    deleteAppDataOnUninstall: false,
    runAfterFinish: true,
    installerIcon: 'resources/icon.ico',
    uninstallerIcon: 'resources/icon.ico',
    installerHeaderIcon: 'resources/icon.ico',
  },
};
