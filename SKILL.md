---
name: chrome-remote-desktop
description: Chrome Remote Desktop automation via Playwright. Connect to remote devices, enter PIN, and execute commands on the remote machine. Use when the user asks to connect to a remote device via Chrome Remote Desktop, CRD, or remote desktop.
---

# Chrome Remote Desktop Automation

Automate Chrome Remote Desktop (CRD) connections using Playwright via CDP (Chrome DevTools Protocol). This skill connects to remote devices, enters PIN codes, and can execute actions on the remote machine.

## When to Activate

- User asks to connect to a remote machine via Chrome Remote Desktop
- User asks to open applications on a remote device
- User mentions CRD, remote desktop, or remote device connection
- User provides a device name and PIN for remote access

## Prerequisites

- **Chrome** installed on the local machine
- **Playwright** installed globally (`npm install -g playwright`)
- **Google account** logged into the Chrome profile that has CRD access

## Workflow

### Phase 1: Identify Chrome Profile

Find which Chrome profile has the Google account associated with CRD access.

```bash
python3 -c "
import json, os
base = os.path.expandvars(r'%LOCALAPPDATA%') + r'\Google\Chrome\User Data'
# On macOS: base = os.path.expanduser('~/Library/Application Support/Google/Chrome')
# On Linux: base = os.path.expanduser('~/.config/google-chrome')
for d in os.listdir(base):
    pref = os.path.join(base, d, 'Preferences')
    try:
        with open(pref, 'r', encoding='utf-8') as f:
            data = json.load(f)
            acct = data.get('account_info', [{}])
            email = acct[0].get('email', '?') if acct else '?'
            name = data.get('profile', {}).get('name', '?')
            print(f'{d}: {name} ({email})')
    except: pass
"
```

### Phase 2: Launch Chrome with CDP

Kill existing Chrome and relaunch with remote debugging enabled.

**Critical**: Must use PowerShell `Start-Process` on Windows. Node.js `spawn` does NOT work reliably.

```bash
# 1. Kill existing Chrome
taskkill /F /IM chrome.exe /T

# 2. Wait for profile lock to release
sleep 3

# 3. Launch Chrome with CDP (replace PROFILE_DIR with the correct profile)
# Windows:
powershell.exe -Command "Start-Process 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ArgumentList '--remote-debugging-port=9222','--user-data-dir=C:\Users\USERNAME\AppData\Local\Google\Chrome\User Data','--profile-directory=PROFILE_DIR','--start-maximized'"

# macOS:
# /Applications/Google\ Chrome.app/Contents/MacOS/Google\ Chrome --remote-debugging-port=9222 --user-data-dir="$HOME/Library/Application Support/Google/Chrome" --profile-directory=PROFILE_DIR --start-maximized &

# Linux:
# google-chrome --remote-debugging-port=9222 --user-data-dir="$HOME/.config/google-chrome" --profile-directory=PROFILE_DIR --start-maximized &

# 4. Verify CDP is ready
sleep 5
curl -s http://127.0.0.1:9222/json/version
```

### Phase 3: Run Automation Script

Generate and execute the Playwright script. See [scripts/crd-connect.mjs](scripts/crd-connect.mjs) for the full implementation.

```bash
# Link playwright if not in local node_modules
npm link playwright 2>/dev/null

# Run the script
node crd-connect.mjs
```

## Key Implementation Details

### Why CDP Instead of Direct Playwright Launch

Google blocks login on Playwright-launched browsers (detects automation flags). The CDP approach:
1. Launches Chrome **normally** (no `--enable-automation` flag)
2. Connects Playwright via Chrome DevTools Protocol
3. Google sees a normal Chrome browser, login works

### PIN Input Strategy (Multi-Fallback)

CRD's PIN input uses non-standard elements. Use this fallback chain:

1. `getByPlaceholder('PIN')` - Playwright locator
2. `getByRole('textbox')` - ARIA role
3. CSS selectors: `input[type="password"]`, `input[type="number"]`, `input[type="text"]`
4. Shadow DOM search via `page.evaluate()`
5. **Coordinate-based click** (last resort): click at `(viewport.w * 0.48, viewport.h * 0.66)` then `keyboard.type(PIN)`

### Connect Button Strategy

1. `getByRole('button', { name: /連線|Connect/ })`
2. Scan all visible `button` elements for connect-related text/aria-label
3. **Coordinate click** at `(viewport.w * 0.62, viewport.h * 0.66)` (arrow button right of PIN)
4. Fallback: `keyboard.press('Enter')`

### Remote Machine Interaction

After CRD session is established, the page renders remote desktop as a canvas. Keyboard/mouse events are forwarded:

```javascript
// Click center to focus the CRD canvas
await page.mouse.click(viewport.w / 2, viewport.h / 2);

// Win+R to open Run dialog
await page.keyboard.down('Meta');
await page.keyboard.press('r');
await page.keyboard.up('Meta');

// Type command and execute
await page.keyboard.type('chrome', { delay: 80 });
await page.keyboard.press('Enter');
```

## Parameters

When user invokes this skill, collect:

| Parameter | Required | Description | Example |
|-----------|----------|-------------|---------|
| `DEVICE_NAME` | Yes | CRD device name | `D4RR3N` |
| `PIN` | Yes | 6-digit PIN code | `210230` |
| `PROFILE_DIR` | No | Chrome profile directory | `Profile 4` |
| `COMMAND` | No | Command to run on remote machine after connecting | `chrome` |

## Platform Differences

| Step | Windows | macOS | Linux |
|------|---------|-------|-------|
| Chrome path | `C:\Program Files\Google\Chrome\Application\chrome.exe` | `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` | `google-chrome` |
| User data | `%LOCALAPPDATA%\Google\Chrome\User Data` | `~/Library/Application Support/Google/Chrome` | `~/.config/google-chrome` |
| Kill Chrome | `taskkill /F /IM chrome.exe /T` | `pkill -f "Google Chrome"` | `pkill chrome` |
| Launch method | PowerShell `Start-Process` | Direct shell `&` | Direct shell `&` |
| Open Run dialog | `Meta+R` | N/A (use Spotlight or Terminal) | `Meta+R` or search |

## Error Handling

- **CDP connection refused**: Chrome not started or wrong port. Verify with `curl http://127.0.0.1:9222/json/version`
- **Google login required**: Script will pause and prompt user to log in manually. Auto-continues after login detected.
- **Device not found**: Take screenshot, dump page text for debugging
- **PIN input not found**: Falls back through 5 strategies ending with coordinate click
- **Connection timeout**: Take screenshot, keep browser open for manual intervention

## Screenshots

The script saves diagnostic screenshots at each step:
- `crd-step1.png` - Device list page
- `crd-step2.png` / `crd-pin-dialog.png` - PIN dialog
- `crd-session.png` - After connection established
- `crd-final.png` - After executing remote command
