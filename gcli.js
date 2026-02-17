#!/usr/bin/env node

import { spawn } from 'child_process';
import { existsSync, mkdirSync, chmodSync, createWriteStream } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import https from 'https';
import { pipeline } from 'stream';
import { promisify } from 'util';

const streamPipeline = promisify(pipeline);

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const GITHUB_REPO = 'monobilisim/grafana-cli';
const BIN_DIR = join(__dirname, 'bin');

const PLATFORMS = {
  'darwin-x64': 'gcli-darwin-amd64',
  'linux-x64': 'gcli-linux-amd64',
  'win32-x64': 'gcli-windows-amd64.exe',
};

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: {
        'User-Agent': 'gcli-node-wrapper'
      }
    }, (response) => {
      if (response.statusCode === 302 || response.statusCode === 301) {
        return httpsGet(response.headers.location).then(resolve).catch(reject);
      }

      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }

      let data = '';
      response.on('data', chunk => data += chunk);
      response.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

async function getLatestReleaseTag() {
  try {
    console.log('Fetching latest release tag...');
    const url = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
    const data = await httpsGet(url);
    const release = JSON.parse(data);
    const tag = release.tag_name.replace(/^v/, ''); // Remove 'v' prefix
    console.log(`Latest release: v${tag}`);
    return tag;
  } catch (error) {
    throw new Error(`Failed to fetch latest release: ${error.message}`);
  }
}

function getPlatformInfo(version) {
  const platform = process.platform;
  const arch = process.arch;
  const key = `${platform}-${arch}`;

  const binaryName = PLATFORMS[key];

  if (!binaryName) {
    throw new Error(
      `Unsupported platform: ${platform}-${arch}. ` +
      `Supported platforms: ${Object.keys(PLATFORMS).join(', ')}`
    );
  }

  return {
    binaryName,
    localName: platform === 'win32' ? 'gcli.exe' : 'gcli',
    downloadUrl: `https://github.com/${GITHUB_REPO}/releases/download/v${version}/${binaryName}`
  };
}

async function downloadBinary(url, dest) {
  console.log(`Downloading grafana-cli...`);

  return new Promise((resolve, reject) => {
    https.get(url, (response) => {
      if (response.statusCode === 302 || response.statusCode === 301) {
        return downloadBinary(response.headers.location, dest)
          .then(resolve)
          .catch(reject);
      }

      if (response.statusCode !== 200) {
        reject(new Error(`Failed to download: HTTP ${response.statusCode}`));
        return;
      }

      const fileStream = createWriteStream(dest);

      streamPipeline(response, fileStream)
        .then(() => {
          if (process.platform !== 'win32') {
            chmodSync(dest, 0o755);
          }
          console.log('Download complete!');
          resolve();
        })
        .catch(reject);
    }).on('error', reject);
  });
}

async function ensureBinary(version) {
  const { localName, downloadUrl } = getPlatformInfo(version);
  const binaryPath = join(BIN_DIR, localName);

  if (existsSync(binaryPath)) {
    return binaryPath;
  }

  if (!existsSync(BIN_DIR)) {
    mkdirSync(BIN_DIR, { recursive: true });
  }

  try {
    await downloadBinary(downloadUrl, binaryPath);
    return binaryPath;
  } catch (error) {
    throw new Error(`Failed to download binary: ${error.message}`);
  }
}

async function runBinary(args) {
  try {
    const version = process.env.GCLI_VERSION || await getLatestReleaseTag();
    const binaryPath = await ensureBinary(version);

    const child = spawn(binaryPath, args, {
      stdio: 'inherit',
      windowsHide: true
    });

    child.on('exit', (code, signal) => {
      if (signal) {
        process.kill(process.pid, signal);
      } else {
        process.exit(code);
      }
    });

    process.on('SIGINT', () => {
      child.kill('SIGINT');
      child.kill('SIGTERM');
    });

    process.on('SIGTERM', () => {
      child.kill('SIGTERM');
    });

  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

runBinary(process.argv.slice(2));

export { ensureBinary, runBinary, getPlatformInfo, getLatestReleaseTag };
