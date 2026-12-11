const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const templateFieldLibrary = require(path.join(ROOT_DIR, 'src', 'js', 'templateFieldLibrary.js'));

const sampleOwnTemplates = [
    {
        id: 'tpl_confocal',
        uuid: '11111111-2222-4333-8444-555555555555',
        name: 'Confocal Setup',
        createdBy: 'Thomas',
        type: 'experiment',
        metadata: {
            fields: {
                operator: { type: 'text', label: 'Operator', value: 'Thomas', defaultValue: 'Thomas', required: true },
                Microscopy_group: { type: 'group', label: 'Microscopy', description: 'Imaging settings' },
                objective: {
                    type: 'dropdown',
                    label: 'Objective',
                    value: '63x Oil',
                    defaultValue: '63x Oil',
                    options: ['10x Air', '40x Water', '63x Oil'],
                    term: { label: 'objective', uri: 'http://purl.obolibrary.org/obo/FBbi_00000246', ontology: 'FBbi' }
                },
                laser_power: { type: 'number', label: 'Laser Power', value: 15, defaultValue: 15, min: 0, max: 100, unit: '%' }
            },
            fieldOrder: ['operator', 'Microscopy_group', 'objective', 'laser_power']
        }
    },
    {
        id: 'tpl_sample_prep',
        uuid: '22222222-3333-4444-8555-666666666666',
        name: 'Sample Prep',
        createdBy: 'Thomas',
        type: 'experiment',
        metadata: {
            fields: {
                fluorophores: {
                    type: 'multicheckbox',
                    label: 'Fluorophores',
                    value: ['GFP', 'DAPI'],
                    options: ['DAPI', 'GFP', 'mCherry', 'Alexa647']
                }
            },
            fieldOrder: ['fluorophores']
        }
    },
    {
        id: 'tpl_folder_only',
        uuid: '33333333-4444-4555-8666-777777777777',
        name: 'Empty Folder Template',
        createdBy: 'Thomas',
        type: 'folders',
        structure: 'Raw/\nProcessed/'
    }
];

const sampleSharedTemplates = [
    {
        id: 'tpl_shared_cryo',
        uuid: '44444444-5555-4666-8777-888888888888',
        name: 'CryoEM Standard',
        createdBy: 'Alice',
        type: 'experiment',
        metadata: {
            fields: {
                grid_type: { type: 'dropdown', label: 'Grid Type', value: 'Quantifoil', options: ['Quantifoil', 'C-Flat'] }
            },
            fieldOrder: ['grid_type']
        }
    }
];

test('extractTemplateSections extracts pure schema definitions without copying stored values or defaults', () => {
    const res = templateFieldLibrary.extractTemplateSections(sampleOwnTemplates[0]);
    assert.equal(res.totalFieldCount, 3);
    assert.equal(res.sections.length, 2);

    const topField = res.sections[0];
    assert.equal(topField.kind, 'field');
    assert.equal(topField.key, 'operator');
    assert.equal(topField.required, true);
    assert.equal(topField.value, undefined, 'Stored field value must NOT be copied');
    assert.equal(topField.defaultValue, undefined, 'Stored defaultValue must NOT be copied');

    const groupSec = res.sections[1];
    assert.equal(groupSec.kind, 'group');
    assert.equal(groupSec.label, 'Microscopy');
    assert.equal(groupSec.children.length, 2);

    const objField = groupSec.children[0];
    assert.equal(objField.type, 'dropdown');
    assert.deepEqual(objField.options, ['10x Air', '40x Water', '63x Oil']);
    assert.equal(objField.term?.uri, 'http://purl.obolibrary.org/obo/FBbi_00000246');
    assert.equal(objField.value, undefined);

    const numField = groupSec.children[1];
    assert.equal(numField.min, 0);
    assert.equal(numField.max, 100);
    assert.equal(numField.unit, '%');
    assert.equal(numField.value, undefined);
});

test('extractTemplateCatalog excludes currently edited template, filters by scope, and searches across templates, groups, fields, and options', () => {
    // 1. Exclude currently edited template (Confocal Setup)
    const allExcludingConfocal = templateFieldLibrary.extractTemplateCatalog(
        sampleOwnTemplates,
        sampleSharedTemplates,
        { excludeTemplate: sampleOwnTemplates[0], scope: 'all' }
    );
    const names = allExcludingConfocal.map(t => t.templateName);
    assert.equal(names.includes('Confocal Setup'), false, 'Currently edited template must be excluded');
    assert.equal(names.includes('Empty Folder Template'), false, 'Templates without metadata fields must be excluded');
    assert.deepEqual(names, ['Sample Prep', 'CryoEM Standard']);

    // 2. Scope filtering (own vs shared)
    const ownOnly = templateFieldLibrary.extractTemplateCatalog(sampleOwnTemplates, sampleSharedTemplates, { scope: 'own' });
    assert.deepEqual(ownOnly.map(t => t.templateName), ['Confocal Setup', 'Sample Prep']);

    const sharedOnly = templateFieldLibrary.extractTemplateCatalog(sampleOwnTemplates, sampleSharedTemplates, { scope: 'shared' });
    assert.deepEqual(sharedOnly.map(t => t.templateName), ['CryoEM Standard']);

    // 3. Search by dropdown option value ("mCherry")
    const byOption = templateFieldLibrary.extractTemplateCatalog(sampleOwnTemplates, sampleSharedTemplates, { query: 'mcherry' });
    assert.equal(byOption.length, 1);
    assert.equal(byOption[0].templateName, 'Sample Prep');
    assert.equal(byOption[0].matchedFieldCount, 1);

    // 4. Search by group name ("Microscopy") returns the group and all its children
    const byGroup = templateFieldLibrary.extractTemplateCatalog(sampleOwnTemplates, sampleSharedTemplates, { query: 'microscopy' });
    assert.equal(byGroup.length, 1);
    assert.equal(byGroup[0].sections.length, 1);
    assert.equal(byGroup[0].sections[0].kind, 'group');
    assert.equal(byGroup[0].sections[0].children.length, 2);
});

test('computeGroupInsertItems inserts full group cleanly, skips duplicate keys, and detects when group is fully added', () => {
    const { sections } = templateFieldLibrary.extractTemplateSections(sampleOwnTemplates[0]);
    const groupSec = sections[1]; // Microscopy (objective, laser_power)

    // Empty editor -> inserts group header + both fields
    const r1 = templateFieldLibrary.computeGroupInsertItems(groupSec, new Set());
    assert.equal(r1.itemsToInsert.length, 3);
    assert.equal(r1.itemsToInsert[0].type, 'group');
    assert.equal(r1.itemsToInsert[1].key, 'objective');
    assert.equal(r1.itemsToInsert[2].key, 'laser_power');
    assert.equal(r1.skippedCount, 0);

    // Partially added (group + objective already present) -> inserts only laser_power
    const r2 = templateFieldLibrary.computeGroupInsertItems(groupSec, new Set(['group::microscopy', 'objective']));
    assert.equal(r2.itemsToInsert.length, 1);
    assert.equal(r2.itemsToInsert[0].key, 'laser_power');
    assert.equal(r2.skippedCount, 1);
    assert.equal(r2.groupHeaderAlreadyExists, true);

    // Fully added -> inserts nothing
    const r3 = templateFieldLibrary.computeGroupInsertItems(groupSec, new Set(['group::microscopy', 'objective', 'laser_power']));
    assert.equal(r3.itemsToInsert.length, 0);
    assert.equal(r3.skippedCount, 2);
});

test('Template modal Split-View UI, script loading, drag-drop hooks, and Dark/Light CSS are properly wired', () => {
    const modalHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'modals', 'template-modal.html'), 'utf8');
    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'index.html'), 'utf8');
    const editorSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'metadataEditor.js'), 'utf8');
    const modalSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'templateModal.js'), 'utf8');
    const modalsCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'css', 'modals.css'), 'utf8');
    const lightCss = fs.readFileSync(path.join(ROOT_DIR, 'src', 'css', 'light-theme.css'), 'utf8');

    assert.ok(modalHtml.includes('id="mfFieldLibraryPane"'));
    assert.ok(modalHtml.includes('id="toggleFieldLibraryBtn"'));
    assert.ok(modalHtml.includes('From Templates'));
    assert.ok(indexHtml.includes('src="js/templateFieldLibrary.js"'));
    assert.ok(editorSrc.includes('insertFieldDefinition('));
    assert.ok(editorSrc.includes('isDraggingLibraryItem'));
    assert.ok(editorSrc.includes('refreshAddedStates'));
    assert.ok(modalSrc.includes('templateFieldLibrary?.onModalOpen'));
    assert.ok(modalSrc.includes('templateFieldLibrary?.onModalClose'));
    assert.ok(modalSrc.includes('templateFieldLibrary?.onModalTabSwitch'));
    assert.ok(modalsCss.includes('.mf-template-modal-split'));
    assert.ok(modalsCss.includes('min-height: 0;'));
    assert.ok(modalsCss.includes('flex-shrink: 0;'));
    assert.ok(lightCss.includes('.light-mode .mf-field-lib-pane'));
});
