'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const zplPrinter = require(path.join(ROOT_DIR, 'src', 'js', 'main', 'zplPrinter.js'));
const templateQrModal = require(path.join(ROOT_DIR, 'src', 'js', 'templateQrModal.js'));
const templateUuid = require(path.join(ROOT_DIR, 'src', 'js', 'shared', 'templateUuid.js'));

test('zplPrinter.normalizePrinterList prioritizes Zebra/ZPL label printers and deduplicates', () => {
    const normalized = zplPrinter.normalizePrinterList([
        { name: 'Microsoft Print to PDF', driverName: 'Microsoft Print To PDF', portName: 'PORTPROMPT:' },
        { name: 'ZDesigner ZD421-203dpi ZPL', driverName: 'ZDesigner ZD421-203dpi ZPL', portName: 'USB004' },
        { name: 'zdesigner zd421-203dpi zpl', driverName: 'duplicate' },
        { name: 'HP DeskJet 2700', driverName: 'HP PCL-3', isDefault: true }
    ]);

    assert.equal(normalized.length, 3);
    assert.equal(normalized[0].name, 'ZDesigner ZD421-203dpi ZPL');
    assert.equal(normalized[0].isLabelPrinter, true);
    assert.equal(normalized[1].name, 'HP DeskJet 2700');
    assert.equal(normalized[2].name, 'Microsoft Print to PDF');
});

test('zplPrinter.applyCopiesToZpl injects ^PQ before ^XZ when copies > 1', () => {
    const base = '^XA\n^FO20,15\n^FDhello^FS\n^XZ';
    assert.equal(zplPrinter.applyCopiesToZpl(base, 1), base + '\n');
    const multi = zplPrinter.applyCopiesToZpl(base, 3);
    assert.ok(multi.includes('\n^PQ3\n^XZ'));
    // Does not duplicate if ^PQ already present
    assert.equal(zplPrinter.applyCopiesToZpl(multi, 5).match(/\^PQ/g).length, 1);
});

test('zplPrinter TCP print & connection test deliver exact UTF-8 ZPL bytes over loopback socket', async (t) => {
    const receivedChunks = [];
    const server = net.createServer((socket) => {
        socket.on('data', (chunk) => receivedChunks.push(chunk));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    t.after(() => new Promise((resolve) => server.close(resolve)));

    // 1. Test connection (no data sent)
    const testRes = await zplPrinter.testPrinter({
        connectionType: 'network',
        host: '127.0.0.1',
        port
    });
    assert.equal(testRes.success, true);
    assert.ok(testRes.message.includes(`127.0.0.1:${port}`));

    // 2. Send real ZPL payload with UTF-8 umlaut
    const zpl = '^XA\n^CI28\n^FH\\^FDMünchen^FS\n^XZ';
    const printRes = await zplPrinter.printZpl({
        connectionType: 'network',
        host: '127.0.0.1',
        port,
        zpl
    });
    assert.equal(printRes.success, true);
    assert.equal(printRes.target, `127.0.0.1:${port}`);

    // Give loopback socket a tick to finish flushing
    await new Promise((r) => setTimeout(r, 30));
    const received = Buffer.concat(receivedChunks).toString('utf8');
    assert.equal(received, `${zpl}\n`);
});

test('zplPrinter.testPrinter validates USB printer presence via Electron webContents.getPrintersAsync', async () => {
    const mockWebContents = {
        getPrintersAsync: async () => [
            { name: 'ZDesigner ZD421-203dpi ZPL', displayName: 'ZDesigner ZD421-203dpi ZPL', options: { 'device-uri': 'USB004' } }
        ]
    };

    const ok = await zplPrinter.testPrinter(
        { connectionType: 'usb', printerName: 'ZDesigner ZD421-203dpi ZPL' },
        mockWebContents
    );
    assert.equal(ok.success, true);
    assert.ok(ok.message.includes('ZDesigner ZD421-203dpi ZPL'));

    const missing = await zplPrinter.testPrinter(
        { connectionType: 'usb', printerName: 'NonExistentPrinter' },
        mockWebContents
    );
    assert.equal(missing.success, false);
    assert.match(missing.error, /not found/i);
});

test('templateQrModal applies Settings printer defaults and sends ZPL via Direct Print when enabled', async (t) => {
    const origWindow = global.window;
    const origDocument = global.document;
    t.after(() => {
        global.window = origWindow;
        global.document = origDocument;
        templateQrModal._entityType = 'template';
        templateQrModal._entityName = '';
        templateQrModal._currentTemplate = null;
        templateQrModal._currentUuid = null;
        templateQrModal._currentUri = '';
        templateQrModal._isOpen = false;
    });

    const sentPayloads = [];
    global.window = {
        metafoldTemplateUuid: templateUuid,
        settingsManager: {
            settings: {
                'printer.enabled': true,
                'printer.connection_type': 'usb',
                'printer.printer_name': 'ZDesigner ZD421-203dpi ZPL',
                'printer.host': '',
                'printer.port': 9100,
                'printer.default_format': 'datamatrix',
                'printer.default_preset': '51x32',
                'printer.default_dpi': 203,
                'printer.include_label': true
            }
        },
        electronAPI: {
            printZplLabel: async (payload) => {
                sentPayloads.push(payload);
                return { success: true, target: payload.printerName, bytesWritten: payload.zpl.length, message: `Label sent to "${payload.printerName}"` };
            }
        }
    };
    global.document = undefined;

    const pid = 'fccd262c-34ef-4193-9acb-10f54724a9da';
    templateQrModal.openForProject({ name: 'test_8', metafold_project_id: pid });

    // Defaults from Settings applied automatically
    assert.equal(templateQrModal._format, 'datamatrix');
    assert.equal(templateQrModal._zplPreset, '51x32');
    assert.equal(templateQrModal._zplDpi, 203);
    assert.equal(templateQrModal._includeLabel, true);

    const printRes = await templateQrModal.printZplDirect();
    assert.equal(printRes.success, true);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].connectionType, 'usb');
    assert.equal(sentPayloads[0].printerName, 'ZDesigner ZD421-203dpi ZPL');
    assert.ok(sentPayloads[0].zpl.includes('^PW406'));
    assert.ok(sentPayloads[0].zpl.includes('^BXN,5,200'));
    assert.ok(sentPayloads[0].zpl.includes(`^FDmetafold:proj:${pid}^FS`));

    // When disabled in Settings, printZplDirect refuses cleanly without invoking IPC
    global.window.settingsManager.settings['printer.enabled'] = false;
    const disabledRes = await templateQrModal.printZplDirect();
    assert.equal(disabledRes.success, false);
    assert.equal(sentPayloads.length, 1);
});

test('Settings modal includes Label Printer tab and required direct-print controls', () => {
    const html = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'modals', 'settings-modal.html'), 'utf8');
    for (const id of [
        'printerTab',
        'printerSettings',
        'printerEnabled',
        'printerConnectionType',
        'printerNameSelect',
        'printerHost',
        'printerPort',
        'printerDefaultFormat',
        'printerDefaultPreset',
        'printerDefaultDpi',
        'printerIncludeLabel',
        'printerConnectionStatus'
    ]) {
        assert.ok(html.includes(`id="${id}"`), `settings-modal.html must include #${id}`);
    }
});
