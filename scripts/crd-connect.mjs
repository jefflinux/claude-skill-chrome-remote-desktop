/**
 * Chrome Remote Desktop Automation via Playwright CDP
 *
 * Usage:
 *   node crd-connect.mjs --device=D4RR3N --pin=210230 [--command=chrome] [--port=9222]
 *
 * Prerequisites:
 *   - Chrome running with --remote-debugging-port=9222
 *   - Playwright installed (npm install -g playwright && npm link playwright)
 */
import { chromium } from 'playwright';

// Parse CLI arguments
const args = Object.fromEntries(
  process.argv.slice(2)
    .filter(a => a.startsWith('--'))
    .map(a => {
      const [k, ...v] = a.slice(2).split('=');
      return [k, v.join('=') || 'true'];
    })
);

const DEVICE_NAME = args.device;
const PIN = args.pin;
const COMMAND = args.command || null;
const DEBUG_PORT = parseInt(args.port || '9222', 10);

if (!DEVICE_NAME || !PIN) {
  console.error('Usage: node crd-connect.mjs --device=DEVICE_NAME --pin=PIN [--command=CMD] [--port=9222]');
  process.exit(1);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function connectToCRD(page) {
  console.log('Navigating to Chrome Remote Desktop...');
  await page.goto('https://remotedesktop.google.com/access', {
    waitUntil: 'networkidle',
    timeout: 60000,
  });
  await sleep(2000);
  console.log('URL:', page.url());
}

async function handleGoogleLogin(page) {
  if (!page.url().includes('accounts.google.com')) return;

  console.log('');
  console.log('========================================');
  console.log('Please log into Google in the browser.');
  console.log('Script will auto-continue after login.');
  console.log('========================================');
  console.log('');

  for (let i = 0; i < 120; i++) {
    await sleep(2500);
    const url = page.url();
    if (url.includes('remotedesktop.google.com') && !url.includes('accounts.google.com')) {
      console.log('Login detected!');
      return;
    }
  }
  throw new Error('Login timeout (5 minutes)');
}

async function clickDevice(page, deviceName) {
  console.log('Waiting for device list...');
  await sleep(5000);

  console.log(`Looking for device: ${deviceName}...`);

  // Strategy 1: text match
  try {
    const el = page.getByText(deviceName, { exact: false }).first();
    await el.waitFor({ timeout: 15000 });
    await el.click();
    console.log('Clicked device via text');
    return true;
  } catch {}

  // Strategy 2: aria-label
  try {
    const el = await page.waitForSelector(`[aria-label*="${deviceName}" i]`, { timeout: 5000 });
    await el.click();
    console.log('Clicked device via aria-label');
    return true;
  } catch {}

  // Strategy 3: scan links
  try {
    const links = await page.$$('a');
    for (const link of links) {
      const text = await link.textContent();
      if (text?.toUpperCase().includes(deviceName.toUpperCase())) {
        await link.click();
        console.log('Clicked device via link scan');
        return true;
      }
    }
  } catch {}

  await page.screenshot({ path: 'crd-debug-nodevice.png', fullPage: true });
  const bodyText = await page.textContent('body');
  console.error('Device not found. Screenshot: crd-debug-nodevice.png');
  console.error('Page text:', bodyText?.substring(0, 500));
  return false;
}

async function enterPIN(page, pin) {
  console.log('Waiting for PIN dialog...');
  await sleep(3000);

  // Strategy 1: standard input selectors
  const selectors = [
    'input[type="password"]',
    'input[aria-label*="PIN" i]',
    'input[type="number"]',
    'input[type="text"]:not([readonly])',
    'input',
  ];

  for (const sel of selectors) {
    try {
      const inputs = await page.$$(sel);
      for (const input of inputs) {
        if (await input.isVisible()) {
          await input.click();
          await sleep(200);
          try {
            await input.fill(pin);
          } catch {
            await input.type(pin, { delay: 50 });
          }
          console.log(`PIN entered via: ${sel}`);
          return true;
        }
      }
    } catch {}
  }

  // Strategy 2: Playwright locators
  try {
    const input = page.getByPlaceholder('PIN', { exact: false }).first();
    await input.waitFor({ timeout: 3000 });
    await input.click();
    await input.fill(pin);
    console.log('PIN entered via placeholder');
    return true;
  } catch {}

  // Strategy 3: coordinate-based (last resort)
  console.log('Using coordinate-based PIN entry...');
  const box = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.click(box.w * 0.48, box.h * 0.66);
  await sleep(500);
  await page.keyboard.type(pin, { delay: 80 });
  console.log('PIN typed via coordinates');
  return true;
}

async function clickConnect(page) {
  console.log('Looking for connect button...');
  await sleep(500);

  // Strategy 1: button by role/text
  for (const txt of ['連線', 'Connect', '連接', 'OK', '提交', 'Submit']) {
    try {
      const btn = page.getByRole('button', { name: new RegExp(txt, 'i') }).first();
      if (await btn.isVisible({ timeout: 2000 })) {
        await btn.click();
        console.log(`Clicked button: ${txt}`);
        return;
      }
    } catch {}
  }

  // Strategy 2: scan buttons
  try {
    const buttons = await page.$$('button');
    for (const btn of buttons) {
      if (await btn.isVisible()) {
        const ariaLabel = await btn.getAttribute('aria-label');
        if (ariaLabel && /連線|connect/i.test(ariaLabel)) {
          await btn.click();
          console.log('Clicked via aria-label');
          return;
        }
      }
    }
  } catch {}

  // Strategy 3: coordinate click (arrow button right of PIN)
  const box = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.click(box.w * 0.62, box.h * 0.66);
  console.log('Clicked connect via coordinates');
}

async function executeRemoteCommand(page, command) {
  console.log(`Executing remote command: ${command}...`);

  // Focus the CRD canvas
  const box = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  await page.mouse.click(box.w / 2, box.h / 2);
  await sleep(500);

  // Win+R to open Run dialog
  await page.keyboard.down('Meta');
  await page.keyboard.press('r');
  await page.keyboard.up('Meta');
  await sleep(2000);

  // Type command and execute
  await page.keyboard.type(command, { delay: 80 });
  await sleep(500);
  await page.keyboard.press('Enter');
  console.log(`Command "${command}" sent!`);
}

async function main() {
  // Connect to Chrome via CDP
  console.log(`Connecting to Chrome CDP on port ${DEBUG_PORT}...`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
  console.log('Connected!');

  const contexts = browser.contexts();
  const context = contexts[0];
  const page = await context.newPage();

  // Navigate to CRD
  await connectToCRD(page);

  // Handle Google login if needed
  await handleGoogleLogin(page);

  // Find and click device
  const found = await clickDevice(page, DEVICE_NAME);
  if (!found) {
    process.exit(1);
  }

  // Enter PIN
  const pinOk = await enterPIN(page, PIN);
  if (!pinOk) {
    console.error('Failed to enter PIN');
    process.exit(1);
  }

  // Click connect
  await clickConnect(page);

  // Wait for remote session
  console.log('Waiting for remote session...');
  await sleep(15000);
  await page.screenshot({ path: 'crd-session.png', fullPage: true });
  console.log('Remote session screenshot: crd-session.png');

  // Execute command on remote machine if specified
  if (COMMAND) {
    await executeRemoteCommand(page, COMMAND);
    await sleep(5000);
    await page.screenshot({ path: 'crd-command.png', fullPage: true });
    console.log(`Command screenshot: crd-command.png`);
  }

  console.log('Done!');
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
