'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs').promises;
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const userIndexStore = require(path.join(ROOT_DIR, 'src', 'js', 'main', 'userIndexStore.js'));
const projectHistoryManager = require(path.join(ROOT_DIR, 'src', 'js', 'projectHistoryManager.js'));

function makeTempDir(prefix) {
    const base = path.join(ROOT_DIR, 'temp_files');
    fs.mkdirSync(base, { recursive: true });
    return fs.mkdtempSync(path.join(base, `${prefix}_`));
}

test('userIndexStore.resolveCustomIndexPath appends MetaFold subfolder and user_index_<username>.json without double nesting', () => {
    const unc = userIndexStore.resolveCustomIndexPath('\\\\fileserver\\share\\Microscopy\\Thomas', { username: 'Thomas' });
    assert.equal(unc.fileName, 'user_index_Thomas.json');
    assert.ok(unc.indexDir.endsWith(path.join('Thomas', 'MetaFold')));
    assert.ok(unc.filePath.endsWith(path.join('MetaFold', 'user_index_Thomas.json')));

    // Already ends with MetaFold -> do not nest MetaFold/MetaFold
    const alreadyMetaFold = userIndexStore.resolveCustomIndexPath('D:\\Sync\\MetaFold\\', { username: 'Alice Smith' });
    assert.equal(alreadyMetaFold.fileName, 'user_index_Alice_Smith.json');
    assert.equal(alreadyMetaFold.indexDir, 'D:\\Sync\\MetaFold');
    assert.equal(alreadyMetaFold.filePath, path.join('D:\\Sync\\MetaFold', 'user_index_Alice_Smith.json'));

    // Fallback username when no user management
    const def = userIndexStore.resolveCustomIndexPath('D:\\Sync', null);
    assert.equal(def.fileName, 'user_index_default.json');
});

test('userIndexStore.mergeProjectLists deduplicates by projectId across drive letters and picks newest updated_at', () => {
    const sharedUuid = '11111111-1111-4111-8111-111111111111';
    const base = [
        {
            name: 'HeLa_Run_01',
            path: 'Z:\\Lab\\HeLa_Run_01',
            projectId: sharedUuid,
            updated_at: '2026-05-01T10:00:00.000Z',
            metadata: { Note: { value: 'Old PC A' } }
        },
        {
            name: 'Legacy_NoUuid',
            path: 'D:\\Legacy\\ProjA',
            projectId: null,
            modified: '2026-04-01T08:00:00.000Z',
            metadata: {}
        }
    ];
    const incoming = [
        {
            name: 'HeLa_Run_01',
            path: 'Y:\\Lab\\HeLa_Run_01', // Different drive letter on PC B!
            projectId: sharedUuid.toUpperCase(),
            updated_at: '2026-05-02T14:00:00.000Z',
            metadata: { Note: { value: 'Updated PC B' } }
        },
        {
            name: 'Legacy_NoUuid',
            path: 'd:/legacy/proja/',
            projectId: null,
            modified: '2026-04-05T09:00:00.000Z',
            metadata: { Extra: { value: 'Newer' } }
        }
    ];

    const merged = userIndexStore.mergeProjectLists(base, incoming);
    assert.equal(merged.length, 2);

    const hela = merged.find(p => p.projectId && p.projectId.toLowerCase() === sharedUuid);
    assert.ok(hela);
    assert.equal(hela.metadata.Note.value, 'Updated PC B');
    assert.equal(hela.path, 'Y:\\Lab\\HeLa_Run_01');

    const legacy = merged.find(p => p.name === 'Legacy_NoUuid');
    assert.ok(legacy);
    assert.equal(legacy.metadata.Extra.value, 'Newer');
});

test('userIndexStore full offline fallback and automatic two-way sync upon reconnect', async (t) => {
    const tmpRoot = makeTempDir('user_index_sync');
    t.after(async () => {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
    });

    const metafoldDir = path.join(tmpRoot, 'MetaFold');
    const localTemplatesDir = path.join(metafoldDir, 'Templates', 'Lab', 'Thomas');
    const sharedRoot = path.join(tmpRoot, 'NetworkShare', 'Thomas');
    const missingShare = path.join(tmpRoot, 'OfflineDrive', 'Thomas');
    const userInfo = { username: 'Thomas', groupname: 'Lab' };

    await fsp.mkdir(localTemplatesDir, { recursive: true });
    await fsp.mkdir(sharedRoot, { recursive: true });

    // 1. Save custom folder config -> sharedRoot (reachable)
    const savedCfg = await userIndexStore.saveUserIndexConfig(metafoldDir, userInfo, {
        enabled: true,
        customFolder: sharedRoot
    });
    assert.equal(savedCfg.success, true);
    assert.ok(savedCfg.resolvedCustomPath.endsWith(path.join('MetaFold', 'user_index_Thomas.json')));

    // 2. Merge a project while online -> creates shared MetaFold/user_index_Thomas.json + local mirror
    const projOnline = {
        name: 'Microscope_Session_1',
        path: 'Z:\\Data\\Microscope_Session_1',
        projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        updated_at: '2026-06-01T10:00:00.000Z',
        metadata: { Laser: { value: '488nm' } }
    };
    const mergeOnline = await userIndexStore.mergeProjectsIntoUserIndex({
        metafoldDir,
        localTemplatesDir,
        userInfo,
        newProjects: [projOnline]
    });
    assert.equal(mergeOnline.syncStatus.mode, 'synced');
    assert.equal(mergeOnline.syncStatus.reachable, true);
    assert.equal(fs.existsSync(savedCfg.resolvedCustomPath), true);
    assert.equal(fs.existsSync(path.join(localTemplatesDir, 'user_index.json')), true);

    // 3. Simulate offline share (point to missingShare)
    await userIndexStore.saveUserIndexConfig(metafoldDir, userInfo, {
        enabled: true,
        customFolder: missingShare
    });

    const offlineLoad = await userIndexStore.loadUserIndex({
        metafoldDir,
        localTemplatesDir,
        userInfo,
        timeoutMs: 400
    });
    assert.equal(offlineLoad.syncStatus.enabled, true);
    assert.equal(offlineLoad.syncStatus.reachable, false);
    assert.equal(offlineLoad.syncStatus.mode, 'local_fallback');
    assert.equal(offlineLoad.projects.length, 1); // Mirror still has Microscope_Session_1!

    // Create a new project while offline -> saved to local index
    const projOffline = {
        name: 'Laptop_Offline_Run',
        path: 'C:\\Local\\Laptop_Offline_Run',
        projectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        updated_at: '2026-06-02T11:00:00.000Z',
        metadata: {}
    };
    const mergeOffline = await userIndexStore.mergeProjectsIntoUserIndex({
        metafoldDir,
        localTemplatesDir,
        userInfo,
        newProjects: [projOffline],
        timeoutMs: 400
    });
    assert.equal(mergeOffline.syncStatus.mode, 'local_fallback');
    assert.equal(mergeOffline.count, 2);

    // Meanwhile another PC added a 3rd project to the shared index
    const sharedFileRaw = JSON.parse(await fsp.readFile(savedCfg.resolvedCustomPath, 'utf8'));
    sharedFileRaw.projects.push({
        name: 'OtherPC_Confocal_Run',
        path: 'Y:\\Data\\OtherPC_Confocal_Run',
        projectId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        updated_at: '2026-06-02T12:00:00.000Z',
        metadata: {}
    });
    await fsp.writeFile(savedCfg.resolvedCustomPath, JSON.stringify(sharedFileRaw, null, 2), 'utf8');

    // 4. Reconnect share -> loadUserIndex automatically merges all 3 projects into both shared and local files!
    await userIndexStore.saveUserIndexConfig(metafoldDir, userInfo, {
        enabled: true,
        customFolder: sharedRoot
    });

    const reconnected = await userIndexStore.loadUserIndex({
        metafoldDir,
        localTemplatesDir,
        userInfo
    });
    assert.equal(reconnected.syncStatus.mode, 'synced');
    assert.equal(reconnected.syncStatus.reachable, true);
    assert.equal(reconnected.projects.length, 3);

    const sharedAfter = JSON.parse(await fsp.readFile(savedCfg.resolvedCustomPath, 'utf8'));
    const localAfter = JSON.parse(await fsp.readFile(path.join(localTemplatesDir, 'user_index.json'), 'utf8'));
    assert.equal(sharedAfter.projects.length, 3);
    assert.equal(localAfter.projects.length, 3);

    // 5. Remove by path propagates to both shared and local
    await userIndexStore.removeProjectFromUserIndex({
        metafoldDir,
        localTemplatesDir,
        userInfo,
        projectPath: 'C:\\Local\\Laptop_Offline_Run'
    });
    const sharedAfterRemove = JSON.parse(await fsp.readFile(savedCfg.resolvedCustomPath, 'utf8'));
    const localAfterRemove = JSON.parse(await fsp.readFile(path.join(localTemplatesDir, 'user_index.json'), 'utf8'));
    assert.equal(sharedAfterRemove.projects.length, 2);
    assert.equal(localAfterRemove.projects.length, 2);
});

test('projectHistoryManager auto-resyncs on window focus when shared index comes back online and updates subtle icon state', async (t) => {
    const origWindow = global.window;
    const origDocument = global.document;
    t.after(() => {
        global.window = origWindow;
        global.document = origDocument;
        projectHistoryManager.lastSyncStatus = null;
        projectHistoryManager._lastAutoRetryAt = 0;
        projectHistoryManager._initialized = false;
        projectHistoryManager.projects = [];
    });

    const iconClasses = new Set();
    const iconBtn = {
        style: { display: 'none' },
        title: '',
        classList: {
            add: (...c) => c.forEach(x => iconClasses.add(x)),
            remove: (...c) => c.forEach(x => iconClasses.delete(x)),
            contains: (x) => iconClasses.has(x)
        }
    };
    const listeners = new Map();
    let onlineNow = false;

    global.document = {
        getElementById: (id) => (id === 'projectHistorySyncIcon' ? iconBtn : null),
        querySelector: () => null,
        querySelectorAll: () => []
    };
    global.window = {
        userManager: { getCurrentUserInfo: () => ({ username: 'Thomas' }) },
        electronAPI: {
            async loadUserIndex() {
                if (!onlineNow) {
                    return {
                        success: true,
                        projects: [{ name: 'Local_1', path: 'C:\\Local_1', updated_at: '2026-06-01T10:00:00Z' }],
                        syncStatus: { enabled: true, reachable: false, mode: 'local_fallback', customPath: '\\\\srv\\share\\MetaFold\\user_index_Thomas.json' }
                    };
                }
                return {
                    success: true,
                    projects: [
                        { name: 'Local_1', path: 'C:\\Local_1', updated_at: '2026-06-01T10:00:00Z' },
                        { name: 'Remote_2', path: 'Z:\\Remote_2', updated_at: '2026-06-02T10:00:00Z' }
                    ],
                    syncStatus: { enabled: true, reachable: true, mode: 'synced', customPath: '\\\\srv\\share\\MetaFold\\user_index_Thomas.json' }
                };
            }
        },
        addEventListener: (type, fn) => {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        }
    };

    projectHistoryManager._initialized = false;
    projectHistoryManager.init();
    await projectHistoryManager.loadProjectsFromIndex();
    assert.equal(iconBtn.style.display, 'inline-flex');
    assert.equal(iconClasses.has('is-offline'), true);
    assert.match(iconBtn.title, /Shared User Index unavailable/);

    // Share comes back online -> window focus triggers automatic re-sync
    onlineNow = true;
    projectHistoryManager._lastAutoRetryAt = 0;
    for (const fn of (listeners.get('focus') || [])) {
        fn();
    }
    await new Promise(r => setTimeout(r, 20));
    assert.equal(iconClasses.has('is-synced'), true);
    assert.equal(iconClasses.has('is-offline'), false);
    assert.equal(projectHistoryManager.projects.length, 2);
});

test('userIndexStore cross-PC discovery finds user_index_<name>.json + companion profile for a second PC without user management', async (t) => {
    const tmpRoot = makeTempDir('user_index_discovery');
    t.after(async () => {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
    });

    const pc1MetaFold = path.join(tmpRoot, 'PC1_MetaFold');
    const pc1Templates = path.join(pc1MetaFold, 'Templates', 'Microscopy', 'Thomas');
    const pc2MetaFold = path.join(tmpRoot, 'PC2_MetaFold');
    const pc2Templates = path.join(pc2MetaFold, 'Templates');
    const sharedRoot = path.join(tmpRoot, 'NetworkShare', 'Thomas');

    await fsp.mkdir(pc1Templates, { recursive: true });
    await fsp.mkdir(pc2Templates, { recursive: true });
    await fsp.mkdir(sharedRoot, { recursive: true });

    // PC 1 (User Management ON -> username "Thomas") sets up shared folder + writes project + companion profile
    const pc1User = { username: 'Thomas', groupname: 'Microscopy' };
    await userIndexStore.saveUserIndexConfig(pc1MetaFold, pc1User, {
        enabled: true,
        customFolder: sharedRoot
    });
    await userIndexStore.mergeProjectsIntoUserIndex({
        metafoldDir: pc1MetaFold,
        localTemplatesDir: pc1Templates,
        userInfo: pc1User,
        newProjects: [{
            name: 'SpinSR_HeLa_01',
            path: 'Z:\\SpinSR\\SpinSR_HeLa_01',
            projectId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            updated_at: '2026-06-10T09:00:00.000Z',
            metadata: {}
        }]
    });
    const profRes = await userIndexStore.saveSharedProfile({
        metafoldDir: pc1MetaFold,
        userInfo: pc1User,
        profileBundle: {
            user: {
                username: 'Thomas',
                firstName: 'Thomas',
                lastName: 'Zobel',
                orcid: '0000-0002-1234-5678',
                password: 'MUST_NEVER_BE_STORED',
                apiKey: 'SECRET'
            },
            group: {
                name: 'Microscopy',
                principalInvestigator: 'Dr. Thomas Zobel'
            }
        }
    });
    assert.equal(profRes.success, true);

    // Ensure sensitive keys are stripped from companion profile file
    const savedProfileText = await fsp.readFile(profRes.profileFilePath, 'utf8');
    assert.equal(savedProfileText.includes('MUST_NEVER_BE_STORED'), false);
    assert.equal(savedProfileText.includes('SECRET'), false);

    // PC 2 (Simple mode -> no user management -> username "default") inspects the same folder
    const inspected = await userIndexStore.inspectCustomFolder({
        customFolder: sharedRoot,
        userInfo: null
    });
    assert.equal(inspected.reachable, true);
    assert.equal(inspected.expectedFileName, 'user_index_default.json');
    assert.equal(inspected.existingIndices.length, 1);
    assert.equal(inspected.existingIndices[0].fileName, 'user_index_Thomas.json');
    assert.equal(inspected.existingIndices[0].isExpectedForCurrentUser, false);
    assert.equal(inspected.existingIndices[0].projectCount, 1);
    assert.equal(inspected.existingIndices[0].hasProfile, true);
    assert.equal(inspected.existingIndices[0].profile.user.orcid, '0000-0002-1234-5678');
    assert.equal(inspected.existingIndices[0].profile.group.name, 'Microscopy');

    // PC 2 connects to discovered `user_index_Thomas.json` via customFileName -> loads SpinSR_HeLa_01 directly
    await userIndexStore.saveUserIndexConfig(pc2MetaFold, null, {
        enabled: true,
        customFolder: sharedRoot,
        customFileName: inspected.existingIndices[0].fileName
    });
    const pc2Loaded = await userIndexStore.loadUserIndex({
        metafoldDir: pc2MetaFold,
        localTemplatesDir: pc2Templates,
        userInfo: null
    });
    assert.equal(pc2Loaded.syncStatus.mode, 'synced');
    assert.equal(pc2Loaded.projects.length, 1);
    assert.equal(pc2Loaded.projects[0].name, 'SpinSR_HeLa_01');
    // Must NOT have created a separate orphan user_index_default.json
    assert.equal(fs.existsSync(path.join(sharedRoot, 'MetaFold', 'user_index_default.json')), false);
});

test('Settings, Discover, and History markup contain English-only sync controls and subtle info indicators', () => {
    const settingsHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'modals', 'settings-modal.html'), 'utf8');
    const facetHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'modals', 'facet-search-modal.html'), 'utf8');
    const sidebarHtml = fs.readFileSync(path.join(ROOT_DIR, 'src', 'components', 'sidebars', 'left-sidebar.html'), 'utf8');

    assert.match(settingsHtml, /id="customUserIndexEnabled"/);
    assert.match(settingsHtml, /id="customUserIndexFolder"/);
    assert.match(settingsHtml, /id="customUserIndexDiscoveryBox"/);
    assert.match(settingsHtml, /Use custom \/ network folder for User Index/);
    assert.match(facetHtml, /id="facetIndexSyncStatus"/);
    assert.match(sidebarHtml, /id="projectHistorySyncIcon"/);
});
