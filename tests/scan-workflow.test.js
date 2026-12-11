'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const templateUuid = require(path.join(ROOT_DIR, 'src', 'js', 'shared', 'templateUuid.js'));
const metafoldSchema = require(path.join(ROOT_DIR, 'src', 'js', 'shared', 'schemaVersion.js'));
const projectResolver = require(path.join(ROOT_DIR, 'src', 'js', 'projectResolver.js'));
const projectFieldImporter = require(path.join(ROOT_DIR, 'src', 'js', 'projectFieldImporter.js'));
const scanRouter = require(path.join(ROOT_DIR, 'src', 'js', 'scanRouter.js'));
const startScreen = require(path.join(ROOT_DIR, 'src', 'js', 'startScreen.js'));

test('templateUuid.normalizeHidKeyboardLayout & parseAnyCode handle standard and DE/US mangled Zebra HID inputs', () => {
    const uid = '550e8400-e29b-41d4-a716-446655440000';

    const tpl = templateUuid.parseAnyCode(`metafold:tpl:${uid}`);
    assert.deepEqual(tpl, {
        matched: true,
        kind: 'template',
        uuid: uid,
        format: 'uri',
        normalizedInput: `metafold:tpl:${uid}`,
        layoutCorrected: false
    });

    const proj = templateUuid.parseAnyCode(`metafold:proj:${uid.toUpperCase()}`);
    assert.deepEqual(proj, {
        matched: true,
        kind: 'project',
        uuid: uid,
        format: 'uri',
        normalizedInput: `metafold:proj:${uid.toUpperCase()}`,
        layoutCorrected: false
    });

    const bare = templateUuid.parseAnyCode(uid);
    assert.deepEqual(bare, {
        matched: true,
        kind: 'ambiguous_uuid',
        uuid: uid,
        format: 'raw',
        normalizedInput: uid,
        layoutCorrected: false
    });

    // German QWERTZ PC receiving US-HID scanner output: `:` -> `Ö`, `-` -> `ß`, `/` -> `-`
    const mangledTpl = 'metafoldÖtplÖ550e8400ße29bß41d4ßa716ß446655440000';
    const fixedTpl = templateUuid.parseAnyCode(mangledTpl);
    assert.equal(fixedTpl.matched, true);
    assert.equal(fixedTpl.kind, 'template');
    assert.equal(fixedTpl.uuid, uid);
    assert.equal(fixedTpl.layoutCorrected, true);
    assert.equal(fixedTpl.normalizedInput, `metafold:tpl:${uid}`);

    const mangledProj = 'metafoldÖprojÖ550e8400ße29bß41d4ßa716ß446655440000';
    const fixedProj = templateUuid.parseAnyCode(mangledProj);
    assert.equal(fixedProj.matched, true);
    assert.equal(fixedProj.kind, 'project');
    assert.equal(fixedProj.uuid, uid);
    assert.equal(fixedProj.layoutCorrected, true);

    const mangledDeep = 'metafoldÖ--project-550e8400ße29bß41d4ßa716ß446655440000';
    const fixedDeep = templateUuid.parseAnyCode(mangledDeep);
    assert.equal(fixedDeep.matched, true);
    assert.equal(fixedDeep.kind, 'project');
    assert.equal(fixedDeep.uuid, uid);
    assert.equal(fixedDeep.layoutCorrected, true);

    // Existing strict shape of parseTemplateCode/parseProjectCode stays preserved
    assert.deepEqual(templateUuid.parseTemplateCode(mangledTpl), {
        matched: true,
        uuid: uid,
        format: 'uri'
    });
    assert.deepEqual(templateUuid.parseProjectCode(mangledProj), {
        matched: true,
        uuid: uid,
        format: 'uri'
    });

    assert.equal(templateUuid.parseAnyCode('random text').matched, false);
});

test('projectResolver.findProjectByUuid resolves from user_index, prefers fresh disk JSON, and falls back offline', async (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });

    const pid1 = '11111111-1111-4111-8111-111111111111';
    const pid2 = '22222222-2222-4222-8222-222222222222';

    global.window = {
        metafoldTemplateUuid: templateUuid,
        userManager: { getCurrentUserInfo: () => ({ username: 'Tom', groupname: 'Lab' }) },
        electronAPI: {
            async loadUserIndex() {
                return {
                    success: true,
                    projects: [
                        {
                            name: 'HeLa_Batch_07',
                            path: 'D:\\Data\\HeLa_Batch_07',
                            metafold_project_id: pid1,
                            metadata: { Organism: { value: 'OldCached' } }
                        },
                        {
                            name: 'Offline_Network_Sample',
                            path: 'Z:\\Offline\\Sample',
                            metafold_project_id: pid2,
                            metadata: { Organism: { value: 'Mus musculus' } }
                        }
                    ]
                };
            },
            async listDirectory(dir) {
                if (dir.includes('HeLa_Batch_07')) {
                    return [{ name: 'HeLa_Batch_07-metadata.json', isFile: true }];
                }
                throw new Error('ENOENT offline share');
            },
            async readFile(filePath) {
                if (filePath.includes('HeLa_Batch_07-metadata.json')) {
                    return JSON.stringify({
                        metafold_project_id: pid1,
                        projectName: 'HeLa_Batch_07',
                        Organism: { type: 'text', value: 'Homo sapiens' }
                    });
                }
                throw new Error('ENOENT');
            }
        }
    };

    // Template URI must be rejected cleanly
    const tplRejected = await projectResolver.findProjectByUuid(`metafold:tpl:${pid1}`);
    assert.equal(tplRejected.found, false);
    assert.equal(tplRejected.reason, 'invalid_code');

    // Disk hit overrides cached index metadata
    const res1 = await projectResolver.findProjectByUuid(`metafold:proj:${pid1}`);
    assert.equal(res1.found, true);
    assert.equal(res1.source, 'disk');
    assert.equal(res1.offlineFallback, false);
    assert.equal(res1.metadata.Organism.value, 'Homo sapiens');

    // Offline network share falls back to user_index snapshot
    const res2 = await projectResolver.findProjectByUuid(pid2);
    assert.equal(res2.found, true);
    assert.equal(res2.source, 'user_index');
    assert.equal(res2.offlineFallback, true);
    assert.equal(res2.metadata.Organism.value, 'Mus musculus');

    // Missing UUID
    const missing = await projectResolver.findProjectByUuid('99999999-9999-4999-8999-999999999999');
    assert.equal(missing.found, false);
    assert.equal(missing.reason, 'not_found');
});

test('projectFieldImporter.computeFieldMatches enforces exact keys, excludes identity/lineage fields, and validates types', (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });
    global.window = { metafoldSchema };

    const sourceMetadata = {
        metafold_project_id: '11111111-1111-4111-8111-111111111111',
        projectName: 'HeLa_Batch_07',
        id_anchor: { type: 'id_anchor', value: 'HELA-07' },
        derived_from: { type: 'derived_from', value: ['Parent-01'] },
        related_to: { type: 'related_to', value: ['Other-01'] },
        Sample: {
            Cell_Line: { type: 'text', value: 'HeLa' },
            Passage: { type: 'number', value: '12' }
        },
        Temperature: { type: 'number', value: '37.5' },
        Channel: { type: 'dropdown', value: 'GFP' },
        Markers: { type: 'multicheckbox', value: ['DAPI', 'UnknownDye'] },
        Experiment_Date: { type: 'date', value: '2026-11-20T10:15:00Z' },
        Quality: { type: 'rating', value: 4 },
        Active: { type: 'checkbox', value: true },
        Existing_Filled: { type: 'text', value: 'FromSource' }
    };

    const targetTemplate = {
        name: 'Confocal Microscopy',
        uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        metadata: {
            fieldOrder: [
                'id_anchor',
                'derived_from',
                'Sample',
                'Cell_Line',
                'Passage',
                'Temperature',
                'Room Temperature', // similar but NOT exact -> must NOT match
                'cell_line',        // wrong case -> must NOT match
                'Channel',
                'Markers',
                'Experiment_Date',
                'Quality',
                'Active',
                'Existing_Filled'
            ],
            fields: {
                id_anchor: { type: 'id_anchor', label: 'ID Anchor' },
                derived_from: { type: 'derived_from', label: 'Derived From' },
                Sample: { type: 'group', label: 'Sample' },
                Cell_Line: { type: 'text', value: '' },
                Passage: { type: 'number', value: '' },
                Temperature: { type: 'number', value: '' },
                'Room Temperature': { type: 'number', value: '' },
                cell_line: { type: 'text', value: '' },
                Channel: { type: 'dropdown', options: ['DAPI', 'RFP'], value: '' }, // GFP missing -> incompatible
                Markers: { type: 'multicheckbox', options: ['DAPI', 'FITC', 'TRITC'], value: [] },
                Experiment_Date: { type: 'date', value: '' },
                Quality: { type: 'rating', value: 0 },
                Active: { type: 'checkbox', value: false },
                Existing_Filled: { type: 'text', value: '' }
            }
        }
    };

    const currentFormValues = {
        Cell_Line: '',
        Passage: '',
        Temperature: '',
        Channel: '',
        Markers: [],
        Experiment_Date: '',
        Quality: 0,
        Active: false,
        Existing_Filled: 'UserTypedAlready'
    };

    const result = projectFieldImporter.computeFieldMatches(sourceMetadata, targetTemplate, currentFormValues);

    assert.equal(result.derivedFromFieldKey, 'derived_from');

    const keys = result.matches.map(m => m.fieldKey);
    assert.equal(keys.includes('id_anchor'), false, 'id_anchor must never be copied');
    assert.equal(keys.includes('derived_from'), false, 'source derived_from must never be copied');
    assert.equal(keys.includes('Room Temperature'), false, 'non-exact label must not match');
    assert.equal(keys.includes('cell_line'), false, 'case-mismatched key must not match');

    const cellLineMatch = result.matches.find(m => m.fieldKey === 'Cell_Line');
    assert.equal(cellLineMatch.matchStrategy, 'group_exact');
    assert.equal(cellLineMatch.newValue, 'HeLa');
    assert.equal(cellLineMatch.selected, true);

    const tempMatch = result.matches.find(m => m.fieldKey === 'Temperature');
    assert.equal(tempMatch.newValue, 37.5);
    assert.equal(tempMatch.compatible, true);

    const channelMatch = result.matches.find(m => m.fieldKey === 'Channel');
    assert.equal(channelMatch.compatible, false);
    assert.equal(channelMatch.selected, false);

    const markersMatch = result.matches.find(m => m.fieldKey === 'Markers');
    assert.equal(markersMatch.compatible, true);
    assert.deepEqual(markersMatch.newValue, ['DAPI']);
    assert.ok(markersMatch.warnings.some(w => w.includes('UnknownDye')));

    const dateMatch = result.matches.find(m => m.fieldKey === 'Experiment_Date');
    assert.equal(dateMatch.newValue, '2026-11-20');
    assert.equal(dateMatch.isDateField, true);

    const filledMatch = result.matches.find(m => m.fieldKey === 'Existing_Filled');
    assert.equal(filledMatch.alreadyFilled, true);
    assert.equal(filledMatch.selected, false, 'already filled fields must not be selected by default');
});

test('scanRouter.handleScannedCode routes template & project codes context-dependently', async (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });

    const tplUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const projUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const calls = [];

    global.window = {
        metafoldTemplateUuid: templateUuid,
        switchMainTab(tab) { calls.push({ fn: 'switchMainTab', tab }); },
        app: {
            showSuccess(msg) { calls.push({ fn: 'showSuccess', msg }); },
            showError(msg) { calls.push({ fn: 'showError', msg }); }
        },
        templateManager: {
            currentTemplate: null
        },
        templateResolver: {
            async resolveAndOpen(code) {
                calls.push({ fn: 'templateResolver.resolveAndOpen', code });
                return { success: true, uuid: tplUuid };
            }
        },
        projectResolver: {
            async findProjectByUuid(code) {
                calls.push({ fn: 'projectResolver.findProjectByUuid', code });
                return { found: true, uuid: projUuid, projectName: 'Sample_01', metadata: {} };
            }
        },
        projectFieldImporter: {
            openImportModalForProject(resolved) {
                calls.push({ fn: 'openImportModalForProject', uuid: resolved.uuid });
            }
        }
    };

    // Spy on start-screen project actions modal
    const origActionsModal = scanRouter.openProjectActionsModal;
    t.after(() => { scanRouter.openProjectActionsModal = origActionsModal; });
    scanRouter.openProjectActionsModal = (resolved) => {
        calls.push({ fn: 'openProjectActionsModal', uuid: resolved.uuid });
    };

    // 1. Template code on start screen -> templateResolver
    const r1 = await scanRouter.handleScannedCode(`metafold:tpl:${tplUuid}`);
    assert.equal(r1.success, true);
    assert.ok(calls.some(c => c.fn === 'templateResolver.resolveAndOpen'));

    // 2. Project code on start screen (no template open) -> Project Quick-Actions
    calls.length = 0;
    const r2 = await scanRouter.handleScannedCode(`metafold:proj:${projUuid}`);
    assert.equal(r2.success, true);
    assert.equal(r2.action, 'project_actions');
    assert.ok(calls.some(c => c.fn === 'openProjectActionsModal' && c.uuid === projUuid));

    // 3. Project code while a template is open -> Field Importer
    calls.length = 0;
    global.window.templateManager.currentTemplate = { name: 'Microscopy', uuid: tplUuid, metadata: { fields: {} } };
    const r3 = await scanRouter.handleScannedCode(`metafold:proj:${projUuid}`);
    assert.equal(r3.success, true);
    assert.equal(r3.action, 'import_fields');
    assert.ok(calls.some(c => c.fn === 'openImportModalForProject' && c.uuid === projUuid));

    // 4. Template code rejected in explicit project_import mode
    calls.length = 0;
    const r4 = await scanRouter.handleScannedCode(`metafold:tpl:${tplUuid}`, { mode: 'project_import' });
    assert.equal(r4.success, false);
    assert.equal(r4.reason, 'wrong_entity_type');
});

test('ZXing DataMatrixReader & MultiFormatReader.decodeWithState decode normal, small, side-by-side label, and inverted DataMatrix payloads', () => {
    const fs = require('node:fs');
    const Z = require(path.join(ROOT_DIR, 'src', 'js', 'vendor', 'zxing.min.js'));
    const payload = 'metafold:proj:550e8400-e29b-41d4-a716-446655440000';
    const bm = new Z.DataMatrixWriter().encode(payload, Z.BarcodeFormat.DATA_MATRIX, 0, 0, new Map());

    const makeFrame = ({ frameW, frameH, scale, offsetX, offsetY, invert = false, rightTextNoise = false }) => {
        const lum = new Uint8ClampedArray(frameW * frameH);
        lum.fill(invert ? 25 : 242);
        const w = bm.getWidth();
        const h = bm.getHeight();
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                if (bm.get(x, y)) {
                    for (let dy = 0; dy < scale; dy++) {
                        for (let dx = 0; dx < scale; dx++) {
                            const px = offsetX + x * scale + dx;
                            const py = offsetY + y * scale + dy;
                            if (px >= 0 && px < frameW && py >= 0 && py < frameH) {
                                lum[py * frameW + px] = invert ? 242 : 18;
                            }
                        }
                    }
                }
            }
        }
        // Simulate printed label text bars on the right half next to the DataMatrix
        if (rightTextNoise) {
            for (let row = 0; row < 4; row++) {
                const ty = offsetY + 18 + row * 28;
                for (let py = ty; py < ty + 10 && py < frameH; py++) {
                    for (let px = Math.round(frameW * 0.56); px < Math.round(frameW * 0.9); px += 3) {
                        lum[py * frameW + px] = 25;
                    }
                }
            }
        }
        return { lum, frameW, frameH };
    };

    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.DATA_MATRIX, Z.BarcodeFormat.CODE_128]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);

    const multi = new Z.MultiFormatReader();
    multi.setHints(hints);
    const dmHints = new Map();
    dmHints.set(Z.DecodeHintType.TRY_HARDER, true);
    const dm = new Z.DataMatrixReader();

    // 1. MultiFormatReader.decodeWithState keeps hints across multiple frames
    const normal = makeFrame({ frameW: 640, frameH: 640, scale: 8, offsetX: 200, offsetY: 200 });
    const src1 = new Z.RGBLuminanceSource(normal.lum, normal.frameW, normal.frameH);
    const res1 = multi.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(src1)));
    assert.equal(res1.getText(), payload);
    multi.reset();

    // 2. Small DataMatrix (scale=3) with decodeWithState after reset()
    const small = makeFrame({ frameW: 640, frameH: 640, scale: 3, offsetX: 280, offsetY: 280 });
    const src2 = new Z.RGBLuminanceSource(small.lum, small.frameW, small.frameH);
    const res2 = multi.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(src2)));
    assert.equal(res2.getText(), payload);
    multi.reset();

    // 3. Side-by-side label: DataMatrix on left, text bars on right (cropped left-shifted view)
    const label = makeFrame({ frameW: 640, frameH: 480, scale: 5, offsetX: 90, offsetY: 165, rightTextNoise: true });
    // Crop left-shifted square (simulating Pass 3 in codeScannerModal)
    const cropSize = 240;
    const cropLum = new Uint8ClampedArray(cropSize * cropSize);
    for (let y = 0; y < cropSize; y++) {
        for (let x = 0; x < cropSize; x++) {
            cropLum[y * cropSize + x] = label.lum[(120 + y) * label.frameW + (40 + x)];
        }
    }
    const src3 = new Z.RGBLuminanceSource(cropLum, cropSize, cropSize);
    const res3 = dm.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src3)), dmHints);
    assert.equal(res3.getText(), payload);
    dm.reset();

    // 4. Inverted (light modules on dark background) via InvertedLuminanceSource
    const inv = makeFrame({ frameW: 480, frameH: 480, scale: 6, offsetX: 160, offsetY: 160, invert: true });
    const src4 = new Z.InvertedLuminanceSource(new Z.RGBLuminanceSource(inv.lum, inv.frameW, inv.frameH));
    const res4 = dm.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src4)), dmHints);
    assert.equal(res4.getText(), payload);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'src', 'js', 'codeScannerModal.js')));
});

test('Scanner UI & sidebar follow English-only, generic scanner wording, and clean sidebar/import layout', () => {
    const fs = require('node:fs');

    const codeScannerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'codeScannerModal.js'), 'utf8');
    const scanRouterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'scanRouter.js'), 'utf8');
    const importerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'projectFieldImporter.js'), 'utf8');
    const qrModalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'templateQrModal.js'), 'utf8');
    const createTabHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'tabs', 'create-project-tab.html'), 'utf8');
    const sidebarHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'sidebars', 'left-sidebar.html'), 'utf8');
    const settingsHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'modals', 'settings-modal.html'), 'utf8');

    // No German UI strings in scanner / importer / ZPL hint
    const germanPatterns = [/Kamera/, /Erkannt:/, /Abbrechen/, /Schließen/, /Initialisiere/, /Formate:/, /Handscanner/, /Druckt Code/];
    for (const pat of germanPatterns) {
        assert.equal(pat.test(codeScannerSrc), false, `Unexpected German string ${pat} in codeScannerModal.js`);
        assert.equal(pat.test(scanRouterSrc), false, `Unexpected German string ${pat} in scanRouter.js`);
        assert.equal(pat.test(importerSrc), false, `Unexpected German string ${pat} in projectFieldImporter.js`);
        assert.equal(pat.test(qrModalSrc), false, `Unexpected German string ${pat} in templateQrModal.js`);
    }

    // No Zebra branding in generic scan inputs/settings/router (ZPL printer modal excluded)
    assert.equal(/zebra/i.test(createTabHtml), false, 'Start screen scan bar must stay scanner-brand agnostic');
    assert.equal(/zebra/i.test(scanRouterSrc), false, 'scanRouter must stay scanner-brand agnostic');
    assert.equal(/zebra/i.test(settingsHtml), false, 'settings-modal.html must stay scanner-brand agnostic');

    // Sidebar header stays clean (no redundant #headerScanCodeBtn) and camera icon opens camera directly
    assert.equal(sidebarHtml.includes('headerScanCodeBtn'), false);
    assert.ok(sidebarHtml.includes('placeholder="🔍 Search or scan..."'));
    assert.ok(sidebarHtml.includes('onclick="templateManager.openTemplateScanner()"'));

    // Project field importer table avoids AI sparkles and uses clear Action badges
    assert.equal(importerSrc.includes('✨'), false);
    assert.equal(importerSrc.includes('Empty field'), false);
    assert.ok(importerSrc.includes('(empty)'));
    assert.ok(importerSrc.includes('>Fill<'));
    assert.ok(importerSrc.includes("'Replace'"));
});

test('projectResolver extracts template refs, resolves original template (UUID or id/name fallback), and selects project in Discover', async (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });

    const tplUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const projUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const actions = [];

    // 1. Placeholder template names are ignored cleanly
    assert.equal(projectResolver.extractTemplateRef({
        metadata: { template: { name: 'Unknown Template' } }
    }), null);

    // 2. Resolves by template UUID when present
    global.window = {
        metafoldTemplateUuid: templateUuid,
        switchMainTab(tab) { actions.push({ fn: 'switchMainTab', tab }); },
        templateManager: {
            templates: [{ id: 'tpl_local', name: 'Confocal Standard', category: 'category1' }],
            groupTemplates: [{ id: 'tpl_grp', name: 'Group Flow', category: 'category2' }],
            currentTemplate: null
        },
        templateResolver: {
            async resolveAndOpen(code) {
                actions.push({ fn: 'templateResolver.resolveAndOpen', code });
                return { success: true, source: 'local_own', template: { uuid: tplUuid, name: 'Remote/UUID Tpl' } };
            },
            selectTemplateObject(tpl) {
                actions.push({ fn: 'templateResolver.selectTemplateObject', name: tpl.name, isOwn: tpl.isOwn });
                return true;
            }
        },
        facetSearch: {
            async openFromUserIndex(silent) {
                actions.push({ fn: 'openFromUserIndex', silent });
                return true;
            },
            selectAndInspectProject(target) {
                actions.push({ fn: 'selectAndInspectProject', target });
                return true;
            }
        }
    };

    const byUuidRes = await projectResolver.resolveAndOpenTemplateForProject({
        metadata: { template: { uuid: tplUuid, name: 'Remote/UUID Tpl' } }
    });
    assert.equal(byUuidRes.success, true);
    assert.ok(actions.some(a => a.fn === 'templateResolver.resolveAndOpen' && a.code === tplUuid));

    // 3. Falls back to local own/group template by id or name when template UUID is absent
    actions.length = 0;
    const byNameRes = await projectResolver.resolveAndOpenTemplateForProject({
        metadata: { template: { name: 'Group Flow' } }
    });
    assert.equal(byNameRes.success, true);
    assert.equal(byNameRes.source, 'local_group');
    assert.ok(actions.some(a => a.fn === 'templateResolver.selectTemplateObject' && a.name === 'Group Flow'));

    // 4. revealInDiscover opens user index and calls selectAndInspectProject with uuid/path/name
    actions.length = 0;
    const revealed = await projectResolver.revealInDiscover({
        found: true,
        uuid: projUuid,
        projectDir: 'D:\\Data\\Sample_01',
        projectName: 'Sample_01'
    });
    assert.equal(revealed, true);
    assert.ok(actions.some(a => a.fn === 'switchMainTab' && a.tab === 'discover'));
    assert.ok(actions.some(a => a.fn === 'openFromUserIndex' && a.silent === false));
    assert.ok(actions.some(a =>
        a.fn === 'selectAndInspectProject' &&
        a.target.uuid === projUuid &&
        a.target.path === 'D:\\Data\\Sample_01' &&
        a.target.name === 'Sample_01'
    ));
});

test('projectFieldImporter.computeFieldMatches with preferSourceValues pre-selects source values over template defaults', (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });
    global.window = { metafoldSchema };

    const sourceMetadata = {
        Operator: { type: 'text', value: 'Alice' },
        Laser: { type: 'text', value: '488nm' }
    };
    const template = {
        name: 'Confocal',
        uuid: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        metadata: {
            fieldOrder: ['Operator', 'Laser'],
            fields: {
                Operator: { type: 'text', value: '' },
                Laser: { type: 'text', value: '' }
            }
        }
    };
    // Simulate personal template defaults pre-filling the form
    const currentValues = {
        Operator: 'Tom',
        Laser: '488nm'
    };

    const normalRes = projectFieldImporter.computeFieldMatches(sourceMetadata, template, currentValues);
    const opNormal = normalRes.matches.find(m => m.fieldKey === 'Operator');
    assert.equal(opNormal.selected, false, 'Default import mode keeps non-empty default unchecked');

    const reuseRes = projectFieldImporter.computeFieldMatches(sourceMetadata, template, currentValues, { preferSourceValues: true });
    const opReuse = reuseRes.matches.find(m => m.fieldKey === 'Operator');
    const laserReuse = reuseRes.matches.find(m => m.fieldKey === 'Laser');
    assert.equal(opReuse.selected, true, 'Reuse mode pre-selects source value over template defaults');
    assert.equal(laserReuse.unchanged, true);
    assert.equal(laserReuse.selected, false);
});

test('projectResolver.resolveFromFolder and startScreen handle MetaFold projects, ordinary folders, and dropped metadata files', async (t) => {
    const origWindow = global.window;
    t.after(() => {
        global.window = origWindow;
    });

    const projUuid = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const events = [];

    global.window = {
        metafoldTemplateUuid: templateUuid,
        projectResolver,
        switchMainTab(tab) { events.push({ fn: 'switchMainTab', tab }); },
        app: {
            showError(msg) { events.push({ fn: 'showError', msg }); },
            showSuccess(msg) { events.push({ fn: 'showSuccess', msg }); }
        },
        projectManager: {
            folderContext: null,
            setFolderContext(ctx) {
                this.folderContext = { active: true, ...ctx };
                events.push({ fn: 'setFolderContext', ctx });
            },
            clearFolderContext() {
                this.folderContext = null;
                events.push({ fn: 'clearFolderContext' });
            }
        },
        scanRouter: {
            openProjectActionsModal(resolved) {
                events.push({ fn: 'openProjectActionsModal', resolved });
            }
        },
        electronAPI: {
            getPathForFile(file) { return file.path || ''; },
            async listDirectory(dir) {
                if (dir === 'D:\\Lab\\Exp_01') {
                    return [{ name: 'Exp_01-metadata.json', isFile: true, isDirectory: false }];
                }
                if (dir === 'D:\\Lab\\Raw_Images') {
                    return [{ name: 'image01.tif', isFile: true, isDirectory: false }];
                }
                throw new Error('ENOTDIR');
            },
            async readFile(filePath) {
                if (filePath === 'D:\\Lab\\Exp_01\\Exp_01-metadata.json') {
                    return JSON.stringify({
                        metafold_project_id: projUuid,
                        projectName: 'Exp_01',
                        template: { name: 'Confocal Standard' }
                    });
                }
                throw new Error('ENOENT');
            }
        }
    };

    // 1. MetaFold project folder -> opens project actions modal
    const projRes = await startScreen.handleFolder('D:\\Lab\\Exp_01');
    assert.equal(projRes.success, true);
    assert.equal(projRes.action, 'project_actions');
    assert.equal(projRes.project.uuid, projUuid);
    assert.ok(events.some(e => e.fn === 'openProjectActionsModal' && e.resolved.projectName === 'Exp_01'));

    // 2. Ordinary folder -> sets folderContext
    events.length = 0;
    const folderRes = await startScreen.handleFolder('D:\\Lab\\Raw_Images');
    assert.equal(folderRes.success, true);
    assert.equal(folderRes.action, 'folder_selected');
    assert.ok(events.some(e => e.fn === 'setFolderContext' && e.ctx.dir === 'D:\\Lab\\Raw_Images' && e.ctx.name === 'Raw_Images'));

    // 3. Dropped -metadata.json file maps to its parent folder
    events.length = 0;
    const dropFileRes = await startScreen.handleDrop({ files: [{ path: 'D:\\Lab\\Exp_01\\Exp_01-metadata.json' }] });
    assert.equal(dropFileRes.success, true);
    assert.equal(dropFileRes.action, 'project_actions');

    // 4. Dropped non-folder file produces friendly error
    events.length = 0;
    const badDrop = await startScreen.handleDrop({ files: [{ path: 'D:\\Lab\\notes.txt' }] });
    assert.equal(badDrop.success, false);
    assert.ok(events.some(e => e.fn === 'showError' && /folder/i.test(e.msg)));
});

test('Start screen and project actions modal expose clickable drop zone, icon buttons, and template-style SVGs', () => {
    const fs = require('node:fs');
    const createTabHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'tabs', 'create-project-tab.html'), 'utf8');
    const scanRouterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'scanRouter.js'), 'utf8');

    // Clickable drop zone with prominent folder badge & derived chip container
    assert.ok(createTabHtml.includes('id="mfStartDropZone"'));
    assert.ok(createTabHtml.includes('id="mfStartDerivedChip"'));
    assert.ok(createTabHtml.includes('role="button"'));
    assert.ok(createTabHtml.includes('window.startScreen.chooseFolder()'));
    assert.ok(createTabHtml.includes('class="mf-dropzone-icon-wrap"'));

    // Proper action buttons with viewBox="0 0 16 16" stroke SVGs
    assert.ok(createTabHtml.includes('id="startScanCodeBtn"'));
    assert.ok(createTabHtml.includes('id="startBrowseProjectsBtn"'));
    assert.ok(createTabHtml.includes('<span>Scan code</span>'));
    assert.ok(createTabHtml.includes('<span>Browse projects</span>'));

    // Project actions modal: 2 primary tiles (Load & edit, New derived / reuse) + 2 secondary actions (Show in Discover, Extend project)
    const primaryIconMatches = scanRouterSrc.match(/class="mf-quick-action-icon"/g) || [];
    assert.equal(primaryIconMatches.length, 2, 'Primary project actions (Load & edit, New derived / reuse) should render 2 prominent icon tiles');
    const secondaryBtnMatches = scanRouterSrc.match(/class="mf-quick-secondary-btn"/g) || [];
    assert.equal(secondaryBtnMatches.length, 2, 'Secondary project actions (Show in Discover, Extend project) should render 2 compact buttons');
    assert.ok(scanRouterSrc.includes('id="mfProjActLoadBtn"'));
    assert.ok(scanRouterSrc.includes('id="mfProjActDeriveBtn"'));
    assert.ok(scanRouterSrc.includes('id="mfProjActDiscoverBtn"'));
    assert.ok(scanRouterSrc.includes('id="mfProjActExtendBtn"'));
});

test('projectFieldImporter.addDerivedFromFieldToOpenTemplate adds canonical derived_from field cleanly and preserves values', () => {
    const template = {
        id: 'tpl_gel',
        name: 'Gel Electrophoresis',
        type: 'experiment',
        metadata: {
            fields: {
                gel_percent: { type: 'number', label: 'Gel %', value: 1.5 }
            },
            fieldOrder: ['gel_percent']
        }
    };

    let renderCalls = 0;
    const prevWindow = global.window;
    global.window = {
        templateManager: { currentTemplate: template },
        experimentForm: {
            render: () => { renderCalls++; }
        }
    };

    try {
        const key1 = projectFieldImporter.addDerivedFromFieldToOpenTemplate();
        assert.equal(key1, 'derived_from');
        assert.equal(renderCalls, 1);
        assert.equal(template.metadata.fields.derived_from.type, 'derived_from');
        assert.ok(template.metadata.fieldOrder.includes('derived_from'));

        // Idempotent: calling again does not re-render or duplicate
        const key2 = projectFieldImporter.addDerivedFromFieldToOpenTemplate();
        assert.equal(key2, 'derived_from');
        assert.equal(renderCalls, 1);
        assert.equal(template.metadata.fieldOrder.filter(k => k === 'derived_from').length, 1);

        // Now computeFieldMatches detects the newly added derived_from field
        const matchRes = projectFieldImporter.computeFieldMatches(
            { metadata: { gel_percent: { value: 2.0, type: 'number' } } },
            template,
            {},
            { preferSourceValues: true }
        );
        assert.equal(matchRes.derivedFromFieldKey, 'derived_from');
    } finally {
        global.window = prevWindow;
    }
});

test('projectFieldImporter.buildDraftTemplateFromProject extracts groups & fields, resets project-unique values, and respects derived_from opt-in', () => {
    const projUuid = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
    const resolved = {
        found: true,
        uuid: projUuid,
        projectName: 'Confocal_Run_04',
        projectDir: 'D:\\Microscopy\\Confocal_Run_04',
        source: 'disk',
        metadata: {
            schemaVersion: '0.1',
            schemaType: 'metafold-project-metadata',
            metafold_project_id: projUuid,
            projectName: 'Confocal_Run_04',
            provenance: { creator: { username: 'alice' } },
            metafold_integration: { external_links: { elabftw: 'https://elab.local/1' } },
            'System.ProjectAbsolutePath': 'D:\\Microscopy\\Confocal_Run_04',
            id_anchor: { type: 'id_anchor', label: 'Sample ID', value: 'S-04' },
            notes_markdown: { type: 'notes', label: 'Notes', value: 'Old run note' },
            Microscopy: {
                objective: { type: 'dropdown', label: 'Objective', value: '63x Oil', options: ['20x', '63x Oil'] },
                laser_power: { type: 'number', label: 'Laser Power', value: 12, unit: '%' }
            },
            OptionalGroup: {
                empty_note: { type: 'text', label: 'Empty Note', value: '' }
            },
            operator: { type: 'text', label: 'Operator', value: 'Thomas' }
        }
    };

    // 1. Default with linkDerivedFrom = true: keeps all fields, resets project-unique values, auto-adds derived_from
    const builtLinked = projectFieldImporter.buildDraftTemplateFromProject(resolved, {
        linkDerivedFrom: true,
        templateName: 'Confocal_Imaging',
        tplRef: { uuid: '11111111-2222-4333-8444-555555555555', name: 'Confocal_Imaging', category: 'category2' }
    });

    assert.equal(builtLinked.template.isProjectDraftTemplate, true);
    assert.equal(builtLinked.template.isLoadedProject, false);
    assert.equal(builtLinked.template.name, 'Confocal_Imaging');
    assert.equal(builtLinked.template.category, 'category2');

    const f = builtLinked.template.metadata.fields;
    assert.equal(f.Microscopy_group?.type, 'group');
    assert.equal(f.objective?.type, 'dropdown');
    assert.deepEqual(f.objective?.options, ['20x', '63x Oil']);
    assert.equal(f.objective?.originalKey, 'objective');
    assert.equal(f.laser_power?.unit, '%');
    assert.equal(f.operator?.value, 'Thomas');

    // Reserved envelope & system keys must never leak into draft template fields
    assert.equal(f.provenance, undefined);
    assert.equal(f.metafold_integration, undefined);
    assert.equal(f.metafold_project_id, undefined);
    assert.equal(f['System.ProjectAbsolutePath'], undefined);

    // Project-unique fields keep structure but reset values
    assert.ok(f.id_anchor);
    assert.equal(f.id_anchor.value, '');
    assert.equal(builtLinked.initialValues.id_anchor, undefined);
    assert.ok(f.notes_markdown);
    assert.equal(f.notes_markdown.value, '');
    assert.equal(builtLinked.initialValues.notes_markdown, undefined);

    // derived_from auto-added and targeted at the source project
    assert.equal(builtLinked.derivedFromFieldKey, 'derived_from');
    assert.equal(f.derived_from?.type, 'derived_from');
    assert.equal(builtLinked.derivedFromLinkTarget?.id, projUuid);
    assert.equal(builtLinked.derivedFromLinkTarget?.name, 'Confocal_Run_04');

    // 2. includedFieldKeys: user can check empty fields (kept empty) and uncheck fields/groups (omitted + empty groups pruned)
    const builtCustom = projectFieldImporter.buildDraftTemplateFromProject(resolved, {
        includedFieldKeys: new Set(['operator', 'empty_note', 'id_anchor']),
        linkDerivedFrom: false
    });
    assert.equal(builtCustom.derivedFromLinkTarget, null);
    assert.equal(builtCustom.template.metadata.fields.derived_from, undefined);
    assert.equal(builtCustom.template.metadata.fields.Microscopy_group, undefined, 'Group with no checked children should be pruned');
    assert.equal(builtCustom.template.metadata.fields.objective, undefined);
    assert.ok(builtCustom.template.metadata.fields.OptionalGroup_group, 'Group with checked empty child should remain');
    assert.ok(builtCustom.template.metadata.fields.empty_note, 'Checked empty field should be included');
    assert.equal(builtCustom.template.metadata.fields.empty_note.value, '');
    assert.equal(builtCustom.initialValues.empty_note, undefined);
    assert.ok(builtCustom.template.metadata.fields.id_anchor, 'Checked project-unique field should be included empty');
    assert.equal(builtCustom.template.metadata.fields.id_anchor.value, '');
    assert.equal(builtCustom.initialValues.operator, 'Thomas');
});

test('Reuse mode start screen, confirmation modal, opaque sticky header, and 1-click Save as Template wiring are present', () => {
    const fs = require('node:fs');
    const createTabHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'tabs', 'create-project-tab.html'), 'utf8');
    const startScreenSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'startScreen.js'), 'utf8');
    const scanRouterSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'scanRouter.js'), 'utf8');
    const footerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'tabFooterControl.js'), 'utf8');
    const formSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'experimentForm.js'), 'utf8');
    const componentsCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'css', 'components.css'), 'utf8');

    assert.ok(createTabHtml.includes('id="mfStartDefaultView"'));
    assert.ok(startScreenSrc.includes('mf-start-reuse-panel'));
    assert.ok(startScreenSrc.includes('Map into an existing template'));
    assert.ok(startScreenSrc.includes('Reuse all project fields'));
    assert.ok(startScreenSrc.includes('id="mfStartReuseAllFieldsBtn">Reuse</button>'));
    assert.ok(startScreenSrc.includes('mfStartReuseAllFieldsBtn'));
    assert.ok(scanRouterSrc.includes("'mfReuseAllFieldsModal'"));
    assert.ok(footerSrc.includes('isProjectDraftTemplate'));
    assert.ok(footerSrc.includes('Save as Template'));
    assert.ok(formSrc.includes('saveDraftAsTemplate'));
    assert.ok(componentsCss.includes('background: #29293e;'));
    assert.ok(componentsCss.includes('border-collapse: separate;'));
});
