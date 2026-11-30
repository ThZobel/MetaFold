'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs').promises;
const path = require('node:path');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

function createMockDOM() {
    const elements = new Map();

    function makeEl(id, tagName = 'div', props = {}) {
        let _text = props.textContent || '';
        let _innerHtml = props.innerHTML || '';
        const el = {
            id,
            tagName: tagName.toUpperCase(),
            value: props.value !== undefined ? props.value : '',
            checked: props.checked !== undefined ? Boolean(props.checked) : false,
            disabled: Boolean(props.disabled),
            style: { display: props.display || 'block' },
            dataset: {},
            options: [],
            classList: {
                _set: new Set(props.classes || []),
                add(...cls) { cls.forEach(c => this._set.add(c)); },
                remove(...cls) { cls.forEach(c => this._set.delete(c)); },
                contains(c) { return this._set.has(c); }
            },
            get textContent() { return _text; },
            set textContent(v) { _text = String(v ?? ''); _innerHtml = _text; },
            get innerHTML() { return _innerHtml; },
            set innerHTML(v) { _innerHtml = String(v ?? ''); },
            addEventListener() {},
            removeEventListener() {},
            dispatchEvent() { return true; },
            setAttribute(k, v) { this._attrs[k] = String(v); },
            getAttribute(k) { return this._attrs[k] ?? null; },
            _attrs: {},
            querySelector() { return null; },
            querySelectorAll() { return []; },
            appendChild() {},
            remove() {},
            focus() {},
            select() {}
        };
        elements.set(id, el);
        return el;
    }

    makeEl('templateList');
    makeEl('templateInfo');
    makeEl('templateDetails', 'div', { display: 'none' });
    makeEl('templatePlaceholder');
    makeEl('folderPreview');
    makeEl('experimentForm', 'div', { display: 'none' });
    makeEl('templateSearchInput', 'input', { value: '' });
    makeEl('searchStatus', 'div', { display: 'none' });
    makeEl('showSharedTemplates', 'input', { checked: true });
    makeEl('targetPath', 'input', { value: 'D:\\Projects\\Groups' });
    makeEl('projectName', 'input', { value: 'Luschnig' });
    makeEl('elabftwProjectCategory', 'input', { value: '' });
    makeEl('elabftwFetchNextId', 'input', { checked: false });
    makeEl('templateName', 'input', { value: '' });
    makeEl('templateDescription', 'input', { value: '' });
    makeEl('experimentStructure', 'textarea', { value: '' });
    makeEl('templateCategory', 'select', { value: 'category3' });
    makeEl('templateWriteFilesOnly', 'input', { checked: false });
    makeEl('templateMultipleFolders', 'input', { checked: false });
    makeEl('templateModal', 'div', { display: 'none' });
    makeEl('modalTitle', 'h3', { textContent: '' });

    const document = {
        getElementById: (id) => elements.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag) => makeEl(`__dyn_${Math.random()}`, tag),
        addEventListener() {},
        head: { appendChild() {} },
        body: { focus() {} }
    };

    return { document, elements };
}

function createRuntime(userDir) {
    const { document, elements } = createMockDOM();
    const localStorageMap = new Map();
    const localStorage = {
        getItem: (k) => (localStorageMap.has(k) ? localStorageMap.get(k) : null),
        setItem: (k, v) => localStorageMap.set(k, String(v)),
        removeItem: (k) => localStorageMap.delete(k)
    };

    const windowObj = {
        document,
        localStorage,
        console,
        performance: { now: () => Date.now() },
        setTimeout: (fn) => 0,
        clearTimeout: () => {},
        CustomEvent: class CustomEvent {
            constructor(type, init = {}) {
                this.type = type;
                this.detail = init.detail;
            }
        },
        Event: class Event {
            constructor(type) { this.type = type; }
        },
        dispatchEvent() {},
        userManager: {
            currentUser: 'Admin',
            currentGroup: 'System',
            isEnabled: () => true
        },
        templateTypeManager: {
            currentType: 'category3',
            getCategoryConfig: () => ({ name: 'Action', icon: '⚡', color: '#10b981' })
        },
        settingsManager: {
            get: async () => true,
            set: async () => true
        },
        experimentForm: {
            filenameState: { isSwitchingTemplate: false },
            resetFormForNewTemplate() {
                this.filenameState.isSwitchingTemplate = true;
            },
            render() {
                this.filenameState.isSwitchingTemplate = false;
            }
        },
        electronAPI: {
            getTemplatesDirectory: async () => ({ success: true, directory: userDir }),
            loadAllTemplates: async () => {
                const files = (await fsp.readdir(userDir)).filter(f => f.endsWith('.json'));
                const templates = [];
                for (const file of files) {
                    const fp = path.join(userDir, file);
                    const data = JSON.parse(await fsp.readFile(fp, 'utf8'));
                    data._fileInfo = {
                        ...(data._fileInfo || {}),
                        filename: file,
                        filePath: fp,
                        source: 'file',
                        directory: userDir,
                        stable: true
                    };
                    data.lastFileUpdate = new Date().toISOString();
                    templates.push(data);
                }
                return { success: true, templates };
            },
            loadGroupTemplates: async () => ({ success: true, templates: [] }),
            saveTemplateToFile: async (tpl) => {
                const filename = tpl._fileInfo?.filename || `${tpl.name.toLowerCase().replace(/\s+/g, '_')}.json`;
                const fp = path.join(userDir, filename);
                const toWrite = {
                    ...tpl,
                    _fileInfo: {
                        filename,
                        filePath: fp,
                        savedAt: new Date().toISOString(),
                        source: 'file',
                        directory: userDir,
                        stable: true
                    }
                };
                await fsp.writeFile(fp, JSON.stringify(toWrite, null, 2), 'utf8');
                return { success: true, filename, filePath: fp, directory: userDir, uuid: tpl.uuid };
            }
        }
    };

    windowObj.window = windowObj;
    const context = vm.createContext(windowObj);

    for (const rel of ['src/js/shared/templateUuid.js', 'src/js/storage.js', 'src/js/templateManager.js', 'src/js/templateModal.js']) {
        const code = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
        vm.runInContext(code, context, { filename: rel });
    }

    return { window: windowObj, elements };
}

test('Adding folder structure to an existing template persists and updates preview while searching and when not searching', async (t) => {
    const tempDir = path.join(ROOT_DIR, 'temp_files', `tpl_edit_structure_${process.pid}`);
    await fsp.rm(tempDir, { recursive: true, force: true });
    await fsp.mkdir(tempDir, { recursive: true });
    t.after(async () => {
        await fsp.rm(tempDir, { recursive: true, force: true });
    });

    const otherFile = path.join(tempDir, 'alpha.json');
    const groupFile = path.join(tempDir, 'group.json');

    await fsp.writeFile(otherFile, JSON.stringify({
        id: 'tpl_alpha',
        uuid: '11111111-1111-4111-8111-111111111111',
        name: 'Alpha',
        type: 'experiment',
        category: 'category3',
        structure: '',
        createdBy: 'Admin',
        createdByGroup: 'System',
        createdAt: '2026-11-29T12:00:00.000Z',
        metadata: { fields: { Note: { type: 'text', label: 'Note', value: '' } }, fieldOrder: ['Note'], totalFields: 1 }
    }, null, 2));

    await fsp.writeFile(groupFile, JSON.stringify({
        id: 'tpl_group',
        uuid: '29097840-6748-4f49-86f6-8a8d0c566388',
        name: 'Group',
        type: 'experiment',
        category: 'category3',
        structure: '',
        createdBy: 'Admin',
        createdByGroup: 'System',
        createdAt: '2026-11-29T12:04:26.216Z',
        projectDefaults: { targetPath: 'D:\\Projects\\Groups', projectName: 'Luschnig' },
        metadata: {
            fields: {
                Department: { type: 'text', label: 'Department', value: '', defaultValue: 'Biologie', required: false, position: 1 }
            },
            fieldOrder: ['Department'],
            totalFields: 1
        }
    }, null, 2));

    const { window, elements } = createRuntime(tempDir);
    await window.storage.initFileStorage();
    await window.templateManager.init();

    // 1. User searches for "Group" so searchState.results = [Group] (index 0 in search, index 1 in allTemplates)
    window.templateManager.performSearch('Group');
    assert.equal(window.templateManager.searchState.isSearching, true);
    assert.equal(window.templateManager.getFilteredTemplates().length, 1);

    // Select Group from search results
    window.templateManager.select(0);
    assert.equal(window.templateManager.currentTemplate.name, 'Group');
    assert.equal(elements.get('folderPreview').textContent, 'No structure defined');

    // 2. Edit Group in templateModal to add folder structure "Member/"
    window.metadataEditor = {
        collectMetadata: () => ({
            fields: {
                Department: { type: 'text', label: 'Department', value: '', required: false, position: 1 }
            },
            fieldOrder: ['Department'],
            totalFields: 1
        }),
        clearFields() {},
        loadMetadataIntoEditor() {}
    };

    const editingIndex = window.templateManager.templates.findIndex(tpl => tpl.name === 'Group');
    assert.ok(editingIndex >= 0);
    window.templateModal.editingIndex = editingIndex;
    elements.get('templateName').value = 'Group';
    elements.get('templateDescription').value = '';
    elements.get('experimentStructure').value = 'Member/';
    elements.get('templateCategory').value = 'category3';

    await window.templateModal.save();

    // Verify searchState.results was refreshed and is no longer stale
    assert.equal(window.templateManager.searchState.results.length, 1);
    assert.equal(window.templateManager.searchState.results[0].structure, 'Member/');

    // Verify refresh() re-selected Group properly and rendered the new folder structure
    assert.equal(window.templateManager.currentTemplate.name, 'Group');
    assert.equal(window.templateManager.currentTemplate.structure, 'Member/');
    assert.ok(elements.get('folderPreview').innerHTML.includes('Member'), 'folderPreview should immediately show Member');

    // Verify existing defaultValue on Department was preserved by templateModal.save()
    assert.equal(window.templateManager.currentTemplate.metadata.fields.Department.defaultValue, 'Biologie');

    // Verify clicking Group off and back on from search results + auto-saving defaults keeps structure on disk
    window.templateManager.select(0); // toggle deselect
    assert.equal(window.templateManager.currentTemplate, null);
    window.templateManager.select(0); // select again from search results
    assert.equal(window.templateManager.currentTemplate.structure, 'Member/');

    await window.templateManager.saveCurrentTemplateWithElabFTWCategory();
    const savedOnDisk = JSON.parse(await fsp.readFile(groupFile, 'utf8'));
    assert.equal(savedOnDisk.structure, 'Member/');
    assert.equal(savedOnDisk.metadata.fields.Department.defaultValue, 'Biologie');

    // 3. Also verify non-search mode: refresh() re-selects updated template instead of toggling deselect
    window.templateManager.clearSearch();
    const normalIndex = window.templateManager.getFilteredTemplates().findIndex(tpl => tpl.name === 'Group');
    assert.ok(normalIndex >= 0);
    window.templateManager.selectedIndex = -1;
    window.templateManager.select(normalIndex);
    assert.equal(window.templateManager.currentTemplate.name, 'Group');

    elements.get('experimentStructure').value = 'Member/\n  Subfolder/';
    window.templateModal.editingIndex = window.templateManager.templates.findIndex(tpl => tpl.name === 'Group');
    await window.templateModal.save();

    assert.ok(window.templateManager.currentTemplate, 'refresh() must NOT toggle-deselect the edited template');
    assert.equal(window.templateManager.currentTemplate.structure, 'Member/\n  Subfolder/');
    assert.ok(elements.get('folderPreview').innerHTML.includes('Subfolder'));
});

test('Filling out template paths, elabFTW toggles, and filename checkboxes does not auto-save; explicit Save Template & Paths persists everything', async (t) => {
    const tempDir = path.join(ROOT_DIR, 'temp_files', `tpl_no_autosave_${process.pid}`);
    await fsp.rm(tempDir, { recursive: true, force: true });
    await fsp.mkdir(tempDir, { recursive: true });
    t.after(async () => {
        await fsp.rm(tempDir, { recursive: true, force: true });
    });

    const groupFile = path.join(tempDir, 'group.json');
    await fsp.writeFile(groupFile, JSON.stringify({
        id: 'tpl_group',
        uuid: '29097840-6748-4f49-86f6-8a8d0c566388',
        name: 'Group',
        type: 'experiment',
        category: 'category3',
        structure: 'Member/',
        createdBy: 'Admin',
        createdByGroup: 'System',
        createdAt: '2026-11-29T12:04:26.216Z',
        projectDefaults: { targetPath: 'D:\\Projects\\Groups', projectName: 'InitialName' },
        integrations: { elabftw: { defaultCategory: '', fetchNextId: false }, elabftwEnabled: false },
        metadata: {
            fields: {
                Department: { type: 'text', label: 'Department', value: '', defaultValue: 'Biologie', required: false, position: 1, useForFilename: false }
            },
            fieldOrder: ['Department'],
            totalFields: 1
        }
    }, null, 2));

    const { window, elements } = createRuntime(tempDir);
    let diskWriteCount = 0;
    const origSave = window.electronAPI.saveTemplateToFile;
    window.electronAPI.saveTemplateToFile = async (...args) => {
        diskWriteCount++;
        return origSave(...args);
    };

    // Load projectManager, sidebarIntegration, and real experimentForm
    const extraElIds = [
        'fullPathPreview', 'rsProjectName', 'onlyIntegrations', 'sendToElabFTW',
        'sendToOMERO', 'sendToRSpace', 'sendToN8n', 'filenamePrefix',
        'filenamePreview', 'filenameLengthWarning', 'experimentFields',
        'saveTemplateBtn', 'successMessage'
    ];
    for (const id of extraElIds) {
        if (!elements.has(id)) {
            const el = window.document.createElement('div');
            el.id = id;
            elements.set(id, el);
        }
    }

    const ctx = vm.createContext(window);
    for (const rel of ['src/js/projectManager.js', 'src/js/sidebarIntegration.js', 'src/js/experimentForm.js']) {
        const code = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
        vm.runInContext(code, ctx, { filename: rel });
    }

    await window.storage.initFileStorage();
    await window.templateManager.init();
    window.templateManager.select(0);

    // 1. Change paths, elabFTW fetchNextId/category, and filename checkbox — NONE should auto-save
    elements.get('targetPath').value = 'D:\\Projects\\TemporaryPath';
    elements.get('projectName').value = 'TemporaryProject';
    window.projectManager.updatePathPreview();

    elements.get('elabftwProjectCategory').value = '42';
    elements.get('elabftwFetchNextId').checked = true;
    window.saveElabFTWCategoryToTemplate();
    window.saveElabFTWFetchNextIdToTemplate();
    window.debounceElabFTWCategorySave();

    window.experimentForm.handleFilenameCheckboxChange('Department', true);

    assert.equal(diskWriteCount, 0, 'No automatic disk writes should happen while filling out a template');
    const diskBeforeExplicitSave = JSON.parse(await fsp.readFile(groupFile, 'utf8'));
    assert.equal(diskBeforeExplicitSave.projectDefaults.projectName, 'InitialName');
    assert.equal(diskBeforeExplicitSave.metadata.fields.Department.useForFilename, false);

    // 2. Explicit "Save Template & Paths" persists paths, integrations, defaults, and useForFilename while keeping structure
    window.experimentForm.validate = () => ({ valid: true });
    window.experimentForm.collectFormValues = () => ({ Department: 'Cell Biology' });
    window.experimentForm.showSaveMessage = () => {};

    await window.experimentForm.saveTemplate();

    assert.equal(diskWriteCount, 1, 'Explicit Save Template & Paths should write to disk once');
    const diskAfterExplicitSave = JSON.parse(await fsp.readFile(groupFile, 'utf8'));
    assert.equal(diskAfterExplicitSave.structure, 'Member/');
    assert.equal(diskAfterExplicitSave.projectDefaults.targetPath, 'D:\\Projects\\TemporaryPath');
    assert.equal(diskAfterExplicitSave.projectDefaults.projectName, 'TemporaryProject');
    assert.equal(diskAfterExplicitSave.integrations.elabftw.defaultCategory, '42');
    assert.equal(diskAfterExplicitSave.integrations.elabftw.fetchNextId, true);
    assert.equal(diskAfterExplicitSave.metadata.fields.Department.defaultValue, 'Cell Biology');
    assert.equal(diskAfterExplicitSave.metadata.fields.Department.useForFilename, true);
});
