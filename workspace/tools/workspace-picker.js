'use strict';

// TOM Workspace Picker — native macOS directory selection for E1.1.
//
// Single responsibility: ask the OS for a directory and return the
// OS-selected POSIX path as *output data*. The AppleScript is fixed/static;
// the selected path is never interpolated into executable script.
//
// Uses execFile (no shell) with /usr/bin/osascript:
//   choose folder -> POSIX path
//
// Cancellation (user closes the dialog) is normal and returns
// { cancelled: true } without throwing.
//
// Testability: automated tests must never open a real dialog. Use
// setPickerOverride(fn) to inject a fake; clearPickerOverride() restores
// the native implementation.

const { execFile } = require('node:child_process');

const OSA_SCRIPT = '/usr/bin/osascript';
// Fixed/static AppleScript. No user data is ever interpolated here.
const OSA_ARGS = ['-e', 'POSIX path of (choose folder)'];

let pickerOverride = null;

function setPickerOverride(fn) {
  if (fn !== null && typeof fn !== 'function') {
    throw new TypeError('Workspace picker override must be a function or null');
  }
  pickerOverride = fn;
}

function clearPickerOverride() {
  pickerOverride = null;
}

function isCancelError(error) {
  const message = String((error && error.message) || error || '');
  // AppleScript reports cancellation as "User canceled. (-128)".
  return message.includes('-128') || /user cancel/i.test(message);
}

function chooseWorkspaceDirectoryNative() {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') {
      const unavailable = new Error('Native folder picker is only available on macOS');
      unavailable.code = 'PICKER_UNAVAILABLE';
      return reject(unavailable);
    }
    execFile(OSA_SCRIPT, OSA_ARGS, { timeout: 120000 }, (error, stdout) => {
      if (error) {
        if (isCancelError(error)) return resolve({ cancelled: true });
        // Exit status 1 with empty output is also a dismissal on some macOS versions.
        if (error.code === 1 && !String(stdout || '').trim()) {
          return resolve({ cancelled: true });
        }
        if (error.code === 'ENOENT') {
          const unavailable = new Error('Native folder picker is unavailable (osascript not found)');
          unavailable.code = 'PICKER_UNAVAILABLE';
          unavailable.cause = error;
          return reject(unavailable);
        }
        const failed = new Error(`Native folder picker failed: ${error.message || error}`);
        failed.code = 'PICKER_FAILED';
        failed.cause = error;
        return reject(failed);
      }
      const selected = String(stdout || '').trim();
      if (!selected) return resolve({ cancelled: true });
      return resolve({ cancelled: false, path: selected });
    });
  });
}

async function chooseWorkspaceDirectory() {
  if (pickerOverride) return pickerOverride();
  return chooseWorkspaceDirectoryNative();
}

module.exports = {
  chooseWorkspaceDirectory,
  setPickerOverride,
  clearPickerOverride,
  OSA_SCRIPT
};
