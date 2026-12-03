const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const ROOT_DIR = path.resolve(__dirname, '..');
const MAIN_JS_PATH = path.join(ROOT_DIR, 'src', 'main.js');

const quietConsole = {
    log: () => {},
    warn: () => {},
    error: () => {}
};

function loadMainHelpers() {
    const mainSrc = fs.readFileSync(MAIN_JS_PATH, 'utf8');
    const mainRequire = createRequire(MAIN_JS_PATH);
    const metafoldSchema = mainRequire('./js/shared/schemaVersion.js');
    const markdownLite = mainRequire('./js/shared/markdownLite.js');
    const templateUuid = mainRequire('./js/shared/templateUuid.js');

    const qrStart = mainSrc.indexOf('function renderProjectQrSvgForReadme(');
    const qrEnd = mainSrc.indexOf('// Create metadata files - WITH PROJECT NAME IN FILENAMES');
    assert.ok(qrStart >= 0 && qrEnd > qrStart, 'Expected README generator block in src/main.js');

    const findStart = mainSrc.indexOf('async function findReadmeFile(');
    const findEnd = mainSrc.indexOf('// Parse a single MetaFold project directory');
    assert.ok(findStart >= 0 && findEnd > findStart, 'Expected findReadmeFile block in src/main.js');

    const sandbox = {
        require: mainRequire,
        fs: fsp,
        path,
        metafoldTemplateUuid: templateUuid,
        metafoldSchema,
        markdownLite,
        console: quietConsole,
        generateReadmeHtmlWithMetadata: null,
        findReadmeFile: null
    };

    const snippet = [
        mainSrc.slice(qrStart, qrEnd),
        mainSrc.slice(findStart, findEnd),
        'globalThis.__out = { generateReadmeHtmlWithMetadata, findReadmeFile };'
    ].join('\n');

    vm.runInNewContext(snippet, sandbox);
    return sandbox.__out;
}

test('generateReadmeHtmlWithMetadata renders full JSON parity (fields, units, notes, hypothesis, changelog, provenance)', () => {
    const { generateReadmeHtmlWithMetadata } = loadMainHelpers();

    const metadata = {
        schemaVersion: '0.1',
        schemaType: 'metafold-project-metadata',
        metafold_project_id: 'b97fea04-1f00-499e-abbc-5da92756c799',
        projectName: 'Folder_test',
        previous_names: ['Old_Folder_Name'],
        created_at: '2026-12-03T07:06:56.061Z',
        updated_at: '2026-12-03T07:10:30.816Z',
        template: {
            id: 'tpl_1',
            name: 'User',
            category: 'Microscopy'
        },
        User_Name: {
            label: 'User Name',
            type: 'text',
            value: 'Thomas Zobel2',
            previousValue: 'Thomas Zobel',
            isModified: true,
            lastUpdatedBy: 'Admin',
            lastUpdatedAt: '2026-12-03T07:10:30.816Z',
            templateName: 'User'
        },
        Laser_Wavelength: {
            label: 'Laser Wavelength',
            type: 'number',
            value: 488,
            unit: 'nm',
            templateName: 'User'
        },
        Untyped_Scalar: {
            label: 'Untyped Scalar',
            value: 'VisibleWithoutType',
            templateName: 'User'
        },
        hypothesis_or_goal: 'Verify **JSON** and `README.html` stay identical.',
        notes_markdown: '### Protocol Notes\n- [x] Checked **laser** alignment\n- Related to [[Parent_Project]] #imaging',
        notes_log: [
            {
                id: 'note_1',
                category: 'observation',
                text: 'Signal intensity improved after calibration.',
                timestamp: '2026-12-03T07:09:00.000Z',
                user: 'Admin'
            }
        ],
        provenance: {
            creator: {
                username: 'Admin',
                firstName: 'Thomas',
                lastName: 'Zobel',
                role: 'Principal Investigator',
                affiliation: 'University of Muenster',
                email: 'admin@example.org'
            },
            group: {
                name: 'BioImaging',
                principalInvestigator: 'Dr. Zobel',
                department: 'Cell Biology',
                institution: 'Uni Muenster'
            },
            createdAt: '2026-12-03T07:06:56.063Z'
        },
        'System.LastUpdatedBy': { value: 'Admin', type: 'user' },
        'System.LastUpdatedAt': { value: '2026-12-03T07:10:30.816Z', type: 'date' },
        'System.UpdateHistory': {
            type: 'history',
            value: [
                {
                    date: '2026-12-03T07:07:29.697Z',
                    user: 'Admin',
                    group: 'System',
                    action: 'Metadata Updated',
                    changes: [{ field: 'Uni_ID', label: 'Uni ID', from: 'tzobe', to: 'tzobel', op: 'modified' }]
                },
                {
                    date: '2026-12-03T07:10:30.816Z',
                    user: 'Admin',
                    group: 'System',
                    action: 'Metadata Updated',
                    changes: [{ field: 'User_Name', label: 'User Name', from: 'Thomas Zobel', to: 'Thomas Zobel2', op: 'modified' }]
                }
            ]
        },
        changelog: [
            {
                timestamp: '2026-12-03T07:10:30.816Z',
                user: 'Admin',
                group: 'System',
                action: 'Metadata Updated',
                changes: [{ field: 'User_Name', label: 'User Name', from: 'Thomas Zobel', to: 'Thomas Zobel2', op: 'modified' }]
            },
            {
                timestamp: '2026-12-03T07:07:29.697Z',
                user: 'Admin',
                group: 'System',
                action: 'Metadata Updated',
                changes: [{ field: 'Uni_ID', label: 'Uni ID', from: 'tzobe', to: 'tzobel', op: 'modified' }]
            }
        ],
        'System.ProjectAbsolutePath': { label: 'Project Absolute Path', type: 'text', value: 'D:\\Projects\\Folder_test' }
    };

    const html = generateReadmeHtmlWithMetadata(metadata, 'Folder_test');

    assert.ok(html.includes('Thomas Zobel2'), 'Should render updated field value');
    assert.ok(html.includes('Prev: Thomas Zobel'), 'Should render inline previous value');
    assert.ok(html.includes('488') && html.includes('nm'), 'Should render numeric field unit');
    assert.ok(html.includes('VisibleWithoutType'), 'Should render scalar field without explicit type');
    assert.ok(html.includes('Previously: Old_Folder_Name'), 'Should render previous_names');
    assert.ok(html.includes('Hypothesis / Goal'), 'Should render Hypothesis / Goal section');
    assert.ok(html.includes('<strong>JSON</strong>'), 'Should render markdown inside hypothesis_or_goal');
    assert.ok(html.includes('Notes &amp; Observations'), 'Should render Notes & Observations section');
    assert.ok(html.includes('Protocol Notes'), 'Should render notes_markdown');
    assert.ok(html.includes('Parent_Project'), 'Should render [[Project]] mention in notes_markdown');
    assert.ok(html.includes('Signal intensity improved after calibration.'), 'Should render notes_log entry');
    assert.ok(html.includes('Update History / Changelog'), 'Should render Update History / Changelog section');
    assert.ok(html.includes('Uni ID') && html.includes('tzobe') && html.includes('tzobel'), 'Should render changelog field transitions');
    // Deduplication check: timestamp 07:10:30 appears in both changelog and System.UpdateHistory, should only emit 2 changelog-entry blocks total
    const changelogEntryCount = (html.match(/class="changelog-entry"/g) || []).length;
    assert.equal(changelogEntryCount, 2, 'Should deduplicate identical changelog & System.UpdateHistory entries');
    assert.ok(html.includes('Role: Principal Investigator'), 'Should include creator role');
    assert.ok(html.includes('Affiliation: University of Muenster'), 'Should include creator affiliation');
    assert.ok(html.includes('Department: Cell Biology'), 'Should include group department');
    assert.ok(html.includes('Last Updated'), 'Should include Last Updated timestamp');
    assert.ok(html.includes('Template') && html.includes('Category: Microscopy'), 'Should include template metadata');
});

test('findReadmeFile matches case-insensitively and avoids clobbering unrelated projects in shared folders', async () => {
    const { findReadmeFile } = loadMainHelpers();
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'metafold-readme-find-'));

    try {
        // 1. Legacy lowercase readme.html
        const dirLegacy = path.join(tmpRoot, 'legacy');
        await fsp.mkdir(dirLegacy, { recursive: true });
        await fsp.writeFile(path.join(dirLegacy, 'readme.html'), '<html></html>', 'utf8');
        const legacyFound = await findReadmeFile(dirLegacy, 'MyProject');
        assert.equal(legacyFound.toLowerCase(), 'readme.html');

        // 2. Shared folder with two projects: ProjectA already has README, ProjectB does not
        const dirMulti = path.join(tmpRoot, 'multi');
        await fsp.mkdir(dirMulti, { recursive: true });
        await fsp.writeFile(path.join(dirMulti, 'ProjectA-metadata.json'), '{}', 'utf8');
        await fsp.writeFile(path.join(dirMulti, 'ProjectB-metadata.json'), '{}', 'utf8');
        await fsp.writeFile(path.join(dirMulti, 'ProjectA-README.html'), '<html>A</html>', 'utf8');

        assert.equal(await findReadmeFile(dirMulti, 'ProjectA'), 'ProjectA-README.html');
        assert.equal(await findReadmeFile(dirMulti, 'ProjectB'), null, 'Must not return ProjectA README for ProjectB');

        // 3. Single-project folder whose project was renamed (only one metadata + one README)
        const dirSingle = path.join(tmpRoot, 'single');
        await fsp.mkdir(dirSingle, { recursive: true });
        await fsp.writeFile(path.join(dirSingle, 'OldName-metadata.json'), '{}', 'utf8');
        await fsp.writeFile(path.join(dirSingle, 'OldName-README.html'), '<html>Old</html>', 'utf8');
        assert.equal(await findReadmeFile(dirSingle, 'NewName'), 'OldName-README.html');
    } finally {
        await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
});

test('projectMetadataStore.updateProjectMetadata syncs JSON and existing README.html in lockstep', async () => {
    const { generateReadmeHtmlWithMetadata, findReadmeFile } = loadMainHelpers();
    const { createProjectMetadataStore } = require(path.join(ROOT_DIR, 'src', 'js', 'main', 'projectMetadataStore.js'));
    const store = createProjectMetadataStore({
        generateReadmeHtmlWithMetadata,
        findReadmeFile
    });

    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'metafold-store-sync-'));
    try {
        const metaPath = path.join(tmpDir, 'Folder_test-metadata.json');
        const legacyReadmePath = path.join(tmpDir, 'README.html');

        await fsp.writeFile(metaPath, JSON.stringify({
            schemaVersion: '0.1',
            schemaType: 'metafold-project-metadata',
            metafold_project_id: '11111111-2222-4333-8444-555555555555',
            projectName: 'Folder_test',
            User_Name: { label: 'User Name', type: 'text', value: 'Alice', templateName: 'User' },
            Temp_Field: { label: 'Temp Field', type: 'text', value: 'RemoveMe', templateName: 'User' }
        }, null, 2), 'utf8');
        await fsp.writeFile(legacyReadmePath, '<html><body>Old Legacy README</body></html>', 'utf8');

        const res = await store.updateProjectMetadata(tmpDir, {
            set: [
                { path: ['User_Name'], field: { label: 'User Name', type: 'text', value: 'Bob', templateName: 'User' } }
            ],
            remove: [
                { path: ['Temp_Field'] }
            ],
            hypothesis_or_goal: 'Confirm JSON and HTML match after inline edit.',
            notes_markdown: 'Updated via inline editor.',
            notes_log: {
                add: [{ category: 'result', text: 'Both files updated cleanly.' }]
            }
        }, {
            userInfo: { username: 'Admin', groupname: 'Lab' },
            updateIndex: false
        });

        assert.equal(res.success, true);

        const updatedJson = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
        assert.equal(updatedJson.User_Name.value, 'Bob');
        assert.equal(updatedJson.User_Name.previousValue, 'Alice');
        assert.equal(updatedJson.Temp_Field, undefined);
        assert.equal(updatedJson['System.LastUpdatedBy'].value, 'Admin');
        assert.ok(Array.isArray(updatedJson['System.UpdateHistory'].value) && updatedJson['System.UpdateHistory'].value.length === 1);

        // Existing legacy README.html should be updated in place (no duplicate Folder_test-README.html)
        const entries = await fsp.readdir(tmpDir);
        assert.equal(entries.includes('Folder_test-README.html'), false, 'Should update existing README.html instead of creating duplicate');

        const updatedHtml = await fsp.readFile(legacyReadmePath, 'utf8');
        assert.ok(updatedHtml.includes('Bob'), 'README.html should contain updated field value');
        assert.ok(updatedHtml.includes('Prev: Alice'), 'README.html should show previous value');
        assert.equal(updatedHtml.includes('<div class="metadata-label">Temp Field</div>'), false, 'Removed field must not remain in active metadata grid');
        assert.ok(updatedHtml.includes('removed (was: <em>RemoveMe</em>)'), 'Removed field transition should appear in changelog');
        assert.ok(updatedHtml.includes('Confirm JSON and HTML match after inline edit.'), 'README.html should include hypothesis_or_goal');
        assert.ok(updatedHtml.includes('Updated via inline editor.'), 'README.html should include notes_markdown');
        assert.ok(updatedHtml.includes('Both files updated cleanly.'), 'README.html should include notes_log');
        assert.ok(updatedHtml.includes('Update History / Changelog'), 'README.html should include changelog section');
    } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true });
    }
});
