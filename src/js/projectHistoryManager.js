/**
 * MetaFold Left Sidebar Project History Manager
 *
 * Powers the bottom segmented toggle ("Templates" / "History") in the Create Project
 * left sidebar. Derives recent projects from the active user's `user_index.json`,
 * sorts descending by `updated_at` / `created_at` (with `modified`/`created` fallbacks),
 * supports compact live filtering, and opens the standard Project Actions modal on click.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.projectHistoryManager = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const DEFAULT_MAX_ITEMS = 15;

    function escHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function unwrapMetaValue(val) {
        if (val && typeof val === 'object' && !Array.isArray(val) && 'value' in val) {
            return val.value;
        }
        return val;
    }

    function parseTimestampMs(raw) {
        if (raw === null || raw === undefined || raw === '') return 0;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
            return raw > 0 ? raw : 0;
        }
        const str = String(raw).trim();
        if (!str) return 0;
        const ms = Date.parse(str);
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }

    function normalizePathKey(p) {
        if (!p || typeof p !== 'string') return '';
        return p.trim().replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase();
    }

    /**
     * Extract canonical sort & display timestamps for a `user_index.json` project entry.
     * Priority: `updated_at` / `System.LastUpdatedAt` -> `created_at` / `provenance.createdAt`
     * -> filesystem `modified` -> filesystem `created`.
     */
    function extractTimestamps(project) {
        if (!project || typeof project !== 'object') {
            return { sortMs: 0, updatedMs: 0, createdMs: 0, displayIso: null, kind: 'unknown' };
        }

        const meta = (project.metadata && typeof project.metadata === 'object') ? project.metadata : {};

        const updatedCandidates = [
            project.updated_at,
            meta.updated_at,
            unwrapMetaValue(meta['System.LastUpdatedAt'])
        ];
        const createdCandidates = [
            project.created_at,
            meta.created_at,
            meta.provenance?.createdAt,
            unwrapMetaValue(meta['System.CreatedAt'])
        ];

        let updatedMs = 0;
        let updatedIso = null;
        for (const c of updatedCandidates) {
            const ms = parseTimestampMs(c);
            if (ms > updatedMs) {
                updatedMs = ms;
                updatedIso = new Date(ms).toISOString();
            }
        }

        let createdMs = 0;
        let createdIso = null;
        for (const c of createdCandidates) {
            const ms = parseTimestampMs(c);
            if (ms > createdMs) {
                createdMs = ms;
                createdIso = new Date(ms).toISOString();
            }
        }

        const modifiedMs = parseTimestampMs(project.modified);
        const fsCreatedMs = parseTimestampMs(project.created);

        if (updatedMs > 0) {
            const effectiveCreatedMs = createdMs || fsCreatedMs || updatedMs;
            return {
                sortMs: updatedMs,
                updatedMs,
                createdMs: effectiveCreatedMs,
                displayIso: updatedIso,
                kind: updatedMs > effectiveCreatedMs + 1000 ? 'updated' : 'created'
            };
        }

        if (createdMs > 0) {
            return {
                sortMs: createdMs,
                updatedMs: 0,
                createdMs,
                displayIso: createdIso,
                kind: 'created'
            };
        }

        if (modifiedMs > 0) {
            const effectiveCreatedMs = fsCreatedMs || modifiedMs;
            return {
                sortMs: modifiedMs,
                updatedMs: modifiedMs,
                createdMs: effectiveCreatedMs,
                displayIso: new Date(modifiedMs).toISOString(),
                kind: modifiedMs > effectiveCreatedMs + 1000 ? 'updated' : 'created'
            };
        }

        if (fsCreatedMs > 0) {
            return {
                sortMs: fsCreatedMs,
                updatedMs: 0,
                createdMs: fsCreatedMs,
                displayIso: new Date(fsCreatedMs).toISOString(),
                kind: 'created'
            };
        }

        return { sortMs: 0, updatedMs: 0, createdMs: 0, displayIso: null, kind: 'unknown' };
    }

    function extractTemplateLabel(project) {
        if (!project || typeof project !== 'object') return '';
        const meta = (project.metadata && typeof project.metadata === 'object') ? project.metadata : {};
        const raw =
            project.templateName ||
            project.template?.name ||
            project.templateInfo?.name ||
            meta.template?.name ||
            meta.templateInfo?.name ||
            '';
        const clean = String(raw || '').trim();
        if (!clean) return '';
        const lower = clean.toLowerCase();
        if (lower === 'unknown template' || lower === 'loaded project' || lower === 'experiment metadata') {
            return '';
        }
        return clean;
    }

    function formatShortParentPath(projectPath) {
        if (!projectPath || typeof projectPath !== 'string') return '';
        const parts = projectPath.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
        if (parts.length <= 1) return '';
        // Exclude the project folder itself (last segment) and show up to 2 parent segments
        const parents = parts.slice(0, -1);
        if (parents.length <= 2) {
            return parents.join('/');
        }
        return `…/${parents.slice(-2).join('/')}`;
    }

    function formatRelativeTime(isoOrMs, nowMs = Date.now()) {
        const ms = typeof isoOrMs === 'number' ? isoOrMs : parseTimestampMs(isoOrMs);
        if (!ms) return '';

        const diffSec = Math.floor((nowMs - ms) / 1000);
        if (diffSec < 45) return 'Just now';
        if (diffSec < 3600) {
            const mins = Math.max(1, Math.floor(diffSec / 60));
            return `${mins}m ago`;
        }
        if (diffSec < 86400) {
            const hrs = Math.floor(diffSec / 3600);
            return `${hrs}h ago`;
        }

        const nowDate = new Date(nowMs);
        const date = new Date(ms);
        const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
        const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
        const dayDiff = Math.round((startOfToday - startOfTarget) / 86400000);

        if (dayDiff === 1) return 'Yesterday';
        if (dayDiff > 1 && dayDiff < 7) return `${dayDiff}d ago`;

        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const mon = months[date.getMonth()] || '';
        const day = date.getDate();
        if (date.getFullYear() === nowDate.getFullYear()) {
            return `${mon} ${day}`;
        }
        return `${mon} ${day}, ${date.getFullYear()}`;
    }

    function formatExactTimestamp(isoOrMs) {
        const ms = typeof isoOrMs === 'number' ? isoOrMs : parseTimestampMs(isoOrMs);
        if (!ms) return '';
        try {
            return new Date(ms).toLocaleString();
        } catch (_) {
            return new Date(ms).toISOString();
        }
    }

    function getProjectSearchHaystack(project, tplLabel) {
        const parts = [];
        if (project.name) parts.push(project.name);
        if (project.path) parts.push(project.path);
        if (tplLabel) parts.push(tplLabel);
        const meta = project.metadata;
        if (meta && typeof meta === 'object') {
            const anchor = unwrapMetaValue(meta.id_anchor);
            if (anchor) parts.push(String(anchor));
            const cat = unwrapMetaValue(meta['System.TemplateCategory']);
            if (cat) parts.push(String(cat));
        }
        return parts.join(' ').toLowerCase();
    }

    /**
     * Deduplicate, sort descending by `updated_at` / `created_at` (with fs fallbacks),
     * optionally filter by query, and cap at `limit`.
     */
    function getRecentProjects(projects, options = {}) {
        const list = Array.isArray(projects) ? projects : [];
        const query = String(options.query || '').trim().toLowerCase();
        const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : DEFAULT_MAX_ITEMS;

        const deduped = new Map();
        for (const p of list) {
            if (!p || typeof p !== 'object') continue;
            const name = String(p.name || p.metadata?.projectName || '').trim();
            if (!name && !p.path) continue;

            const ts = extractTimestamps(p);
            const key = normalizePathKey(p.path) || (p.projectId ? `id:${String(p.projectId).toLowerCase()}` : `name:${name.toLowerCase()}`);
            const existing = deduped.get(key);
            if (!existing || ts.sortMs > existing._ts.sortMs) {
                deduped.set(key, {
                    project: p,
                    name: name || 'Unnamed Project',
                    templateLabel: extractTemplateLabel(p),
                    parentPath: formatShortParentPath(p.path),
                    _ts: ts
                });
            }
        }

        let entries = Array.from(deduped.values());

        entries.sort((a, b) => {
            if (b._ts.sortMs !== a._ts.sortMs) return b._ts.sortMs - a._ts.sortMs;
            if (b._ts.createdMs !== a._ts.createdMs) return b._ts.createdMs - a._ts.createdMs;
            return a.name.localeCompare(b.name);
        });

        const totalIndexed = entries.length;

        if (query) {
            const tokens = query.split(/\s+/).filter(Boolean);
            entries = entries.filter(item => {
                const hay = getProjectSearchHaystack(item.project, item.templateLabel);
                return tokens.every(tok => hay.includes(tok));
            });
        }

        const totalMatched = entries.length;
        return {
            items: entries.slice(0, limit),
            totalIndexed,
            totalMatched
        };
    }

    const projectHistoryManager = {
        activeView: 'templates', // 'templates' | 'history'
        maxItems: DEFAULT_MAX_ITEMS,
        projects: [],
        visibleItems: [],
        searchQuery: '',
        activeProjectKey: null,
        lastSyncStatus: null,
        _lastAutoRetryAt: 0,
        isLoading: false,
        _initialized: false,
        _openingKey: null,

        // Export pure helpers for direct testing
        extractTimestamps,
        getRecentProjects,
        formatRelativeTime,
        formatShortParentPath,

        init() {
            if (this._initialized || typeof window === 'undefined') return;
            this._initialized = true;

            window.addEventListener('UserSwitched', () => {
                this.projects = [];
                this.visibleItems = [];
                this.searchQuery = '';
                this.activeProjectKey = null;
                const input = typeof document !== 'undefined' ? document.getElementById('projectHistorySearchInput') : null;
                if (input) input.value = '';
                if (this.activeView === 'history') {
                    this.loadAndRender();
                }
            });

            window.addEventListener('templateDeselected', () => {
                if (this.activeProjectKey) {
                    this.activeProjectKey = null;
                    this._syncActiveItemHighlight();
                }
            });

            window.addEventListener('derivedSourceContextChanged', (e) => {
                if (e?.detail?.derived?.active && this.activeView === 'history') {
                    this.setView('templates');
                }
            });

            window.addEventListener('projectIndexUpdated', () => {
                this.refreshIfVisible();
            });

            // Automatic re-sync when the shared/network User Index becomes reachable again
            const tryAutoReconnectSync = () => {
                if (!this.lastSyncStatus || !this.lastSyncStatus.enabled || this.lastSyncStatus.reachable) {
                    return;
                }
                const now = Date.now();
                if (now - this._lastAutoRetryAt < 15000) return;
                this._lastAutoRetryAt = now;
                this.checkAndAutoResync();
            };
            window.addEventListener('focus', tryAutoReconnectSync);
            window.addEventListener('online', tryAutoReconnectSync);

            this._syncDomViewState();
        },

        updateSyncStatus(syncStatus) {
            this.lastSyncStatus = syncStatus || null;
            if (typeof document === 'undefined') return;
            const iconBtn = document.getElementById('projectHistorySyncIcon');
            if (!iconBtn) return;

            if (!syncStatus || !syncStatus.enabled) {
                iconBtn.style.display = 'none';
                iconBtn.classList.remove('is-offline', 'is-synced');
                return;
            }

            if (!syncStatus.reachable) {
                iconBtn.style.display = 'inline-flex';
                iconBtn.classList.add('is-offline');
                iconBtn.classList.remove('is-synced');
                iconBtn.title = `Shared User Index unavailable — showing local index (click to retry)\n${syncStatus.customPath || syncStatus.customFolder || ''}`.trim();
            } else {
                iconBtn.style.display = 'inline-flex';
                iconBtn.classList.add('is-synced');
                iconBtn.classList.remove('is-offline');
                iconBtn.title = `Shared User Index synced\n${syncStatus.customPath || syncStatus.customFolder || ''}`.trim();
            }
        },

        async checkAndAutoResync() {
            if (typeof window === 'undefined' || !window.electronAPI?.loadUserIndex) return false;
            try {
                const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
                const res = await window.electronAPI.loadUserIndex(userInfo);
                if (!res || !res.success) return false;

                const wasOffline = Boolean(this.lastSyncStatus && this.lastSyncStatus.enabled && !this.lastSyncStatus.reachable);
                this.updateSyncStatus(res.syncStatus || null);
                if (window.facetSearch?.updateUserIndexSyncIndicator) {
                    window.facetSearch.updateUserIndexSyncIndicator(res.syncStatus || null);
                }

                if (Array.isArray(res.projects)) {
                    this.projects = res.projects;
                    if (this.activeView === 'history') {
                        this.renderList();
                    }
                }

                // If shared folder just came back online, refresh Discover table if currently viewing User Index
                if (wasOffline && res.syncStatus?.reachable) {
                    if (window.projectScanner) {
                        window.projectScanner.projects = res.projects || [];
                        const badge = document.getElementById('userIndexCountBadge');
                        if (badge) badge.textContent = (res.projects || []).length;
                    }
                    const discoverTab = typeof document !== 'undefined' ? document.getElementById('discoverTabContent') : null;
                    if (discoverTab?.classList?.contains('active') && window.facetSearch?.dataSource === 'user_index') {
                        await window.facetSearch.loadFromProjects(res.projects || [], {
                            dataSource: 'user_index',
                            sourceLabel: '📚 User Index',
                            allowEmpty: true
                        });
                    }
                    return true;
                }
                return false;
            } catch (_) {
                return false;
            }
        },

        _syncDomViewState() {
            if (typeof document === 'undefined') return;
            const isHistory = this.activeView === 'history';

            const templateControls = document.getElementById('sidebarTemplateControls');
            const templateList = document.getElementById('templateList');
            const newTemplateFab = document.getElementById('newTemplateFabBtn');
            const historyPane = document.getElementById('sidebarProjectHistory');
            const tplBtn = document.getElementById('sidebarModeTemplatesBtn');
            const histBtn = document.getElementById('sidebarModeHistoryBtn');

            if (templateControls) {
                templateControls.style.display = isHistory ? 'none' : '';
            }
            if (templateList) {
                templateList.style.display = isHistory ? 'none' : '';
            }
            if (newTemplateFab) {
                newTemplateFab.style.display = isHistory ? 'none' : 'inline-flex';
            }
            if (historyPane) {
                historyPane.style.display = isHistory ? 'flex' : 'none';
            }
            if (tplBtn) {
                tplBtn.classList.toggle('active', !isHistory);
                tplBtn.setAttribute('aria-selected', isHistory ? 'false' : 'true');
            }
            if (histBtn) {
                histBtn.classList.toggle('active', isHistory);
                histBtn.setAttribute('aria-selected', isHistory ? 'true' : 'false');
            }
        },

        /**
         * Switch the lower list pane of the left sidebar between 'templates' and 'history'.
         * @param {'templates'|'history'} view
         */
        async setView(view) {
            const target = view === 'history' ? 'history' : 'templates';
            const changed = this.activeView !== target;
            this.activeView = target;
            this._syncDomViewState();

            if (target === 'history') {
                await this.loadAndRender();
            } else if (changed && typeof document !== 'undefined') {
                // Ensure template list stays cleanly visible
                const templateList = document.getElementById('templateList');
                if (templateList) templateList.style.display = '';
            }
        },

        async refreshIfVisible() {
            if (this.activeView === 'history') {
                await this.loadAndRender();
            }
        },

        handleSearchInput(value) {
            this.searchQuery = String(value ?? '');
            this.renderList();
        },

        handleSearchKeydown(event) {
            if (!event) return;
            if (event.key === 'Escape' && this.searchQuery) {
                event.preventDefault();
                this.searchQuery = '';
                const input = document.getElementById('projectHistorySearchInput');
                if (input) input.value = '';
                this.renderList();
            }
        },

        async loadProjectsFromIndex() {
            if (typeof window === 'undefined') return [];
            const userInfo = window.userManager?.getCurrentUserInfo?.() || null;

            if (window.electronAPI && typeof window.electronAPI.loadUserIndex === 'function') {
                try {
                    const res = await window.electronAPI.loadUserIndex(userInfo);
                    if (res && res.syncStatus) {
                        this.updateSyncStatus(res.syncStatus);
                        if (window.facetSearch?.updateUserIndexSyncIndicator) {
                            window.facetSearch.updateUserIndexSyncIndicator(res.syncStatus);
                        }
                    }
                    if (res && res.success && Array.isArray(res.projects)) {
                        return res.projects;
                    }
                } catch (err) {
                    console.warn('⚠️ projectHistoryManager: loadUserIndex failed:', err?.message || err);
                }
            }

            if (Array.isArray(window.projectScanner?.projects) && window.projectScanner.projects.length > 0) {
                return window.projectScanner.projects;
            }

            return [];
        },

        async loadAndRender() {
            this.isLoading = true;
            this.renderLoadingStateIfEmpty();
            try {
                this.projects = await this.loadProjectsFromIndex();
            } finally {
                this.isLoading = false;
            }
            this.renderList();
        },

        renderLoadingStateIfEmpty() {
            if (typeof document === 'undefined') return;
            if (this.projects && this.projects.length > 0) return;
            const listEl = document.getElementById('projectHistoryList');
            if (!listEl) return;
            listEl.innerHTML = `
                <div class="mf-history-empty">
                    <span class="mf-history-empty-title">Loading recent projects…</span>
                </div>
            `;
        },

        renderList() {
            if (typeof document === 'undefined') return;
            const listEl = document.getElementById('projectHistoryList');
            const countEl = document.getElementById('projectHistoryCount');
            if (!listEl) return;

            const { items, totalIndexed, totalMatched } = getRecentProjects(this.projects, {
                query: this.searchQuery,
                limit: this.maxItems
            });
            this.visibleItems = items;

            if (countEl) {
                if (this.searchQuery.trim()) {
                    countEl.textContent = `${totalMatched} match${totalMatched === 1 ? '' : 'es'}`;
                } else if (totalIndexed > items.length) {
                    countEl.textContent = `${items.length} of ${totalIndexed}`;
                } else {
                    countEl.textContent = `${items.length} recent`;
                }
            }

            if (items.length === 0) {
                const isFiltered = Boolean(this.searchQuery.trim());
                listEl.innerHTML = isFiltered
                    ? `
                        <div class="mf-history-empty">
                            <svg viewBox="0 0 16 16" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <circle cx="7" cy="7" r="4.5"/>
                                <path d="M10.5 10.5L14 14"/>
                            </svg>
                            <div class="mf-history-empty-title">No matching projects</div>
                            <div class="mf-history-empty-hint">Try another project name, template, or folder.</div>
                        </div>
                    `
                    : `
                        <div class="mf-history-empty">
                            <svg viewBox="0 0 16 16" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                <path d="M2.5 8a5.5 5.5 0 1 0 1.4-3.7L2.2 6"/>
                                <path d="M2.2 2.8V6h3.2"/>
                                <path d="M8 5.2V8l2 1.2"/>
                            </svg>
                            <div class="mf-history-empty-title">No recent projects yet</div>
                            <div class="mf-history-empty-hint">Created or scanned projects appear here for quick reuse.</div>
                            <button type="button" class="mf-history-discover-btn" onclick="switchMainTab('discover')">
                                Browse / Scan Projects
                            </button>
                        </div>
                    `;
                return;
            }

            const nowMs = Date.now();
            const isLoadedProjOpen = Boolean(typeof window !== 'undefined' && window.templateManager?.currentTemplate?.isLoadedProject);
            const html = items.map((entry, idx) => {
                const entryKey = normalizePathKey(entry.project.path) || entry.name;
                const isActive = Boolean(isLoadedProjOpen && this.activeProjectKey && this.activeProjectKey === entryKey);
                const relTime = formatRelativeTime(entry._ts.sortMs, nowMs);
                const exactTime = formatExactTimestamp(entry._ts.sortMs);
                const timePrefix = entry._ts.kind === 'updated' ? 'Updated' : 'Created';
                const tooltipParts = [entry.name];
                if (entry.templateLabel) tooltipParts.push(`Template: ${entry.templateLabel}`);
                if (entry.project.path) tooltipParts.push(entry.project.path);
                if (exactTime) tooltipParts.push(`${timePrefix}: ${exactTime}`);

                const subtitleParts = [];
                if (entry.templateLabel) {
                    subtitleParts.push(`<span class="mf-history-tpl">${escHtml(entry.templateLabel)}</span>`);
                }
                if (entry.parentPath) {
                    subtitleParts.push(`<span class="mf-history-path">${escHtml(entry.parentPath)}</span>`);
                }

                return `
                    <button type="button"
                        class="mf-history-item${isActive ? ' active' : ''}"
                        role="listitem"
                        data-history-index="${idx}"
                        data-history-key="${escHtml(entryKey)}"
                        title="${escHtml(tooltipParts.join('\n'))}"
                        onclick="window.projectHistoryManager && window.projectHistoryManager.openProjectByIndex(${idx})">
                        <div class="mf-history-item-top">
                            <span class="mf-history-item-icon" aria-hidden="true">
                                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
                                    <path d="M1.8 4.2A1.2 1.2 0 0 1 3 3h3l1.3 1.5h5.7a1.2 1.2 0 0 1 1.2 1.2v6.1A1.2 1.2 0 0 1 13 13H3a1.2 1.2 0 0 1-1.2-1.2V4.2z"/>
                                </svg>
                            </span>
                            <span class="mf-history-item-name">${escHtml(entry.name)}</span>
                            ${relTime ? `<span class="mf-history-item-time">${escHtml(relTime)}</span>` : ''}
                        </div>
                        ${subtitleParts.length > 0 ? `<div class="mf-history-item-sub">${subtitleParts.join('<span class="mf-history-sep">·</span>')}</div>` : ''}
                    </button>
                `;
            }).join('');

            listEl.innerHTML = html;
        },

        _syncActiveItemHighlight() {
            if (typeof document === 'undefined') return;
            const isLoadedProjOpen = Boolean(typeof window !== 'undefined' && window.templateManager?.currentTemplate?.isLoadedProject);
            const items = document.querySelectorAll?.('#projectHistoryList .mf-history-item') || [];
            items.forEach(el => {
                const key = el.getAttribute('data-history-key');
                el.classList.toggle('active', Boolean(isLoadedProjOpen && this.activeProjectKey && key === this.activeProjectKey));
            });
        },

        async openProjectByIndex(idx) {
            const entry = this.visibleItems[idx];
            if (!entry || !entry.project) return false;

            const key = normalizePathKey(entry.project.path) || entry.name;

            // Clicking the already-loaded project toggles deselect (same feel as template cards)
            const isAlreadyLoaded = Boolean(
                typeof window !== 'undefined' &&
                window.templateManager?.currentTemplate?.isLoadedProject &&
                this.activeProjectKey === key
            );
            if (isAlreadyLoaded && typeof window.templateManager?.deselectTemplate === 'function') {
                this.activeProjectKey = null;
                window.templateManager.deselectTemplate(true);
                this._syncActiveItemHighlight();
                return true;
            }

            if (this._openingKey === key) return false;
            this._openingKey = key;

            const btn = typeof document !== 'undefined'
                ? document.querySelector(`.mf-history-item[data-history-index="${idx}"]`)
                : null;
            if (btn) btn.classList.add('is-loading');

            try {
                if (typeof window === 'undefined' || !window.projectResolver?.resolveFromIndexProject) {
                    window.app?.showError?.('Project resolver is not available.');
                    return false;
                }

                const resolved = await window.projectResolver.resolveFromIndexProject(entry.project);
                if (!resolved || !resolved.found) {
                    window.app?.showError?.(resolved?.message || 'Could not open this project.');
                    return false;
                }

                if (typeof window.projectResolver.loadProjectForEditing === 'function') {
                    const loaded = await window.projectResolver.loadProjectForEditing(resolved);
                    if (loaded) {
                        this.activeProjectKey = key;
                        this._syncActiveItemHighlight();
                    }
                    return loaded;
                }

                window.app?.showError?.('Project editor loader is not available.');
                return false;
            } finally {
                this._openingKey = null;
                if (btn) btn.classList.remove('is-loading');
            }
        }
    };

    return projectHistoryManager;
}));
