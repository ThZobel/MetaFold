// =================== CENTRAL METADATA READER HELPERS ===================

/**
 * Checks if a value is a MetaFold metadata field object ({ value, type, label, unit, ... })
 */
window.isMetadataValueObject = function (obj) {
    return Boolean(obj && typeof obj === 'object' && !Array.isArray(obj) && ('value' in obj || 'type' in obj));
};

/**
 * Centrally formats any metadata value for display in Tabulator, Sidebar, Search, or Tooltips.
 * Prevents [object Object] output and cleanly appends units (e.g. "488 nm").
 */
window.formatDisplayValue = function (rawFieldOrVal, options = {}) {
    if (rawFieldOrVal === undefined || rawFieldOrVal === null) {
        return options.emptyPlaceholder !== undefined ? options.emptyPlaceholder : '—';
    }

    let val = rawFieldOrVal;
    let unit = options.unit || '';
    let type = options.type || '';

    if (window.isMetadataValueObject(rawFieldOrVal)) {
        val = rawFieldOrVal.value;
        unit = rawFieldOrVal.unit || unit;
        type = rawFieldOrVal.type || type;
    }

    if (val === undefined || val === null || val === '') {
        return options.emptyPlaceholder !== undefined ? options.emptyPlaceholder : '—';
    }

    if (type === 'checkbox' || typeof val === 'boolean') {
        return val ? 'Yes' : 'No';
    }

    if (Array.isArray(val)) {
        if (val.length === 0) return options.emptyPlaceholder !== undefined ? options.emptyPlaceholder : '—';
        return val.map(item => {
            if (item && typeof item === 'object') {
                const label = item.name || item.id || 'Link';
                const note = item.relation_note || item.anchor || '';
                return note ? `${label} (${note})` : label;
            }
            return String(item);
        }).join(', ');
    }

    if (val && typeof val === 'object') {
        if (val.name || val.id) {
            const label = val.name || val.id;
            const note = val.relation_note || val.anchor || '';
            return note ? `${label} (${note})` : label;
        }
        try {
            return JSON.stringify(val);
        } catch (_) {
            return String(val);
        }
    }

    const strVal = String(val);
    const unitStr = unit ? ` ${unit}` : '';
    return `${strVal}${unitStr}`;
};

// =================== TEMPLATE TYPE MANAGEMENT ===================

window.switchTemplateType = function (type) {
    try {
        if (window.projectHistoryManager && window.projectHistoryManager.activeView === 'history') {
            window.projectHistoryManager.setView('templates');
        }
        if (window.templateTypeManager && window.templateTypeManager.switchType) {
            window.templateTypeManager.switchType(type);

            // Update integration options after type switch
            setTimeout(() => {
                if (window.updateIntegrationOptions) {
                    window.updateIntegrationOptions();
                }
            }, 200);
        }
    } catch (error) {
        console.error('Error in switchTemplateType:', error);
    }
};

// =================== ENHANCED: MAIN TAB SWITCHING with Visualization Init ===================

window.switchMainTab = function (tabName) {
    try {
        // Hide all main-tab-content elements
        document.querySelectorAll('.main-tab-content').forEach(content => {
            content.classList.remove('active');
        });

        // Remove active class from all main tabs
        document.querySelectorAll('.main-tab').forEach(tab => {
            tab.classList.remove('active');
        });

        // Show selected tab content
        const tabContent = document.getElementById(tabName + 'TabContent');
        const tabButton = document.getElementById(tabName + 'Tab');

        if (tabContent) tabContent.classList.add('active');
        if (tabButton) tabButton.classList.add('active');

        // Sidebar Toggling for Metadata
        const templateView = document.getElementById('sidebar-template-view');
        const projectView = document.getElementById('sidebar-project-view');

        if (templateView && projectView) {
            if (tabName === 'discover') {
                templateView.style.display = 'none';
                projectView.style.display = 'block';
            } else {
                templateView.style.display = 'flex';
                projectView.style.display = 'none';
            }
        }

        // Toggle Left & Right Sidebars (Visualize tab uses full-window layout like Facet Search)
        const leftSidebar = document.getElementById('left-sidebar-container');
        const rightSidebar = document.getElementById('right-sidebar-container');
        const isVisualize = tabName === 'visualize';

        if (document.body) {
            document.body.classList.toggle('visualize-mode', isVisualize);
        }
        if (leftSidebar) {
            leftSidebar.style.display = isVisualize ? 'none' : '';
        }
        if (rightSidebar) {
            rightSidebar.style.display = isVisualize ? 'none' : '';
        }
        if (window.sidebarResizeManager && typeof window.sidebarResizeManager.updateMainContentWidth === 'function') {
            window.sidebarResizeManager.updateMainContentWidth();
        }

        // Tab-specific initialization
        if (tabName === 'create') {
            if (window.projectHistoryManager && typeof window.projectHistoryManager.refreshIfVisible === 'function') {
                window.projectHistoryManager.refreshIfVisible();
            }
        } else if (tabName === 'discover') {
            console.log('📁 Initializing Discovery tab (opening Facet Search directly)...');
            if (window.projectScanner) {
                window.projectScanner.init();
                window.projectScanner.updateIndexBadge?.();
            }

            // Update OMERO logout button visibility
            if (window.omeroUIIntegration && window.omeroUIIntegration.updateLogoutButtonVisibility) {
                window.omeroUIIntegration.updateLogoutButtonVisibility();
            }

            // Skip intermediate discovery tiles and open Facet Search directly (unless fileScanner wizard is actively displayed or being launched)
            const fileScannerContainer = document.getElementById('fileScannerContainer');
            const isFileScannerActive = fileScannerContainer && fileScannerContainer.style.display !== 'none' && fileScannerContainer.classList.contains('active');
            if (!isFileScannerActive && !window._isLaunchingFileScanner && window.facetSearch && typeof window.facetSearch.openFromUserIndex === 'function') {
                window.facetSearch.openFromUserIndex();
            }
        } else if (tabName === 'visualize') {
            console.log('📊 Initializing Visualization tab...');
            if (window.visualizationManager) {
                window.visualizationManager.init();

                const activeFocusPath = window.facetSearch?.selectedProjectPath
                    || window.facetSearch?.lastSelectedProjectPath
                    || window.projectScanner?.selectedProjectPath
                    || null;
                if (activeFocusPath) {
                    window.visualizationManager.mermaidRootPath = activeFocusPath;
                    window.visualizationManager.mermaidInspectedPath = activeFocusPath;
                }

                // Show/hide scanned projects button (fallback to Living User Index if no manual scan yet)
                const scannedBtn = document.getElementById('visualizeScannedBtn');
                if (window.projectScanner && window.projectScanner.projects && window.projectScanner.projects.length > 0) {
                    if (scannedBtn) {
                        scannedBtn.style.display = 'inline-block';
                        scannedBtn.textContent = `📁 Projects (${window.projectScanner.projects.length})`;
                    }
                    if (!window.visualizationManager.currentData?.projects?.length) {
                        window.visualizationManager.loadFromScannedProjects();
                    } else if (activeFocusPath) {
                        window.visualizationManager.renderVisualization(window.visualizationManager.currentData);
                    }
                } else if (window.electronAPI?.loadUserIndex) {
                    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
                    window.electronAPI.loadUserIndex(userInfo).then(res => {
                        if (res && res.success && res.projects && res.projects.length > 0) {
                            if (window.projectScanner && (!window.projectScanner.projects || window.projectScanner.projects.length === 0)) {
                                window.projectScanner.projects = res.projects;
                            }
                            if (scannedBtn) {
                                scannedBtn.style.display = 'inline-block';
                                scannedBtn.textContent = `📚 Indexed Projects (${res.projects.length})`;
                            }
                            if (!window.visualizationManager.currentData?.projects?.length) {
                                window.visualizationManager.loadFromScannedProjects();
                            } else if (activeFocusPath) {
                                window.visualizationManager.renderVisualization(window.visualizationManager.currentData);
                            }
                        } else if (scannedBtn) {
                            scannedBtn.style.display = 'none';
                        }
                    }).catch(() => {
                        if (scannedBtn) scannedBtn.style.display = 'none';
                    });
                } else {
                    if (scannedBtn) scannedBtn.style.display = 'none';
                }
            }

            setTimeout(() => {
                if (window.visualizationManager && window.visualizationManager.checkJSONCrackAvailability) {
                    if (typeof window.visualizationManager.checkJSONCrackAvailability === 'function') {
                        window.visualizationManager.checkJSONCrackAvailability();
                    }
                }
            }, 200);
        }

        console.log('Switched to tab:', tabName);
    } catch (error) {
        console.error('Error in switchMainTab:', error);
    }
};

// =================== TEMPLATE MODAL MANAGEMENT ===================

window.showTemplateModal = function () {
    try {
        if (window.templateModal && window.templateModal.show) {
            window.templateModal.show();
        }
    } catch (error) {
        console.error('Error in showTemplateModal:', error);
    }
};

window.closeTemplateModal = function () {
    try {
        if (window.templateModal && window.templateModal.close) {
            window.templateModal.close();
        }
    } catch (error) {
        console.error('Error in closeTemplateModal:', error);
    }
};

window.toggleTemplateTypeContent = function () {
    try {
        if (window.templateModal && window.templateModal.toggleTypeContent) {
            window.templateModal.toggleTypeContent();
        }
    } catch (error) {
        console.error('Error in toggleTemplateTypeContent:', error);
    }
};

window.switchModalTab = function (tab) {
    try {
        if (window.templateModal && window.templateModal.switchTab) {
            window.templateModal.switchTab(tab);
        }
    } catch (error) {
        console.error('Error in switchModalTab:', error);
    }
};

window.saveTemplate = function () {
    try {
        if (window.templateModal && window.templateModal.save) {
            window.templateModal.save();
        }
    } catch (error) {
        console.error('Error in saveTemplate:', error);
    }
};

// =================== METADATA EDITOR MANAGEMENT ===================

window.addMetadataField = function () {
    try {
        if (window.metadataEditor && window.metadataEditor.addField) {
            window.metadataEditor.addField();
        }
    } catch (error) {
        console.error('Error in addMetadataField:', error);
    }
};

window.loadJsonMetadata = function () {
    try {
        if (window.metadataEditor && window.metadataEditor.loadFromJson) {
            window.metadataEditor.loadFromJson();
        }
    } catch (error) {
        console.error('Error in loadJsonMetadata:', error);
    }
};

// =================== PROJECT MANAGEMENT ===================

window.browsePath = function () {
    try {
        if (window.projectManager && window.projectManager.browsePath) {
            window.projectManager.browsePath();
        }
    } catch (error) {
        console.error('Error in browsePath:', error);
    }
};

window.createProject = function () {
    try {
        if (window.projectManager && window.projectManager.createProject) {
            window.projectManager.createProject();
        }
    } catch (error) {
        console.error('Error in createProject:', error);
    }
};

// =================== TEMPLATE MANAGEMENT ===================

window.editCurrentTemplate = function () {
    try {
        if (window.templateManager && window.templateManager.editCurrent) {
            window.templateManager.editCurrent();
        }
    } catch (error) {
        console.error('Error in editCurrentTemplate:', error);
    }
};

window.deleteCurrentTemplate = function () {
    try {
        if (window.templateManager && window.templateManager.deleteCurrent) {
            window.templateManager.deleteCurrent();
        }
    } catch (error) {
        console.error('Error in deleteCurrentTemplate:', error);
    }
};

// =================== EXPERIMENT FORM MANAGEMENT ===================

window.saveExperimentTemplate = function () {
    try {
        if (window.experimentForm && window.experimentForm.saveTemplate) {
            window.experimentForm.saveTemplate();
        }
    } catch (error) {
        console.error('Error in saveExperimentTemplate:', error);
    }
};

// =================== USER MANAGEMENT ===================

window.showSwitchUserModal = function () {
    try {
        if (window.userManagementModal && window.userManagementModal.show) {
            console.log('👥 Opening Switch User Modal...');
            window.userManagementModal.show();
        } else {
            console.warn('⚠️ User Management Modal not available');
            alert('User Management not available. Please check if user management is enabled in settings.');
        }
    } catch (error) {
        console.error('Error in showSwitchUserModal:', error);
    }
};

// =================== CLEAR TEMPLATE FUNCTIONS ===================
window.showTemplateActionsMenu = function () {
    try {
        if (window.experimentForm && window.experimentForm.showTemplateActionsMenu) {
            window.experimentForm.showTemplateActionsMenu();
        }
    } catch (error) {
        console.error('Error in showTemplateActionsMenu:', error);
    }
};

window.clearTemplateForm = function () {
    try {
        if (window.experimentForm && window.experimentForm.clearTemplate) {
            window.experimentForm.clearTemplate();
        }
    } catch (error) {
        console.error('Error in clearTemplateForm:', error);
    }
};

window.clearTemplateValues = function () {
    try {
        if (window.experimentForm && window.experimentForm.clearTemplateValues) {
            window.experimentForm.clearTemplateValues();
        }
    } catch (error) {
        console.error('Error in clearTemplateValues:', error);
    }
};

// =================== STORAGE MANAGEMENT FUNCTIONS ===================
window.refreshTemplatesFromFiles = async function () {
    try {
        if (window.templateManager && window.templateManager.refreshFromFiles) {
            await window.templateManager.refreshFromFiles();
            console.log('✅ Templates refreshed from files');
        } else {
            console.warn('⚠️ Template refresh not available');
        }
    } catch (error) {
        console.error('Error refreshing templates from files:', error);
    }
};

window.saveAllTemplatesToFiles = async function () {
    try {
        if (window.templateManager && window.templateManager.saveAllTemplatesToFiles) {
            const success = await window.templateManager.saveAllTemplatesToFiles();
            if (success) {
                alert('✅ All templates saved to files successfully!');
            } else {
                alert('⚠️ Some templates could not be saved to files. Check console for details.');
            }
        } else {
            alert('⚠️ Batch file saving not available');
        }
    } catch (error) {
        console.error('Error saving all templates to files:', error);
        alert('Error saving templates to files: ' + error.message);
    }
};

// =================== ENHANCED STORAGE INFO ===================
window.showStorageMode = function () {
    try {
        if (window.storage) {
            const mode = window.storage.storageMode;
            const fileEnabled = window.storage.fileStorageEnabled;

            let message = `Storage Mode: ${mode}\n`;
            message += `File Storage: ${fileEnabled ? 'Available' : 'Not Available'}\n\n`;

            if (fileEnabled) {
                message += 'Templates are automatically saved as individual files.\n';
                message += 'This ensures better backup and prevents data conflicts.';
            } else {
                message += 'Running in browser mode - templates stored in localStorage.\n';
                message += 'Consider using the desktop app for file storage.';
            }

            alert(message);
        } else {
            alert('Storage information not available');
        }
    } catch (error) {
        console.error('Error showing storage mode:', error);
    }
};
window.toggleUserMenuPopover = function (event) {
    if (event) event.stopPropagation();
    const popover = document.getElementById('userMenuPopover');
    if (!popover) return;
    const isVisible = popover.style.display === 'block';
    popover.style.display = isVisible ? 'none' : 'block';
};

window.closeUserMenuPopover = function () {
    const popover = document.getElementById('userMenuPopover');
    if (popover) {
        popover.style.display = 'none';
    }
};

document.addEventListener('click', (event) => {
    const popover = document.getElementById('userMenuPopover');
    const btn = document.getElementById('userMenuBtn');
    if (!popover || popover.style.display !== 'block') return;
    if (!popover.contains(event.target) && (!btn || !btn.contains(event.target))) {
        popover.style.display = 'none';
    }
});

window.updateCurrentUserDisplay = function () {
    try {
        const userNameEl = document.getElementById('currentUserName');
        const userGroupEl = document.getElementById('currentUserGroup');
        const userAvatarEl = document.getElementById('currentUserAvatar');
        const userMenuBtn = document.getElementById('userMenuBtn');

        if (!userNameEl || !userGroupEl || !userAvatarEl) {
            return;
        }

        // Get current user info
        const userInfo = window.userManager?.getCurrentUserInfo() || {
            username: 'User',
            groupname: 'Default',
            isEnabled: false
        };

        // Update display elements
        const displayName = userInfo.username || 'User';
        userNameEl.textContent = displayName;
        userGroupEl.textContent = userInfo.groupname || 'Default';

        // Single initial letter for the compact header avatar button
        const initial = displayName ? displayName.trim().charAt(0).toUpperCase() : 'U';
        const color = window.userManager?.generateUserColor ?
            window.userManager.generateUserColor(displayName) :
            '#7c3aed';

        userAvatarEl.textContent = initial;
        if (userMenuBtn) {
            userMenuBtn.style.background = color;
            userMenuBtn.style.opacity = (userInfo.isEnabled && displayName !== 'User') ? '1' : '0.75';
            userMenuBtn.title = `${displayName} (${userInfo.groupname || 'Default'})`;
        }

        // Show/hide Admin User/Groups tab in Settings if present
        const userGroupsTab = document.getElementById('userGroupsTab');
        if (userGroupsTab) {
            const isAdmin = Boolean(userInfo.isEnabled && displayName === 'Admin');
            userGroupsTab.style.display = isAdmin ? '' : 'none';
        }
    } catch (error) {
        console.error('Error updating user display:', error);
    }
};

// =================== SETTINGS MANAGEMENT ===================

window.showSettingsModal = async function () {
    try {
        if (!window.settingsManager) {
            alert('Settings manager not available');
            return;
        }

        let modal = document.getElementById('settingsModal');

        // SELF-REPAIR: If modal is missing, try to load it immediately
        if (!modal) {
            console.warn('⚠️ settingsModal not found in DOM, attempting recovery load...');
            if (window.componentLoader && window.componentLoader.load) {
                try {
                    await window.componentLoader.load('settings-modal-container', 'components/modals/settings-modal.html');
                    modal = document.getElementById('settingsModal');
                    console.log('✅ settingsModal recovered:', !!modal);
                } catch (loadError) {
                    console.error('❌ Recovery load failed:', loadError);
                }
            }
        }

        if (!modal) {
            console.error('❌ FATAL: settingsModal could not be loaded');
            alert('Error: Settings component is missing and could not be reloaded.');
            return;
        }

        // Wait for settings to load into fields
        await loadSettingsIntoModal();

        // Sync shared templates toggle & Admin User/Groups tab visibility
        if (window.templateManager?.updateSharedToggleVisibility) {
            window.templateManager.updateSharedToggleVisibility();
        }
        const sharedCb = document.getElementById('showSharedTemplates');
        if (sharedCb && window.templateManager?.searchState) {
            sharedCb.checked = window.templateManager.searchState.showSharedTemplates !== false;
        }
        const userGroupsTab = document.getElementById('userGroupsTab');
        if (userGroupsTab) {
            const isAdmin = Boolean(window.userManager?.isEnabled?.() && window.userManager?.currentUser === 'Admin');
            userGroupsTab.style.display = isAdmin ? '' : 'none';
            if (!isAdmin && userGroupsTab.classList.contains('active')) {
                window.switchSettingsTab('general');
            }
        }

        // Also initialize category settings if the function exists (defined in settings-modal.html)
        if (typeof window.initializeCategorySettings === 'function') {
            await window.initializeCategorySettings();
        } else if (typeof initializeCategorySettings === 'function') {
            initializeCategorySettings();
        }

        // Initialize template repositories settings list
        if (typeof window.initializeTemplateRepositoriesSettings === 'function') {
            await window.initializeTemplateRepositoriesSettings();
        }

        // Load custom User Index sync settings
        if (typeof window.loadCustomUserIndexSettings === 'function') {
            await window.loadCustomUserIndexSettings();
        }

        modal.style.display = 'block';

    } catch (error) {
        console.error('Error in showSettingsModal:', error);
    }
};

window.closeSettingsModal = function () {
    try {
        const modal = document.getElementById('settingsModal');
        if (modal) {
            modal.style.display = 'none';
        }
    } catch (error) {
        console.error('Error in closeSettingsModal:', error);
    }
};

window.switchSettingsTab = function (tabName) {
    try {
        // Hide all tab contents
        document.querySelectorAll('.settings-tab-content').forEach(content => {
            content.classList.remove('active');
        });

        // Remove active class from all tabs
        document.querySelectorAll('.settings-tab').forEach(tab => {
            tab.classList.remove('active');
        });

        // Show selected tab
        document.getElementById(tabName + 'Settings').classList.add('active');
        document.getElementById(tabName + 'Tab').classList.add('active');
    } catch (error) {
        console.error('Error in switchSettingsTab:', error);
    }
};

// ENHANCED: loadSettingsIntoModal function
window.loadSettingsIntoModal = async function () {
    const sm = window.settingsManager;
    if (!sm) {
        console.error('❌ Settings manager not available');
        return;
    }

    console.log('🔧 Loading all settings into modal...');

    try {
        // General settings with proper async handling
        const userMgmtEl = document.getElementById('userManagementEnabled');
        const globalHidEl = document.getElementById('globalHidScannerEnabled');
        const themeEl = document.getElementById('themeSelect');
        const autoSaveEl = document.getElementById('autoSaveEnabled');
        const showTipsEl = document.getElementById('showTipsEnabled');

        // FIXED: Proper async loading of user management setting
        if (userMgmtEl) {
            const userMgmtEnabled = await sm.get('general.user_management_enabled');
            console.log('🔧 Loading user management setting:', userMgmtEnabled);
            userMgmtEl.checked = userMgmtEnabled === true;
            console.log('🔧 Checkbox set to:', userMgmtEl.checked);
        }

        if (globalHidEl) {
            const storedHid = await sm.get('general.global_hid_scanner_enabled');
            const hidEnabled = storedHid !== undefined
                ? storedHid !== false
                : (window.scanRouter ? window.scanRouter.isGlobalHidEnabled() : true);
            globalHidEl.checked = hidEnabled;
            if (window.scanRouter && typeof window.scanRouter.setGlobalHidEnabled === 'function') {
                window.scanRouter.setGlobalHidEnabled(hidEnabled);
            }
        }

        if (themeEl) themeEl.value = await sm.get('general.theme');
        if (autoSaveEl) autoSaveEl.checked = await sm.get('general.auto_save');
        if (showTipsEl) showTipsEl.checked = await sm.get('general.show_tips');

        // elabFTW settings
        const elabftwEnabled = await sm.get('elabftw.enabled');
        const elabftwEnabledEl = document.getElementById('elabftwEnabled');
        const elabftwServerEl = document.getElementById('elabftwServerUrl');
        const elabftwApiEl = document.getElementById('elabftwApiKey');
        const elabftwAutoEl = document.getElementById('elabftwAutoSync');
        const elabftwCatEl = document.getElementById('elabftwDefaultCategory');
        const elabftwSslEl = document.getElementById('elabftwVerifySSL');
        const elabftwConfigEl = document.getElementById('elabftwConfig');

        if (elabftwEnabledEl) elabftwEnabledEl.checked = elabftwEnabled;
        if (elabftwServerEl) elabftwServerEl.value = await sm.get('elabftw.server_url');
        if (elabftwApiEl) elabftwApiEl.value = await sm.get('elabftw.api_key');
        if (elabftwAutoEl) elabftwAutoEl.checked = await sm.get('elabftw.auto_sync');
        if (elabftwCatEl) elabftwCatEl.value = await sm.get('elabftw.default_category');
        if (elabftwSslEl) elabftwSslEl.checked = await sm.get('elabftw.verify_ssl');

        // Show/hide elabFTW config
        if (elabftwConfigEl) {
            elabftwConfigEl.style.display = elabftwEnabled ? 'block' : 'none';
        }

        // CONFLICT RESOLUTION SETTINGS
        const overwriteEnabled = await sm.get('elabftw.overwrite_enabled');
        const versioningFormat = await sm.get('elabftw.versioning_format');

        const overwriteEnabledEl = document.getElementById('elabftwOverwriteEnabled');
        const versioningFormatEl = document.getElementById('elabftwVersioningFormat');
        const versioningInfoEl = document.getElementById('elabftwVersioningInfo');
        const overwriteWarningEl = document.getElementById('elabftwOverwriteWarning');

        if (overwriteEnabledEl) overwriteEnabledEl.checked = overwriteEnabled === true;
        if (versioningFormatEl) versioningFormatEl.value = versioningFormat || 'date';

        // Show appropriate section
        if (versioningInfoEl && overwriteWarningEl) {
            if (overwriteEnabled === true) {
                versioningInfoEl.style.display = 'none';
                overwriteWarningEl.style.display = 'block';
            } else {
                versioningInfoEl.style.display = 'block';
                overwriteWarningEl.style.display = 'none';
            }
        }

        // OMERO settings
        const omeroEnabled = await sm.get('omero.enabled');
        const omeroEnabledEl = document.getElementById('omeroEnabled');
        const omeroServerEl = document.getElementById('omeroServerUrl');
        const omeroUsernameEl = document.getElementById('omeroUsername');
        const omeroPasswordEl = document.getElementById('omeroPassword');
        const omeroDontSaveEl = document.getElementById('omeroDontSavePassword');  // NEW
        const omeroProjectEl = document.getElementById('omeroDefaultProject');
        const omeroDatasetEl = document.getElementById('omeroCreateDatasets');
        const omeroSslEl = document.getElementById('omeroVerifySSL');
        const omeroConfigEl = document.getElementById('omeroConfig');

        if (omeroEnabledEl) omeroEnabledEl.checked = omeroEnabled;
        if (omeroServerEl) omeroServerEl.value = await sm.get('omero.server_url');
        if (omeroUsernameEl) omeroUsernameEl.value = await sm.get('omero.username');
        if (omeroPasswordEl) omeroPasswordEl.value = await sm.get('omero.password');
        if (omeroDontSaveEl) omeroDontSaveEl.checked = await sm.getDontSaveOmeroPassword();  // NEW
        if (omeroProjectEl) omeroProjectEl.value = await sm.get('omero.default_project_id');
        if (omeroDatasetEl) omeroDatasetEl.checked = await sm.get('omero.create_datasets');
        if (omeroSslEl) omeroSslEl.checked = await sm.get('omero.verify_ssl');

        // Phase 2: JSON-Triplet Checkbox Handler
        const omeroUseJsonTriplets = document.getElementById('omeroUseJsonTriplets');
        if (omeroUseJsonTriplets) {
            const useJsonTriplets = await sm.get('omero.use_json_triplets');
            omeroUseJsonTriplets.checked = useJsonTriplets || false;

            omeroUseJsonTriplets.addEventListener('change', async () => {
                await sm.set('omero.use_json_triplets', omeroUseJsonTriplets.checked);
                console.log('🔬 OMERO JSON-Triplet mode:', omeroUseJsonTriplets.checked ? 'enabled' : 'disabled');
            });
        }

        // Show/hide OMERO config
        if (omeroConfigEl) {
            omeroConfigEl.style.display = omeroEnabled ? 'block' : 'none';
        }

        // RSpace settings
        const rspaceEnabled = await sm.get('rspace.enabled');
        const rspaceEnabledEl = document.getElementById('rspaceEnabled');
        const rspaceServerEl = document.getElementById('rspaceServerUrl');
        const rspaceApiEl = document.getElementById('rspaceApiKey');
        const rspaceConfigEl = document.getElementById('rspaceConfig');

        if (rspaceEnabledEl) rspaceEnabledEl.checked = rspaceEnabled;
        if (rspaceServerEl) rspaceServerEl.value = await sm.get('rspace.server_url');
        if (rspaceApiEl) rspaceApiEl.value = await sm.get('rspace.api_key');

        if (rspaceConfigEl) {
            rspaceConfigEl.style.display = rspaceEnabled ? 'block' : 'none';
        }

        // n8n settings
        const n8nEnabled = await sm.get('n8n.enabled');
        const n8nEnabledEl = document.getElementById('n8nEnabled');
        const n8nWebhookEl = document.getElementById('n8nWebhookUrl');
        const n8nAuthTypeEl = document.getElementById('n8nAuthType');
        const n8nAuthEl = document.getElementById('n8nAuthToken');
        const n8nBasicUserEl = document.getElementById('n8nBasicUser');
        const n8nBasicPassEl = document.getElementById('n8nBasicPass');
        const n8nInstanceIdEl = document.getElementById('n8nInstanceId');
        const n8nVerifySslEl = document.getElementById('n8nVerifySsl');
        const n8nConfigEl = document.getElementById('n8nConfig');

        // RO-Crate UI elements
        const rocrateDefaultLicenseEl = document.getElementById('rocrateDefaultLicense');
        const rocrateGeneratePreviewEl = document.getElementById('rocrateGeneratePreview');

        if (n8nEnabledEl) n8nEnabledEl.checked = n8nEnabled;
        if (n8nWebhookEl) n8nWebhookEl.value = await sm.get('n8n.webhook_url');
        if (n8nInstanceIdEl) n8nInstanceIdEl.value = await sm.get('n8n.instance_id');

        const authType = await sm.get('n8n.auth_type');
        if (n8nAuthTypeEl) n8nAuthTypeEl.value = authType;
        if (n8nAuthEl) n8nAuthEl.value = await sm.get('n8n.auth_token');
        if (n8nBasicUserEl) n8nBasicUserEl.value = await sm.get('n8n.basic_user');
        if (n8nBasicPassEl) n8nBasicPassEl.value = await sm.get('n8n.basic_pass');

        // Use true as default fallback if not explicitly false
        if (n8nVerifySslEl) n8nVerifySslEl.checked = (await sm.get('n8n.verify_ssl')) !== false;

        if (n8nConfigEl) {
            n8nConfigEl.style.display = n8nEnabled ? 'block' : 'none';
        }

        // Ensure UI toggles match the loaded auth type
        if (typeof updaten8nAuthTypeUI === 'function') {
            updaten8nAuthTypeUI(authType);
        }

        // Load RO-Crate Settings
        if (rocrateDefaultLicenseEl) rocrateDefaultLicenseEl.value = await sm.get('rocrate.default_license');
        if (rocrateGeneratePreviewEl) rocrateGeneratePreviewEl.checked = await sm.get('rocrate.generate_preview');

        // Initialize plugins settings tab UI (so fields have correct saved values when modal opens)
        if (typeof pluginsSettingsInit === 'function') {
            await pluginsSettingsInit();
        }

        // Initialize label printer settings tab UI
        if (typeof labelPrinterSettingsInit === 'function') {
            await labelPrinterSettingsInit();
        }

        console.log('✅ All settings loaded into modal successfully');

    } catch (error) {
        console.error('❌ Error loading settings into modal:', error);
    }
};

// =================== PLUGINS SETTINGS FUNCTIONS ===================

/**
 * Initialise the Plugins settings tab UI:
 * - Sync toggles from settingsManager
 * - Render extension checkboxes
 */
window.pluginsSettingsInit = async function () {
    const sm = window.settingsManager;
    if (!sm) return;

    // Sync toggle states
    const fse = document.getElementById('fileScannerEnabled');
    const bfe = document.getElementById('bioformatsEnabled');
    const bfp = document.getElementById('bioformatsPath');
    const bfStatus = document.getElementById('bfStatus');

    if (fse) fse.checked = (await sm.get('plugins.filescanner_enabled')) === true;
    if (bfe) bfe.checked = (await sm.get('plugins.bioformats_enabled')) === true;
    if (bfp) bfp.value = (await sm.get('plugins.bioformats_path')) || '';
    if (bfStatus) { bfStatus.className = 'plugins-bf-status idle'; bfStatus.textContent = 'ℹ Not tested yet'; }

    // Render extension checkboxes
    const grid = document.getElementById('pluginsExtGrid');
    if (!grid) return;

    const ALL_EXTS = [
        '.lif', '.czi', '.lsm', '.nd2',
        '.tif', '.tiff', '.ome.tif',
        '.oif', '.oib', '.vsi', '.svs',
        '.ims', '.zvi', '.lof'
    ];

    let activeExts;
    try {
        const raw = await sm.get('plugins.filescanner_extensions');
        activeExts = typeof raw === 'string' ? JSON.parse(raw) : (raw || ALL_EXTS);
    } catch (_) {
        activeExts = ALL_EXTS;
    }

    grid.innerHTML = ALL_EXTS.map(ext => {
        const checked = activeExts.includes(ext) ? 'checked' : '';
        return `
            <label class="plugins-ext-item" title="${ext}">
                <input type="checkbox" ${checked}
                    onchange="pluginsToggleExtension('${ext}', this.checked)">
                ${ext}
            </label>
        `;
    }).join('');
};

/**
 * Toggle a single file extension in the settings
 */
window.pluginsToggleExtension = async function (ext, enabled) {
    const sm = window.settingsManager;
    if (!sm) return;
    let exts;
    try {
        const raw = await sm.get('plugins.filescanner_extensions');
        exts = typeof raw === 'string' ? JSON.parse(raw) : (raw || []);
    } catch (_) {
        exts = [];
    }
    if (enabled && !exts.includes(ext)) exts.push(ext);
    if (!enabled) exts = exts.filter(e => e !== ext);
    await sm.set('plugins.filescanner_extensions', JSON.stringify(exts));
};

/**
 * Test BioFormats CLI detectability and show status
 */
window.pluginsTestBioFormats = async function () {
    const statusEl = document.getElementById('bfStatus');
    const pathEl = document.getElementById('bioformatsPath');
    if (!statusEl) return;

    statusEl.className = 'plugins-bf-status checking';
    statusEl.innerHTML = '<span class="fsc-spinner" style="display:inline-block; width:14px; height:14px; border-width:2px;"></span> Testing BioFormats…';

    try {
        const customPath = pathEl ? pathEl.value.trim() || undefined : undefined;
        const result = await window.electronAPI.detectBioFormats(customPath);

        if (result.found) {
            statusEl.className = 'plugins-bf-status found';
            statusEl.innerHTML = `✅ Found: ${result.path} (${result.version || 'Unknown version'})`;
            if (pathEl) {
                pathEl.value = result.path;
                if (window.settingsManager) {
                    await window.settingsManager.set('plugins.bioformats_path', result.path);
                }
            }
        } else {
            statusEl.className = 'plugins-bf-status not-found';
            statusEl.innerHTML = `❌ Not found. Please install BioFormats CLI and specify path.`;
        }
    } catch (err) {
        statusEl.className = 'plugins-bf-status not-found';
        statusEl.textContent = `❌ Error: ${err.message}`;
    }
};

/**
 * Browse for BioFormats CLI executable (showinf.bat / showinf)
 */
window.pluginsBrowseBioFormats = async function () {
    try {
        const pathEl = document.getElementById('bioformatsPath');
        if (!window.electronAPI || !window.electronAPI.selectFile) return;

        const selected = await window.electronAPI.selectFile({
            title: 'Select showinf.bat or bftools folder/file',
            filters: [
                { name: 'BioFormats Executable', extensions: ['bat', 'sh', '*'] }
            ]
        });

        if (selected) {
            if (pathEl) {
                pathEl.value = selected;
                if (window.settingsManager) {
                    await window.settingsManager.set('plugins.bioformats_path', selected);
                }
            }
            // Automatically test and update status
            await window.pluginsTestBioFormats();
        }
    } catch (err) {
        console.error('Error browsing for BioFormats:', err);
    }
};

/**
 * Auto-detect BioFormats from PATH
 */
window.pluginsAutoDetectBioFormats = async function () {
    const statusEl = document.getElementById('bfStatus');
    const pathEl = document.getElementById('bioformatsPath');
    if (!statusEl) return;

    statusEl.className = 'plugins-bf-status checking';
    statusEl.innerHTML = '<span class="fsc-spinner" style="display:inline-block; width:14px; height:14px; border-width:2px;"></span> Auto-detecting…';

    try {
        const result = await window.electronAPI.detectBioFormats(undefined);
        if (result.found) {
            if (pathEl) {
                pathEl.value = result.path;
                window.settingsManager && window.settingsManager.set('plugins.bioformats_path', result.path);
            }
            statusEl.className = 'plugins-bf-status found';
            statusEl.innerHTML = `✅ Automatically found: ${result.path} (${result.version || ''})`;
        } else {
            statusEl.className = 'plugins-bf-status not-found';
            statusEl.textContent = '❌ Not found. Enter path manually.';
        }
    } catch (err) {
        statusEl.className = 'plugins-bf-status not-found';
        statusEl.textContent = `❌ Error: ${err.message}`;
    }
};

// Hook into switchSettingsTab – init plugins UI when tab is opened
const _origSwitchSettingsTab = window.switchSettingsTab;
window.switchSettingsTab = function (tabName) {
    _origSwitchSettingsTab(tabName);
    if (tabName === 'plugins') {
        pluginsSettingsInit();
    }
};

// =================== SETTING UPDATE FUNCTIONS - ALL PRESERVED ===================

// General Settings
window.updateUserManagementSetting = async function () {
    const checkbox = document.getElementById('userManagementEnabled');
    if (!checkbox) {
        console.error('❌ userManagementEnabled checkbox not found');
        return;
    }

    const enabled = checkbox.checked;
    console.log('🔧 User management setting changed to:', enabled);

    try {
        if (!window.settingsManager) {
            throw new Error('Settings manager not available');
        }

        const success = await window.settingsManager.set('general.user_management_enabled', enabled);

        if (!success) {
            throw new Error('Failed to save setting');
        }

        console.log('✅ Setting saved successfully');

        // Use timeout to allow UI update and storage write to complete
        setTimeout(() => {
            // Prompt for restart as this is a major change
            if (confirm('User Management setting changed.\n\nA full application restart is required for this change to take effect safely.\n\nPlease close and reopen the application manually.\n\nClick OK to acknowledge.')) {
                console.log('User acknowledged restart requirement.');
            }
        }, 500);

    } catch (error) {
        console.error('❌ Error updating user management setting:', error);
        checkbox.checked = !enabled; // Revert on error
    }
};

window.updateGlobalHidScannerSetting = async function () {
    const checkbox = document.getElementById('globalHidScannerEnabled');
    if (!checkbox) return;
    const enabled = Boolean(checkbox.checked);
    try {
        if (window.scanRouter && typeof window.scanRouter.setGlobalHidEnabled === 'function') {
            window.scanRouter.setGlobalHidEnabled(enabled);
        }
        if (window.settingsManager && typeof window.settingsManager.set === 'function') {
            await window.settingsManager.set('general.global_hid_scanner_enabled', enabled);
        }
    } catch (error) {
        console.error('❌ Error updating global HID scanner setting:', error);
    }
};

// =================== CUSTOM / SHARED USER INDEX SETTINGS ===================

window._customUserIndexState = {
    customFileName: '',
    lastFolder: '',
    discovered: [],
    expectedFileName: ''
};

function _escUserIdxHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function _computeCustomUserIndexPreviewPath(folder, userInfo, customFileName = '') {
    const raw = String(folder || '').trim();
    if (!raw) return '';
    const sep = raw.includes('\\') && !raw.includes('/') ? '\\' : (raw.includes('/') ? '/' : '\\');
    const clean = /^[a-zA-Z]:[\\/]+$/.test(raw) ? raw.slice(0, 2) + sep : raw.replace(/[\\/]+$/, '');
    const parts = clean.split(/[\\/]/).filter(Boolean);
    const lastSeg = (parts[parts.length - 1] || '').toLowerCase();
    const rawUser = (userInfo && userInfo.username && userInfo.username !== 'Unknown' && userInfo.username !== 'User')
        ? String(userInfo.username).trim()
        : 'default';
    const safeUser = rawUser.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, '_').replace(/\.+/g, '_').replace(/^_+|_+$/g, '') || 'default';
    const fileName = (customFileName && /^user_index(?:_[a-zA-Z0-9._-]+)?\.json$/i.test(customFileName))
        ? customFileName
        : `user_index_${safeUser}.json`;
    const dirWithSub = lastSeg === 'metafold' ? clean : `${clean}${sep}MetaFold`;
    return `${dirWithSub}${sep}${fileName}`;
}

window.buildCurrentSharedProfileBundle = function () {
    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
    const pm = window.profileManager;
    const username = (userInfo && userInfo.username && userInfo.username !== 'Unknown' && userInfo.username !== 'User')
        ? String(userInfo.username).trim()
        : '';

    let userObj = null;
    let groupObj = null;

    if (pm && pm.initialized) {
        const u = username ? pm.getUserByUsername?.(username) : (Array.isArray(pm.users) && pm.users.length === 1 ? pm.users[0] : null);
        if (u) {
            userObj = {
                username: u.username || username,
                title: u.title || '',
                firstName: u.firstName || '',
                lastName: u.lastName || '',
                email: u.email || '',
                orcid: u.orcid || '',
                affiliation: u.affiliation || '',
                role: u.role || ''
            };
            const primaryGrp = u.primaryGroupId ? pm.getGroupById?.(u.primaryGroupId) : null;
            if (primaryGrp) {
                groupObj = {
                    name: primaryGrp.name || '',
                    principalInvestigator: primaryGrp.principalInvestigator || '',
                    piEmail: primaryGrp.piEmail || '',
                    piOrcid: primaryGrp.piOrcid || '',
                    institution: primaryGrp.institution || '',
                    department: primaryGrp.department || '',
                    description: primaryGrp.description || ''
                };
            }
        }
    }

    if (!userObj && username) {
        userObj = { username };
    }
    if (!groupObj && userInfo?.groupname && userInfo.groupname !== 'Default' && userInfo.groupname !== 'Unknown') {
        groupObj = { name: String(userInfo.groupname).trim() };
    }

    return { user: userObj, group: groupObj };
};

window.syncCurrentProfileToSharedFolder = async function () {
    if (!window.electronAPI || typeof window.electronAPI.saveSharedUserProfile !== 'function') return;
    try {
        const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
        const bundle = window.buildCurrentSharedProfileBundle();
        if (!bundle.user && !bundle.group) return;
        await window.electronAPI.saveSharedUserProfile(userInfo, bundle);
    } catch (_) {
        // Non-fatal best-effort sync
    }
};

window.importSharedUserProfile = async function (profile) {
    if (!profile || (!profile.user && !profile.group)) return false;
    const pm = window.profileManager;
    if (!pm) return false;

    try {
        if (!pm.initialized && typeof pm.init === 'function') {
            await pm.init();
        }

        let targetGroupId = null;
        if (profile.group && profile.group.name) {
            let existingGrp = pm.getGroupByName?.(profile.group.name);
            if (existingGrp) {
                const updates = {};
                for (const k of ['principalInvestigator', 'piEmail', 'piOrcid', 'institution', 'department', 'description']) {
                    if (profile.group[k] && !existingGrp[k]) updates[k] = profile.group[k];
                }
                if (Object.keys(updates).length > 0 && typeof pm.updateGroup === 'function') {
                    await pm.updateGroup(existingGrp.id, updates);
                }
                targetGroupId = existingGrp.id;
            } else if (typeof pm.createGroup === 'function') {
                const createdGrp = await pm.createGroup({
                    name: profile.group.name,
                    principalInvestigator: profile.group.principalInvestigator || '',
                    piEmail: profile.group.piEmail || '',
                    piOrcid: profile.group.piOrcid || '',
                    institution: profile.group.institution || '',
                    department: profile.group.department || '',
                    description: profile.group.description || ''
                });
                targetGroupId = createdGrp?.id || null;
            }
        }

        if (profile.user && typeof pm.createOrUpdateUser === 'function') {
            const currentInfo = window.userManager?.getCurrentUserInfo?.() || null;
            const localUsername = (currentInfo?.username && currentInfo.username !== 'Unknown' && currentInfo.username !== 'User')
                ? currentInfo.username
                : (profile.user.username || 'User');
            const targetUsername = profile.user.username || localUsername;

            const existingUser = pm.getUserByUsername?.(targetUsername) || pm.getUserByUsername?.(localUsername);
            const groupIds = Array.from(new Set([
                ...(Array.isArray(existingUser?.groupIds) ? existingUser.groupIds : []),
                ...(targetGroupId ? [targetGroupId] : [])
            ]));

            await pm.createOrUpdateUser({
                username: targetUsername,
                title: profile.user.title || existingUser?.title || '',
                firstName: profile.user.firstName || existingUser?.firstName || '',
                lastName: profile.user.lastName || existingUser?.lastName || '',
                email: profile.user.email || existingUser?.email || '',
                orcid: profile.user.orcid || existingUser?.orcid || '',
                affiliation: profile.user.affiliation || existingUser?.affiliation || '',
                role: profile.user.role || existingUser?.role || '',
                groupIds,
                primaryGroupId: targetGroupId || existingUser?.primaryGroupId || null
            });
        }
        return true;
    } catch (err) {
        console.warn('⚠️ Could not import shared user profile:', err);
        return false;
    }
};

window.updateCustomUserIndexPreview = function () {
    const input = document.getElementById('customUserIndexFolder');
    const preview = document.getElementById('customUserIndexResolvedPreview');
    if (!preview) return;
    const folder = input ? input.value.trim() : '';
    if (!folder) {
        preview.textContent = '';
        preview.style.display = 'none';
        return;
    }
    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
    const activeFileName = (folder === window._customUserIndexState.lastFolder)
        ? window._customUserIndexState.customFileName
        : '';
    const resolved = _computeCustomUserIndexPreviewPath(folder, userInfo, activeFileName);
    preview.textContent = `Index file: ${resolved}`;
    preview.style.display = 'block';
};

function _renderCustomUserIndexDiscovery(inspectRes) {
    const box = document.getElementById('customUserIndexDiscoveryBox');
    if (!box) return;

    const list = Array.isArray(inspectRes?.existingIndices) ? inspectRes.existingIndices : [];
    window._customUserIndexState.discovered = list;
    window._customUserIndexState.expectedFileName = inspectRes?.expectedFileName || '';

    // Show discovery card when existing index(es) are found that are not already cleanly matched,
    // OR multiple indices exist in the folder, OR a companion profile is available to import.
    const shouldPrompt = list.length > 1 || (list.length === 1 && (
        !list[0].isCurrentlySelected ||
        !list[0].isExpectedForCurrentUser ||
        list[0].hasProfile
    ));

    if (!inspectRes?.reachable || !shouldPrompt) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
    }

    const heading = list.length === 1
        ? 'Existing MetaFold index found in this folder:'
        : `${list.length} MetaFold user indices found in this folder:`;

    const itemsHtml = list.map((item, idx) => {
        const displayName = item.profile?.user?.username || item.label || item.fileName;
        const groupName = item.profile?.group?.name || '';
        const orcid = item.profile?.user?.orcid || '';
        const metaBits = [`${item.projectCount} project${item.projectCount === 1 ? '' : 's'}`];
        if (groupName) metaBits.push(`Group: ${groupName}`);
        if (orcid) metaBits.push(`ORCID: ${orcid}`);

        return `
            <div class="mf-user-index-disc-item${item.isCurrentlySelected ? ' is-connected' : ''}">
                <div class="mf-user-index-disc-info">
                    <div class="mf-user-index-disc-title">
                        <strong>${_escUserIdxHtml(displayName)}</strong>
                        <code class="mf-user-index-disc-file">${_escUserIdxHtml(item.fileName)}</code>
                        ${item.isCurrentlySelected ? '<span class="mf-user-index-disc-badge">Connected</span>' : ''}
                    </div>
                    <div class="mf-user-index-disc-meta">${_escUserIdxHtml(metaBits.join(' · '))}</div>
                </div>
                <div class="mf-user-index-disc-actions">
                    ${item.hasProfile ? `
                        <button type="button" class="btn btn-small"
                            onclick="connectDiscoveredUserIndex(${idx}, true)"
                            title="Connect to this shared index and import user/group profile info">
                            Connect &amp; import profile
                        </button>
                    ` : ''}
                    <button type="button" class="btn btn-secondary btn-small"
                        onclick="connectDiscoveredUserIndex(${idx}, false)"
                        title="Connect to this shared index file">
                        ${item.isCurrentlySelected ? 'Re-sync' : 'Connect index'}
                    </button>
                </div>
            </div>
        `;
    }).join('');

    const hasOwnAlready = list.some(i => i.isExpectedForCurrentUser);
    const sepBtnHtml = !hasOwnAlready && inspectRes.expectedFileName ? `
        <div class="mf-user-index-disc-footer">
            <button type="button" class="mf-text-link mf-text-link-quiet"
                onclick="useSeparateCustomUserIndexFile()">
                Create separate file (${_escUserIdxHtml(inspectRes.expectedFileName)}) instead
            </button>
        </div>
    ` : '';

    box.innerHTML = `
        <div class="mf-user-index-disc-header">${_escUserIdxHtml(heading)}</div>
        <div class="mf-user-index-disc-list">${itemsHtml}</div>
        ${sepBtnHtml}
    `;
    box.style.display = 'block';
}

window.connectDiscoveredUserIndex = async function (idx, importProfile = false) {
    const entry = window._customUserIndexState.discovered[idx];
    const input = document.getElementById('customUserIndexFolder');
    const cb = document.getElementById('customUserIndexEnabled');
    const statusEl = document.getElementById('customUserIndexTestStatus');
    const box = document.getElementById('customUserIndexDiscoveryBox');
    if (!entry || !input) return;

    const folder = input.value.trim();
    if (cb) cb.checked = true;
    window._customUserIndexState.customFileName = entry.fileName;
    window._customUserIndexState.lastFolder = folder;

    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
    if (window.electronAPI?.saveUserIndexConfig) {
        await window.electronAPI.saveUserIndexConfig(userInfo, {
            enabled: true,
            customFolder: folder,
            customFileName: entry.fileName
        });
    }

    let importedProfile = false;
    if (importProfile && entry.profile) {
        importedProfile = await window.importSharedUserProfile(entry.profile);
    } else if (!entry.hasProfile) {
        await window.syncCurrentProfileToSharedFolder();
    }

    window.updateCustomUserIndexPreview();
    if (box) {
        box.style.display = 'none';
        box.innerHTML = '';
    }
    if (statusEl) {
        statusEl.textContent = importedProfile
            ? `Connected to ${entry.fileName} and imported user/group profile.`
            : `Connected to ${entry.fileName} (${entry.projectCount} projects).`;
        statusEl.className = 'mf-repo-test-status is-ok';
    }

    await _refreshAllUserIndexViews();
};

window.useSeparateCustomUserIndexFile = async function () {
    const input = document.getElementById('customUserIndexFolder');
    const box = document.getElementById('customUserIndexDiscoveryBox');
    const statusEl = document.getElementById('customUserIndexTestStatus');
    if (!input) return;

    const folder = input.value.trim();
    window._customUserIndexState.customFileName = '';
    window._customUserIndexState.lastFolder = folder;

    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
    if (window.electronAPI?.saveUserIndexConfig) {
        await window.electronAPI.saveUserIndexConfig(userInfo, {
            enabled: true,
            customFolder: folder,
            customFileName: ''
        });
    }
    await window.syncCurrentProfileToSharedFolder();
    window.updateCustomUserIndexPreview();
    if (box) {
        box.style.display = 'none';
        box.innerHTML = '';
    }
    if (statusEl) {
        statusEl.textContent = 'Using separate index file in this folder.';
        statusEl.className = 'mf-repo-test-status is-ok';
    }
    await _refreshAllUserIndexViews();
};

async function _refreshAllUserIndexViews() {
    if (window.projectHistoryManager?.refreshIfVisible) {
        await window.projectHistoryManager.refreshIfVisible();
    }
    if (window.projectScanner?.updateIndexBadge) {
        await window.projectScanner.updateIndexBadge();
    }
    if (window.facetSearch && window.facetSearch.dataSource === 'user_index') {
        const discoverTab = document.getElementById('discoverTabContent');
        if (discoverTab && discoverTab.classList.contains('active')) {
            await window.facetSearch.openFromUserIndex(true);
        }
    }
}

window.loadCustomUserIndexSettings = async function () {
    const cb = document.getElementById('customUserIndexEnabled');
    const row = document.getElementById('customUserIndexConfigRow');
    const input = document.getElementById('customUserIndexFolder');
    const statusEl = document.getElementById('customUserIndexTestStatus');
    const box = document.getElementById('customUserIndexDiscoveryBox');
    if (!cb || !input) return;

    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
    let enabled = false;
    let customFolder = '';
    let customFileName = '';

    if (window.electronAPI && typeof window.electronAPI.getUserIndexConfig === 'function') {
        try {
            const cfg = await window.electronAPI.getUserIndexConfig(userInfo);
            if (cfg && cfg.success) {
                enabled = Boolean(cfg.enabled);
                customFolder = cfg.customFolder || '';
                customFileName = cfg.customFileName || '';
            }
        } catch (err) {
            console.warn('⚠️ Could not load custom user index config:', err);
        }
    }

    window._customUserIndexState.customFileName = customFileName;
    window._customUserIndexState.lastFolder = customFolder;
    cb.checked = enabled;
    input.value = customFolder;
    if (row) row.style.display = enabled ? 'block' : 'none';
    if (statusEl) {
        statusEl.textContent = '';
        statusEl.className = 'mf-repo-test-status';
    }
    if (box) {
        box.style.display = 'none';
        box.innerHTML = '';
    }
    window.updateCustomUserIndexPreview();
};

window.onCustomUserIndexToggle = async function () {
    const cb = document.getElementById('customUserIndexEnabled');
    const row = document.getElementById('customUserIndexConfigRow');
    if (row && cb) {
        row.style.display = cb.checked ? 'block' : 'none';
    }
    await window.saveCustomUserIndexSettings();
};

window.saveCustomUserIndexSettings = async function () {
    const cb = document.getElementById('customUserIndexEnabled');
    const input = document.getElementById('customUserIndexFolder');
    const statusEl = document.getElementById('customUserIndexTestStatus');
    const box = document.getElementById('customUserIndexDiscoveryBox');
    if (!cb || !input) return;

    const enabled = Boolean(cb.checked);
    const customFolder = input.value.trim();
    const userInfo = window.userManager?.getCurrentUserInfo?.() || null;

    // Switching to a different folder resets any previously chosen customFileName
    const folderChanged = customFolder !== window._customUserIndexState.lastFolder;
    if (folderChanged) {
        window._customUserIndexState.customFileName = '';
        window._customUserIndexState.lastFolder = customFolder;
    }
    const customFileName = window._customUserIndexState.customFileName;

    window.updateCustomUserIndexPreview();

    if (window.electronAPI && typeof window.electronAPI.saveUserIndexConfig === 'function') {
        try {
            // If enabled & folder provided, inspect first so we don't blindly create a duplicate file
            // when another PC's index (e.g. user_index_Thomas.json) already lives in that folder!
            if (enabled && customFolder && typeof window.electronAPI.inspectUserIndexFolder === 'function') {
                const inspectRes = await window.electronAPI.inspectUserIndexFolder(customFolder, userInfo, customFileName);
                const list = Array.isArray(inspectRes?.existingIndices) ? inspectRes.existingIndices : [];
                const hasOtherExisting = inspectRes?.reachable && list.length > 0 && !list.some(i => i.isCurrentlySelected);

                if (hasOtherExisting) {
                    _renderCustomUserIndexDiscovery(inspectRes);
                    if (statusEl) {
                        statusEl.textContent = 'Existing index found — choose how to connect below.';
                        statusEl.className = 'mf-repo-test-status is-ok';
                    }
                    return;
                }
            }

            const res = await window.electronAPI.saveUserIndexConfig(userInfo, { enabled, customFolder, customFileName });
            if (!res || !res.success) {
                if (statusEl) {
                    statusEl.textContent = `Could not save setting: ${res?.error || 'Unknown error'}`;
                    statusEl.className = 'mf-repo-test-status is-error';
                }
                return;
            }

            if (enabled && customFolder) {
                await window.syncCurrentProfileToSharedFolder();
                await window.testCustomUserIndexFolder();
            } else {
                if (box) {
                    box.style.display = 'none';
                    box.innerHTML = '';
                }
                if (statusEl) {
                    statusEl.textContent = enabled ? 'Select a folder to enable syncing.' : 'Using local User Index only.';
                    statusEl.className = 'mf-repo-test-status';
                }
            }

            await _refreshAllUserIndexViews();
        } catch (err) {
            console.error('❌ Error saving custom User Index settings:', err);
        }
    }
};

window.browseCustomUserIndexFolder = async function () {
    if (!window.electronAPI || typeof window.electronAPI.selectFolder !== 'function') return;
    try {
        const selected = await window.electronAPI.selectFolder();
        if (!selected) return;
        const input = document.getElementById('customUserIndexFolder');
        if (input) input.value = selected;
        await window.saveCustomUserIndexSettings();
    } catch (err) {
        console.error('❌ Error browsing custom User Index folder:', err);
    }
};

window.testCustomUserIndexFolder = async function () {
    const input = document.getElementById('customUserIndexFolder');
    const statusEl = document.getElementById('customUserIndexTestStatus');
    if (!input || !statusEl) return;

    const folder = input.value.trim();
    if (!folder) {
        statusEl.textContent = 'Please select or enter a folder path first.';
        statusEl.className = 'mf-repo-test-status is-error';
        return;
    }

    if (!window.electronAPI || typeof window.electronAPI.testUserIndexFolder !== 'function') return;

    statusEl.textContent = 'Checking folder reachability…';
    statusEl.className = 'mf-repo-test-status';

    try {
        const userInfo = window.userManager?.getCurrentUserInfo?.() || null;
        const res = await window.electronAPI.testUserIndexFolder(folder, userInfo, window._customUserIndexState.customFileName);
        if (res && res.reachable) {
            _renderCustomUserIndexDiscovery(res);
            statusEl.textContent = res.existingFile
                ? `Reachable — connected shared index (${res.existingCount} projects).`
                : 'Reachable — MetaFold will create the shared index file automatically.';
            statusEl.className = 'mf-repo-test-status is-ok';
        } else {
            _renderCustomUserIndexDiscovery(null);
            statusEl.textContent = `Folder currently unreachable (${res?.reason || 'offline'}) — MetaFold will use the local index and sync automatically when available.`;
            statusEl.className = 'mf-repo-test-status is-error';
        }
    } catch (err) {
        statusEl.textContent = `Check failed: ${err.message}`;
        statusEl.className = 'mf-repo-test-status is-error';
    }
};

window.updateThemeSetting = async function () {
    try {
        const theme = document.getElementById('themeSelect').value;
        await window.settingsManager.set('general.theme', theme);
    } catch (error) {
        console.error('Error updating theme:', error);
    }
};

window.updateAutoSaveSetting = async function () {
    try {
        const enabled = document.getElementById('autoSaveEnabled').checked;
        await window.settingsManager.set('general.auto_save', enabled);
    } catch (error) {
        console.error('Error updating auto save:', error);
    }
};

window.updateShowTipsSetting = async function () {
    try {
        const enabled = document.getElementById('showTipsEnabled').checked;
        await window.settingsManager.set('general.show_tips', enabled);
    } catch (error) {
        console.error('Error updating show tips:', error);
    }
};

// =================== DIRECT ZPL LABEL PRINTER SETTINGS ===================

function _showLabelPrinterStatus(message, type = 'info') {
    const el = document.getElementById('printerConnectionStatus');
    if (!el) return;
    el.style.display = 'block';
    el.textContent = message;
    if (type === 'success') {
        el.style.background = 'rgba(16, 185, 129, 0.14)';
        el.style.border = '1px solid rgba(16, 185, 129, 0.45)';
        el.style.color = '#6ee7b7';
    } else if (type === 'error') {
        el.style.background = 'rgba(239, 68, 68, 0.14)';
        el.style.border = '1px solid rgba(239, 68, 68, 0.45)';
        el.style.color = '#fca5a5';
    } else {
        el.style.background = 'rgba(59, 130, 246, 0.14)';
        el.style.border = '1px solid rgba(59, 130, 246, 0.4)';
        el.style.color = '#93c5fd';
    }
}

window._syncLabelPrinterConnectionUI = function (connectionType) {
    const usbGroup = document.getElementById('printerUsbGroup');
    const netGroup = document.getElementById('printerNetworkGroup');
    const isNet = connectionType === 'network';
    if (usbGroup) usbGroup.style.display = isNet ? 'none' : 'block';
    if (netGroup) netGroup.style.display = isNet ? 'block' : 'none';
};

window.refreshSystemPrinters = async function (showFeedback = false) {
    const select = document.getElementById('printerNameSelect');
    if (!select) return [];

    const savedName = (await window.settingsManager?.get('printer.printer_name')) || select.value || '';

    if (!window.electronAPI || typeof window.electronAPI.listSystemPrinters !== 'function') {
        if (showFeedback) _showLabelPrinterStatus('System printer discovery requires the MetaFold desktop app.', 'error');
        return [];
    }

    try {
        if (showFeedback) _showLabelPrinterStatus('Refreshing installed system printers...', 'info');
        const res = await window.electronAPI.listSystemPrinters();
        const printers = (res && res.success && Array.isArray(res.printers)) ? res.printers : [];

        select.innerHTML = '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = printers.length > 0 ? '-- Select installed printer --' : '-- No installed printers found --';
        select.appendChild(placeholder);

        let matchedSaved = false;
        printers.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.name;
            const suffix = [p.isLabelPrinter ? 'ZPL/Label' : '', p.portName || ''].filter(Boolean).join(' · ');
            opt.textContent = suffix ? `${p.displayName || p.name} (${suffix})` : (p.displayName || p.name);
            if (savedName && p.name.toLowerCase() === savedName.toLowerCase()) {
                opt.selected = true;
                matchedSaved = true;
            }
            select.appendChild(opt);
        });

        // Preserve saved printer name even if currently disconnected
        if (savedName && !matchedSaved) {
            const opt = document.createElement('option');
            opt.value = savedName;
            opt.textContent = `${savedName} (saved — currently not detected)`;
            opt.selected = true;
            select.appendChild(opt);
        } else if (!savedName && printers.length > 0 && printers[0].isLabelPrinter) {
            // Auto-select first detected label/Zebra printer if user hasn't picked one yet
            select.value = printers[0].name;
            await window.settingsManager?.set('printer.printer_name', printers[0].name);
        }

        if (showFeedback) {
            _showLabelPrinterStatus(
                printers.length > 0
                    ? `Found ${printers.length} installed printer(s).`
                    : 'No installed printers found on this system.',
                printers.length > 0 ? 'success' : 'error'
            );
        }
        return printers;
    } catch (error) {
        console.error('❌ Error refreshing system printers:', error);
        if (showFeedback) _showLabelPrinterStatus(`Failed to list printers: ${error.message}`, 'error');
        return [];
    }
};

window.labelPrinterSettingsInit = async function () {
    const sm = window.settingsManager;
    if (!sm) return;

    const enabled = (await sm.get('printer.enabled')) === true;
    const connectionType = (await sm.get('printer.connection_type')) || 'usb';
    const host = (await sm.get('printer.host')) || '';
    const port = (await sm.get('printer.port')) || 9100;
    const defaultFormat = (await sm.get('printer.default_format')) || 'datamatrix';
    const defaultPreset = (await sm.get('printer.default_preset')) || '51x32';
    const defaultDpi = String((await sm.get('printer.default_dpi')) || 203);
    const includeLabel = (await sm.get('printer.include_label')) !== false;

    const enabledEl = document.getElementById('printerEnabled');
    const configEl = document.getElementById('printerConfig');
    const connEl = document.getElementById('printerConnectionType');
    const hostEl = document.getElementById('printerHost');
    const portEl = document.getElementById('printerPort');
    const formatEl = document.getElementById('printerDefaultFormat');
    const presetEl = document.getElementById('printerDefaultPreset');
    const dpiEl = document.getElementById('printerDefaultDpi');
    const includeLabelEl = document.getElementById('printerIncludeLabel');
    const statusEl = document.getElementById('printerConnectionStatus');

    if (enabledEl) enabledEl.checked = enabled;
    if (configEl) configEl.style.display = enabled ? 'block' : 'none';
    if (connEl) connEl.value = connectionType;
    if (hostEl) hostEl.value = host;
    if (portEl) portEl.value = port;
    if (formatEl) formatEl.value = defaultFormat;
    if (presetEl) presetEl.value = defaultPreset;
    if (dpiEl) dpiEl.value = defaultDpi;
    if (includeLabelEl) includeLabelEl.checked = includeLabel;
    if (statusEl) statusEl.style.display = 'none';

    window._syncLabelPrinterConnectionUI(connectionType);

    if (enabled || connectionType === 'usb') {
        await window.refreshSystemPrinters(false);
    }
};

window.updateLabelPrinterSetting = async function () {
    try {
        const enabled = Boolean(document.getElementById('printerEnabled')?.checked);
        await window.settingsManager?.set('printer.enabled', enabled);
        const configEl = document.getElementById('printerConfig');
        if (configEl) configEl.style.display = enabled ? 'block' : 'none';
        if (enabled) {
            await window.refreshSystemPrinters(false);
        }
    } catch (error) {
        console.error('❌ Error updating label printer enabled setting:', error);
    }
};

window.updateLabelPrinterConnectionType = async function () {
    try {
        const connectionType = document.getElementById('printerConnectionType')?.value || 'usb';
        await window.settingsManager?.set('printer.connection_type', connectionType);
        window._syncLabelPrinterConnectionUI(connectionType);
        if (connectionType === 'usb') {
            await window.refreshSystemPrinters(false);
        }
    } catch (error) {
        console.error('❌ Error updating label printer connection type:', error);
    }
};

window.updateLabelPrinterName = async function () {
    try {
        const name = document.getElementById('printerNameSelect')?.value || '';
        await window.settingsManager?.set('printer.printer_name', name);
    } catch (error) {
        console.error('❌ Error updating label printer name:', error);
    }
};

window.updateLabelPrinterNetwork = async function () {
    try {
        const host = (document.getElementById('printerHost')?.value || '').trim();
        const rawPort = parseInt(document.getElementById('printerPort')?.value, 10);
        const port = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 9100;
        const portEl = document.getElementById('printerPort');
        if (portEl) portEl.value = port;
        await window.settingsManager?.set('printer.host', host);
        await window.settingsManager?.set('printer.port', port);
    } catch (error) {
        console.error('❌ Error updating label printer network settings:', error);
    }
};

window.updateLabelPrinterDefaults = async function () {
    try {
        const format = document.getElementById('printerDefaultFormat')?.value || 'datamatrix';
        const preset = document.getElementById('printerDefaultPreset')?.value || '51x32';
        const dpi = Number(document.getElementById('printerDefaultDpi')?.value) === 300 ? 300 : 203;
        const includeLabel = document.getElementById('printerIncludeLabel')?.checked !== false;

        await window.settingsManager?.set('printer.default_format', format);
        await window.settingsManager?.set('printer.default_preset', preset);
        await window.settingsManager?.set('printer.default_dpi', dpi);
        await window.settingsManager?.set('printer.include_label', includeLabel);

        // Keep templateQrModal preferences aligned with Settings defaults
        if (window.templateQrModal) {
            window.templateQrModal._format = format === 'qr' ? 'qr' : 'datamatrix';
            window.templateQrModal.setZplPreset?.(preset);
            window.templateQrModal.setZplDpi?.(dpi);
            window.templateQrModal._includeLabel = includeLabel;
        }
    } catch (error) {
        console.error('❌ Error updating label printer defaults:', error);
    }
};

window._collectLabelPrinterConfigFromUI = function () {
    return {
        connectionType: document.getElementById('printerConnectionType')?.value || 'usb',
        printerName: document.getElementById('printerNameSelect')?.value || '',
        host: (document.getElementById('printerHost')?.value || '').trim(),
        port: parseInt(document.getElementById('printerPort')?.value, 10) || 9100
    };
};

window.testLabelPrinterConnection = async function () {
    if (!window.electronAPI || typeof window.electronAPI.testLabelPrinter !== 'function') {
        _showLabelPrinterStatus('Direct printing requires the MetaFold desktop app.', 'error');
        return;
    }
    const config = window._collectLabelPrinterConfigFromUI();
    _showLabelPrinterStatus('Testing printer connection...', 'info');
    try {
        const res = await window.electronAPI.testLabelPrinter(config);
        if (res && res.success) {
            _showLabelPrinterStatus(`✅ ${res.message || 'Printer is ready.'}`, 'success');
        } else {
            _showLabelPrinterStatus(`❌ ${res?.error || 'Printer test failed.'}`, 'error');
        }
    } catch (error) {
        _showLabelPrinterStatus(`❌ ${error.message}`, 'error');
    }
};

window.printTestZplLabel = async function () {
    if (!window.electronAPI || typeof window.electronAPI.printZplLabel !== 'function') {
        _showLabelPrinterStatus('Direct printing requires the MetaFold desktop app.', 'error');
        return;
    }
    if (!window.templateQrModal || typeof window.templateQrModal.generateZpl !== 'function') {
        _showLabelPrinterStatus('ZPL generator is not available.', 'error');
        return;
    }

    const config = window._collectLabelPrinterConfigFromUI();
    const format = document.getElementById('printerDefaultFormat')?.value || 'datamatrix';
    const preset = document.getElementById('printerDefaultPreset')?.value || '51x32';
    const dpi = Number(document.getElementById('printerDefaultDpi')?.value) === 300 ? 300 : 203;
    const includeLabel = document.getElementById('printerIncludeLabel')?.checked !== false;

    const testUuid = '00000000-0000-4000-8000-000000000001';
    const zpl = window.templateQrModal.generateZpl({
        uri: `metafold:tpl:${testUuid}`,
        uuid: testUuid,
        name: 'MetaFold Test Label',
        format,
        preset,
        dpi,
        includeLabel
    });

    _showLabelPrinterStatus('Sending test label to printer...', 'info');
    try {
        const res = await window.electronAPI.printZplLabel({
            ...config,
            zpl,
            documentName: 'MetaFold Test Label'
        });
        if (res && res.success) {
            _showLabelPrinterStatus(`✅ ${res.message || 'Test label sent to printer!'} (${res.bytesWritten || zpl.length} bytes)`, 'success');
        } else {
            _showLabelPrinterStatus(`❌ ${res?.error || 'Failed to print test label.'}`, 'error');
        }
    } catch (error) {
        _showLabelPrinterStatus(`❌ ${error.message}`, 'error');
    }
};

// =================== ELABFTW SETTINGS ===================

window.updateElabFTWSetting = async function () {
    try {
        const enabled = document.getElementById('elabftwEnabled').checked;

        if (!window.settingsManager) {
            console.error('❌ Settings manager not available');
            return;
        }

        await window.settingsManager.set('elabftw.enabled', enabled);
        const configEl = document.getElementById('elabftwConfig');
        if (configEl) {
            configEl.style.display = enabled ? 'block' : 'none';
        }

        // Update UI
        setTimeout(() => {
            if (window.updateElabFTWOptions) {
                window.updateElabFTWOptions();
            }
            // Explicitly update sidebar visibility
            if (window.sidebarIntegration && window.sidebarIntegration.updateSidebarVisibilityFromSettings) {
                window.sidebarIntegration.updateSidebarVisibilityFromSettings();
            }
        }, 100);
    } catch (error) {
        console.error('Error updating elabFTW setting:', error);
    }
};

window.updateElabFTWServerUrl = async function () {
    try {
        const url = document.getElementById('elabftwServerUrl').value;
        await window.settingsManager.set('elabftw.server_url', url);
    } catch (error) {
        console.error('Error updating elabFTW server URL:', error);
    }
};

window.updateElabFTWApiKey = async function () {
    try {
        const key = document.getElementById('elabftwApiKey').value;
        const ok = await window.settingsManager.setSecureCredential('elabftw.api_key', key);
        if (ok) window.settingsManager.handleSettingChange('elabftw.api_key', '[HIDDEN]');
    } catch (error) {
        console.error('Error updating elabFTW API key:', error);
    }
};

window.updateElabFTWAutoSync = async function () {
    try {
        const enabled = document.getElementById('elabftwAutoSync').checked;
        await window.settingsManager.set('elabftw.auto_sync', enabled);

        // Update UI to show/hide manual sync options
        setTimeout(() => {
            window.updateElabFTWOptions();
        }, 100);
    } catch (error) {
        console.error('Error updating elabFTW auto sync:', error);
    }
};

window.updateElabFTWDefaultCategory = async function () {
    try {
        const category = parseInt(document.getElementById('elabftwDefaultCategory').value);
        await window.settingsManager.set('elabftw.default_category', category);
    } catch (error) {
        console.error('Error updating elabFTW default category:', error);
    }
};

window.updateElabFTWVerifySSL = async function () {
    try {
        const enabled = document.getElementById('elabftwVerifySSL').checked;
        await window.settingsManager.set('elabftw.verify_ssl', enabled);
    } catch (error) {
        console.error('Error updating elabFTW verify SSL:', error);
    }
};

window.testElabFTWConnection = async function () {
    const statusDiv = document.getElementById('elabftwConnectionStatus');
    if (statusDiv) {
        statusDiv.style.display = 'block';
        statusDiv.textContent = 'Testing elabFTW connection...';
        statusDiv.className = 'testing';

        try {
            const result = await window.settingsManager.testElabFTWConnection();
            statusDiv.textContent = result.message;
            statusDiv.className = result.success ? 'success-message' : 'error-message';
        } catch (error) {
            statusDiv.textContent = 'Connection test failed: ' + error.message;
            statusDiv.className = 'error-message';
        }
    }
};

// =================== ELABFTW CONFLICT RESOLUTION SETTINGS ===================

window.updateElabFTWOverwrite = async function () {
    try {
        const enabled = document.getElementById('elabftwOverwriteEnabled').checked;
        await window.settingsManager.set('elabftw.overwrite_enabled', enabled);

        // Update UI to show appropriate sections
        const versioningInfoEl = document.getElementById('elabftwVersioningInfo');
        const overwriteWarningEl = document.getElementById('elabftwOverwriteWarning');

        if (versioningInfoEl && overwriteWarningEl) {
            if (enabled) {
                versioningInfoEl.style.display = 'none';
                overwriteWarningEl.style.display = 'block';
            } else {
                versioningInfoEl.style.display = 'block';
                overwriteWarningEl.style.display = 'none';
            }
        }

        console.log('🔄 elabFTW overwrite setting updated:', enabled);
    } catch (error) {
        console.error('Error updating elabFTW overwrite setting:', error);
    }
};

window.updateElabFTWVersioningFormat = async function () {
    try {
        const format = document.getElementById('elabftwVersioningFormat').value;
        await window.settingsManager.set('elabftw.versioning_format', format);

        // Update preview
        window.updateVersioningPreview();

        console.log('📅 elabFTW versioning format updated:', format);
    } catch (error) {
        console.error('Error updating elabFTW versioning format:', error);
    }
};

window.updateVersioningPreview = function () {
    const previewEl = document.getElementById('versioningPreview');
    if (!previewEl) return;

    const formatSelect = document.getElementById('elabftwVersioningFormat');
    const format = formatSelect ? formatSelect.value : 'date';

    const now = new Date();
    let exampleSuffix;

    switch (format) {
        case 'timestamp':
            exampleSuffix = now.toISOString().replace(/[:.]/g, '-').slice(0, -5);
            break;
        case 'date':
            exampleSuffix = now.toISOString().split('T')[0];
            break;
        case 'counter':
            exampleSuffix = 'v2';
            break;
        default:
            exampleSuffix = now.toISOString().split('T')[0];
    }

    previewEl.textContent = `Existing: "Hypothesis" → New: "Hypothesis_${exampleSuffix}"`;
};

window.testConflictSettings = async function () {
    try {
        const overwriteEnabled = await window.settingsManager.get('elabftw.overwrite_enabled');
        const versioningFormat = await window.settingsManager.get('elabftw.versioning_format');

        const mode = overwriteEnabled ? 'OVERWRITE' : 'VERSIONING';
        const details = overwriteEnabled ?
            'Fields will be overwritten directly' :
            `New versions created using ${versioningFormat} format`;

        const rocrateDefaultLicense = document.getElementById('rocrateDefaultLicense')?.value || 'https://creativecommons.org/licenses/by/4.0/';
        const rocrateGeneratePreview = document.getElementById('rocrateGeneratePreview')?.checked ?? true;

        alert(`🧪 Conflict Settings Test\n\nMode: ${mode}\nFormat: ${versioningFormat}\nBehavior: ${details}\n\nSettings are working correctly!`);

        console.log('🧪 Conflict settings test:', {
            // RO-Crate settings
            'rocrate.default_license': rocrateDefaultLicense,
            'rocrate.generate_preview': rocrateGeneratePreview
        });

    } catch (error) {
        console.error('Error testing conflict settings:', error);
        alert(`❌ Error testing settings: ${error.message}`);
    }
};

// =================== OMERO SETTINGS ===================

window.updateOMEROSetting = async function () {
    try {
        const enabled = document.getElementById('omeroEnabled').checked;
        await window.settingsManager.set('omero.enabled', enabled);
        const configEl = document.getElementById('omeroConfig');
        if (configEl) {
            configEl.style.display = enabled ? 'block' : 'none';
        }

        // Update UI
        setTimeout(() => {
            if (window.updateOMEROOptions) {
                window.updateOMEROOptions();
            }
            // Explicitly update sidebar visibility
            if (window.sidebarIntegration && window.sidebarIntegration.updateSidebarVisibilityFromSettings) {
                window.sidebarIntegration.updateSidebarVisibilityFromSettings();
            }
        }, 100);
    } catch (error) {
        console.error('Error updating OMERO setting:', error);
    }
};

window.updateOMEROServerUrl = async function () {
    try {
        const url = document.getElementById('omeroServerUrl').value;
        await window.settingsManager.set('omero.server_url', url);
    } catch (error) {
        console.error('Error updating OMERO server URL:', error);
    }
};

window.updateOMEROUsername = async function () {
    try {
        const username = document.getElementById('omeroUsername').value;
        await window.settingsManager.set('omero.username', username);
    } catch (error) {
        console.error('Error updating OMERO username:', error);
    }
};

window.updateOMEROPassword = async function () {
    try {
        const password = document.getElementById('omeroPassword').value;
        const ok = await window.settingsManager.setSecureCredential('omero.password', password);
        if (ok) window.settingsManager.handleSettingChange('omero.password', '[HIDDEN]');
    } catch (error) {
        console.error('Error updating OMERO password:', error);
    }
};

window.updateOMERODefaultProject = async function () {
    try {
        const projectId = document.getElementById('omeroDefaultProject').value;
        await window.settingsManager.set('omero.default_project_id', projectId);
    } catch (error) {
        console.error('Error updating OMERO default project:', error);
    }
};

window.updateOMEROCreateDatasets = async function () {
    try {
        const enabled = document.getElementById('omeroCreateDatasets').checked;
        await window.settingsManager.set('omero.create_datasets', enabled);
    } catch (error) {
        console.error('Error updating OMERO create datasets:', error);
    }
};

window.updateOMEROVerifySSL = async function () {
    try {
        const enabled = document.getElementById('omeroVerifySSL').checked;
        await window.settingsManager.set('omero.verify_ssl', enabled);
    } catch (error) {
        console.error('Error updating OMERO verify SSL:', error);
    }
};

// NEW: Update OMERO Don't Save Password setting
window.updateOMERODontSavePassword = async function () {
    try {
        const dontSave = document.getElementById('omeroDontSavePassword').checked;
        console.log('🔐 Updating OMERO don\'t save password setting:', dontSave);

        // Save the setting
        const success = await window.settingsManager.setDontSaveOmeroPassword(dontSave);

        if (success && dontSave) {
            // If enabling "don't save", confirm deletion of stored password
            const confirmDelete = confirm(
                'Delete saved OMERO password?\n\n' +
                'Your currently saved OMERO password will be removed. ' +
                'You will need to enter it manually when connecting.\n\n' +
                'Click OK to delete the saved password, or Cancel to keep it.'
            );

            if (confirmDelete) {
                // Delete the stored password
                const ok = await window.settingsManager.setSecureCredential('omero.password', '');
                if (ok) window.settingsManager.handleSettingChange('omero.password', '[HIDDEN]');

                // Update the password field in UI
                const passwordField = document.getElementById('omeroPassword');
                if (passwordField) {
                    passwordField.value = '';
                }

                console.log('✅ OMERO password deleted from storage');

                // Show success message
                if (window.showSettingsMessage) {
                    window.showSettingsMessage('OMERO password deleted. Manual login enabled.', 'success');
                }
            } else {
                console.log('ℹ️ User chose to keep saved password');
            }
        }

        console.log('✅ Don\'t save password setting updated successfully');

    } catch (error) {
        console.error('❌ Error updating OMERO don\'t save password setting:', error);
        if (window.showSettingsMessage) {
            window.showSettingsMessage('Error: ' + error.message, 'error');
        }
    }
};

// =================== MINIMAL OMERO LOGOUT FUNCTIONS ===================

/**
 * Simple logout function for the minimal logout button
 */
window.logoutFromOMERO = async function () {
    if (!window.omeroUIIntegration?.logout) {
        console.warn('OMERO logout not available');
        return;
    }

    if (!confirm('Logout from OMERO?')) return;

    const logoutButton = document.getElementById('omeroLogoutButton');
    const viewerLogoutButton = document.getElementById('omeroLogoutBtn_viewer');

    try {
        if (logoutButton) {
            logoutButton.disabled = true;
            logoutButton.innerHTML = '🔄';
        }
        if (viewerLogoutButton) {
            viewerLogoutButton.disabled = true;
            viewerLogoutButton.innerHTML = '🔄';
        }

        await window.omeroUIIntegration.logout();
        console.log('✅ OMERO logout successful');

    } catch (error) {
        console.error('❌ OMERO logout error:', error);
    } finally {
        if (logoutButton) {
            logoutButton.disabled = false;
            logoutButton.innerHTML = '🚪 Logout';
        }
        if (viewerLogoutButton) {
            viewerLogoutButton.disabled = false;
            viewerLogoutButton.innerHTML = '🚪 Logout';
        }
    }
};

/**
 * Show/hide logout button based on connection status
 * Erweitert die bestehende testOMEROConnectionInline Funktion
 */

// Speichere die ursprüngliche Funktion
const originalTestOMEROConnectionInline = window.testOMEROConnectionInline;

// Erweitere sie um Logout-Button-Logik
window.testOMEROConnectionInline = async function () {
    // Führe die ursprüngliche Funktion aus
    if (originalTestOMEROConnectionInline) {
        await originalTestOMEROConnectionInline();
    }

    // Zeige Logout-Button wenn verbunden
    setTimeout(() => {
        const connectText = document.getElementById('omeroConnectText');
        const logoutButton = document.getElementById('omeroLogoutButton');
        const viewerLogoutButton = document.getElementById('omeroLogoutBtn_viewer');

        if (connectText) {
            const isConnected = connectText.textContent === 'Connected';

            if (logoutButton) {
                logoutButton.style.display = isConnected ? 'inline-block' : 'none';
            }

            if (viewerLogoutButton) {
                viewerLogoutButton.style.display = isConnected ? 'inline-block' : 'none';
            }
        }
    }, 100);
};

// FIXED: Replace the entire testOMEROConnection section with this
// LOCATION: index.html - Find and replace the problematic testOMEROConnection code

window.testOMEROConnection = async function () {
    const statusDiv = document.getElementById('omeroConnectionStatus');
    const testButton = document.querySelector('button[onclick="testOMEROConnection()"]');

    if (statusDiv) {
        statusDiv.style.display = 'block';
        statusDiv.textContent = 'Testing OMERO connection...';
        statusDiv.className = 'testing';
        statusDiv.style.color = '#6b7280';
        statusDiv.style.fontStyle = 'italic';
    }

    // Update button to show testing state
    if (testButton) {
        const originalText = testButton.innerHTML;
        const originalStyle = testButton.style.cssText;

        testButton.innerHTML = '⏳ Testing...';
        testButton.disabled = true;
        testButton.style.background = 'linear-gradient(45deg, #6b7280, #4b5563)';
        testButton.style.cursor = 'not-allowed';
    }

    try {
        const result = await window.settingsManager.testOMEROConnection();

        if (result.success) {
            // SUCCESS: Update status div
            if (statusDiv) {
                // Get username for display
                const username = await window.settingsManager.get('omero.username') || 'user';
                statusDiv.innerHTML = `✅ Connected as <strong>${username}</strong>`;
                statusDiv.className = 'success-message';
                statusDiv.style.color = '#059669';
                statusDiv.style.fontStyle = 'normal';
                statusDiv.style.fontWeight = '500';
            }

            // SUCCESS: Update button to connected state
            if (testButton) {
                testButton.innerHTML = '✅ Connected';
                testButton.style.background = 'linear-gradient(45deg, #059669, #047857)';
                testButton.style.color = 'white';
                testButton.style.boxShadow = '0 2px 4px rgba(5, 150, 105, 0.3)';
                testButton.style.cursor = 'pointer';
                testButton.disabled = false;

                // Keep button green permanently - no reset timeout
                console.log('🔬 Test Connection: Success state applied to button');
            }

            // Refresh OMERO projects if available
            if (window.loadOMEROProjects) {
                setTimeout(() => {
                    window.loadOMEROProjects();
                }, 500);
            }

            // Update logout button visibility
            if (window.omeroUIIntegration && window.omeroUIIntegration.updateLogoutButtonVisibility) {
                window.omeroUIIntegration.updateLogoutButtonVisibility();
            }

        } else {
            // FAILURE: Update status div
            if (statusDiv) {
                statusDiv.textContent = result.message;
                statusDiv.className = 'error-message';
                statusDiv.style.color = '#dc2626';
                statusDiv.style.fontStyle = 'normal';
            }

            // FAILURE: Reset button to original state
            if (testButton) {
                testButton.innerHTML = '🔍 Test Connection';
                testButton.style.background = '';
                testButton.style.color = '';
                testButton.style.boxShadow = '';
                testButton.style.cursor = 'pointer';
                testButton.disabled = false;
            }
        }

    } catch (error) {
        console.error('OMERO connection test error:', error);

        // ERROR: Update status div
        if (statusDiv) {
            statusDiv.textContent = 'OMERO connection test failed: ' + error.message;
            statusDiv.className = 'error-message';
            statusDiv.style.color = '#dc2626';
            statusDiv.style.fontStyle = 'normal';
        }

        // ERROR: Reset button to original state
        if (testButton) {
            testButton.innerHTML = '🔍 Test Connection';
            testButton.style.background = '';
            testButton.style.color = '';
            testButton.style.boxShadow = '';
            testButton.style.cursor = 'pointer';
            testButton.disabled = false;
        }
    }
};


// =================== RSPACE SETTINGS FUNCTIONS ===================

window.updateRSpaceSetting = async function () {
    try {
        const enabled = document.getElementById('rspaceEnabled').checked;
        await window.settingsManager.set('rspace.enabled', enabled);
        const configEl = document.getElementById('rspaceConfig');
        if (configEl) {
            configEl.style.display = enabled ? 'block' : 'none';
        }

        // Update Sidebar Visibility
        if (window.sidebarIntegration && window.sidebarIntegration.updateSidebarVisibilityFromSettings) {
            window.sidebarIntegration.updateSidebarVisibilityFromSettings();
        }
    } catch (error) {
        console.error('Error updating RSpace setting:', error);
    }
};

window.updateRSpaceServerUrl = async function () {
    try {
        const url = document.getElementById('rspaceServerUrl').value;
        await window.settingsManager.set('rspace.server_url', url);
    } catch (error) {
        console.error('Error updating RSpace URL:', error);
    }
};

window.updateRSpaceApiKey = async function () {
    try {
        const key = document.getElementById('rspaceApiKey').value;
        const ok = await window.settingsManager.setSecureCredential('rspace.api_key', key);
        if (ok) window.settingsManager.handleSettingChange('rspace.api_key', '[HIDDEN]');
    } catch (error) {
        console.error('Error updating RSpace API key:', error);
    }
};

window.testRSpaceConnection = async function () {
    const statusDiv = document.getElementById('rspaceConnectionStatus');
    statusDiv.style.display = 'block';
    statusDiv.textContent = 'Testing connection...';
    statusDiv.className = '';
    statusDiv.style.color = '#6b7280';

    try {
        // Ensure settings are loaded in the integration module
        if (window.rspaceIntegration) {
            await window.rspaceIntegration.loadSettings();
            const result = await window.rspaceIntegration.testConnection();

            if (result.success) {
                statusDiv.textContent = '✅ Connection successful!';
                statusDiv.style.color = '#059669';
            } else {
                statusDiv.textContent = '❌ Connection failed: ' + result.message;
                statusDiv.style.color = '#dc2626';
            }
        } else {
            throw new Error('RSpace integration module not loaded');
        }
    } catch (error) {
        statusDiv.textContent = '❌ Error: ' + error.message;
        statusDiv.style.color = '#dc2626';
    }
};

// =================== N8N SETTINGS FUNCTIONS ===================

window.updaten8nSetting = async function () {
    try {
        const enabled = document.getElementById('n8nEnabled').checked;
        await window.settingsManager.set('n8n.enabled', enabled);
        const configEl = document.getElementById('n8nConfig');
        if (configEl) {
            configEl.style.display = enabled ? 'block' : 'none';
        }
    } catch (error) {
        console.error('Error updating n8n setting:', error);
    }
};

window.updaten8nWebhookUrl = async function () {
    try {
        const url = document.getElementById('n8nWebhookUrl').value;
        await window.settingsManager.set('n8n.webhook_url', url);
    } catch (error) {
        console.error('Error updating n8n URL:', error);
    }
};

window.updaten8nInstanceId = async function () {
    try {
        const val = document.getElementById('n8nInstanceId').value;
        await window.settingsManager.set('n8n.instance_id', val);
    } catch (error) {
        console.error('Error updating n8n instance id:', error);
    }
};

window.updaten8nAuthTypeUI = function (authType) {
    const bearerGroup = document.getElementById('n8nBearerAuthGroup');
    const basicGroup = document.getElementById('n8nBasicAuthGroup');
    if (bearerGroup) bearerGroup.style.display = authType === 'bearer' ? 'block' : 'none';
    if (basicGroup) basicGroup.style.display = authType === 'basic' ? 'block' : 'none';
};

window.updaten8nAuthType = async function () {
    try {
        const type = document.getElementById('n8nAuthType').value;
        await window.settingsManager.set('n8n.auth_type', type);
        updaten8nAuthTypeUI(type);
    } catch (error) {
        console.error('Error updating n8n auth type:', error);
    }
};

window.updaten8nBasicAuth = async function () {
    try {
        const user = document.getElementById('n8nBasicUser').value;
        const pass = document.getElementById('n8nBasicPass').value;
        await window.settingsManager.set('n8n.basic_user', user);
        const ok = await window.settingsManager.setSecureCredential('n8n.basic_pass', pass);
        if (ok) window.settingsManager.handleSettingChange('n8n.basic_pass', '[HIDDEN]');
    } catch (error) {
        console.error('Error updating n8n basic auth:', error);
    }
};

window.updaten8nAuthToken = async function () {
    try {
        const token = document.getElementById('n8nAuthToken').value;
        const ok = await window.settingsManager.setSecureCredential('n8n.auth_token', token);
        if (ok) window.settingsManager.handleSettingChange('n8n.auth_token', '[HIDDEN]');
    } catch (error) {
        console.error('Error updating n8n Auth Token:', error);
    }
};

window.updaten8nVerifySsl = async function () {
    try {
        const checkbox = document.getElementById('n8nVerifySsl');
        const verifySsl = checkbox ? checkbox.checked : true;
        await window.settingsManager.set('n8n.verify_ssl', verifySsl);
        console.log(`🤖 n8n SSL verification set to: ${verifySsl}`);
        if (!verifySsl) {
            console.warn('⚠️ n8n SSL verification disabled — self-signed certificates will be accepted.');
        }
    } catch (error) {
        console.error('Error updating n8n SSL verify setting:', error);
    }
};



window.resetSettings = function () {
    if (confirm('Reset all settings to defaults? This cannot be undone.')) {
        window.settingsManager.reset();
        loadSettingsIntoModal();
        showSettingsMessage('Settings reset to defaults.', 'success');
    }
};

window.exportSettings = function () {
    const settings = window.settingsManager.export();
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'metafold-settings.json';
    a.click();

    URL.revokeObjectURL(url);
    showSettingsMessage('Settings exported successfully.', 'success');
};

window.importSettings = function () {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';

    input.onchange = function (e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = function (e) {
            try {
                const success = window.settingsManager.import(e.target.result);
                if (success) {
                    loadSettingsIntoModal();
                    showSettingsMessage('Settings imported successfully.', 'success');
                } else {
                    showSettingsMessage('Failed to import settings.', 'error');
                }
            } catch (error) {
                showSettingsMessage('Invalid settings file.', 'error');
            }
        };
        reader.readAsText(file);
    };

    input.click();
};

window.showSettingsMessage = function (message, type) {
    let messageDiv = document.getElementById('settingsMessage');
    if (!messageDiv) {
        messageDiv = document.createElement('div');
        messageDiv.id = 'settingsMessage';
        messageDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 12px 20px;
            border-radius: 8px;
            z-index: 10001;
            font-weight: 500;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
        `;
        document.body.appendChild(messageDiv);
    }

    // Set message and style
    messageDiv.textContent = message;
    messageDiv.className = type + '-message';

    // Auto-remove after 3 seconds
    setTimeout(() => {
        if (messageDiv.parentElement) {
            messageDiv.remove();
        }
    }, 3000);
};

// =================== INTEGRATION UI UPDATE FUNCTIONS ===================

window.updateElabFTWOptions = async function () {
    try {
        console.log('🧪 UI: Updating elabFTW options visibility');

        if (!window.settingsManager) {
            console.warn('🧪 UI: settingsManager not available');
            return;
        }

        const elabftwOption = document.getElementById('elabftwOption');
        const elabftwAutoInfo = document.getElementById('elabftwAutoInfo');
        const elabftwManualOption = document.getElementById('elabftwManualOption');

        if (!elabftwOption) {
            console.warn('🧪 UI: elabFTW UI elements not found');
            return;
        }

        const enabled = await window.settingsManager.get('elabftw.enabled');
        const autoSync = await window.settingsManager.get('elabftw.auto_sync');
        const isExperimentMode = window.templateTypeManager && window.templateTypeManager.isExperimentMode();

        console.log('🧪 UI: elabFTW Settings:', { enabled, autoSync, isExperimentMode });

        if (enabled && isExperimentMode) {
            elabftwOption.style.display = 'block';

            if (autoSync) {
                elabftwAutoInfo.style.display = 'block';
                elabftwManualOption.style.display = 'none';
                console.log('🧪 UI: Showing auto-sync info');
            } else {
                elabftwAutoInfo.style.display = 'none';
                elabftwManualOption.style.display = 'block';
                console.log('🧪 UI: Showing manual sync checkbox');
            }
        } else {
            elabftwOption.style.display = 'none';
            console.log('🧪 UI: Hiding elabFTW options (enabled:', enabled, ', experiment mode:', isExperimentMode, ')');
        }
    } catch (error) {
        console.error('🧪 UI: Error updating elabFTW options:', error);
    }
};

window.updateOMEROOptions = async function () {
    try {
        console.log('🔬 UI: Updating OMERO options visibility');

        if (!window.settingsManager) {
            console.warn('🔬 UI: settingsManager not available');
            return;
        }

        const omeroOption = document.getElementById('omeroIntegration');
        const omeroAutoInfo = document.getElementById('omeroAutoInfo');
        const omeroManualOption = document.getElementById('omeroManualOption');

        if (!omeroOption) {
            console.warn('🔬 UI: OMERO UI elements not found');
            return;
        }

        const enabled = await window.settingsManager.get('omero.enabled');
        const autoSync = await window.settingsManager.get('omero.auto_sync');
        const isExperimentMode = window.templateTypeManager && window.templateTypeManager.isExperimentMode();

        console.log('🔬 UI: OMERO Settings:', { enabled, autoSync, isExperimentMode });

        if (enabled && isExperimentMode) {
            omeroOption.style.display = 'block';

            if (autoSync) {
                omeroAutoInfo.style.display = 'block';
                omeroManualOption.style.display = 'none';
                console.log('🔬 UI: Showing auto-sync info');
            } else {
                omeroAutoInfo.style.display = 'none';
                omeroManualOption.style.display = 'block';
                console.log('🔬 UI: Showing manual sync checkbox');
            }

            // Update OMERO status if available
            if (window.updateOMEROStatus) {
                window.updateOMEROStatus();
            }
        } else {
            omeroOption.style.display = 'none';
            console.log('🔬 UI: Hiding OMERO options (enabled:', enabled, ', experiment mode:', isExperimentMode, ')');
        }
    } catch (error) {
        console.error('🔬 UI: Error updating OMERO options:', error);
    }
};

window.updateIntegrationOptions = async function () {
    try {
        console.log('🔄 UI: Updating all integration options');
        await window.updateElabFTWOptions();
        await window.updateOMEROOptions();
    } catch (error) {
        console.error('Error updating integration options:', error);
    }
};

// =================== OMERO UI HANDLERS ===================

window.handleOMEROGroupSelection = function () {
    if (window.omeroUIIntegration && window.omeroUIIntegration.handleGroupSelection) {
        window.omeroUIIntegration.handleGroupSelection();
    } else {
        console.warn('OMERO UI Integration not available for group selection');
    }
};

window.handleOMEROProjectSelection = function () {
    if (window.omeroUIIntegration && window.omeroUIIntegration.handleProjectSelection) {
        window.omeroUIIntegration.handleProjectSelection();
    } else {
        console.warn('OMERO UI Integration not available for project selection');
    }
};

window.loadOMEROProjects = async function () {
    if (!window.omeroUIIntegration) return;

    try {
        await window.omeroUIIntegration.loadGroupsForDropdown();
    } catch (error) {
        console.error('Error loading OMERO groups and projects:', error);
        if (window.omeroUIIntegration.loadProjectsForDropdown) {
            window.omeroUIIntegration.loadProjectsForDropdown();
        }
    }
};

window.updateOMEROStatus = async function () {
    if (window.omeroUIIntegration && window.omeroUIIntegration.updateStatusDisplay) {
        window.omeroUIIntegration.updateStatusDisplay();
    }
};

window.testOMEROConnectionInline = async function () {
    if (!window.omeroUIIntegration) {
        alert('OMERO UI integration not available');
        return;
    }

    try {
        const result = await window.omeroUIIntegration.testConnection();

        if (result.success) {
            alert(`✅ OMERO Connection Successful!\n\n${result.message}\n\nDetails:\n- Proxy URL: ${result.details?.proxyUrl || 'Unknown'}\n- Projects: ${result.details?.projectCount || 0}\n- Auth Method: ${result.details?.authMethod || 'Unknown'}`);

            // Refresh project list after successful connection
            if (window.loadOMEROProjects) {
                window.loadOMEROProjects();
            }
        } else {
            alert(`❌ OMERO Connection Failed!\n\n${result.message}\n\n${result.details?.guidance || 'Check console for more details.'}`);
        }

        // Update status display
        if (window.updateOMEROStatus) {
            window.updateOMEROStatus();
        }

    } catch (error) {
        console.error('OMERO connection test error:', error);
        alert(`❌ OMERO Connection Test Failed!\n\nError: ${error.message}\n\nCheck console for details.`);
    }
};

// =================== EVENT LISTENERS & INITIALIZATION ===================

window.showTemplateQrModal = async function () {
    try {
        if (typeof window.closeMoreMenu === 'function') {
            window.closeMoreMenu();
        }
        if (window.templateQrModal && typeof window.templateQrModal.open === 'function') {
            await window.templateQrModal.open();
        } else {
            alert('QR Code modal is not available.');
        }
    } catch (error) {
        console.error('Error opening template QR modal:', error);
    }
};

// Close settings modal on click outside
window.addEventListener('click', function (event) {
    try {
        const modal = document.getElementById('settingsModal');
        if (event.target === modal) {
            closeSettingsModal();
        }
    } catch (error) {
        console.error('Error in click listener:', error);
    }
});

// Initialize user display when page loads
document.addEventListener('DOMContentLoaded', function () {
    try {
        // Wait for userManager to be ready
        setTimeout(() => {
            window.updateCurrentUserDisplay();
        }, 1000);

        setTimeout(() => {
            console.log('🔄 UI: Initial integration options update');
            if (window.updateIntegrationOptions) {
                window.updateIntegrationOptions();
            }
        }, 500);

        // ENHANCED: Initialize JSONCrack availability check after DOM load
        setTimeout(() => {
            console.log('📊 Checking JSONCrack availability after DOM load...');
            if (window.visualizationManager) {
                if (typeof window.visualizationManager.checkJSONCrackAvailability === 'function') {
                    window.visualizationManager.checkJSONCrackAvailability();
                }
                console.log('📊 JSONCrack availability:', window.visualizationManager.usesFallback ? 'Fallback mode' : 'Full JSONCrack mode');
            }
        }, 1500);
    } catch (error) {
        console.error('Error in DOMContentLoaded:', error);
    }
});

// Update display when userManager initializes
if (window.userManager) {
    const originalInit = window.userManager.init;
    if (originalInit) {
        window.userManager.init = async function () {
            try {
                const result = await originalInit.call(this);

                // Update display after initialization
                setTimeout(() => {
                    window.updateCurrentUserDisplay();
                }, 200);

                return result;
            } catch (error) {
                console.error('Error in enhanced userManager init:', error);
                throw error;
            }
        };
    }
}

// =================== NEW: JSONCrack Integration Debug Functions ===================

// Global debug function to check JSONCrack status
window.debugJSONCrack = function () {
    console.log('🔍 JSONCrack Debug Information:');
    console.log('- React available:', typeof React !== 'undefined');
    console.log('- ReactDOM available:', typeof ReactDOM !== 'undefined');
    console.log('- JSONCrackViewer available:', typeof window.JSONCrackViewer !== 'undefined');
    console.log('- D3.js available:', typeof d3 !== 'undefined');

    if (window.visualizationManager) {
        console.log('- Visualization Manager initialized:', window.visualizationManager.initialized);
        console.log('- Using fallback mode:', window.visualizationManager.usesFallback);
        console.log('- Current data loaded:', window.visualizationManager.currentData !== null);
    }

    // Test JSONCrack component loading
    if (typeof window.JSONCrackViewer !== 'undefined') {
        console.log('✅ JSONCrackViewer is available and ready to use');
        try {
            const testElement = React.createElement(window.JSONCrackViewer, {
                data: { test: 'value' },
                width: 400,
                height: 300
            });
            console.log('✅ JSONCrackViewer component can be created successfully');
        } catch (error) {
            console.error('❌ Error creating JSONCrackViewer component:', error);
        }
    } else {
        console.warn('⚠️ JSONCrackViewer not available - check bundle loading');
    }
};

// Test JSONCrack with sample data
window.testJSONCrackIntegration = async function () {
    if (!window.visualizationManager) {
        alert('Visualization Manager not available');
        return;
    }

    try {
        console.log('🧪 Testing JSONCrack integration...');

        // Switch to visualize tab
        window.switchMainTab('visualize');

        // Wait for tab to load
        await new Promise(resolve => setTimeout(resolve, 500));

        // Initialize visualization manager
        window.visualizationManager.init();

        // Set visualization type to JSONCrack
        if (window.visualizationManager.setVisualizationType) {
            window.visualizationManager.setVisualizationType('jsoncrack');
        }

        // Load sample data
        window.visualizationManager.showSampleData();

        alert('✅ JSONCrack integration test completed!\n\nCheck the Visualize tab to see the results.');

    } catch (error) {
        console.error('❌ JSONCrack integration test failed:', error);
        alert(`❌ JSONCrack test failed:\n\n${error.message}\n\nCheck console for details.`);
    }
};


// =================== SIDEBAR PROJECT METADATA VIEWER ===================
window.showProjectMetadataInSidebar = function (projectPath) {
    // In Visualize mode (full-window without left sidebar), reuse the right-hand Project Details panel
    const vizTab = document.getElementById('visualizeTabContent');
    const vizRightPanelContent = document.getElementById('mermaidRightPanelContent');
    if (
        vizTab && vizTab.classList.contains('active') &&
        vizRightPanelContent &&
        window.visualizationManager &&
        typeof window.visualizationManager.showProjectDetailsByPath === 'function'
    ) {
        window.visualizationManager.showProjectDetailsByPath(projectPath);
        return;
    }

    const projectView = document.getElementById('sidebar-project-view');
    if (!projectView) return;

    const templateView = document.getElementById('sidebar-template-view');
    if (templateView) templateView.style.display = 'none';
    projectView.style.display = 'block';

    let project = null;

    if (window.projectScanner && window.projectScanner.projects) {
        project = window.projectScanner.projects.find(p => p.path === projectPath || p.path.replace(/\\/g, '\\\\') === projectPath.replace(/\\/g, '\\\\'));
    }

    // Highlight the selected project item in the UI
    document.querySelectorAll('.project-item').forEach(item => {
        item.classList.remove('active');
        const itemPathRaw = item.getAttribute('data-project-path');
        if (itemPathRaw && project) {
            const itemPath = itemPathRaw.replace(/\\\\/g, '\\').replace(/&quot;/g, '"');
            if (itemPath === project.path || itemPath.replace(/\\/g, '\\\\') === project.path.replace(/\\/g, '\\\\')) {
                item.classList.add('active');
            }
        }
    });

    if (!project) {
        projectView.innerHTML = `
            <div style="text-align: center; color: #ef4444; margin-top: 40px; padding: 20px; background: rgba(239,68,68,0.1); border-radius: 8px; border: 1px solid rgba(239,68,68,0.2);">
                <span style="font-size: 2rem; display: block; margin-bottom: 10px;">⚠️</span>
                Project not found in current scan.
            </div>
        `;
        return;
    }

    let html = `
        <div style="margin-bottom: 20px;">
            <h3 style="margin: 0 0 5px 0; color: #89b4fa; font-size: 1.1rem; word-break: break-all;">${project.name}</h3>
            <div style="font-size: 0.8rem; color: #6c7086; word-break: break-all;">${project.path}</div>
        </div>
    `;

    if (!project.metadata || Object.keys(project.metadata).length === 0) {
        html += `
            <div style="text-align: center; color: #9ca3af; font-style: italic; padding: 20px; background: rgba(0, 0, 0, 0.2); border-radius: 8px;">
                No metadata fields found for this project.
            </div>
        `;
    } else {
        html += `<div style="display: flex; flex-direction: column; gap: 10px;">`;

        const esc = (str) => window.markdownLite?.escapeHtml
            ? window.markdownLite.escapeHtml(str)
            : String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const escAttr = (str) => window.markdownLite?.escapeAttr
            ? window.markdownLite.escapeAttr(str)
            : esc(str).replace(/"/g, '&quot;').replace(/'/g, '&#39;');

        const resolveSidebarProject = (rawRef) => {
            let clean = String(rawRef || '').replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
            if (!clean) return null;
            if (window.metafoldTemplateUuid && typeof window.metafoldTemplateUuid.extractProjectRefId === 'function') {
                clean = window.metafoldTemplateUuid.extractProjectRefId(clean);
            }
            const cleanLower = clean.toLowerCase();
            const scannerList = window.projectScanner?.projects || [];
            const foundInScanner = scannerList.find(p =>
                (p.name && p.name.toLowerCase() === cleanLower) ||
                (p.metafold_project_id && String(p.metafold_project_id).trim().toLowerCase() === cleanLower) ||
                (p.projectId && String(p.projectId).trim().toLowerCase() === cleanLower) ||
                (p.metadata?.id_anchor && String(p.metadata.id_anchor?.value ?? p.metadata.id_anchor).trim().toLowerCase() === cleanLower) ||
                (p.metadata?.metafold_project_id && String(p.metadata.metafold_project_id).trim().toLowerCase() === cleanLower) ||
                (p.lineage && Array.isArray(p.lineage.provides_ids) && p.lineage.provides_ids.some(id => String(id).trim().toLowerCase() === cleanLower))
            );
            if (foundInScanner) return foundInScanner;
            if (window.facetSearch && typeof window.facetSearch._resolveProjectByRef === 'function') {
                return window.facetSearch._resolveProjectByRef(clean);
            }
            return null;
        };

        const renderSidebarChips = (items, kind) => {
            const arr = (Array.isArray(items) ? items : [items])
                .map(v => String(v ?? '').trim())
                .filter(Boolean);
            if (arr.length === 0) return '<em style="color: #6c7086;">Empty</em>';

            return `<div style="display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px;">${arr.map(raw => {
                if (kind === 'tags') {
                    const cleanTag = raw.replace(/^#/, '').trim();
                    if (!cleanTag) return '';
                    return `<a href="#" class="mf-sidebar-tag" data-mf-tag="${escAttr(cleanTag)}" title="Filter by #${escAttr(cleanTag)}" style="display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 10px; font-size: 0.75rem; background: rgba(16, 185, 129, 0.16); border: 1px solid rgba(16, 185, 129, 0.4); color: #6ee7b7; text-decoration: none; cursor: pointer;">🏷️ #${esc(cleanTag)}</a>`;
                }
                if (kind === 'id_anchor') {
                    return `<a href="#" class="mf-sidebar-proj-link" data-lineage-id="${escAttr(raw)}" title="Filter lineage by anchor ID: ${escAttr(raw)}" style="display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 10px; font-size: 0.75rem; background: rgba(245, 158, 11, 0.16); border: 1px solid rgba(245, 158, 11, 0.4); color: #fcd34d; text-decoration: none; cursor: pointer;">⚓ ${esc(raw)}</a>`;
                }
                const targetProj = resolveSidebarProject(raw);
                const isDerived = kind === 'derived_from';
                const badgeBg = isDerived ? 'rgba(99, 102, 241, 0.2)' : 'rgba(56, 189, 248, 0.18)';
                const badgeBorder = isDerived ? 'rgba(139, 92, 246, 0.45)' : 'rgba(56, 189, 248, 0.45)';
                const badgeColor = isDerived ? '#c4b5fd' : '#7dd3fc';
                const icon = targetProj ? '📁' : (isDerived ? '⬆️' : '🔀');
                const titleHint = isDerived
                    ? `Derived From (Parent Lineage): ${targetProj ? targetProj.name : raw}`
                    : `Related Project (Associative): ${targetProj ? targetProj.name : raw}`;
                return `<a href="#" class="mf-sidebar-proj-link" data-lineage-id="${escAttr(raw)}" ${targetProj?.path ? `data-project-path="${escAttr(targetProj.path)}"` : ''} title="${escAttr(titleHint)}" style="display: inline-flex; align-items: center; gap: 3px; padding: 2px 7px; border-radius: 10px; font-size: 0.75rem; background: ${badgeBg}; border: 1px solid ${badgeBorder}; color: ${badgeColor}; text-decoration: none; cursor: pointer;">${icon} ${esc(targetProj ? targetProj.name : raw)}</a>`;
            }).join('')}</div>`;
        };

        const renderMetadataField = (key, field) => {
            if (['schemaVersion', 'schemaType', 'template', 'templateInfo', 'created_at', 'updated_at', 'metafold_project_id', 'projectName', 'provenance', 'System.UpdateHistory', 'System.Level'].includes(key) || (window.metafoldSchema && window.metafoldSchema.isReservedProjectKey(key))) return '';

            // If field is an object but doesn't have 'value' and 'type', it's likely a nested category
            if (typeof field === 'object' && field !== null && !Array.isArray(field) && field.value === undefined && field.type === undefined) {
                let catHtml = `<div style="margin-bottom: 5px; padding: 10px; background: rgba(0,0,0,0.15); border-radius: 8px; border-left: 3px solid #89b4fa;">`;
                catHtml += `<div style="font-size: 0.85rem; color: #89b4fa; margin-bottom: 8px; font-weight: bold; text-transform: uppercase; display: flex; align-items: center; gap: 6px;"><span>📁</span> ${esc(key.replace(/_/g, ' '))}</div>`;
                catHtml += `<div style="display: flex; flex-direction: column; gap: 8px;">`;
                for (const [subKey, subField] of Object.entries(field)) {
                    catHtml += renderMetadataField(subKey, subField);
                }
                catHtml += `</div></div>`;
                return catHtml;
            }

            const value = (field && field.value !== undefined) ? field.value : field;
            const type = (field && field.type) ? field.type : 'text';
            const lowerKey = key.toLowerCase();
            let label = (field && field.label) ? field.label : key.replace(/_/g, ' ');
            label = label.charAt(0).toUpperCase() + label.slice(1);

            const isDerivedField = type === 'derived_from' || lowerKey === 'derived_from' || lowerKey.endsWith('.derived_from');
            const isRelatedField = type === 'related_to' || lowerKey === 'related_to' || lowerKey.endsWith('.related_to');
            const isIdAnchorField = type === 'id_anchor' || lowerKey === 'id_anchor' || lowerKey.endsWith('.id_anchor');
            const isTagsField = type === 'tags' || lowerKey === 'tags' || lowerKey === 'keywords' || lowerKey.endsWith('.tags');

            let displayValue = value;
            if (displayValue === null || displayValue === undefined || displayValue === '' || (Array.isArray(displayValue) && displayValue.length === 0)) {
                displayValue = '<em style="color: #6c7086;">Empty</em>';
            } else if (isDerivedField) {
                displayValue = renderSidebarChips(displayValue, 'derived_from');
            } else if (isRelatedField) {
                displayValue = renderSidebarChips(displayValue, 'related_to');
            } else if (isIdAnchorField) {
                displayValue = renderSidebarChips(displayValue, 'id_anchor');
            } else if (isTagsField) {
                displayValue = renderSidebarChips(displayValue, 'tags');
            } else if (type === 'url' || (typeof displayValue === 'string' && /^https?:\/\//i.test(displayValue.trim()))) {
                const cleanUrl = displayValue.trim();
                displayValue = `<a href="#" class="mf-md-link" data-mf-url="${escAttr(cleanUrl)}" style="color: #a6e3a1; text-decoration: underline; word-break: break-all;">${esc(cleanUrl)}</a>`;
            } else if (Array.isArray(displayValue)) {
                displayValue = displayValue
                    .map(item => (typeof item === 'string' && window.markdownLite?.renderInline)
                        ? window.markdownLite.renderInline(item, { mode: 'app' })
                        : esc(String(item)))
                    .join(', ');
            } else if (typeof displayValue === 'object') {
                displayValue = '<pre style="margin: 0; font-size: 0.8rem; color: #cdd6f4; white-space: pre-wrap;">' + esc(JSON.stringify(displayValue, null, 2)) + '</pre>';
            } else if (typeof displayValue === 'string') {
                const trimmed = displayValue.trim();
                const matchedProj = (!trimmed.includes('[[') && !trimmed.includes('\n')) ? resolveSidebarProject(trimmed) : null;
                if (matchedProj && matchedProj.path !== project.path) {
                    displayValue = `<a href="#" class="mf-sidebar-proj-link" data-lineage-id="${escAttr(trimmed)}" data-project-path="${escAttr(matchedProj.path)}" title="Open linked project: ${escAttr(matchedProj.name)} (${escAttr(trimmed)})" style="display: inline-flex; align-items: center; gap: 3px; padding: 1px 7px; border-radius: 10px; font-size: 0.78rem; background: rgba(56, 189, 248, 0.16); border: 1px solid rgba(56, 189, 248, 0.4); color: #7dd3fc; text-decoration: none; cursor: pointer;">📁 ${esc(matchedProj.name || trimmed)}</a>`;
                } else if (window.markdownLite?.renderInline) {
                    displayValue = window.markdownLite.renderInline(displayValue, { mode: 'app' });
                } else {
                    displayValue = esc(displayValue);
                }
            } else {
                displayValue = esc(String(displayValue));
            }

            return `
                <div style="background: rgba(255,255,255,0.05); padding: 8px 10px; border-radius: 6px; border: 1px solid rgba(255,255,255,0.1);">
                    <div style="font-size: 0.7rem; color: #a6adc8; margin-bottom: 2px; font-weight: bold; text-transform: uppercase;">${esc(label)}</div>
                    <div class="mf-md" style="color: #cdd6f4; font-size: 0.85rem; word-break: break-word;">${displayValue}</div>
                </div>
            `;
        };

        for (const [key, field] of Object.entries(project.metadata)) {
            html += renderMetadataField(key, field);
        }

        html += `</div>`;
    }

    projectView.innerHTML = html;

    projectView.onclick = (e) => {
        const projEl = e.target.closest('.mf-md-mention, .mf-sidebar-proj-link');
        if (projEl) {
            e.preventDefault();
            e.stopPropagation();
            const directPath = projEl.dataset.projectPath;
            const ref = projEl.dataset.mfProject || projEl.dataset.mfMention || projEl.dataset.lineageId || '';
            let targetPath = directPath;
            if (!targetPath && ref) {
                const cleanLower = ref.replace(/^\[\[/, '').replace(/\]\]$/, '').trim().toLowerCase();
                const inScanner = (window.projectScanner?.projects || []).find(p =>
                    (p.name && p.name.toLowerCase() === cleanLower) ||
                    (p.metafold_project_id && String(p.metafold_project_id).trim().toLowerCase() === cleanLower) ||
                    (p.projectId && String(p.projectId).trim().toLowerCase() === cleanLower) ||
                    (p.metadata?.id_anchor && String(p.metadata.id_anchor?.value ?? p.metadata.id_anchor).trim().toLowerCase() === cleanLower) ||
                    (p.metadata?.metafold_project_id && String(p.metadata.metafold_project_id).trim().toLowerCase() === cleanLower) ||
                    (p.lineage && Array.isArray(p.lineage.provides_ids) && p.lineage.provides_ids.some(id => String(id).trim().toLowerCase() === cleanLower))
                );
                if (inScanner?.path) {
                    targetPath = inScanner.path;
                } else if (window.facetSearch && typeof window.facetSearch._resolveProjectByRef === 'function') {
                    const resolved = window.facetSearch._resolveProjectByRef(ref);
                    if (resolved?.path) targetPath = resolved.path;
                }
            }
            if (targetPath) {
                window.showProjectMetadataInSidebar(targetPath);
                if (window.facetSearch && typeof window.facetSearch.selectAndInspectProjectByPath === 'function') {
                    window.facetSearch.selectAndInspectProjectByPath(targetPath);
                }
            } else if (ref && window.facetSearch && typeof window.facetSearch.filterByLineageId === 'function') {
                window.facetSearch.filterByLineageId(ref);
            }
            return;
        }

        const tagEl = e.target.closest('.mf-md-tag, .mf-sidebar-tag');
        if (tagEl) {
            e.preventDefault();
            e.stopPropagation();
            const rawTag = tagEl.dataset.mfTag || tagEl.textContent || '';
            const cleanTag = rawTag.replace(/^🏷️\s*/, '').replace(/^#/, '').trim();
            if (!cleanTag) return;
            if (window.facetSearch && typeof window.facetSearch.filterByLineageId === 'function') {
                window.facetSearch.filterByLineageId('#' + cleanTag);
            }
            return;
        }

        const linkEl = e.target.closest('.mf-md-link');
        if (linkEl) {
            e.preventDefault();
            e.stopPropagation();
            const url = linkEl.dataset.mfUrl || linkEl.getAttribute('href');
            if (url && /^https?:\/\//i.test(url) && window.electronAPI?.openExternal) {
                window.electronAPI.openExternal(url);
            }
            return;
        }

        const pathEl = e.target.closest('.mf-md-path');
        if (pathEl) {
            e.preventDefault();
            e.stopPropagation();
            const targetPath = pathEl.dataset.mfPath;
            if (targetPath) {
                if (window.electronAPI?.showItemInFolder) {
                    window.electronAPI.showItemInFolder(targetPath);
                } else if (window.electronAPI?.openFolder) {
                    window.electronAPI.openFolder(targetPath);
                }
            }
        }
    };
};

console.log('✅ ENHANCED MetaFold UI Integration loaded with JSONCrack support');
console.log('🔧 Debug functions available: debugJSONCrack(), testJSONCrackIntegration()');
