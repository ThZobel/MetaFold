/**
 * MetaFold Living User Index Store (Local + Optional Shared/Network Sync)
 *
 * Pure Node CommonJS helper managing `user_index.json` persistence:
 * - Always maintains the local index (`<localTemplatesDir>/user_index.json`) as primary or offline mirror.
 * - Optionally syncs to a user-configured shared/network folder under `<chosenFolder>/MetaFold/user_index_<user>.json`.
 * - Uses a bounded reachability timeout so offline SMB/UNC drives never block the UI.
 * - Deduplicates & merges projects by stable `projectId` (UUID) first, falling back to normalized `path`,
 *   with newest `updated_at` / `modified` winning so offline work auto-syncs cleanly when reconnected.
 * - Writes atomically via temp file + rename to protect against partial writes across multiple PCs.
 */
'use strict';

const fs = require('fs').promises;
const path = require('path');
const metafoldSchema = require('../shared/schemaVersion.js');

const DEFAULT_REACHABILITY_TIMEOUT_MS = 1800;

function sanitizeSegment(name) {
    return String(name || '')
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, '_')
        .replace(/\.+/g, '_')
        .replace(/^_+|_+$/g, '')
        .trim();
}

function resolveUsername(userInfo) {
    if (!userInfo) return 'default';
    if (typeof userInfo === 'string') {
        const clean = userInfo.trim();
        return (!clean || clean === 'Unknown' || clean === 'User') ? 'default' : clean;
    }
    const raw = userInfo.username || userInfo.name || '';
    const clean = String(raw).trim();
    if (!clean || clean === 'Unknown' || clean === 'User') return 'default';
    return clean;
}

function normalizePathKey(p) {
    if (!p || typeof p !== 'string') return '';
    return p.trim().replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
}

function extractProjectId(project) {
    if (!project || typeof project !== 'object') return '';
    const raw = project.projectId
        || project.metafold_project_id
        || project.metadata?.metafold_project_id
        || '';
    return String(raw || '').trim().toLowerCase();
}

function unwrapMetaValue(val) {
    if (val && typeof val === 'object' && !Array.isArray(val) && 'value' in val) {
        return val.value;
    }
    return val;
}

function parseTimestampMs(raw) {
    if (raw === null || raw === undefined || raw === '') return 0;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw > 0 ? raw : 0;
    const ms = Date.parse(String(raw).trim());
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function getProjectTimestampMs(project) {
    if (!project || typeof project !== 'object') return 0;
    const meta = (project.metadata && typeof project.metadata === 'object') ? project.metadata : {};
    const candidates = [
        project.updated_at,
        meta.updated_at,
        unwrapMetaValue(meta['System.LastUpdatedAt']),
        project.modified,
        project.created_at,
        meta.created_at,
        meta.provenance?.createdAt,
        project.created
    ];
    for (const c of candidates) {
        const ms = parseTimestampMs(c);
        if (ms > 0) return ms;
    }
    return 0;
}

function getMetadataRichness(project) {
    if (!project || typeof project !== 'object') return 0;
    if (typeof project.metadataFieldCount === 'number' && project.metadataFieldCount >= 0) {
        return project.metadataFieldCount;
    }
    if (project.metadata && typeof project.metadata === 'object') {
        return Object.keys(project.metadata).length;
    }
    return 0;
}

/**
 * Clean a user-provided folder path without breaking Windows drive roots (`Z:\`) or UNC prefixes (`\\server\share`).
 */
function cleanFolderPath(rawFolder) {
    if (!rawFolder || typeof rawFolder !== 'string') return '';
    const trimmed = rawFolder.trim();
    if (!trimmed) return '';
    // Keep bare drive root like "C:\" intact; strip trailing separators otherwise
    if (/^[a-zA-Z]:[\\/]+$/.test(trimmed)) {
        return trimmed.slice(0, 2) + path.sep;
    }
    return trimmed.replace(/[\\/]+$/, '');
}

function sanitizeIndexFileName(rawFileName) {
    if (!rawFileName || typeof rawFileName !== 'string') return '';
    const base = path.basename(rawFileName.trim());
    if (!base || base === '.' || base === '..') return '';
    if (!/^user_index(?:_[a-zA-Z0-9._-]+)?\.json$/i.test(base)) return '';
    return base;
}

/**
 * Derive matching companion profile filename for a given user index filename.
 * e.g. `user_index_Thomas.json` -> `user_profile_Thomas.json`, `user_index.json` -> `user_profile.json`.
 */
function deriveProfileFileName(indexFileName) {
    const clean = sanitizeIndexFileName(indexFileName) || 'user_index_default.json';
    if (/^user_index\.json$/i.test(clean)) return 'user_profile.json';
    return clean.replace(/^user_index_/i, 'user_profile_');
}

function extractUserLabelFromIndexFileName(indexFileName) {
    const clean = path.basename(String(indexFileName || ''));
    const m = clean.match(/^user_index_(.+)\.json$/i);
    if (m && m[1]) return m[1].replace(/_/g, ' ');
    return 'default';
}

/**
 * Resolve `<chosenFolder>/MetaFold/<user_index_file>` (avoiding double `MetaFold/MetaFold`).
 * If `customFileName` is provided (e.g. connected to an existing index file from another PC),
 * that exact filename is used; otherwise defaults to `user_index_<username>.json`.
 */
function resolveCustomIndexPath(customFolder, userInfo = null, customFileName = '') {
    const baseDir = cleanFolderPath(customFolder);
    if (!baseDir) {
        return { baseDir: '', indexDir: '', filePath: '', fileName: '', profileFilePath: '', profileFileName: '' };
    }
    const username = resolveUsername(userInfo);
    const safeUser = sanitizeSegment(username) || 'default';
    const expectedFileName = `user_index_${safeUser}.json`;
    const fileName = sanitizeIndexFileName(customFileName) || expectedFileName;
    const profileFileName = deriveProfileFileName(fileName);

    const lastSegment = path.basename(baseDir).toLowerCase();
    const indexDir = lastSegment === 'metafold' ? baseDir : path.join(baseDir, 'MetaFold');
    const filePath = path.join(indexDir, fileName);
    const profileFilePath = path.join(indexDir, profileFileName);

    return { baseDir, indexDir, filePath, fileName, expectedFileName, profileFilePath, profileFileName, safeUser };
}

/**
 * Resolve per-user config file `<metafoldDir>/user_index_config/<safeUser>.json` (outside `Templates/`).
 */
function resolveConfigFilePath(metafoldDir, userInfo = null) {
    if (!metafoldDir || typeof metafoldDir !== 'string') {
        throw new Error('Base MetaFold directory is required');
    }
    const baseDir = path.resolve(metafoldDir);
    const configDir = path.resolve(path.join(baseDir, 'user_index_config'));
    if (!configDir.startsWith(baseDir + path.sep)) {
        throw new Error('Invalid user_index_config path');
    }
    const safeUser = sanitizeSegment(resolveUsername(userInfo)) || 'default';
    const filePath = path.resolve(path.join(configDir, `${safeUser}.json`));
    if (!filePath.startsWith(configDir + path.sep)) {
        throw new Error('Resolved config file path escapes user_index_config directory');
    }
    return { configDir, filePath, safeUser };
}

async function writeJsonAtomic(filePath, payload) {
    const dir = path.dirname(filePath);
    await fs.mkdir(dir, { recursive: true });
    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}.tmp`;
    await fs.writeFile(tmpPath, serialized, 'utf8');
    try {
        await fs.rename(tmpPath, filePath);
    } catch (renameErr) {
        // Some SMB/network mounts fail atomic rename over existing files; fall back safely
        try {
            await fs.writeFile(filePath, serialized, 'utf8');
        } finally {
            await fs.unlink(tmpPath).catch(() => {});
        }
    }
}

async function checkFolderReachable(dirPath, timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS) {
    if (!dirPath || typeof dirPath !== 'string') {
        return { reachable: false, reason: 'No folder configured' };
    }
    const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_REACHABILITY_TIMEOUT_MS;
    let timer = null;
    try {
        const accessPromise = fs.access(dirPath).then(() => ({ reachable: true, reason: null }));
        const timeoutPromise = new Promise((resolve) => {
            timer = setTimeout(() => {
                resolve({ reachable: false, reason: `Timed out after ${ms}ms` });
            }, ms);
            if (typeof timer.unref === 'function') timer.unref();
        });
        const result = await Promise.race([accessPromise, timeoutPromise]);
        return result;
    } catch (err) {
        return { reachable: false, reason: err?.code || err?.message || 'Unreachable' };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function readIndexFileSafe(filePath) {
    try {
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const projects = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.projects) ? parsed.projects : []);
        const customTags = Array.isArray(parsed?.customTags) ? parsed.customTags : [];
        return {
            exists: true,
            projects,
            customTags,
            updatedAt: parsed?.updatedAt || null
        };
    } catch (err) {
        return {
            exists: false,
            projects: [],
            customTags: [],
            updatedAt: null,
            error: err?.code || err?.message || null
        };
    }
}

function buildIndexEnvelope(projects, customTags = []) {
    const cleanTags = Array.from(new Set(
        (Array.isArray(customTags) ? customTags : [])
            .map(t => String(t ?? '').trim())
            .filter(Boolean)
    ));
    const envelope = {
        schemaVersion: metafoldSchema.SCHEMA_VERSION,
        schemaType: metafoldSchema.SCHEMA_TYPES.USER_INDEX,
        version: metafoldSchema.SCHEMA_VERSION,
        updatedAt: new Date().toISOString(),
        projects: Array.isArray(projects) ? projects : []
    };
    if (cleanTags.length > 0) {
        envelope.customTags = cleanTags;
    }
    return envelope;
}

/**
 * Merge two project lists with UUID-first (`projectId` / `metafold_project_id`) deduplication,
 * falling back to normalized `path`. When both lists contain the same project, the entry with
 * the newer timestamp wins (`updated_at` / `System.LastUpdatedAt` / `modified` / `created_at`).
 *
 * @param {Array<Object>} baseList
 * @param {Array<Object>} incomingList
 * @returns {Array<Object>}
 */
function mergeProjectLists(baseList = [], incomingList = []) {
    const entries = [];
    const byUuid = new Map();
    const byPath = new Map();

    const register = (project, isIncoming) => {
        if (!project || typeof project !== 'object') return;
        const uuid = extractProjectId(project);
        const pathKey = normalizePathKey(project.path);
        if (!uuid && !pathKey) return;

        let existingIdx = -1;
        if (uuid && byUuid.has(uuid)) {
            existingIdx = byUuid.get(uuid);
        } else if (pathKey && byPath.has(pathKey)) {
            existingIdx = byPath.get(pathKey);
        }

        if (existingIdx === -1) {
            const idx = entries.length;
            entries.push(project);
            if (uuid) byUuid.set(uuid, idx);
            if (pathKey) byPath.set(pathKey, idx);
            return;
        }

        const existing = entries[existingIdx];
        const existingTs = getProjectTimestampMs(existing);
        const incomingTs = getProjectTimestampMs(project);

        let winner = existing;
        let loser = project;
        if (incomingTs > existingTs) {
            winner = project;
            loser = existing;
        } else if (incomingTs === existingTs) {
            const incRich = getMetadataRichness(project);
            const extRich = getMetadataRichness(existing);
            if (incRich > extRich || (incRich === extRich && isIncoming)) {
                winner = project;
                loser = existing;
            }
        }

        // Preserve projectId if loser had it and winner didn't
        const mergedEntry = (!extractProjectId(winner) && extractProjectId(loser))
            ? { ...winner, projectId: extractProjectId(loser) }
            : winner;

        entries[existingIdx] = mergedEntry;

        const mergedUuid = extractProjectId(mergedEntry);
        const mergedPath = normalizePathKey(mergedEntry.path);
        if (mergedUuid) byUuid.set(mergedUuid, existingIdx);
        if (mergedPath) byPath.set(mergedPath, existingIdx);
        if (uuid) byUuid.set(uuid, existingIdx);
        if (pathKey) byPath.set(pathKey, existingIdx);
    };

    for (const p of (Array.isArray(baseList) ? baseList : [])) {
        register(p, false);
    }
    for (const p of (Array.isArray(incomingList) ? incomingList : [])) {
        register(p, true);
    }

    return entries;
}

function computeProjectsFingerprint(projects, customTags = []) {
    const normProjects = (Array.isArray(projects) ? projects : []).map(p => ({
        id: extractProjectId(p),
        path: normalizePathKey(p?.path),
        ts: getProjectTimestampMs(p),
        name: p?.name || '',
        fields: getMetadataRichness(p)
    })).sort((a, b) => (a.id || a.path).localeCompare(b.id || b.path));
    const normTags = Array.from(new Set((customTags || []).map(t => String(t).trim()).filter(Boolean))).sort();
    return JSON.stringify({ p: normProjects, t: normTags });
}

async function loadUserIndexConfig(metafoldDir, userInfo = null) {
    try {
        const { filePath } = resolveConfigFilePath(metafoldDir, userInfo);
        const raw = await fs.readFile(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const enabled = Boolean(parsed?.enabled);
        const customFolder = cleanFolderPath(parsed?.customFolder || '');
        const customFileName = sanitizeIndexFileName(parsed?.customFileName || '');
        const resolved = customFolder ? resolveCustomIndexPath(customFolder, userInfo, customFileName) : null;
        return {
            enabled,
            customFolder,
            customFileName,
            resolvedCustomPath: resolved?.filePath || '',
            resolvedProfilePath: resolved?.profileFilePath || '',
            updatedAt: parsed?.updatedAt || null
        };
    } catch (_) {
        return {
            enabled: false,
            customFolder: '',
            customFileName: '',
            resolvedCustomPath: '',
            resolvedProfilePath: '',
            updatedAt: null
        };
    }
}

async function saveUserIndexConfig(metafoldDir, userInfo = null, config = {}) {
    const { filePath } = resolveConfigFilePath(metafoldDir, userInfo);
    const enabled = Boolean(config.enabled);
    const customFolder = cleanFolderPath(config.customFolder || '');
    const customFileName = sanitizeIndexFileName(config.customFileName || '');
    const payload = {
        schemaVersion: metafoldSchema.SCHEMA_VERSION,
        enabled,
        customFolder,
        ...(customFileName ? { customFileName } : {}),
        updatedAt: new Date().toISOString()
    };
    await writeJsonAtomic(filePath, payload);
    const resolved = customFolder ? resolveCustomIndexPath(customFolder, userInfo, customFileName) : null;
    return {
        success: true,
        enabled,
        customFolder,
        customFileName,
        resolvedCustomPath: resolved?.filePath || '',
        resolvedProfilePath: resolved?.profileFilePath || '',
        configPath: filePath
    };
}

/**
 * Strip any accidental sensitive keys before writing a companion `user_profile_*.json` to a shared folder.
 */
function sanitizeSharedProfileBundle(bundle = {}) {
    const safeUser = (bundle.user && typeof bundle.user === 'object') ? {
        username: String(bundle.user.username || '').trim(),
        title: String(bundle.user.title || '').trim(),
        firstName: String(bundle.user.firstName || '').trim(),
        lastName: String(bundle.user.lastName || '').trim(),
        email: String(bundle.user.email || '').trim(),
        orcid: String(bundle.user.orcid || '').trim(),
        affiliation: String(bundle.user.affiliation || '').trim(),
        role: String(bundle.user.role || '').trim()
    } : null;

    const safeGroup = (bundle.group && typeof bundle.group === 'object') ? {
        name: String(bundle.group.name || '').trim(),
        principalInvestigator: String(bundle.group.principalInvestigator || '').trim(),
        piEmail: String(bundle.group.piEmail || '').trim(),
        piOrcid: String(bundle.group.piOrcid || '').trim(),
        institution: String(bundle.group.institution || '').trim(),
        department: String(bundle.group.department || '').trim(),
        description: String(bundle.group.description || '').trim()
    } : null;

    return {
        schemaVersion: metafoldSchema.SCHEMA_VERSION,
        schemaType: 'metafold-shared-profile',
        updatedAt: new Date().toISOString(),
        user: safeUser && (safeUser.username || safeUser.firstName || safeUser.lastName || safeUser.orcid || safeUser.email) ? safeUser : null,
        group: safeGroup && safeGroup.name ? safeGroup : null
    };
}

async function readSharedProfileFile(profileFilePath) {
    try {
        const raw = await fs.readFile(profileFilePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return {
            user: parsed.user && typeof parsed.user === 'object' ? parsed.user : null,
            group: parsed.group && typeof parsed.group === 'object' ? parsed.group : null,
            updatedAt: parsed.updatedAt || null
        };
    } catch (_) {
        return null;
    }
}

async function saveSharedProfile({
    metafoldDir,
    userInfo = null,
    profileBundle = {},
    timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS
}) {
    const config = await loadUserIndexConfig(metafoldDir, userInfo);
    if (!config.enabled || !config.customFolder) {
        return { success: false, skipped: true, reason: 'Custom User Index not enabled' };
    }
    const customInfo = resolveCustomIndexPath(config.customFolder, userInfo, config.customFileName);
    const reach = await checkFolderReachable(customInfo.baseDir, timeoutMs);
    if (!reach.reachable) {
        return { success: false, reachable: false, reason: reach.reason || 'Unreachable' };
    }

    const sanitized = sanitizeSharedProfileBundle(profileBundle);
    if (!sanitized.user && !sanitized.group) {
        return { success: false, skipped: true, reason: 'No profile info to save' };
    }

    await writeJsonAtomic(customInfo.profileFilePath, sanitized);
    return {
        success: true,
        reachable: true,
        profileFilePath: customInfo.profileFilePath,
        profile: sanitized
    };
}

/**
 * Inspect a chosen folder for existing `user_index*.json` and companion `user_profile*.json` files
 * so users on a second PC (even without User Management or with a different username) can connect
 * and import their existing index + RDM profile with 1 click.
 */
async function inspectCustomFolder({ customFolder, userInfo = null, customFileName = '', timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS }) {
    const resolved = resolveCustomIndexPath(customFolder, userInfo, customFileName);
    if (!resolved.baseDir) {
        return {
            success: false,
            reachable: false,
            reason: 'Please select a folder path.',
            resolvedPath: '',
            existingIndices: []
        };
    }
    const check = await checkFolderReachable(resolved.baseDir, timeoutMs);
    if (!check.reachable) {
        return {
            success: false,
            reachable: false,
            reason: check.reason || 'Folder is not reachable',
            resolvedPath: resolved.filePath,
            indexDir: resolved.indexDir,
            expectedFileName: resolved.expectedFileName,
            existingIndices: []
        };
    }

    const existingIndices = [];
    try {
        const dirEntries = await fs.readdir(resolved.indexDir, { withFileTypes: true });
        const indexFiles = dirEntries
            .filter(e => e.isFile() && /^user_index(?:_[a-zA-Z0-9._-]+)?\.json$/i.test(e.name))
            .map(e => e.name)
            .sort((a, b) => a.localeCompare(b));

        for (const fileName of indexFiles) {
            const fullPath = path.join(resolved.indexDir, fileName);
            const idxData = await readIndexFileSafe(fullPath);
            const profileFileName = deriveProfileFileName(fileName);
            const profilePath = path.join(resolved.indexDir, profileFileName);
            const profile = await readSharedProfileFile(profilePath);
            const label = profile?.user?.username || extractUserLabelFromIndexFileName(fileName);

            existingIndices.push({
                fileName,
                filePath: fullPath,
                label,
                projectCount: idxData.projects.length,
                updatedAt: idxData.updatedAt || null,
                isExpectedForCurrentUser: fileName.toLowerCase() === resolved.expectedFileName.toLowerCase(),
                isCurrentlySelected: fileName.toLowerCase() === resolved.fileName.toLowerCase(),
                hasProfile: Boolean(profile && (profile.user || profile.group)),
                profile
            });
        }
    } catch (_) {
        // MetaFold subfolder does not exist yet — that's fine (empty/fresh folder)
    }

    const directHit = existingIndices.find(e => e.fileName.toLowerCase() === resolved.fileName.toLowerCase());
    return {
        success: true,
        reachable: true,
        baseDir: resolved.baseDir,
        indexDir: resolved.indexDir,
        resolvedPath: resolved.filePath,
        fileName: resolved.fileName,
        expectedFileName: resolved.expectedFileName,
        existingFile: Boolean(directHit),
        existingCount: directHit ? directHit.projectCount : 0,
        existingIndices
    };
}

async function testCustomFolder({ customFolder, userInfo = null, customFileName = '', timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS }) {
    return await inspectCustomFolder({ customFolder, userInfo, customFileName, timeoutMs });
}

/**
 * Load the User Index for a user.
 * - When custom folder is enabled & reachable: two-way merges local & shared index (newest wins)
 *   and atomically syncs both files so offline work is automatically reconciled.
 * - When custom folder is enabled & unreachable: falls back cleanly to local `user_index.json`
 *   and reports `syncStatus.mode = 'local_fallback'`.
 */
async function loadUserIndex({
    metafoldDir,
    localTemplatesDir,
    userInfo = null,
    populateLineage = null,
    timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS
}) {
    const localPath = path.join(localTemplatesDir, 'user_index.json');
    const localData = await readIndexFileSafe(localPath);
    const config = await loadUserIndexConfig(metafoldDir, userInfo);

    if (!config.enabled || !config.customFolder) {
        const projects = localData.projects;
        if (typeof populateLineage === 'function') populateLineage(projects);
        return {
            success: true,
            projects,
            customTags: localData.customTags,
            indexPath: localPath,
            count: projects.length,
            syncStatus: {
                enabled: false,
                reachable: true,
                mode: 'local',
                localPath,
                customPath: null,
                customFolder: ''
            }
        };
    }

    const customInfo = resolveCustomIndexPath(config.customFolder, userInfo, config.customFileName);
    const reach = await checkFolderReachable(customInfo.baseDir, timeoutMs);

    if (!reach.reachable) {
        const projects = localData.projects;
        if (typeof populateLineage === 'function') populateLineage(projects);
        return {
            success: true,
            projects,
            customTags: localData.customTags,
            indexPath: localPath,
            count: projects.length,
            syncStatus: {
                enabled: true,
                reachable: false,
                mode: 'local_fallback',
                localPath,
                customPath: customInfo.filePath,
                customFolder: customInfo.baseDir,
                reason: reach.reason || 'Unreachable'
            }
        };
    }

    const customData = await readIndexFileSafe(customInfo.filePath);
    const mergedProjects = mergeProjectLists(customData.projects, localData.projects);
    const mergedTags = Array.from(new Set([...customData.customTags, ...localData.customTags]));
    if (typeof populateLineage === 'function') populateLineage(mergedProjects);

    const mergedFp = computeProjectsFingerprint(mergedProjects, mergedTags);
    const customFp = computeProjectsFingerprint(customData.projects, customData.customTags);
    const localFp = computeProjectsFingerprint(localData.projects, localData.customTags);

    const envelope = buildIndexEnvelope(mergedProjects, mergedTags);
    let writeWarning = null;

    if (!customData.exists || mergedFp !== customFp) {
        try {
            await writeJsonAtomic(customInfo.filePath, envelope);
        } catch (err) {
            writeWarning = err?.message || 'Could not write shared index';
        }
    }

    if (!localData.exists || mergedFp !== localFp) {
        try {
            await writeJsonAtomic(localPath, envelope);
        } catch (_) {}
    }

    return {
        success: true,
        projects: mergedProjects,
        customTags: mergedTags,
        indexPath: writeWarning ? localPath : customInfo.filePath,
        count: mergedProjects.length,
        syncStatus: {
            enabled: true,
            reachable: !writeWarning,
            mode: writeWarning ? 'local_fallback' : 'synced',
            localPath,
            customPath: customInfo.filePath,
            customFolder: customInfo.baseDir,
            syncedAt: new Date().toISOString(),
            mergedChanges: mergedFp !== customFp || mergedFp !== localFp,
            reason: writeWarning
        }
    };
}

/**
 * Merge new/updated projects (and optional customTags) into local + shared index (if reachable).
 */
async function mergeProjectsIntoUserIndex({
    metafoldDir,
    localTemplatesDir,
    userInfo = null,
    newProjects = [],
    extraTags = [],
    populateLineage = null,
    timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS
}) {
    const localPath = path.join(localTemplatesDir, 'user_index.json');
    const localData = await readIndexFileSafe(localPath);
    const config = await loadUserIndexConfig(metafoldDir, userInfo);

    let customInfo = null;
    let customReachable = false;
    let customData = { exists: false, projects: [], customTags: [] };
    let fallbackReason = null;

    if (config.enabled && config.customFolder) {
        customInfo = resolveCustomIndexPath(config.customFolder, userInfo, config.customFileName);
        const reach = await checkFolderReachable(customInfo.baseDir, timeoutMs);
        customReachable = reach.reachable;
        fallbackReason = reach.reason || null;
        if (customReachable) {
            customData = await readIndexFileSafe(customInfo.filePath);
        }
    }

    // Merge remote (if reachable) + local + newProjects (incoming always wins on equal timestamp)
    const combinedExisting = customReachable
        ? mergeProjectLists(customData.projects, localData.projects)
        : localData.projects;
    const mergedProjects = mergeProjectLists(combinedExisting, newProjects);
    const mergedTags = Array.from(new Set([
        ...customData.customTags,
        ...localData.customTags,
        ...(Array.isArray(extraTags) ? extraTags : [])
    ]));

    if (typeof populateLineage === 'function') populateLineage(mergedProjects);

    const envelope = buildIndexEnvelope(mergedProjects, mergedTags);
    await writeJsonAtomic(localPath, envelope);

    let wroteCustom = false;
    if (customInfo && customReachable) {
        try {
            await writeJsonAtomic(customInfo.filePath, envelope);
            wroteCustom = true;
        } catch (err) {
            fallbackReason = err?.message || 'Could not write shared index';
        }
    }

    return {
        success: true,
        projects: mergedProjects,
        count: mergedProjects.length,
        indexPath: wroteCustom ? customInfo.filePath : localPath,
        syncStatus: {
            enabled: Boolean(config.enabled && config.customFolder),
            reachable: Boolean(!config.enabled || !config.customFolder || wroteCustom),
            mode: (!config.enabled || !config.customFolder)
                ? 'local'
                : (wroteCustom ? 'synced' : 'local_fallback'),
            localPath,
            customPath: customInfo?.filePath || null,
            customFolder: customInfo?.baseDir || '',
            reason: fallbackReason
        }
    };
}

/**
 * Remove a project (matched by normalized path OR projectId) from local & shared index (if reachable).
 */
async function removeProjectFromUserIndex({
    metafoldDir,
    localTemplatesDir,
    userInfo = null,
    projectPath,
    projectId = null,
    timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS
}) {
    const localPath = path.join(localTemplatesDir, 'user_index.json');
    const targetPathKey = normalizePathKey(projectPath);
    const targetId = String(projectId || '').trim().toLowerCase();

    const matchesTarget = (p) => {
        if (!p || typeof p !== 'object') return false;
        if (targetId && extractProjectId(p) === targetId) return true;
        if (targetPathKey && normalizePathKey(p.path) === targetPathKey) return true;
        return false;
    };

    const localData = await readIndexFileSafe(localPath);
    // Also discover projectId from local entry if caller only passed path
    let resolvedTargetId = targetId;
    if (!resolvedTargetId && targetPathKey) {
        const hit = localData.projects.find(p => normalizePathKey(p?.path) === targetPathKey);
        if (hit) resolvedTargetId = extractProjectId(hit);
    }

    const matchesAny = (p) => {
        if (matchesTarget(p)) return true;
        if (resolvedTargetId && extractProjectId(p) === resolvedTargetId) return true;
        return false;
    };

    const filteredLocal = localData.projects.filter(p => !matchesAny(p));
    await writeJsonAtomic(localPath, buildIndexEnvelope(filteredLocal, localData.customTags));

    const config = await loadUserIndexConfig(metafoldDir, userInfo);
    let finalCount = filteredLocal.length;

    if (config.enabled && config.customFolder) {
        const customInfo = resolveCustomIndexPath(config.customFolder, userInfo, config.customFileName);
        const reach = await checkFolderReachable(customInfo.baseDir, timeoutMs);
        if (reach.reachable) {
            const customData = await readIndexFileSafe(customInfo.filePath);
            if (customData.exists) {
                const filteredCustom = customData.projects.filter(p => !matchesAny(p));
                await writeJsonAtomic(customInfo.filePath, buildIndexEnvelope(filteredCustom, customData.customTags));
                finalCount = filteredCustom.length;
            }
        }
    }

    return { success: true, count: finalCount };
}

/**
 * Clear local & shared index (if reachable).
 */
async function clearUserIndex({
    metafoldDir,
    localTemplatesDir,
    userInfo = null,
    timeoutMs = DEFAULT_REACHABILITY_TIMEOUT_MS
}) {
    const localPath = path.join(localTemplatesDir, 'user_index.json');
    const emptyEnvelope = buildIndexEnvelope([], []);
    await writeJsonAtomic(localPath, emptyEnvelope);

    const config = await loadUserIndexConfig(metafoldDir, userInfo);
    if (config.enabled && config.customFolder) {
        const customInfo = resolveCustomIndexPath(config.customFolder, userInfo, config.customFileName);
        const reach = await checkFolderReachable(customInfo.baseDir, timeoutMs);
        if (reach.reachable) {
            try {
                await writeJsonAtomic(customInfo.filePath, emptyEnvelope);
            } catch (_) {}
        }
    }

    return { success: true };
}

module.exports = {
    DEFAULT_REACHABILITY_TIMEOUT_MS,
    sanitizeSegment,
    resolveUsername,
    normalizePathKey,
    extractProjectId,
    getProjectTimestampMs,
    cleanFolderPath,
    resolveCustomIndexPath,
    resolveConfigFilePath,
    checkFolderReachable,
    mergeProjectLists,
    loadUserIndexConfig,
    saveUserIndexConfig,
    sanitizeIndexFileName,
    deriveProfileFileName,
    sanitizeSharedProfileBundle,
    readSharedProfileFile,
    saveSharedProfile,
    inspectCustomFolder,
    testCustomFolder,
    loadUserIndex,
    mergeProjectsIntoUserIndex,
    removeProjectFromUserIndex,
    clearUserIndex
};
