'use strict';
const fs = require('fs');
const path = require('path');
const marketplace = require('../src/main/marketplace-oauth');

async function afterPack(context) {
  const oauth = marketplace.fromEnv();
  if (Object.keys(oauth).length) {
    // These are public desktop clients. Never package a web client secret.
    const resources = context.packager.getResourcesDir(context.appOutDir);
    fs.writeFileSync(path.join(resources, marketplace.FILE), JSON.stringify(oauth));
  }
  if (context.electronPlatformName !== 'linux') return;
  const exeName = context.packager.executableName || 'conn';
  const exe = path.join(context.appOutDir, exeName);
  const real = `${exe}.real`;
  if (!fs.existsSync(exe) || fs.existsSync(real)) return;
  fs.renameSync(exe, real);
  fs.copyFileSync(path.join(__dirname, 'linux-sandbox-wrapper.sh'), exe);
  fs.chmodSync(exe, 0o755);
}

module.exports = afterPack;
