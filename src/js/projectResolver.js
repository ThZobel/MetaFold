/**
 * MetaFold Offline-First Project UUID Resolver
 *
 * Resolves scanned/entered project UUIDs or URIs (`metafold:proj:<uuid>`) against:
 * 1. The Living User Index (`user_index.json`) via Electron IPC
 * 2. In-memory scanned projects (`window.projectScanner.projects`) as fallback
 * 3. Live `<ProjectName>-metadata.json` on disk (when accessible) for freshest metadata
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.projectResolver = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const projectResolver = {
        _getUuidHelper() {
            if (typeof window !== 'undefined' && window.metafoldTemplateUuid) {
                return window.metafoldTemplateUuid;
            }
            if (typeof require === 'function') {
                try {
                    return require('./shared/templateUuid.js');
                } catch (_) {}
            }
            return null;
        },

        _extractProjectUuid(project, helper) {
            if (!project || typeof project !== 'object') return null;
            const raw = project.metafold_project_id
                || project.projectId
                || project.metadata?.metafold_project_id
                || '';
            const str = typeof raw === 'string' ? raw : String(raw || '');
            return helper ? helper.normalizeUuid(str) : (str.trim().toLowerCase() || null);
        },

        _getCandidateMetadataFilenames(project) {
            const names = [];
            if (project?.metadataFile && typeof project.metadataFile === 'string') {
                names.push(project.metadataFile);
            }
            if (project?.metadataFilename && typeof project.metadataFilename === 'string') {
                names.push(project.metadataFilename);
            }
            const projName = project?.name || project?.metadata?.projectName;
            if (projName && typeof projName === 'string') {
                names.push(`${projName}-metadata.json`);
            }
            return Array.from(new Set(names));
        },

        async _tryReadFreshMetadataFromDisk(project, targetUuid, helper) {
            if (typeof window === 'undefined' || !window.electronAPI) {
                return null;
            }
            const api = window.electronAPI;
            const projectPath = project?.path;
            if (!projectPath || typeof api.readFile !== 'function') {
                return null;
            }

            const cleanDir = String(projectPath).replace(/[\\/]+$/, '');
            const sep = cleanDir.includes('\\') ? '\\' : '/';

            let candidateFiles = this._getCandidateMetadataFilenames(project);
            if (typeof api.listDirectory === 'function') {
                try {
                    const entries = await api.listDirectory(cleanDir);
                    const files = Array.isArray(entries) ? entries.filter(f => f && f.isFile) : [];
                    const metaFiles = files
                        .filter(f => f.name.endsWith('-metadata.json') && !f.name.startsWith('.') && !f.name.endsWith('.metafold-sidecar.json'))
                        .map(f => f.name);
                    const readyFiles = files.filter(f => f.name === 'ReadyToImport.json').map(f => f.name);
                    candidateFiles = Array.from(new Set([...candidateFiles, ...metaFiles, ...readyFiles]));
                } catch (_) {
                    // Directory might be offline or unreadable; still try direct filename hints below
                }
            }

            for (const fileName of candidateFiles) {
                const fullPath = `${cleanDir}${sep}${fileName}`;
                try {
                    const rawStr = await api.readFile(fullPath);
                    if (!rawStr) continue;
                    const parsed = JSON.parse(rawStr);
                    if (!parsed || typeof parsed !== 'object') continue;
                    const diskUuid = this._extractProjectUuid(parsed, helper);
                    if (diskUuid && targetUuid && diskUuid !== targetUuid) {
                        continue;
                    }
                    return {
                        metadata: parsed,
                        filePath: fullPath,
                        fileName
                    };
                } catch (_) {
                    // Try next candidate or fall back to index snapshot
                }
            }

            return null;
        },

        /**
         * Find a MetaFold project by scanned code or UUID.
         * @param {string} rawCodeOrUuid
         * @param {Object} [options={}]
         * @param {boolean} [options.refreshFromDisk=true]
         * @returns {Promise<Object>}
         */
        async findProjectByUuid(rawCodeOrUuid, options = {}) {
            const helper = this._getUuidHelper();
            if (!helper) {
                return { found: false, reason: 'missing_helper', message: 'UUID helper not loaded.' };
            }

            const parsed = helper.parseProjectCode(rawCodeOrUuid);
            if (!parsed.matched || !parsed.uuid) {
                return {
                    found: false,
                    reason: 'invalid_code',
                    uuid: null,
                    message: 'Code contains no valid MetaFold Project UUID (expected metafold:proj:<uuid> or UUID).'
                };
            }

            const targetUuid = parsed.uuid;
            const userInfo = (typeof window !== 'undefined' && window.userManager?.getCurrentUserInfo)
                ? window.userManager.getCurrentUserInfo()
                : null;

            let candidates = [];
            if (typeof window !== 'undefined' && window.electronAPI?.loadUserIndex) {
                try {
                    const idxRes = await window.electronAPI.loadUserIndex(userInfo);
                    if (idxRes && idxRes.success && Array.isArray(idxRes.projects)) {
                        candidates = idxRes.projects;
                    }
                } catch (_) {}
            }

            // Fallback / merge with currently loaded scanner list
            if (typeof window !== 'undefined' && Array.isArray(window.projectScanner?.projects) && window.projectScanner.projects.length > 0) {
                if (candidates.length === 0) {
                    candidates = window.projectScanner.projects;
                } else {
                    const seenPaths = new Set(candidates.map(p => p.path).filter(Boolean));
                    for (const sp of window.projectScanner.projects) {
                        if (!sp.path || !seenPaths.has(sp.path)) {
                            candidates.push(sp);
                        }
                    }
                }
            }

            const match = candidates.find(p => this._extractProjectUuid(p, helper) === targetUuid);
            if (!match) {
                return {
                    found: false,
                    reason: 'not_found',
                    uuid: targetUuid,
                    message: `Project UUID ${targetUuid} was not found in the Living User Index.`
                };
            }

            const refreshFromDisk = options.refreshFromDisk !== false;
            let diskResult = null;
            if (refreshFromDisk) {
                diskResult = await this._tryReadFreshMetadataFromDisk(match, targetUuid, helper);
            }

            if (diskResult) {
                return {
                    found: true,
                    uuid: targetUuid,
                    project: match,
                    projectName: diskResult.metadata.projectName || match.name || 'Unnamed Project',
                    projectDir: match.path || null,
                    metadata: diskResult.metadata,
                    metadataFilePath: diskResult.filePath,
                    metadataFileName: diskResult.fileName,
                    source: 'disk',
                    offlineFallback: false
                };
            }

            const fallbackMeta = match.metadata && typeof match.metadata === 'object'
                ? match.metadata
                : match;

            return {
                found: true,
                uuid: targetUuid,
                project: match,
                projectName: match.name || fallbackMeta.projectName || 'Unnamed Project',
                projectDir: match.path || null,
                metadata: fallbackMeta,
                metadataFilePath: null,
                metadataFileName: null,
                source: 'user_index',
                offlineFallback: Boolean(refreshFromDisk && match.path)
            };
        },

        /**
         * Resolve an existing project entry from `user_index.json` (works with or without UUID).
         * Prefers live `<ProjectName>-metadata.json` from disk when reachable, falling back cleanly
         * to the cached `user_index.json` snapshot when offline.
         * @param {Object} project
         * @param {Object} [options={}]
         * @param {boolean} [options.refreshFromDisk=true]
         * @returns {Promise<Object>}
         */
        async resolveFromIndexProject(project, options = {}) {
            if (!project || typeof project !== 'object') {
                return { found: false, reason: 'invalid_project', message: 'Invalid project entry.' };
            }

            const helper = this._getUuidHelper();
            const uuid = this._extractProjectUuid(project, helper);
            const refreshFromDisk = options.refreshFromDisk !== false;

            let diskResult = null;
            if (refreshFromDisk && project.path) {
                diskResult = await this._tryReadFreshMetadataFromDisk(project, uuid, helper);
            }

            if (diskResult) {
                const diskUuid = this._extractProjectUuid(diskResult.metadata, helper) || uuid;
                return {
                    found: true,
                    uuid: diskUuid || null,
                    project,
                    projectName: diskResult.metadata.projectName || project.name || 'Unnamed Project',
                    projectDir: project.path || null,
                    metadata: diskResult.metadata,
                    metadataFilePath: diskResult.filePath,
                    metadataFileName: diskResult.fileName,
                    source: 'disk',
                    offlineFallback: false
                };
            }

            const fallbackMeta = project.metadata && typeof project.metadata === 'object'
                ? project.metadata
                : project;

            return {
                found: true,
                uuid: uuid || null,
                project,
                projectName: project.name || fallbackMeta.projectName || 'Unnamed Project',
                projectDir: project.path || null,
                metadata: fallbackMeta,
                metadataFilePath: null,
                metadataFileName: project.metadataFilename || project.metadataFile || null,
                source: 'user_index',
                offlineFallback: Boolean(refreshFromDisk && project.path)
            };
        },

        /**
         * Inspect a folder chosen or dropped by the user.
         * - Contains a MetaFold metadata file -> `{ kind: 'project', resolved }`
         * - Ordinary folder                   -> `{ kind: 'folder', folderPath, folderName }`
         * - Not readable / not a folder       -> `{ kind: 'error', message }`
         * @param {string} folderPath
         * @returns {Promise<Object>}
         */
        async resolveFromFolder(folderPath) {
            const api = typeof window !== 'undefined' ? window.electronAPI : null;
            if (!folderPath || !api || typeof api.listDirectory !== 'function') {
                return { kind: 'error', message: 'Folder access is not available.' };
            }

            const cleanDir = String(folderPath).replace(/[\\/]+$/, '');
            const sep = cleanDir.includes('\\') ? '\\' : '/';
            const folderName = cleanDir.split(/[\\/]/).pop() || cleanDir;

            let entries;
            try {
                entries = await api.listDirectory(cleanDir);
            } catch (_) {
                return { kind: 'error', message: 'This item is not a readable folder.' };
            }
            const files = Array.isArray(entries) ? entries.filter(f => f && f.isFile) : [];

            let candidates = files.filter(f =>
                f.name.endsWith('-metadata.json') &&
                !f.name.startsWith('.') &&
                !f.name.endsWith('.metafold-sidecar.json')
            );
            if (candidates.length === 0) {
                candidates = files.filter(f => f.name === 'ReadyToImport.json');
            }
            if (candidates.length === 0) {
                return { kind: 'folder', folderPath: cleanDir, folderName };
            }

            let chosen = candidates[0];
            if (candidates.length > 1 && typeof api.showMessageBox === 'function') {
                const labels = candidates.map(f => f.name.replace(/-metadata\.json$/i, ''));
                const pick = await api.showMessageBox({
                    type: 'question',
                    title: 'Select Project',
                    message: 'Multiple projects found in this folder.\nWhich one do you want to use?',
                    buttons: ['Cancel', ...labels],
                    defaultId: 1,
                    cancelId: 0
                });
                if (!pick || pick.response === 0) {
                    return { kind: 'cancelled' };
                }
                chosen = candidates[pick.response - 1] || candidates[0];
            }

            const filePath = `${cleanDir}${sep}${chosen.name}`;
            let metadata = null;
            try {
                const raw = await api.readFile(filePath);
                metadata = raw ? JSON.parse(raw) : null;
            } catch (_) {
                metadata = null;
            }
            if (!metadata || typeof metadata !== 'object') {
                return { kind: 'error', message: `Could not read ${chosen.name}.` };
            }

            const helper = this._getUuidHelper();
            const uuid = this._extractProjectUuid(metadata, helper);
            const projectName = metadata.projectName
                || (chosen.name.endsWith('-metadata.json') ? chosen.name.replace(/-metadata\.json$/i, '') : folderName);

            return {
                kind: 'project',
                resolved: {
                    found: true,
                    uuid: uuid || null,
                    project: null,
                    projectName,
                    projectDir: cleanDir,
                    metadata,
                    metadataFilePath: filePath,
                    metadataFileName: chosen.name,
                    source: 'disk',
                    offlineFallback: false
                }
            };
        },

        /**
         * Open a resolved project in the Create tab's "Load Project" (Edit & Sync) mode.
         * @param {Object} resolved
         * @returns {Promise<boolean>}
         */
        async loadProjectForEditing(resolved) {
            if (!resolved || !resolved.found || typeof window === 'undefined') return false;

            let filePath = resolved.metadataFilePath;
            let fileName = resolved.metadataFileName;
            let metadata = resolved.metadata;

            if (!filePath && resolved.projectDir) {
                const sep = resolved.projectDir.includes('\\') ? '\\' : '/';
                fileName = `${resolved.projectName || 'project'}-metadata.json`;
                filePath = `${resolved.projectDir.replace(/[\\/]+$/, '')}${sep}${fileName}`;
            }

            if (window.projectManager?.clearExtendContext) {
                window.projectManager.clearExtendContext(false);
            }
            if (window.projectManager?.clearDerivedSourceContext) {
                window.projectManager.clearDerivedSourceContext(true);
            }

            if (window.metadataLoader) {
                window.metadataLoader.loadedMetadata = metadata;
                window.metadataLoader.loadedFilePath = filePath || 'Unknown location';
                window.metadataLoader.loadedFileName = fileName || 'metadata.json';
                window.metadataLoader.loadedResolvedProject = resolved;
            }

            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('create');
            }

            if (window.experimentForm?.renderLoadedProject) {
                window.experimentForm.renderLoadedProject(
                    metadata,
                    filePath || '',
                    resolved.projectName || 'Loaded Project'
                );
            }

            window.app?.showSuccess?.(`Loaded project "${resolved.projectName}" for editing & sync.`);
            return true;
        },

        /**
         * Enter Extend Project mode for a resolved project so the user can attach another template.
         * @param {Object} resolved
         * @returns {Promise<boolean>}
         */
        async startExtendForResolvedProject(resolved) {
            if (!resolved || !resolved.found || typeof window === 'undefined') return false;

            if (!resolved.projectDir) {
                window.app?.showError?.('Cannot extend project: folder path is not available.');
                return false;
            }

            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('create');
            }

            if (window.templateManager?.currentTemplate?.isLoadedProject) {
                window.templateManager.deselectTemplate(false);
            }

            const sep = resolved.projectDir.includes('\\') ? '\\' : '/';
            const fileName = resolved.metadataFileName || `${resolved.projectName}-metadata.json`;
            const filePath = resolved.metadataFilePath || `${resolved.projectDir.replace(/[\\/]+$/, '')}${sep}${fileName}`;

            if (window.projectManager?.setExtendContext) {
                window.projectManager.setExtendContext({
                    filePath,
                    fileName,
                    projectDir: resolved.projectDir,
                    projectName: resolved.projectName,
                    existingMetadata: resolved.metadata
                });
            }

            if (window.projectHistoryManager?.activeView === 'history') {
                window.projectHistoryManager.setView('templates');
            }

            window.app?.showSuccess?.(`Extend Project active for "${resolved.projectName}". Select a template on the left.`);
            return true;
        },

        /**
         * Extract template reference metadata (`uuid`, `id`, `name`, `category`) from a resolved project.
         * Ignores generic fallback placeholder names like "Unknown Template".
         * @param {Object} resolved
         * @returns {{ uuid: string|null, id: string|null, name: string|null, category: string|null } | null}
         */
        extractTemplateRef(resolved) {
            const helper = this._getUuidHelper();
            const sources = [
                resolved?.metadata?.template,
                resolved?.metadata?.templateInfo,
                resolved?.project?.template,
                resolved?.project?.templateInfo
            ].filter(s => s && typeof s === 'object');

            const PLACEHOLDER_NAMES = new Set(['unknown template', 'loaded project', 'experiment metadata']);
            let uuid = null;
            let id = null;
            let name = null;
            let category = null;

            for (const src of sources) {
                if (!uuid && src.uuid) {
                    const norm = helper ? helper.normalizeUuid(String(src.uuid)) : String(src.uuid).trim().toLowerCase();
                    if (norm) uuid = norm;
                }
                if (!id && src.id && typeof src.id === 'string' && src.id.trim()) {
                    id = src.id.trim();
                }
                if (!name && src.name && typeof src.name === 'string') {
                    const cleanName = src.name.trim();
                    if (cleanName && !PLACEHOLDER_NAMES.has(cleanName.toLowerCase())) {
                        name = cleanName;
                    }
                }
                if (!category && src.category && typeof src.category === 'string' && src.category.trim()) {
                    category = src.category.trim();
                }
            }

            if (!uuid && !id && !name) return null;
            return { uuid, id, name, category };
        },

        /**
         * Resolve and open the template originally used by a scanned project.
         * Tries template UUID first (local + remote repos via templateResolver),
         * then falls back to local own / shared group templates by id or name.
         * @param {Object} resolved
         * @returns {Promise<Object>}
         */
        async resolveAndOpenTemplateForProject(resolved) {
            const ref = this.extractTemplateRef(resolved);
            if (!ref) {
                return {
                    success: false,
                    reason: 'no_template_ref',
                    message: 'This project does not record which template was used.'
                };
            }

            const tr = typeof window !== 'undefined' ? window.templateResolver : null;
            const tm = typeof window !== 'undefined' ? window.templateManager : null;

            // Priority 1: Resolve by Template UUID (supports local own, local group, and remote repos)
            if (ref.uuid && tr && typeof tr.resolveAndOpen === 'function') {
                const uuidRes = await tr.resolveAndOpen(ref.uuid, { silent: true });
                if (uuidRes && uuidRes.success) {
                    return {
                        success: true,
                        source: uuidRes.source || 'uuid',
                        template: uuidRes.template || tm?.currentTemplate || null,
                        templateRef: ref
                    };
                }
            }

            // Priority 2: Fallback lookup in local own + shared group templates by id or name
            if (tm) {
                if ((!Array.isArray(tm.groupTemplates) || tm.groupTemplates.length === 0) && typeof tm.loadGroupTemplates === 'function') {
                    try {
                        await tm.loadGroupTemplates();
                    } catch (_) {}
                }

                const ownList = Array.isArray(tm.templates) ? tm.templates.map(t => ({ ...t, isOwn: true })) : [];
                const groupList = Array.isArray(tm.groupTemplates) ? tm.groupTemplates.map(t => ({ ...t, isOwn: false, isShared: true })) : [];
                const pool = [...ownList, ...groupList];

                let matched = null;
                if (ref.id) {
                    matched = pool.find(t => t.id && t.id === ref.id) || null;
                }
                if (!matched && ref.name) {
                    matched = pool.find(t => t.name === ref.name)
                        || pool.find(t => t.name && t.name.toLowerCase() === ref.name.toLowerCase())
                        || null;
                }

                if (matched && tr && typeof tr.selectTemplateObject === 'function') {
                    const selected = tr.selectTemplateObject(matched);
                    if (selected) {
                        return {
                            success: true,
                            source: matched.isOwn ? 'local_own' : 'local_group',
                            template: matched,
                            templateRef: ref
                        };
                    }
                }
            }

            const refLabel = ref.name || ref.uuid || ref.id;
            return {
                success: false,
                reason: 'template_not_found',
                templateRef: ref,
                message: `Original template "${refLabel}" could not be found locally or in configured repositories.`
            };
        },

        /**
         * Switch to Discover tab and focus the resolved project in Facet Search / Living User Index.
         * @param {Object} resolved
         * @returns {Promise<boolean>}
         */
        async revealInDiscover(resolved) {
            if (!resolved || !resolved.found || typeof window === 'undefined') return false;

            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('discover');
            }

            if (window.facetSearch && typeof window.facetSearch.openFromUserIndex === 'function') {
                await window.facetSearch.openFromUserIndex(false);
                if (typeof window.facetSearch.selectAndInspectProject === 'function') {
                    window.facetSearch.selectAndInspectProject({
                        uuid: resolved.uuid,
                        path: resolved.projectDir,
                        name: resolved.projectName
                    });
                }
                return true;
            }

            if (window.projectScanner && typeof window.projectScanner.loadFromUserIndex === 'function') {
                await window.projectScanner.loadFromUserIndex();
                return true;
            }

            return false;
        },

        /**
         * Retrieve or reconstruct the resolved project context for the currently loaded project
         * in the Create Project tab (works for projects loaded from History, Scan, Drop, or Browse).
         * @returns {Object|null}
         */
        getActiveLoadedProjectResolved() {
            if (typeof window === 'undefined') return null;
            const currentTpl = window.templateManager?.currentTemplate;
            if (!currentTpl || !currentTpl.isLoadedProject) return null;

            const loader = window.metadataLoader;
            const cached = loader?.loadedResolvedProject;
            const currentFilePath = currentTpl.filePath || loader?.loadedFilePath || null;

            if (cached && cached.found) {
                if (!currentFilePath || !cached.metadataFilePath || cached.metadataFilePath === currentFilePath) {
                    return cached;
                }
            }

            const metadata = loader?.loadedMetadata || null;
            if (!metadata || typeof metadata !== 'object') return null;

            const helper = this._getUuidHelper();
            const uuid = this._extractProjectUuid(metadata, helper);
            const cleanFilePath = (currentFilePath && currentFilePath !== 'Unknown location') ? currentFilePath : null;
            const projectDir = cleanFilePath ? cleanFilePath.replace(/[\\/][^\\/]+$/, '') : null;
            const fileName = loader?.loadedFileName || (cleanFilePath ? cleanFilePath.split(/[\\/]/).pop() : null);
            const projectName = currentTpl.name || metadata.projectName || 'Loaded Project';

            return {
                found: true,
                uuid: uuid || null,
                project: null,
                projectName,
                projectDir,
                metadata,
                metadataFilePath: cleanFilePath,
                metadataFileName: fileName,
                source: cleanFilePath ? 'disk' : 'user_index',
                offlineFallback: false
            };
        },

        /**
         * Start Reuse / Derived Project mode from the currently loaded project in the footer bar.
         * @returns {boolean}
         */
        reuseLoadedProject() {
            const resolved = this.getActiveLoadedProjectResolved();
            if (!resolved) {
                window.app?.showError?.('No loaded project available to reuse.');
                return false;
            }
            const tplRef = this.extractTemplateRef(resolved);
            const tplName = tplRef?.name || resolved.metadata?.template?.name || resolved.metadata?.templateInfo?.name || null;
            if (typeof window.switchMainTab === 'function') {
                window.switchMainTab('create');
            }
            window.projectManager?.setDerivedSourceContext?.(resolved, tplRef, tplName);
            return true;
        },

        /**
         * Start Extend Project mode from the currently loaded project in the footer bar.
         * @returns {Promise<boolean>}
         */
        async extendLoadedProject() {
            const resolved = this.getActiveLoadedProjectResolved();
            if (!resolved) {
                window.app?.showError?.('No loaded project available to extend.');
                return false;
            }
            return await this.startExtendForResolvedProject(resolved);
        },

        /**
         * Reveal the currently loaded project in the Discover tab.
         * @returns {Promise<boolean>}
         */
        async revealLoadedProjectInDiscover() {
            const resolved = this.getActiveLoadedProjectResolved();
            if (!resolved) {
                window.app?.showError?.('No loaded project available to open in Discover.');
                return false;
            }
            return await this.revealInDiscover(resolved);
        },

        /**
         * Extract all clickable external & local links for a resolved project
         * (OMERO, eLabFTW, RSpace, README HTML, Project Folder).
         * @param {Object} resolved
         * @returns {{ omero: string, elabftw: string, rspace: string, readmePath: string, folderPath: string }}
         */
        extractLoadedProjectLinks(resolved) {
            const pickUrl = (val) => {
                if (!val) return '';
                if (typeof val === 'string') return /^https?:\/\//i.test(val.trim()) ? val.trim() : '';
                if (typeof val === 'object') {
                    const candidate = val.url || val.link || val.webUrl || '';
                    return (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) ? candidate.trim() : '';
                }
                return '';
            };

            const meta = (resolved?.metadata && typeof resolved.metadata === 'object') ? resolved.metadata : {};
            const proj = (resolved?.project && typeof resolved.project === 'object') ? resolved.project : {};
            const containers = [
                meta.metafold_integration?.external_links,
                meta.integrations,
                proj.integrations,
                proj.metadata?.metafold_integration?.external_links,
                proj.metadata?.integrations
            ].filter(c => c && typeof c === 'object');

            let omero = '';
            let elabftw = '';
            let rspace = '';

            for (const c of containers) {
                if (!omero) omero = pickUrl(c.omero || c.OMERO);
                if (!elabftw) elabftw = pickUrl(c.elabftw || c.elabFTW || c.eLabFTW);
                if (!rspace) rspace = pickUrl(c.rspace || c.RSpace);
            }

            const folderPath = String(resolved?.projectDir || proj.path || '').replace(/[\\/]+$/, '');
            let readmePath = '';
            if (folderPath) {
                const sep = folderPath.includes('\\') ? '\\' : '/';
                const readmeFile = proj.readmeFilename
                    || (resolved?.projectName ? `${resolved.projectName}-README.html` : '');
                if (readmeFile) {
                    readmePath = `${folderPath}${sep}${readmeFile}`;
                }
            }

            return { omero, elabftw, rspace, readmePath, folderPath };
        },

        _linksPopoverCleanup: null,

        closeLoadedProjectLinksPopover() {
            if (typeof document === 'undefined') return;
            if (typeof this._linksPopoverCleanup === 'function') {
                this._linksPopoverCleanup();
                this._linksPopoverCleanup = null;
            }
            const existing = document.getElementById('mfLoadedProjectLinksPopover');
            if (existing) existing.remove();
            const btn = document.getElementById('loadedProjectLinksBtn');
            if (btn) btn.setAttribute('aria-expanded', 'false');
        },

        async toggleLoadedProjectLinksPopover(triggerEl) {
            if (typeof document === 'undefined' || typeof window === 'undefined') return;
            const existing = document.getElementById('mfLoadedProjectLinksPopover');
            if (existing) {
                this.closeLoadedProjectLinksPopover();
                return;
            }

            const resolved = this.getActiveLoadedProjectResolved();
            if (!resolved) {
                window.app?.showError?.('No loaded project available.');
                return;
            }

            const links = this.extractLoadedProjectLinks(resolved);

            // Check actual README.html file on disk when reachable so renamed/custom READMEs work too
            let hasReadmeOnDisk = Boolean(resolved.project?.hasReadme && links.readmePath);
            if (links.folderPath && window.electronAPI?.listDirectory) {
                try {
                    const entries = await window.electronAPI.listDirectory(links.folderPath);
                    const files = Array.isArray(entries) ? entries.filter(e => e && e.isFile) : [];
                    const foundReadme = files.find(f => /-README\.html$/i.test(f.name))
                        || files.find(f => /^README\.html$/i.test(f.name));
                    if (foundReadme) {
                        const sep = links.folderPath.includes('\\') ? '\\' : '/';
                        links.readmePath = `${links.folderPath}${sep}${foundReadme.name}`;
                        hasReadmeOnDisk = true;
                    } else {
                        hasReadmeOnDisk = false;
                    }
                } catch (_) {
                    // Offline or unreadable folder: keep index hint if available
                }
            }

            const esc = (s) => String(s ?? '')
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

            const externalItems = [];
            if (links.omero) {
                externalItems.push({
                    id: 'omero',
                    label: 'OMERO',
                    sub: links.omero,
                    url: links.omero,
                    icon: `<svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="1.9"/><circle cx="8" cy="2.6" r="1.25"/><circle cx="12.7" cy="5.3" r="1.25"/><circle cx="12.7" cy="10.7" r="1.25"/><circle cx="8" cy="13.4" r="1.25"/><circle cx="3.3" cy="10.7" r="1.25"/><circle cx="3.3" cy="5.3" r="1.25"/></svg>`
                });
            }
            if (links.elabftw) {
                externalItems.push({
                    id: 'elabftw',
                    label: 'eLabFTW',
                    sub: links.elabftw,
                    url: links.elabftw,
                    icon: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2h4M7 2v3.5L3 12.2A1.3 1.3 0 0 0 4.1 14h7.8a1.3 1.3 0 0 0 1.1-1.8L9 5.5V2"/><path d="M4.6 10.5h6.8"/></svg>`
                });
            }
            if (links.rspace) {
                externalItems.push({
                    id: 'rspace',
                    label: 'RSpace',
                    sub: links.rspace,
                    url: links.rspace,
                    icon: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="2" width="10" height="12" rx="1.3"/><path d="M6 5.5h4M6 8h4M6 10.5h2.5"/></svg>`
                });
            }

            const localItems = [];
            if (hasReadmeOnDisk && links.readmePath) {
                localItems.push({
                    id: 'readme',
                    label: 'README (HTML)',
                    sub: links.readmePath.split(/[\\/]/).pop() || 'README.html',
                    filePath: links.readmePath,
                    icon: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2h5.5L13 5.5V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z"/><path d="M9.5 2v3.5H13"/><path d="M5.5 9h5M5.5 11.5h3.2"/></svg>`
                });
            }
            if (links.folderPath) {
                localItems.push({
                    id: 'folder',
                    label: 'Open Project Folder',
                    sub: links.folderPath,
                    folderPath: links.folderPath,
                    icon: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.5 4.2A1.2 1.2 0 0 1 2.7 3h3.2l1.4 1.6h6a1.2 1.2 0 0 1 1.2 1.2v6a1.2 1.2 0 0 1-1.2 1.2H2.7a1.2 1.2 0 0 1-1.2-1.2V4.2z"/></svg>`
                });
            }

            const renderExtRow = (item) => `
                <div class="mf-project-links-row">
                    <button type="button" class="mf-project-links-item" data-link-type="external" data-link-target="${esc(item.url)}" title="${esc(item.url)}">
                        <span class="mf-project-links-icon">${item.icon}</span>
                        <span class="mf-project-links-text">
                            <span class="mf-project-links-label">${esc(item.label)}</span>
                            <span class="mf-project-links-sub">${esc(item.sub)}</span>
                        </span>
                    </button>
                    <button type="button" class="mf-project-links-copy" data-copy-value="${esc(item.url)}" title="Copy URL" aria-label="Copy ${esc(item.label)} URL">
                        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.2"/><path d="M10.5 5.5V3.7A1.2 1.2 0 0 0 9.3 2.5H3.7A1.2 1.2 0 0 0 2.5 3.7v5.6a1.2 1.2 0 0 0 1.2 1.2h1.8"/></svg>
                    </button>
                </div>
            `;

            const renderLocalRow = (item) => `
                <div class="mf-project-links-row">
                    <button type="button" class="mf-project-links-item" data-link-type="${item.filePath ? 'file' : 'folder'}" data-link-target="${esc(item.filePath || item.folderPath)}" title="${esc(item.filePath || item.folderPath)}">
                        <span class="mf-project-links-icon">${item.icon}</span>
                        <span class="mf-project-links-text">
                            <span class="mf-project-links-label">${esc(item.label)}</span>
                            <span class="mf-project-links-sub">${esc(item.sub)}</span>
                        </span>
                    </button>
                </div>
            `;

            const popover = document.createElement('div');
            popover.id = 'mfLoadedProjectLinksPopover';
            popover.className = 'mf-project-links-popover';
            popover.setAttribute('role', 'menu');
            popover.innerHTML = `
                <div class="mf-project-links-header">Project Links</div>
                ${externalItems.length > 0
                    ? externalItems.map(renderExtRow).join('')
                    : '<div class="mf-project-links-empty">No external integration links saved yet</div>'}
                ${localItems.length > 0 ? `<div class="mf-project-links-divider"></div>${localItems.map(renderLocalRow).join('')}` : ''}
            `;

            document.body.appendChild(popover);

            const anchor = triggerEl || document.getElementById('loadedProjectLinksBtn');
            if (anchor) {
                anchor.setAttribute('aria-expanded', 'true');
                const rect = anchor.getBoundingClientRect();
                const popRect = popover.getBoundingClientRect();
                const left = Math.max(12, Math.min(rect.left, window.innerWidth - popRect.width - 12));
                const bottom = Math.max(12, window.innerHeight - rect.top + 8);
                popover.style.left = `${left}px`;
                popover.style.bottom = `${bottom}px`;
            }

            popover.addEventListener('click', async (e) => {
                const copyBtn = e.target.closest?.('.mf-project-links-copy');
                if (copyBtn) {
                    e.stopPropagation();
                    const val = copyBtn.getAttribute('data-copy-value') || '';
                    if (val) {
                        try {
                            await navigator.clipboard.writeText(val);
                            window.app?.showSuccess?.('Link copied to clipboard.');
                        } catch (_) {}
                    }
                    this.closeLoadedProjectLinksPopover();
                    return;
                }

                const itemBtn = e.target.closest?.('.mf-project-links-item');
                if (!itemBtn) return;
                const type = itemBtn.getAttribute('data-link-type');
                const target = itemBtn.getAttribute('data-link-target') || '';
                this.closeLoadedProjectLinksPopover();
                if (!target) return;

                try {
                    if (type === 'external') {
                        if (window.electronAPI?.openExternal) {
                            await window.electronAPI.openExternal(target);
                        } else {
                            window.open(target, '_blank', 'noopener,noreferrer');
                        }
                    } else if (type === 'file') {
                        if (window.electronAPI?.openFile) {
                            await window.electronAPI.openFile(target);
                        }
                    } else if (type === 'folder') {
                        if (window.electronAPI?.openFolder) {
                            await window.electronAPI.openFolder(target);
                        }
                    }
                } catch (err) {
                    window.app?.showError?.(`Could not open link: ${err.message}`);
                }
            });

            const onDocClick = (e) => {
                if (popover.contains(e.target)) return;
                if (anchor && anchor.contains(e.target)) return;
                this.closeLoadedProjectLinksPopover();
            };
            const onKeyDown = (e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    this.closeLoadedProjectLinksPopover();
                }
            };
            setTimeout(() => {
                document.addEventListener('mousedown', onDocClick);
                document.addEventListener('keydown', onKeyDown);
            }, 0);
            this._linksPopoverCleanup = () => {
                document.removeEventListener('mousedown', onDocClick);
                document.removeEventListener('keydown', onKeyDown);
            };
        }
    };

    return projectResolver;
}));
