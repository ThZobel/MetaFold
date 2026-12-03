const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT_DIR = path.resolve(__dirname, '..');

function loadInlineEditorInMockDom() {
    const mermaidPanel = createPanel('mermaidRightPanelContent');
    const facetPanel = createPanel('facetRightPanelContent');
    const allPanels = [mermaidPanel, facetPanel];

    function createPanel(id) {
        const panel = {
            id,
            isConnected: true,
            dataset: {},
            _html: '',
            _buttons: {},
            set innerHTML(val) {
                this._html = String(val || '');
                // Parse button tags we care about for click/query testing
                this._buttons = {};
                const registerBtn = (key, regex) => {
                    if (regex.test(this._html)) {
                        this._buttons[key] = {
                            onclick: null,
                            dataset: {},
                            click() {
                                if (typeof this.onclick === 'function') this.onclick();
                            }
                        };
                    }
                };
                registerBtn('edit-metadata', /data-mf-panel-btn="edit-metadata"/);
                registerBtn('add-note', /data-mf-panel-btn="add-note"/);
                registerBtn('add-note-inline', /data-mf-panel-btn="add-note-inline"/);
                registerBtn('project-qr', /data-mf-panel-btn="project-qr"/);
                registerBtn('mfEditorCancelBtn', /id="mfEditorCancelBtn"/);
                registerBtn('mfEditorSaveBtn', /id="mfEditorSaveBtn"/);
                registerBtn('mfEditorAddFieldBtn', /id="mfEditorAddFieldBtn"/);
            },
            get innerHTML() {
                return this._html;
            },
            querySelector(sel) {
                if (sel.includes('edit-metadata')) return this._buttons['edit-metadata'] || null;
                if (sel.includes('add-note-inline')) return this._buttons['add-note-inline'] || null;
                if (sel.includes('add-note')) return this._buttons['add-note'] || null;
                if (sel.includes('project-qr')) return this._buttons['project-qr'] || null;
                if (sel === '#mfEditorCancelBtn') return this._buttons['mfEditorCancelBtn'] || null;
                if (sel === '#mfEditorSaveBtn') return this._buttons['mfEditorSaveBtn'] || null;
                if (sel === '#mfEditorAddFieldBtn') return this._buttons['mfEditorAddFieldBtn'] || null;
                return null;
            },
            querySelectorAll() {
                return [];
            },
            addEventListener() {}
        };
        return panel;
    }

    const document = {
        getElementById(id) {
            if (id === 'mermaidRightPanelContent') return mermaidPanel;
            if (id === 'facetRightPanelContent') return facetPanel;
            // Simulate real DOM order: Mermaid (earlier in DOM) before Facet Search
            for (const p of allPanels) {
                if (p._html.includes(`id="${id}"`)) {
                    return p.querySelector(`#${id}`) || { id, panelId: p.id };
                }
            }
            return null;
        },
        querySelectorAll() {
            return [];
        },
        addEventListener() {}
    };

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        document,
        window: null,
        self: null,
        confirm: () => true,
        alert: () => {},
        setTimeout,
        clearTimeout,
        URL
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;

    // Load markdownLite + projectInlineEditor
    const mdSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'shared', 'markdownLite.js'), 'utf8');
    vm.runInNewContext(mdSrc, sandbox);
    const editorSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'projectInlineEditor.js'), 'utf8');
    vm.runInNewContext(editorSrc, sandbox);

    // Load facetSearch.js into the same sandbox
    const facetSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'facetSearch.js'), 'utf8');
    vm.runInNewContext(facetSrc + '\nwindow.facetSearch = facetSearch;', sandbox);

    // Minimal openRightPanel stub returning facetPanel
    sandbox.facetSearch.openRightPanel = () => facetPanel;
    sandbox.facetSearch.masterData = [];
    sandbox.facetSearch._getActionIcons = () => ({
        folder: '', edit: '', addNote: '', qr: '', readme: '', omero: '', elabftw: '', rspace: ''
    });

    return { sandbox, mermaidPanel, facetPanel, document };
}

test('Edit Metadata works independently in both Mermaid Visualization and Facet Search panels', () => {
    const { sandbox, mermaidPanel, facetPanel } = loadInlineEditorInMockDom();
    const { facetSearch, projectInlineEditor } = sandbox;

    const projA = {
        name: 'Project_Mermaid',
        path: 'D:\\Projects\\Project_Mermaid',
        metafold_project_id: '11111111-2222-4333-8444-555555555555',
        metadata: {
            Sample: { label: 'Sample', type: 'text', value: 'A1' }
        }
    };
    const projB = {
        name: 'Project_Facet',
        path: 'D:\\Projects\\Project_Facet',
        metafold_project_id: '22222222-2222-4333-8444-555555555555',
        metadata: {
            Sample: { label: 'Sample', type: 'text', value: 'B1' }
        }
    };
    facetSearch.masterData = [projA, projB];

    // 1. Render Mermaid details panel FIRST (earlier in DOM), then Facet Search panel (later in DOM)
    facetSearch.showProjectDetails(projA, { targetContentEl: mermaidPanel });
    facetSearch.showProjectDetails(projB);

    // Verify custom container (Mermaid) does NOT emit duplicate facetBtn* IDs
    assert.equal(mermaidPanel.innerHTML.includes('id="facetBtnEditMetadata"'), false, 'Mermaid panel must not duplicate facetBtnEditMetadata ID');
    assert.equal(facetPanel.innerHTML.includes('id="facetBtnEditMetadata"'), true, 'Facet Search panel retains facetBtnEditMetadata ID');

    // 2. Click Edit Metadata in Facet Search (previously broken when Mermaid panel was populated!)
    const facetEditBtn = facetPanel.querySelector('[data-mf-panel-btn="edit-metadata"]');
    assert.ok(facetEditBtn && typeof facetEditBtn.onclick === 'function', 'Facet Search Edit Metadata button must have onclick bound');
    facetEditBtn.click();

    assert.equal(projectInlineEditor.isEditing, true);
    assert.ok(facetPanel.innerHTML.includes('Edit Project Metadata'), 'Inline editor must render inside Facet Search panel');
    assert.equal(mermaidPanel.innerHTML.includes('Edit Project Metadata'), false, 'Mermaid panel must remain untouched');

    // Cancel restores Facet Search panel
    facetPanel.querySelector('#mfEditorCancelBtn').click();
    assert.equal(projectInlineEditor.isEditing, false);
    assert.ok(facetPanel.innerHTML.includes('Project_Facet'), 'Cancel must restore Facet Search details view');

    // 3. Click Edit Metadata in Mermaid Visualization (previously rendered into hidden Facet panel!)
    const mermaidEditBtn = mermaidPanel.querySelector('[data-mf-panel-btn="edit-metadata"]');
    assert.ok(mermaidEditBtn && typeof mermaidEditBtn.onclick === 'function', 'Mermaid Edit Metadata button must have onclick bound');
    mermaidEditBtn.click();

    assert.equal(projectInlineEditor.isEditing, true);
    assert.ok(mermaidPanel.innerHTML.includes('Edit Project Metadata'), 'Inline editor must render inside Mermaid panel');
    assert.equal(facetPanel.innerHTML.includes('Edit Project Metadata'), false, 'Facet Search panel must remain untouched');

    // Cancel restores Mermaid panel
    mermaidPanel.querySelector('#mfEditorCancelBtn').click();
    assert.equal(projectInlineEditor.isEditing, false);
    assert.ok(mermaidPanel.innerHTML.includes('Project_Mermaid'), 'Cancel must restore Mermaid details view');
});

test('Visualize tab hides left sidebar for full-window layout and Knowledge Graph reuses Mermaid right details panel', () => {
    const globalHandlersSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'globalHandlers.js'), 'utf8');
    const vizManagerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'js', 'visualizationManager.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'css', 'components-extra.css'), 'utf8');
    const vizTabHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'tabs', 'visualize-data-tab.html'), 'utf8');

    // 1. Verify CSS full-window rules and Facet Search back button
    assert.ok(cssSrc.includes('body.visualize-mode .main-content'), 'CSS should expand main-content to full width in visualize mode');
    assert.ok(cssSrc.includes('body.visualize-mode .visualization-container'), 'CSS should expand visualization-container to full height');
    assert.ok(vizTabHtml.includes('🔍 Facet Search'), 'Visualize header should include a quick return button to Facet Search');

    // 2. Verify switchMainTab toggles left & right sidebars, body.visualize-mode, and calls sidebarResizeManager
    const switchStart = globalHandlersSrc.indexOf('window.switchMainTab = function (tabName) {');
    const switchEnd = globalHandlersSrc.indexOf('// =================== TEMPLATE MODAL MANAGEMENT ===================');
    const showSidebarStart = globalHandlersSrc.indexOf('window.showProjectMetadataInSidebar = function (projectPath) {');
    const showSidebarEnd = globalHandlersSrc.indexOf('    if (!project) {', showSidebarStart);
    assert.ok(switchStart >= 0 && switchEnd > switchStart);
    assert.ok(showSidebarStart >= 0 && showSidebarEnd > showSidebarStart);

    const classes = new Set();
    const vizTabClasses = new Set();
    const createTabClasses = new Set(['active']);
    const leftSidebar = { style: { display: '' } };
    const rightSidebar = { style: { display: '' } };
    const vizRightPanelContent = { id: 'mermaidRightPanelContent', innerHTML: '' };
    let resizeCalls = 0;
    let routedPath = null;

    const elements = {
        leftSidebar: leftSidebar,
        'left-sidebar-container': leftSidebar,
        'right-sidebar-container': rightSidebar,
        visualizeTabContent: {
            classList: {
                add: (c) => vizTabClasses.add(c),
                remove: (c) => vizTabClasses.delete(c),
                contains: (c) => vizTabClasses.has(c)
            }
        },
        createTabContent: {
            classList: {
                add: (c) => createTabClasses.add(c),
                remove: (c) => createTabClasses.delete(c),
                contains: (c) => createTabClasses.has(c)
            }
        },
        mermaidRightPanelContent: vizRightPanelContent
    };

    const sandbox = {
        console: { log: () => {}, warn: () => {}, error: () => {} },
        setTimeout: () => {},
        document: {
            body: {
                classList: {
                    toggle: (c, force) => { if (force) classes.add(c); else classes.delete(c); },
                    contains: (c) => classes.has(c)
                }
            },
            getElementById: (id) => elements[id] || null,
            querySelectorAll: () => []
        },
        window: null
    };
    sandbox.window = sandbox;
    sandbox.sidebarResizeManager = { updateMainContentWidth: () => { resizeCalls++; } };
    sandbox.visualizationManager = {
        init: () => {},
        showProjectDetailsByPath: (p) => { routedPath = p; return true; }
    };

    const snippet = [
        globalHandlersSrc.slice(switchStart, switchEnd),
        globalHandlersSrc.slice(showSidebarStart, showSidebarEnd) + '\n};'
    ].join('\n');
    vm.runInNewContext(snippet, sandbox);

    // Switch to visualize -> both sidebars hidden, body.visualize-mode set, resize updated
    sandbox.switchMainTab('visualize');
    assert.equal(leftSidebar.style.display, 'none', 'Left sidebar must be hidden in Visualize tab');
    assert.equal(rightSidebar.style.display, 'none', 'Right sidebar must be hidden in Visualize tab');
    assert.equal(classes.has('visualize-mode'), true, 'body.visualize-mode must be active');
    assert.equal(resizeCalls, 1, 'sidebarResizeManager.updateMainContentWidth must run');

    // Clicking a node in Knowledge Graph / Lineage Tree calls showProjectMetadataInSidebar -> routed to right details panel
    sandbox.showProjectMetadataInSidebar('D:\\Projects\\Folder_test');
    assert.equal(routedPath, 'D:\\Projects\\Folder_test', 'showProjectMetadataInSidebar must route to visualizationManager.showProjectDetailsByPath in Visualize tab');

    // Switch back to create -> left & right sidebars restored
    sandbox.switchMainTab('create');
    assert.equal(leftSidebar.style.display, '', 'Left sidebar must be restored when leaving Visualize tab');
    assert.equal(rightSidebar.style.display, '', 'Right sidebar must be restored when leaving Visualize tab');
    assert.equal(classes.has('visualize-mode'), false, 'body.visualize-mode must be cleared');
    assert.equal(resizeCalls, 2);

    // 3. Verify Knowledge Graph and Lineage Tree reuse _renderRightDetailsPanelHtml
    assert.ok(vizManagerSrc.includes('_renderRightDetailsPanelHtml('), 'visualizationManager must define shared _renderRightDetailsPanelHtml helper');
    const kgBlock = vizManagerSrc.slice(
        vizManagerSrc.indexOf('renderKnowledgeGraphVisualization(data) {'),
        vizManagerSrc.indexOf('renderLineageTreeVisualization(data) {')
    );
    const ltBlock = vizManagerSrc.slice(
        vizManagerSrc.indexOf('renderLineageTreeVisualization(data) {'),
        vizManagerSrc.indexOf('renderKnowledgeGraph(data) {')
    );
    assert.ok(kgBlock.includes('this._renderRightDetailsPanelHtml('), 'Knowledge Graph must reuse shared right details panel');
    assert.ok(ltBlock.includes('this._renderRightDetailsPanelHtml('), 'Lineage Tree must reuse shared right details panel');
});
