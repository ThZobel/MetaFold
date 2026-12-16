'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const templateUuid = require(path.join(ROOT_DIR, 'src', 'js', 'shared', 'templateUuid.js'));
const projectResolver = require(path.join(ROOT_DIR, 'src', 'js', 'projectResolver.js'));
const projectHistoryManager = require(path.join(ROOT_DIR, 'src', 'js', 'projectHistoryManager.js'));

function createFakeElement(id) {
    const attrs = new Map();
    const classes = new Set();
    return {
        id,
        style: {},
        innerHTML: '',
        textContent: '',
        value: '',
        classList: {
            add: (...cls) => cls.forEach(c => classes.add(c)),
            remove: (...cls) => cls.forEach(c => classes.delete(c)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (classes.has(c)) { classes.delete(c); return false; }
                    classes.add(c); return true;
                }
                if (force) classes.add(c); else classes.delete(c);
                return Boolean(force);
            },
            contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null
    };
}

test('projectHistoryManager.getRecentProjects sorts descending by updated_at / created_at with fs fallbacks and caps at 15', () => {
    const projects = [];
    for (let i = 1; i <= 18; i++) {
        const day = String(i).padStart(2, '0');
        projects.push({
            name: `Proj_${day}`,
            path: `D:\\Data\\Proj_${day}`,
            created: `2026-01-${day}T09:00:00.000Z`,
            modified: `2026-01-${day}T10:00:00.000Z`
        });
    }

    // Older fs modified date, but newest explicit `updated_at` -> must rank #1
    projects[0].updated_at = '2026-06-15T14:30:00.000Z';
    projects[0].created_at = '2026-01-01T09:00:00.000Z';

    // Explicit `System.LastUpdatedAt` object inside metadata -> must rank #2
    projects[1].metadata = {
        'System.LastUpdatedAt': { value: '2026-05-20T12:00:00.000Z', type: 'date' }
    };

    // Duplicate path with older timestamp should be deduplicated
    projects.push({
        name: 'Proj_01_stale',
        path: 'd:/data/proj_01/',
        updated_at: '2025-01-01T00:00:00.000Z'
    });

    const res = projectHistoryManager.getRecentProjects(projects);
    assert.equal(res.totalIndexed, 18);
    assert.equal(res.items.length, 15);
    assert.equal(res.items[0].name, 'Proj_01');
    assert.equal(res.items[0]._ts.kind, 'updated');
    assert.equal(res.items[1].name, 'Proj_02');
    assert.equal(res.items[2].name, 'Proj_18');
    assert.equal(res.items[14].name, 'Proj_06');
});

test('projectHistoryManager.getRecentProjects filters by name, templateName, path, and id_anchor', () => {
    const projects = [
        {
            name: 'HeLa_TIRF_01',
            path: 'D:\\Microscopy\\RunA\\HeLa_TIRF_01',
            templateName: 'TIRF Imaging',
            updated_at: '2026-04-10T10:00:00.000Z',
            metadata: { id_anchor: { value: 'SMP-42' } }
        },
        {
            name: 'Zebrafish_Confocal_02',
            path: 'D:\\Microscopy\\RunB\\Zebrafish_Confocal_02',
            templateName: 'Confocal Stack',
            created_at: '2026-04-12T10:00:00.000Z'
        }
    ];

    assert.equal(projectHistoryManager.getRecentProjects(projects, { query: 'tirf' }).items.length, 1);
    assert.equal(projectHistoryManager.getRecentProjects(projects, { query: 'smp-42' }).items[0].name, 'HeLa_TIRF_01');
    assert.equal(projectHistoryManager.getRecentProjects(projects, { query: 'runb confocal' }).items[0].name, 'Zebrafish_Confocal_02');
    assert.equal(projectHistoryManager.getRecentProjects(projects, { query: 'nonexistent' }).items.length, 0);
});

test('projectHistoryManager.formatRelativeTime formats concise human-readable intervals', () => {
    const now = Date.parse('2026-06-10T12:00:00.000Z');
    assert.equal(projectHistoryManager.formatRelativeTime(now - 10 * 1000, now), 'Just now');
    assert.equal(projectHistoryManager.formatRelativeTime(now - 12 * 60 * 1000, now), '12m ago');
    assert.equal(projectHistoryManager.formatRelativeTime(now - 4 * 3600 * 1000, now), '4h ago');
    assert.equal(projectHistoryManager.formatRelativeTime(Date.parse('2026-06-09T15:00:00.000Z'), now), '21h ago');
    assert.equal(projectHistoryManager.formatRelativeTime(Date.parse('2026-06-09T10:00:00.000Z'), now), 'Yesterday');
    assert.equal(projectHistoryManager.formatRelativeTime(Date.parse('2026-06-07T15:00:00.000Z'), now), '3d ago');
    assert.equal(projectHistoryManager.formatRelativeTime(Date.parse('2025-11-03T10:00:00.000Z'), now), 'Nov 3, 2025');
});

test('projectResolver.resolveFromIndexProject works for legacy projects without UUID and prefers fresh disk JSON with offline fallback', async (t) => {
    const origWindow = global.window;
    t.after(() => { global.window = origWindow; });

    global.window = {
        metafoldTemplateUuid: templateUuid,
        electronAPI: {
            async listDirectory(dir) {
                if (dir.includes('Legacy_Online')) {
                    return [{ name: 'Legacy_Online-metadata.json', isFile: true }];
                }
                throw new Error('ENOENT');
            },
            async readFile(filePath) {
                if (filePath.includes('Legacy_Online')) {
                    return JSON.stringify({
                        projectName: 'Legacy_Online',
                        Organism: { value: 'Fresh Disk Value', type: 'text' },
                        template: { name: 'Standard Experiment' }
                    });
                }
                throw new Error('ENOENT');
            }
        }
    };

    const onlineRes = await projectResolver.resolveFromIndexProject({
        name: 'Legacy_Online',
        path: 'D:\\Projects\\Legacy_Online',
        projectId: null,
        metadataFilename: 'Legacy_Online-metadata.json',
        metadata: { Organism: { value: 'Cached Index Value' } }
    });
    assert.equal(onlineRes.found, true);
    assert.equal(onlineRes.source, 'disk');
    assert.equal(onlineRes.offlineFallback, false);
    assert.equal(onlineRes.metadata.Organism.value, 'Fresh Disk Value');

    const offlineRes = await projectResolver.resolveFromIndexProject({
        name: 'Legacy_Offline',
        path: 'Z:\\Disconnected\\Legacy_Offline',
        projectId: null,
        metadata: { Organism: { value: 'Cached Offline Value' } }
    });
    assert.equal(offlineRes.found, true);
    assert.equal(offlineRes.source, 'user_index');
    assert.equal(offlineRes.offlineFallback, true);
    assert.equal(offlineRes.metadata.Organism.value, 'Cached Offline Value');
});

test('projectHistoryManager toggles segmented view, renders history, loads project directly for editing, and supports footer Reuse/Extend/Discover actions', async (t) => {
    const origWindow = global.window;
    const origDocument = global.document;
    t.after(() => {
        global.window = origWindow;
        global.document = origDocument;
        projectHistoryManager.activeView = 'templates';
        projectHistoryManager.projects = [];
        projectHistoryManager.visibleItems = [];
        projectHistoryManager.searchQuery = '';
        projectHistoryManager.activeProjectKey = null;
        projectHistoryManager._initialized = false;
    });

    const elements = {
        sidebarTemplateControls: createFakeElement('sidebarTemplateControls'),
        templateList: createFakeElement('templateList'),
        newTemplateFabBtn: createFakeElement('newTemplateFabBtn'),
        sidebarProjectHistory: createFakeElement('sidebarProjectHistory'),
        sidebarModeTemplatesBtn: createFakeElement('sidebarModeTemplatesBtn'),
        sidebarModeHistoryBtn: createFakeElement('sidebarModeHistoryBtn'),
        projectHistoryList: createFakeElement('projectHistoryList'),
        projectHistoryCount: createFakeElement('projectHistoryCount'),
        projectHistorySearchInput: createFakeElement('projectHistorySearchInput')
    };
    elements.sidebarProjectHistory.style.display = 'none';
    elements.sidebarModeTemplatesBtn.classList.add('active');

    const listeners = new Map();
    let renderedLoadedProject = null;
    let derivedStartedWith = null;
    let extendStartedWith = null;
    let revealedInDiscover = null;

    global.document = {
        getElementById: (id) => elements[id] || null,
        querySelector: () => null,
        querySelectorAll: () => []
    };

    const tm = {
        currentTemplate: null,
        deselectTemplate() {
            this.currentTemplate = null;
        }
    };

    global.window = {
        metafoldTemplateUuid: templateUuid,
        projectResolver,
        templateManager: tm,
        metadataLoader: {},
        experimentForm: {
            renderLoadedProject(metadata, filePath, projectName) {
                renderedLoadedProject = { metadata, filePath, projectName };
                tm.currentTemplate = { name: projectName, isLoadedProject: true, filePath };
            }
        },
        projectManager: {
            setDerivedSourceContext(resolved, tplRef, tplName) {
                derivedStartedWith = { resolved, tplRef, tplName };
                for (const fn of (listeners.get('derivedSourceContextChanged') || [])) {
                    fn({ detail: { derived: { active: true } } });
                }
            },
            setExtendContext(ctx) {
                extendStartedWith = ctx;
            }
        },
        facetSearch: {
            async openFromUserIndex() {},
            selectAndInspectProject(info) {
                revealedInDiscover = info;
            }
        },
        switchMainTab() {},
        userManager: { getCurrentUserInfo: () => ({ username: 'Alice', groupname: 'Bio' }) },
        electronAPI: {
            async loadUserIndex() {
                return {
                    success: true,
                    projects: [
                        {
                            name: 'Older_Run',
                            path: 'D:\\Lab\\Older_Run',
                            created_at: '2026-02-01T08:00:00.000Z',
                            templateName: 'Protocol A',
                            metadata: {}
                        },
                        {
                            name: 'Latest_Run',
                            path: 'D:\\Lab\\Latest_Run',
                            updated_at: '2026-06-01T10:00:00.000Z',
                            templateName: 'Protocol B',
                            metadata: { Sample: { value: 'S-1' }, template: { name: 'Protocol B' } }
                        }
                    ]
                };
            },
            async listDirectory() { throw new Error('offline'); },
            async readFile() { throw new Error('offline'); }
        },
        addEventListener: (type, fn) => {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        }
    };

    projectHistoryManager._initialized = false;
    projectHistoryManager.init();
    assert.equal(projectHistoryManager.activeView, 'templates');
    assert.equal(elements.sidebarTemplateControls.style.display, '');
    assert.equal(elements.newTemplateFabBtn.style.display, 'inline-flex');

    await projectHistoryManager.setView('history');
    assert.equal(projectHistoryManager.activeView, 'history');
    assert.equal(elements.sidebarTemplateControls.style.display, 'none');
    assert.equal(elements.templateList.style.display, 'none');
    assert.equal(elements.newTemplateFabBtn.style.display, 'none');
    assert.equal(elements.sidebarProjectHistory.style.display, 'flex');
    assert.equal(elements.sidebarModeHistoryBtn.classList.contains('active'), true);
    assert.equal(elements.sidebarModeHistoryBtn.getAttribute('aria-selected'), 'true');
    assert.equal(elements.sidebarModeTemplatesBtn.classList.contains('active'), false);
    assert.equal(elements.projectHistoryCount.textContent, '2 recent');
    assert.equal(projectHistoryManager.visibleItems[0].name, 'Latest_Run');
    assert.match(elements.projectHistoryList.innerHTML, /Latest_Run/);
    assert.match(elements.projectHistoryList.innerHTML, /Protocol B/);

    // Clicking first history item directly loads it into Load/Edit mode (no blocking modal)
    const opened = await projectHistoryManager.openProjectByIndex(0);
    assert.equal(opened, true);
    assert.ok(renderedLoadedProject);
    assert.equal(renderedLoadedProject.projectName, 'Latest_Run');
    assert.equal(projectHistoryManager.activeProjectKey, 'd:/lab/latest_run');

    // Footer secondary actions operate on the currently loaded project
    assert.equal(await projectResolver.revealLoadedProjectInDiscover(), true);
    assert.equal(revealedInDiscover.name, 'Latest_Run');

    assert.equal(await projectResolver.extendLoadedProject(), true);
    assert.equal(extendStartedWith.projectName, 'Latest_Run');

    // Re-load and test Reuse action -> switches sidebar back to Templates
    await projectHistoryManager.setView('history');
    tm.currentTemplate = { name: 'Latest_Run', isLoadedProject: true, filePath: 'D:\\Lab\\Latest_Run\\Latest_Run-metadata.json' };
    assert.equal(projectResolver.reuseLoadedProject(), true);
    assert.equal(derivedStartedWith.resolved.projectName, 'Latest_Run');
    assert.equal(projectHistoryManager.activeView, 'templates');
    assert.equal(elements.sidebarTemplateControls.style.display, '');
    assert.equal(elements.templateList.style.display, '');
    assert.equal(elements.newTemplateFabBtn.style.display, 'inline-flex');
    assert.equal(elements.sidebarProjectHistory.style.display, 'none');
});

test('left-sidebar.html and index.html wire top switcher, Template Options icon, floating + FAB, and loaded-project footer actions', () => {
    const html = fs.readFileSync(
        path.join(ROOT_DIR, 'src', 'components', 'sidebars', 'left-sidebar.html'),
        'utf8'
    );
    const indexHtml = fs.readFileSync(
        path.join(ROOT_DIR, 'src', 'index.html'),
        'utf8'
    );
    const tmSrc = fs.readFileSync(
        path.join(ROOT_DIR, 'src', 'js', 'templateManager.js'),
        'utf8'
    );
    assert.equal(html.includes('sidebarModeFooter'), false);
    assert.match(html, /id="sidebarMoreMenuTrigger"[^>]*mf-header-tpl-options-btn/);
    assert.match(html, /id="sidebarModeSegmented"/);
    assert.match(html, /id="sidebarTemplateControls"/);
    assert.match(html, /id="sidebarListHost"/);
    assert.match(html, /id="newTemplateFabBtn"[^>]*mf-new-template-fab/);
    assert.match(html, /id="sidebarModeTemplatesBtn"/);
    assert.match(html, /id="sidebarModeHistoryBtn"/);
    assert.match(html, /id="sidebarProjectHistory"/);
    assert.match(html, /id="projectHistoryList"/);
    assert.match(html, /viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1\.5"/);
    assert.match(indexHtml, /id="loadedProjectReuseBtn"/);
    assert.match(indexHtml, /id="loadedProjectExtendBtn"/);
    assert.match(indexHtml, /id="loadedProjectDiscoverBtn"/);
    assert.match(indexHtml, /id="loadedProjectLinksBtn"/);
    assert.match(tmSrc, /oncontextmenu="templateManager\.handleTemplateContextMenu\(\$\{index\}, event\);"/);
    assert.match(tmSrc, /manuallyCollapsedTemplateKeys/);
});

test('projectResolver.extractLoadedProjectLinks extracts OMERO, eLabFTW, RSpace, README HTML, and folder path', () => {
    const links = projectResolver.extractLoadedProjectLinks({
        projectName: 'Confocal_Exp_01',
        projectDir: 'D:\\Projects\\Confocal_Exp_01',
        metadata: {
            metafold_integration: {
                external_links: {
                    omero: { url: 'https://omero.example.org/webclient/?show=dataset-42' },
                    elabftw: { url: 'https://elab.example.org/experiments.php?mode=view&id=99' }
                }
            }
        },
        project: {
            hasReadme: true,
            readmeFilename: 'Confocal_Exp_01-README.html',
            integrations: {
                rspace: { url: 'https://rspace.example.org/workspace/SD123' }
            }
        }
    });

    assert.equal(links.omero, 'https://omero.example.org/webclient/?show=dataset-42');
    assert.equal(links.elabftw, 'https://elab.example.org/experiments.php?mode=view&id=99');
    assert.equal(links.rspace, 'https://rspace.example.org/workspace/SD123');
    assert.equal(links.readmePath, 'D:\\Projects\\Confocal_Exp_01\\Confocal_Exp_01-README.html');
    assert.equal(links.folderPath, 'D:\\Projects\\Confocal_Exp_01');
});
