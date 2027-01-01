// Packages for macOS, Windows and Linux. Run: npm run package
// SIGN_MAC=true signs and notarizes the Mac version, SIGN_WINDOWS=true signs the Windows version. See desktop/SIGNING.md.
const signed = process.env.SIGN_MAC === 'true', signedWindows = process.env.SIGN_WINDOWS === 'true';

export default {
  appId: 'au.com.reefwing.analogcompsim',
  productName: 'AnalogCompSim',
  copyright: 'Copyright © 2026 Reefwing Software',
  directories: { output: 'build/desktop', buildResources: 'desktop/icons' },
  // The page is already bundled, so no packages from node_modules are needed.
  files: ['dist/**', 'desktop/main.mjs', 'desktop/preload.cjs', 'desktop/icons/icon.png', '!node_modules/**', 'package.json'],
  artifactName: '${productName}-${version}-${os}-${arch}.${ext}',
  publish: null, // no update files: the app never looks for updates
  electronLanguages: ['en', 'en-US'],
  fileAssociations: [{ ext: 'acsim', name: 'AnalogCompSim circuit', description: 'AnalogCompSim circuit', mimeType: 'application/x-acsim', role: 'Editor', icon: 'desktop/icons/document' }],
  // The packaged app can't be turned into a general Node program or load code from outside its archive.
  electronFuses: { runAsNode: false, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true },
  mac: {
    category: 'public.app-category.education',
    icon: 'desktop/icons/icon-mac.png',
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    // '-' is a signature without a certificate. Macs with Apple silicon refuse to run a program with none at all.
    ...(signed ? { hardenedRuntime: true, notarize: true, forceCodeSigning: true } : { identity: '-', hardenedRuntime: false, notarize: false }),
  },
  win: {
    icon: 'desktop/icons/icon.png',
    target: [{ target: 'nsis', arch: ['x64'] }],
    ...(signedWindows ? {
      forceCodeSigning: true,
      // Every .exe is signed. These are the libraries of Electron that come without a signature. d3dcompiler_47.dll keeps Microsoft's.
      signExts: ['dxcompiler.dll', 'electron_wer.dll', 'ffmpeg.dll', 'vk_swiftshader.dll', 'vulkan-1.dll'],
      azureSignOptions: {
        publisherName: 'Kintarla Pty Ltd',
        endpoint: 'https://jpe.codesigning.azure.net',
        codeSigningAccountName: 'Kintarla',
        certificateProfileName: 'Kintarla-Public',
        fileDigest: 'SHA256',
        // The certificates last three days. The timestamp keeps a signature valid after that.
        timestampRfc3161: 'http://timestamp.acs.microsoft.com',
        timestampDigest: 'SHA256',
      },
    } : {}),
  },
  nsis: { oneClick: false, allowToChangeInstallationDirectory: true, perMachine: false },
  linux: {
    syncDesktopName: true,
    category: 'Education',
    icon: 'desktop/icons/icon.png',
    synopsis: 'Open-source analog computer simulator',
    target: [{ target: 'AppImage', arch: ['x64'] }, { target: 'deb', arch: ['x64'] }],
  },
};
