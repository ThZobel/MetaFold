'use strict';

/**
 * MetaFold Direct ZPL Label Printer Backend (Electron Main Process)
 *
 * Zero external npm dependencies:
 * - Network mode: Direct raw TCP socket (JetDirect / Port 9100) via Node `net`
 * - USB / Local mode (Windows): Win32 `winspool.Drv` RAW passthrough via PowerShell P/Invoke
 * - USB / Local mode (macOS / Linux): CUPS `lp -d <printer> -o raw`
 */

const net = require('net');
const { execFile, spawn } = require('child_process');

const DEFAULT_TCP_PORT = 9100;
const DEFAULT_TIMEOUT_MS = 5000;

const WINDOWS_RAW_PRINT_PS = `
$ErrorActionPreference = 'Stop'
$printerName = $env:MF_PRINTER_NAME
$docName = if ($env:MF_DOC_NAME) { $env:MF_DOC_NAME } else { 'MetaFold ZPL Label' }
$zplB64 = $env:MF_ZPL_B64

if ([string]::IsNullOrWhiteSpace($printerName)) { throw 'Printer name is required.' }
if ([string]::IsNullOrWhiteSpace($zplB64)) { throw 'ZPL payload is empty.' }

$bytes = [Convert]::FromBase64String($zplB64)

$cs = @"
using System;
using System.Runtime.InteropServices;

public static class MetaFoldRawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOW di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);

    public static int SendBytes(string printerName, string docName, byte[] data) {
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            int err = Marshal.GetLastWin32Error();
            throw new Exception("OpenPrinter failed for '" + printerName + "' (Win32 error " + err + ").");
        }
        try {
            var di = new DOCINFOW { pDocName = docName, pOutputFile = null, pDataType = "RAW" };
            if (!StartDocPrinter(hPrinter, 1, di)) {
                int err = Marshal.GetLastWin32Error();
                throw new Exception("StartDocPrinter failed (Win32 error " + err + ").");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    int err = Marshal.GetLastWin32Error();
                    throw new Exception("StartPagePrinter failed (Win32 error " + err + ").");
                }
                int written = 0;
                try {
                    if (!WritePrinter(hPrinter, data, data.Length, out written)) {
                        int err = Marshal.GetLastWin32Error();
                        throw new Exception("WritePrinter failed (Win32 error " + err + ").");
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
                return written;
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@

if (-not ([System.Management.Automation.PSTypeName]'MetaFoldRawPrinter').Type) {
    Add-Type -TypeDefinition $cs -Language CSharp
}

$written = [MetaFoldRawPrinter]::SendBytes($printerName, $docName, $bytes)
Write-Output ("OK:" + $written)
`;

function isLikelyLabelPrinter(printer) {
    const hay = `${printer?.name || ''} ${printer?.displayName || ''} ${printer?.description || ''} ${printer?.driverName || ''}`.toLowerCase();
    return /(zebra|zdesigner|zpl|zd\d{3}|gk\d{3}|gx\d{3}|zt\d{3}|label|thermal|brother ql|dymo)/.test(hay);
}

function normalizePrinterList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const normalized = [];
    for (const item of rawList) {
        const name = String(item?.name || item?.Name || '').trim();
        if (!name || seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        const displayName = String(item?.displayName || item?.name || item?.Name || '').trim();
        const driverName = String(item?.driverName || item?.DriverName || item?.options?.['printer-make-and-model'] || '').trim();
        const portName = String(item?.portName || item?.PortName || item?.options?.['device-uri'] || '').trim();
        const description = String(item?.description || driverName || '').trim();
        const entry = {
            name,
            displayName: displayName || name,
            description,
            driverName,
            portName,
            isDefault: Boolean(item?.isDefault || item?.Default),
            isLabelPrinter: false
        };
        entry.isLabelPrinter = isLikelyLabelPrinter(entry);
        normalized.push(entry);
    }

    normalized.sort((a, b) => {
        if (a.isLabelPrinter !== b.isLabelPrinter) return a.isLabelPrinter ? -1 : 1;
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
        return a.name.localeCompare(b.name);
    });

    return normalized;
}

function listWindowsPrintersViaPowerShell() {
    return new Promise((resolve) => {
        const cmd = 'Get-Printer | Select-Object Name,DriverName,PortName,Default | ConvertTo-Json -Compress';
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { timeout: 8000, windowsHide: true }, (err, stdout) => {
            if (err || !stdout || !stdout.trim()) {
                resolve([]);
                return;
            }
            try {
                const parsed = JSON.parse(stdout.trim());
                resolve(Array.isArray(parsed) ? parsed : [parsed]);
            } catch (_) {
                resolve([]);
            }
        });
    });
}

function listUnixPrintersViaLpstat() {
    return new Promise((resolve) => {
        execFile('lpstat', ['-p'], { timeout: 5000 }, (err, stdout) => {
            if (err || !stdout) {
                resolve([]);
                return;
            }
            const list = [];
            for (const line of stdout.split(/\r?\n/)) {
                const m = line.match(/^printer\s+(\S+)\s+(.*)$/i);
                if (m) {
                    list.push({ name: m[1], displayName: m[1], description: m[2].trim() });
                }
            }
            resolve(list);
        });
    });
}

async function listSystemPrinters(webContents = null) {
    try {
        let raw = [];
        if (webContents && typeof webContents.getPrintersAsync === 'function') {
            try {
                raw = await webContents.getPrintersAsync();
            } catch (_) {
                raw = [];
            }
        }
        if ((!Array.isArray(raw) || raw.length === 0)) {
            if (process.platform === 'win32') {
                raw = await listWindowsPrintersViaPowerShell();
            } else {
                raw = await listUnixPrintersViaLpstat();
            }
        }
        const printers = normalizePrinterList(raw);
        return { success: true, printers };
    } catch (error) {
        return { success: false, printers: [], error: error.message };
    }
}

function applyCopiesToZpl(zpl, copies = 1) {
    const payload = String(zpl || '').trim();
    const count = Math.max(1, Math.min(20, parseInt(copies, 10) || 1));
    if (!payload) return '';
    if (count <= 1 || /\^PQ\d+/i.test(payload)) {
        return payload + '\n';
    }
    const xzIndex = payload.lastIndexOf('^XZ');
    if (xzIndex >= 0) {
        return `${payload.slice(0, xzIndex).trimEnd()}\n^PQ${count}\n${payload.slice(xzIndex)}\n`;
    }
    return `${payload}\n`;
}

function validateHost(host) {
    const clean = String(host || '').trim();
    if (!clean) {
        return { valid: false, error: 'Printer IP address or hostname is required.' };
    }
    if (/[\s\r\n\x00-\x1F]/.test(clean) || clean.length > 255) {
        return { valid: false, error: 'Invalid printer hostname or IP address.' };
    }
    return { valid: true, host: clean };
}

function normalizePort(port) {
    const num = parseInt(port, 10);
    if (!Number.isFinite(num) || num < 1 || num > 65535) {
        return DEFAULT_TCP_PORT;
    }
    return num;
}

function sendZplTcp({ host, port = DEFAULT_TCP_PORT, zpl, timeoutMs = DEFAULT_TIMEOUT_MS }) {
    return new Promise((resolve) => {
        const hostCheck = validateHost(host);
        if (!hostCheck.valid) {
            resolve({ success: false, error: hostCheck.error });
            return;
        }
        const cleanZpl = String(zpl || '');
        if (!cleanZpl.trim()) {
            resolve({ success: false, error: 'ZPL payload is empty.' });
            return;
        }

        const targetPort = normalizePort(port);
        const buffer = Buffer.from(cleanZpl, 'utf8');
        let settled = false;
        const done = (result) => {
            if (settled) return;
            settled = true;
            try { socket.destroy(); } catch (_) {}
            resolve(result);
        };

        const socket = new net.Socket();
        socket.setTimeout(timeoutMs);

        socket.on('timeout', () => {
            done({
                success: false,
                error: `Connection timed out (${hostCheck.host}:${targetPort}). Check printer power, network, and port.`
            });
        });

        socket.on('error', (err) => {
            done({
                success: false,
                error: `Network print error (${hostCheck.host}:${targetPort}): ${err.message}`
            });
        });

        socket.connect(targetPort, hostCheck.host, () => {
            socket.write(buffer, (writeErr) => {
                if (writeErr) {
                    done({ success: false, error: `Failed to send ZPL data: ${writeErr.message}` });
                    return;
                }
                socket.end(() => {
                    done({
                        success: true,
                        bytesWritten: buffer.length,
                        target: `${hostCheck.host}:${targetPort}`,
                        message: `Label sent to ${hostCheck.host}:${targetPort}`
                    });
                });
            });
        });
    });
}

function testTcpConnection({ host, port = DEFAULT_TCP_PORT, timeoutMs = 4000 }) {
    return new Promise((resolve) => {
        const hostCheck = validateHost(host);
        if (!hostCheck.valid) {
            resolve({ success: false, error: hostCheck.error });
            return;
        }
        const targetPort = normalizePort(port);
        let settled = false;
        const done = (result) => {
            if (settled) return;
            settled = true;
            try { socket.destroy(); } catch (_) {}
            resolve(result);
        };

        const socket = new net.Socket();
        socket.setTimeout(timeoutMs);

        socket.on('timeout', () => {
            done({
                success: false,
                error: `Could not reach ${hostCheck.host}:${targetPort} (timed out).`
            });
        });

        socket.on('error', (err) => {
            done({
                success: false,
                error: `Could not connect to ${hostCheck.host}:${targetPort}: ${err.message}`
            });
        });

        socket.connect(targetPort, hostCheck.host, () => {
            socket.end();
            done({
                success: true,
                target: `${hostCheck.host}:${targetPort}`,
                message: `Connected to TCP ZPL printer at ${hostCheck.host}:${targetPort}`
            });
        });
    });
}

function sendZplRawWindows({ printerName, zpl, documentName = 'MetaFold ZPL Label' }) {
    return new Promise((resolve) => {
        const name = String(printerName || '').trim();
        if (!name) {
            resolve({ success: false, error: 'Please select a local/USB printer in Settings.' });
            return;
        }
        const buffer = Buffer.from(String(zpl || ''), 'utf8');
        if (buffer.length === 0) {
            resolve({ success: false, error: 'ZPL payload is empty.' });
            return;
        }

        const env = {
            ...process.env,
            MF_PRINTER_NAME: name,
            MF_DOC_NAME: String(documentName || 'MetaFold ZPL Label').slice(0, 120),
            MF_ZPL_B64: buffer.toString('base64')
        };

        execFile(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_RAW_PRINT_PS],
            { env, timeout: 15000, windowsHide: true },
            (err, stdout, stderr) => {
                if (err) {
                    const detail = (stderr || stdout || err.message || '').trim();
                    resolve({
                        success: false,
                        error: `Windows RAW print failed for "${name}": ${detail.split(/\r?\n/)[0] || err.message}`
                    });
                    return;
                }
                const match = String(stdout || '').match(/OK:(\d+)/);
                const bytesWritten = match ? parseInt(match[1], 10) : buffer.length;
                resolve({
                    success: true,
                    bytesWritten,
                    target: name,
                    message: `Label sent to "${name}"`
                });
            }
        );
    });
}

function sendZplRawUnix({ printerName, zpl, documentName = 'MetaFold ZPL Label' }) {
    return new Promise((resolve) => {
        const name = String(printerName || '').trim();
        if (!name) {
            resolve({ success: false, error: 'Please select a local/USB printer in Settings.' });
            return;
        }
        const buffer = Buffer.from(String(zpl || ''), 'utf8');
        if (buffer.length === 0) {
            resolve({ success: false, error: 'ZPL payload is empty.' });
            return;
        }

        const child = spawn('lp', ['-d', name, '-o', 'raw', '-t', String(documentName || 'MetaFold ZPL Label').slice(0, 120)], {
            stdio: ['pipe', 'pipe', 'pipe']
        });

        let stderr = '';
        child.stderr.on('data', (d) => { stderr += d.toString(); });
        child.on('error', (err) => {
            resolve({ success: false, error: `Failed to invoke lp for "${name}": ${err.message}` });
        });
        child.on('close', (code) => {
            if (code !== 0) {
                resolve({ success: false, error: `RAW print failed for "${name}" (lp exit ${code}): ${stderr.trim()}` });
                return;
            }
            resolve({
                success: true,
                bytesWritten: buffer.length,
                target: name,
                message: `Label sent to "${name}"`
            });
        });

        child.stdin.write(buffer);
        child.stdin.end();
    });
}

async function printZpl(payload = {}) {
    const connectionType = String(payload.connectionType || 'usb').toLowerCase();
    const copies = payload.copies || 1;
    const zplText = applyCopiesToZpl(payload.zpl, copies);

    if (!zplText) {
        return { success: false, error: 'ZPL payload is empty.' };
    }

    if (connectionType === 'network' || connectionType === 'tcp') {
        return await sendZplTcp({
            host: payload.host,
            port: payload.port,
            zpl: zplText,
            timeoutMs: payload.timeoutMs || DEFAULT_TIMEOUT_MS
        });
    }

    if (process.platform === 'win32') {
        return await sendZplRawWindows({
            printerName: payload.printerName,
            zpl: zplText,
            documentName: payload.documentName || 'MetaFold ZPL Label'
        });
    }

    return await sendZplRawUnix({
        printerName: payload.printerName,
        zpl: zplText,
        documentName: payload.documentName || 'MetaFold ZPL Label'
    });
}

async function testPrinter(config = {}, webContents = null) {
    const connectionType = String(config.connectionType || 'usb').toLowerCase();
    if (connectionType === 'network' || connectionType === 'tcp') {
        return await testTcpConnection({
            host: config.host,
            port: config.port,
            timeoutMs: config.timeoutMs || 4000
        });
    }

    const targetName = String(config.printerName || '').trim();
    if (!targetName) {
        return { success: false, error: 'Please select or enter a printer name first.' };
    }

    const listed = await listSystemPrinters(webContents);
    if (!listed.success) {
        return { success: false, error: listed.error || 'Could not enumerate installed printers.' };
    }

    const found = listed.printers.find(p => p.name.toLowerCase() === targetName.toLowerCase());
    if (!found) {
        return {
            success: false,
            error: `Printer "${targetName}" was not found in installed system printers. Click Refresh to reload available printers.`
        };
    }

    const meta = [found.driverName, found.portName].filter(Boolean).join(' · ');
    return {
        success: true,
        printer: found,
        message: `Printer "${found.name}" is ready${meta ? ` (${meta})` : ''}.`
    };
}

module.exports = {
    DEFAULT_TCP_PORT,
    isLikelyLabelPrinter,
    normalizePrinterList,
    applyCopiesToZpl,
    listSystemPrinters,
    sendZplTcp,
    testTcpConnection,
    sendZplRawWindows,
    sendZplRawUnix,
    printZpl,
    testPrinter
};
