import React, { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { BookmarkTree } from './components/BookmarkTree';
import { TabList, ExternalDropTarget, ResolveBookmarkDropTarget } from './components/TabList';
import { PinnedBar } from './components/PinnedBar';
import { Toolbar } from './components/Toolbar';
import { SpaceBar } from './components/SpaceBar';
import { SettingsDialog, SettingsValues, BookmarkOpenMode, TabGroupDisplayOrder } from './components/SettingsDialog';
import { AboutDialog } from './components/AboutDialog';
import { MemoryUsageDialog } from './components/MemoryUsageDialog';
import { useSidebarMemoryRecorder } from './hooks/useSidebarMemoryRecorder';
import { ExportDialog } from './components/ExportDialog';
import { ImportDialog } from './components/ImportDialog';
import { ArcImportDialog } from './components/ArcImportDialog';
import { WelcomeDialog } from './components/WelcomeDialog';
import { WhatsNewDialog } from './components/WhatsNewDialog';
import { getWhatsNewSince, getRecentWhatsNew, ChangelogGroup } from './data/changelog';
import { AudioTabsDropdown } from './components/AudioTabsDropdown';
import { Toast } from './components/Toast';
import { UndoableAction } from './actions/types';
import { usePinnedSites, PinnedSite } from './hooks/usePinnedSites';
import { useTabs } from './hooks/useTabs';
import { useBookmarks, refreshAllBookmarks } from './hooks/useBookmarks';
import { useLocalStorage } from './hooks/useLocalStorage';
import { useChromeLocalStorage } from './hooks/useChromeLocalStorage';
import { useSwipeNavigation } from './hooks/useSwipeNavigation';
import { FontSizeContext } from './contexts/FontSizeContext';
import { BookmarkTabsProvider, useBookmarkTabsContext } from './contexts/BookmarkTabsContext';
import { CloseTabAction } from './actions/closeTabAction';
import { ConfirmDeleteDialog } from './components/ConfirmDeleteDialog';
import { SpacesProvider, Space, useSpacesContext } from './contexts/SpacesContext';
import { SelectionProvider } from './contexts/SelectionContext';
import { UnifiedDndProvider } from './contexts/UnifiedDndContext';
import { UnifiedDragOverlay } from './components/UnifiedDragOverlay';
import { SpaceDialogs } from './components/SpaceDialogs';
import { useFontSize } from './contexts/FontSizeContext';
import { getIconUrl } from './utils/iconify';
import { isEmoji } from './utils/emoji';
import { SidebarSessionKeys } from './utils/sidebarSessionKeys';
import { GROUP_COLORS, getSpaceBgColor } from './utils/groupColors';
import { Settings, Info, Upload, Download, RefreshCw, LayoutGrid, Undo2, Sparkles, Newspaper, Mail, Heart } from 'lucide-react';
import { SectionHeader } from './components/SectionHeader';
import { SpaceContextMenuContent } from './components/SpaceContextMenuContent';
import { useNewsCheck } from './hooks/useNewsCheck';
import { lastAudibleTrackerProxy } from './managers/proxies/lastAudibleTrackerProxy';
import { spaceTabManagerProxy } from './managers/proxies/spaceTabManagerProxy';
import { useFollowActiveTab } from './hooks/useFollowActiveTab';
import { FollowActiveTabMode, FOLLOW_ACTIVE_TAB_KEY, DEFAULT_FOLLOW_ACTIVE_TAB_MODE, parseFollowActiveTabMode } from './utils/followActiveTab';
import * as DropdownMenu from './components/menu/DropdownMenu';

// DEV-only, code-split so it never ends up in a production bundle - see
// src/tests/inpanel/TestRunnerPanel.tsx. Lazy (not the dynamic-import-on-click
// pattern the other "Unit Test ..." menu items use) because it needs to stay
// mounted at all times in DEV to detect a resumable paused run on every
// sidebar open, not just after the user opens it from the menu. Guarded by
// import.meta.env.DEV here too (not just at the render site below) so the
// dynamic import() call itself is unreachable in a production build,
// regardless of whether the bundler's tree-shaking would have stripped the
// chunk anyway.
const TestRunnerPanel = import.meta.env.DEV
  ? React.lazy(() => import('./tests/inpanel/TestRunnerPanel').then(m => ({ default: m.TestRunnerPanel })))
  : null;

// Inner component that renders content for a single space
interface SidebarContentProps
{
  onPin: (url: string, title: string, faviconUrl?: string) => void;
  onPinMultiple: (pins: Array<{ url: string; title: string; faviconUrl?: string }>) => void;
  hideOtherBookmarks: boolean;
  externalDropTarget: ExternalDropTarget | null;
  bookmarkOpenMode: BookmarkOpenMode;
  arcSingleClickOpensTab: boolean;
  arcShowTabTitleWhenDrifted: boolean;
  onResolverReady: (fn: ResolveBookmarkDropTarget) => void;
  filterLiveTabs: boolean;
  filterText: string;
  tabGroupDisplayOrder: TabGroupDisplayOrder;
  onTabGroupDisplayOrderChange: (order: TabGroupDisplayOrder) => void;
  useSpaces: boolean;
  onExternalDropTargetChange: (target: ExternalDropTarget | null) => void;
  resolveBookmarkDropTarget: () => ResolveBookmarkDropTarget | null;
  onShowToast?: (message: string) => void;
  onPerformAction?: (action: UndoableAction) => Promise<void>;
  onSpaceDropTargetChange?: (spaceId: string | null) => void;
  // The two parts of the Space header's tab count (see TabList and BookmarkTree)
  onSpaceTabCountChange?: (count: number) => void;
  onLiveBookmarkCountChange?: (count: number) => void;
}

// Storage key for scroll position per space per window
const getScrollTopKey = (windowId: number, spaceId: string) =>
  SidebarSessionKeys.scrollTop(windowId, spaceId);

const SidebarContent: React.FC<SidebarContentProps> = ({
  onPin,
  onPinMultiple,
  hideOtherBookmarks,
  externalDropTarget,
  bookmarkOpenMode,
  arcSingleClickOpensTab,
  arcShowTabTitleWhenDrifted,
  onResolverReady,
  filterLiveTabs,
  filterText,
  tabGroupDisplayOrder,
  onTabGroupDisplayOrderChange,
  useSpaces,
  onExternalDropTargetChange,
  resolveBookmarkDropTarget,
  onShowToast,
  onPerformAction,
  onSpaceDropTargetChange,
  onSpaceTabCountChange,
  onLiveBookmarkCountChange,
}) =>
{
  const { activeSpace, activeSpaceId, windowId, getSpaceSwitchSource } = useSpacesContext();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lastScrollTopRef = useRef(0);
  const prevSpaceIdRef = useRef(activeSpaceId);
  const scrollSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounced onScroll handler — saves scroll position to session storage
  const handleScroll = useCallback(() =>
  {
    if (scrollContainerRef.current)
    {
      lastScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }
    if (scrollSaveTimerRef.current)
    {
      clearTimeout(scrollSaveTimerRef.current);
    }
    scrollSaveTimerRef.current = setTimeout(() =>
    {
      if (!windowId) return;
      const spaceId = prevSpaceIdRef.current;
      const key = getScrollTopKey(windowId, spaceId);
      chrome.storage.session.set({ [key]: lastScrollTopRef.current });
    }, 300);
  }, [windowId]);

  // Save/restore scroll position on space change
  useEffect(() =>
  {
    if (!windowId) return;
    if (activeSpaceId === prevSpaceIdRef.current) return;

    const prevSpaceId = prevSpaceIdRef.current;
    const switchSource = getSpaceSwitchSource();

    // Save current scroll position for the previous space
    const saveKey = getScrollTopKey(windowId, prevSpaceId);
    chrome.storage.session.set({ [saveKey]: lastScrollTopRef.current });

    prevSpaceIdRef.current = activeSpaceId;

    // For user-initiated switches, try to restore saved scroll position
    if (switchSource === 'user')
    {
      const restoreKey = getScrollTopKey(windowId, activeSpaceId);
      chrome.storage.session.get([restoreKey], (result) =>
      {
        const savedScrollTop = result[restoreKey];
        if (savedScrollTop !== undefined && scrollContainerRef.current)
        {
          setTimeout(() =>
          {
            if (scrollContainerRef.current)
            {
              scrollContainerRef.current.scrollTop = savedScrollTop;
            }
          }, 50);
        }
      });
    }
  }, [activeSpaceId, windowId, getSpaceSwitchSource]);

  // Cleanup scroll save timer on unmount
  useEffect(() =>
  {
    return () =>
    {
      if (scrollSaveTimerRef.current)
      {
        clearTimeout(scrollSaveTimerRef.current);
      }
    };
  }, []);

  return (
    <div
      ref={scrollContainerRef}
      data-testid="sidebar-scroll-container"
      className="h-full overflow-y-auto overflow-x-hidden p-2"
      onScroll={handleScroll}
    >
      <BookmarkTree
        onPin={onPin}
        onPinMultiple={onPinMultiple}
        hideOtherBookmarks={hideOtherBookmarks}
        externalDropTarget={externalDropTarget}
        bookmarkOpenMode={bookmarkOpenMode}
        arcSingleClickOpensTab={arcSingleClickOpensTab}
        arcShowTabTitleWhenDrifted={arcShowTabTitleWhenDrifted}
        onResolverReady={onResolverReady}
        filterLiveTabs={filterLiveTabs}
        filterText={filterText}
        activeSpace={activeSpace}
        onShowToast={onShowToast}
        onPerformAction={onPerformAction}
        useSpaces={useSpaces}
        onLiveBookmarkCountChange={onLiveBookmarkCountChange}
      />
      <TabList
        onPin={onPin}
        onPinMultiple={onPinMultiple}
        tabGroupDisplayOrder={tabGroupDisplayOrder}
        onTabGroupDisplayOrderChange={onTabGroupDisplayOrderChange}
        onExternalDropTargetChange={onExternalDropTargetChange}
        resolveBookmarkDropTarget={resolveBookmarkDropTarget}
        arcStyleEnabled={bookmarkOpenMode === 'arc'}
        filterText={filterText}
        activeSpace={activeSpace}
        useSpaces={useSpaces}
        onSpaceDropTargetChange={onSpaceDropTargetChange}
        onPerformAction={onPerformAction}
        onSpaceTabCountChange={onSpaceTabCountChange}
      />
    </div>
  );
};

// Fixed space title bar - shows current space icon and name
interface SpaceTitleProps
{
  onEditSpace: (space: Space) => void;
  onDeleteSpace: (space: Space) => void;
  onCloseAllTabs: (space: Space) => void;
  tabCount: number;
  showTabCount: boolean;
  onToggleTabCount: () => void;
}

const SpaceTitle: React.FC<SpaceTitleProps> = ({ onEditSpace, onDeleteSpace, onCloseAllTabs, tabCount, showTabCount, onToggleTabCount }) =>
{
  const { activeSpace } = useSpacesContext();
  const fontSize = useFontSize();
  const titleFontSize = fontSize - 1;
  const iconSize = titleFontSize;
  const isAllSpace = activeSpace.id === 'all';
  const colorStyle = GROUP_COLORS[activeSpace.color] ?? GROUP_COLORS.grey;

  // Build icon element based on icon type
  const iconElement = isEmoji(activeSpace.icon) ? (
    // Emoji icons render as text
    <span style={{ fontSize: iconSize }} className="leading-none">{activeSpace.icon}</span>
  ) : activeSpace.icon === 'LayoutGrid' ? (
    <LayoutGrid size={iconSize} />
  ) : (
    // Lucide/Iconify icons use CSS mask so they inherit currentColor from the title text
    <span
      style={{
        display: 'inline-block',
        width: iconSize,
        height: iconSize,
        backgroundColor: 'currentColor',
        maskImage: `url(${getIconUrl(activeSpace.icon)})`,
        maskSize: 'contain',
        maskRepeat: 'no-repeat',
        maskPosition: 'center',
        WebkitMaskImage: `url(${getIconUrl(activeSpace.icon)})`,
        WebkitMaskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
      }}
    />
  );

  const menuContent = (
    <SpaceContextMenuContent
      isAllSpace={isAllSpace}
      onEdit={() => onEditSpace(activeSpace)}
      onDelete={() => onDeleteSpace(activeSpace)}
      onCloseAllTabs={() => onCloseAllTabs(activeSpace)}
      showTabCount={showTabCount}
      onToggleTabCount={onToggleTabCount}
    />
  );

  // "(8 tabs)" after the name, with the plain-words version as the tooltip.
  // Hidden when the Space has no open tabs, so an empty Space shows just its name.
  const tabWord = tabCount === 1 ? 'tab' : 'tabs';
  const countText = showTabCount && tabCount > 0 ? `(${tabCount} ${tabWord})` : undefined;
  const countTitle = `${tabCount} open ${tabWord} in ${isAllSpace ? 'this window' : 'this Space'}`;

  return (
    <SectionHeader
      label={activeSpace.name}
      icon={iconElement}
      menuContent={menuContent}
      menuTitle="Space options"
      fontSize={titleFontSize}
      showMenuButton={true}
      textClassName={colorStyle.text}
      labelClassName="font-bold"
      countText={countText}
      countTitle={countTitle}
    />
  );
};

// Wrapper that provides close tabs handler using hooks (must be inside providers)
interface SpaceTitleWrapperProps
{
  onEditSpace: (space: Space) => void;
  onDeleteSpace: (space: Space) => void;
  onPerformAction?: (action: UndoableAction) => Promise<void>;
  tabCount: number;
  showTabCount: boolean;
  onToggleTabCount: () => void;
}

const SpaceTitleWrapper: React.FC<SpaceTitleWrapperProps> = ({ onEditSpace, onDeleteSpace, onPerformAction, tabCount, showTabCount, onToggleTabCount }) =>
{
  const { getTabIdsInSpace, windowId } = useSpacesContext();
  const { getItemKeyForTab, restoreItemAssociation } = useBookmarkTabsContext();
  const [confirmCloseAllDialog, setConfirmCloseAllDialog] = useState<{
    isOpen: boolean;
    tabIds: number[];
  }>({ isOpen: false, tabIds: [] });

  const handleCloseAllTabs = useCallback(async (space: Space) =>
  {
    if (!windowId) return;

    const tabIds = await getTabIdsInSpace(space);
    if (tabIds.length === 0) return;

    // Check if this would close all tabs in the window
    const allTabs = await chrome.tabs.query({ windowId });
    const remaining = allTabs.filter(t => t.id !== undefined && !tabIds.includes(t.id!));
    if (remaining.length === 0)
    {
      // Show confirmation — closing will destroy the window (no undo possible)
      setConfirmCloseAllDialog({ isOpen: true, tabIds });
      return;
    }

    const action = new CloseTabAction(tabIds, windowId, getItemKeyForTab, restoreItemAssociation);
    if (onPerformAction)
    {
      onPerformAction(action);
    }
    else
    {
      action.do();
    }
  }, [onPerformAction, windowId, getTabIdsInSpace, getItemKeyForTab, restoreItemAssociation]);

  // Confirm close all tabs in window (no undo — window will close)
  const handleConfirmCloseAll = useCallback(() =>
  {
    if (confirmCloseAllDialog.tabIds.length > 0)
    {
      chrome.tabs.remove(confirmCloseAllDialog.tabIds);
    }
    setConfirmCloseAllDialog({ isOpen: false, tabIds: [] });
  }, [confirmCloseAllDialog.tabIds]);

  return (
    <>
      <SpaceTitle
        onEditSpace={onEditSpace}
        onDeleteSpace={onDeleteSpace}
        onCloseAllTabs={handleCloseAllTabs}
        tabCount={tabCount}
        showTabCount={showTabCount}
        onToggleTabCount={onToggleTabCount}
      />
      <ConfirmDeleteDialog
        isOpen={confirmCloseAllDialog.isOpen}
        itemCount={confirmCloseAllDialog.tabIds.length}
        itemType="tabs"
        details="This will close the window."
        onConfirm={handleConfirmCloseAll}
        onClose={() => setConfirmCloseAllDialog({ isOpen: false, tabIds: [] })}
      />
    </>
  );
};

// Container with swipe navigation and slide animation
interface SwipeableContainerProps extends SidebarContentProps
{
}

const SwipeableContainer: React.FC<SwipeableContainerProps> = (props) =>
{
  const { allSpaces, activeSpaceId, setActiveSpaceId, switchToSpace } = useSpacesContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const [slideDirection, setSlideDirection] = useState<'left' | 'right' | null>(null);
  const prevSpaceIdRef = useRef(activeSpaceId);

  const currentIndex = allSpaces.findIndex(s => s.id === activeSpaceId);
  const canSwipeLeft = currentIndex < allSpaces.length - 1;
  const canSwipeRight = currentIndex > 0;

  // Detect space change and set slide direction
  useEffect(() =>
  {
    if (activeSpaceId !== prevSpaceIdRef.current)
    {
      const prevIndex = allSpaces.findIndex(s => s.id === prevSpaceIdRef.current);
      const newIndex = allSpaces.findIndex(s => s.id === activeSpaceId);
      setSlideDirection(newIndex > prevIndex ? 'left' : 'right');
      prevSpaceIdRef.current = activeSpaceId;
    }
  }, [activeSpaceId, allSpaces]);

  // Clear animation after it completes
  useEffect(() =>
  {
    if (slideDirection)
    {
      const timer = setTimeout(() => setSlideDirection(null), 200);
      return () => clearTimeout(timer);
    }
  }, [slideDirection]);

  // Reset to "all" space when useSpaces is turned off
  useEffect(() =>
  {
    if (!props.useSpaces && activeSpaceId !== 'all')
    {
      setActiveSpaceId('all');
    }
  }, [props.useSpaces, activeSpaceId, setActiveSpaceId]);

  const handleSwipe = useCallback((direction: 'left' | 'right') =>
  {
    if (direction === 'left' && canSwipeLeft)
    {
      switchToSpace(allSpaces[currentIndex + 1].id);
    }
    else if (direction === 'right' && canSwipeRight)
    {
      switchToSpace(allSpaces[currentIndex - 1].id);
    }
  }, [allSpaces, currentIndex, canSwipeLeft, canSwipeRight, switchToSpace]);

  useSwipeNavigation(containerRef, { onSwipe: handleSwipe });

  const animationClass = slideDirection === 'left'
    ? 'animate-slide-left'
    : slideDirection === 'right'
      ? 'animate-slide-right'
      : '';

  return (
    <div ref={containerRef} className="flex-1 overflow-hidden">
      <div className={`h-full ${animationClass}`}>
        <SidebarContent {...props} />
      </div>
    </div>
  );
};

// Wrapper for ExportDialog that uses spaces from context
interface ExportDialogWrapperProps
{
  isOpen: boolean;
  onClose: () => void;
  pinnedSites: readonly PinnedSite[];
  bookmarks: chrome.bookmarks.BookmarkTreeNode[];
}

const ExportDialogWrapper: React.FC<ExportDialogWrapperProps> = (props) =>
{
  const { spaces } = useSpacesContext();
  return <ExportDialog {...props} spaces={spaces} />;
};

// Wrapper for ImportDialog that uses spaces from context
interface ImportDialogWrapperProps
{
  isOpen: boolean;
  onClose: () => void;
  replacePinnedSites: (sites: PinnedSite[]) => void;
  appendPinnedSites: (sites: PinnedSite[]) => void;
}

const ImportDialogWrapper: React.FC<ImportDialogWrapperProps> = (props) =>
{
  const { spaces, replaceSpaces, appendSpaces } = useSpacesContext();
  return (
    <ImportDialog
      {...props}
      replaceSpaces={replaceSpaces}
      appendSpaces={appendSpaces}
      existingSpaces={spaces}
    />
  );
};

// Wrapper for ArcImportDialog that uses spaces from context
const ArcImportDialogWrapper: React.FC<ImportDialogWrapperProps> = (props) =>
{
  const { spaces, replaceSpaces, appendSpaces } = useSpacesContext();
  return (
    <ArcImportDialog
      {...props}
      replaceSpaces={replaceSpaces}
      appendSpaces={appendSpaces}
      existingSpaces={spaces}
    />
  );
};

// Wrapper div that applies the active space's colour as the sidebar background.
// Must live inside SpacesProvider so it can read activeSpace from context.
interface AppContainerProps
{
  useSpaceColor: boolean;
  spaceColorAlpha: number;  // 1-100 percent
  fontSize: number;
  followActiveTab: FollowActiveTabMode;
  children: React.ReactNode;
}

const AppContainer: React.FC<AppContainerProps> = ({ useSpaceColor, spaceColorAlpha, fontSize, followActiveTab, children }) =>
{
  const { activeSpace } = useSpacesContext();
  useFollowActiveTab(followActiveTab);
  const [isDark, setIsDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Keep isDark in sync when the OS theme changes
  useEffect(() =>
  {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setIsDark(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  const applySpaceColor = useSpaceColor && activeSpace.id !== 'all';
  const bgStyle = applySpaceColor
    ? { backgroundColor: getSpaceBgColor(activeSpace.color, isDark, spaceColorAlpha / 100) }
    : {};
  const bgClass = applySpaceColor ? '' : 'bg-white dark:bg-gray-900';

  return (
    <div
      className={`relative flex flex-col h-screen ${bgClass} text-gray-900 dark:text-gray-100 overflow-hidden`}
      style={{ fontSize: `${fontSize}px`, ...bgStyle }}
    >
      {children}
    </div>
  );
};

function App() {
  const [fontSize, setFontSize] = useLocalStorage('sidebar-font-size-px', 14, {
    parse: (v) => parseInt(v, 10),
    serialize: (v) => v.toString()
  });
  const [hideOtherBookmarks, setHideOtherBookmarks] = useLocalStorage(
    'sidebar-hide-other-bookmarks',
    false,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [tabGroupDisplayOrder, setTabGroupDisplayOrder] = useLocalStorage<TabGroupDisplayOrder>(
    'sidebar-tab-group-display-order',
    'groupsFirst',
    {
      parse: (v) => v as TabGroupDisplayOrder,
      serialize: (v) => v
    }
  );

  // One-time migration from old 'sidebar-sort-groups-first' to new key
  useEffect(() =>
  {
    const oldKey = 'sidebar-sort-groups-first';
    const newKey = 'sidebar-tab-group-display-order';
    const oldValue = localStorage.getItem(oldKey);
    if (oldValue !== null && localStorage.getItem(newKey) === null)
    {
      const migrated = oldValue === 'true' ? 'groupsFirst' : 'chromeOrder';
      localStorage.setItem(newKey, migrated);
      localStorage.removeItem(oldKey);
      setTabGroupDisplayOrder(migrated);
    }
  }, [setTabGroupDisplayOrder]);
  const [pinnedIconSize, setPinnedIconSize] = useLocalStorage(
    'sidebar-pinned-icon-size-px',
    22,
    { parse: (v) => parseInt(v, 10), serialize: (v) => v.toString() }
  );
  const [bookmarkOpenMode, setBookmarkOpenMode] = useChromeLocalStorage<BookmarkOpenMode>(
    'sidebar-bookmark-open-mode',
    'arc',
    {
      parse: (v) => {
        // Migration from old boolean setting
        if (v === 'true') return 'arc';
        if (v === 'false') return 'newTab';
        return v as BookmarkOpenMode;
      },
      serialize: (v) => v
    }
  );
  const [spacesEnabled, setSpacesEnabled] = useChromeLocalStorage(
    'sidebar-use-spaces',
    true,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [arcSingleClickOpensTab, setArcSingleClickOpensTab] = useChromeLocalStorage(
    'sidebar-arc-single-click-opens-tab',
    true,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [arcShowTabTitleWhenDrifted, setArcShowTabTitleWhenDrifted] = useChromeLocalStorage(
    'sidebar-arc-show-tab-title-when-drifted',
    true,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [audioQuickJump, setAudioQuickJump] = useChromeLocalStorage(
    'sidebar-audio-quick-jump',
    false,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [showSpaceTabCount, setShowSpaceTabCount] = useChromeLocalStorage(
    'sidebar-show-space-tab-count',
    true,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  // The Space header's tab count, in two parts: TabList's rows in the
  // Space's group, and BookmarkTree's live bookmark tabs
  const [groupTabCount, setGroupTabCount] = useState(0);
  const [liveBookmarkCount, setLiveBookmarkCount] = useState(0);
  const [useSpaceColor, setUseSpaceColor] = useChromeLocalStorage(
    'sidebar-use-space-color',
    false,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [spaceColorAlpha, setSpaceColorAlpha] = useChromeLocalStorage(
    'sidebar-space-color-alpha',
    40,
    { parse: (v) => parseInt(v, 10), serialize: (v) => v.toString() }
  );
  const [followActiveTab, setFollowActiveTab] = useChromeLocalStorage<FollowActiveTabMode>(
    FOLLOW_ACTIVE_TAB_KEY,
    DEFAULT_FOLLOW_ACTIVE_TAB_MODE,
    { parse: parseFollowActiveTabMode, serialize: (v) => v }
  );
  const [showFilterArea, setShowFilterArea] = useLocalStorage(
    'sidebar-show-filter-area',
    false,
    { parse: (v) => v === 'true', serialize: (v) => v.toString() }
  );
  const [showSettings, setShowSettings] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showTestRunner, setShowTestRunner] = useState(false);
  const [showMemoryUsage, setShowMemoryUsage] = useState(false);
  // DEV-only hourly memory usage samples; the hook does nothing in release builds
  const recordSidebarMemoryNow = useSidebarMemoryRecorder();
  const [showExport, setShowExport] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showArcImport, setShowArcImport] = useState(false);
  const currentVersion = chrome.runtime.getManifest().version;

  // Migrate old 'sidebar-has-seen-welcome' boolean to 'sidebar-last-seen-version'.
  // Writes to localStorage so useChromeLocalStorage can auto-migrate it to chrome.storage.local.
  const migrationDoneRef = useRef(false);
  useEffect(() =>
  {
    if (migrationDoneRef.current) return;
    migrationDoneRef.current = true;

    if (localStorage.getItem('sidebar-last-seen-version') !== null) return;
    const oldFlag = localStorage.getItem('sidebar-has-seen-welcome');
    if (oldFlag !== null)
    {
      // Existing user who saw welcome: set to "0" so What's New dialog shows
      // Existing user who hasn't seen welcome: leave empty (new install flow)
      const migratedValue = oldFlag === 'true' ? '0' : '';
      localStorage.setItem('sidebar-last-seen-version', migratedValue);
      localStorage.removeItem('sidebar-has-seen-welcome');
    }
  }, []);

  const [lastSeenVersion, setLastSeenVersion] = useChromeLocalStorage(
    'sidebar-last-seen-version',
    '',
    { parse: (v) => v, serialize: (v) => v }
  );

  const isNewInstall = lastSeenVersion === '';

  const [showWelcome, setShowWelcome] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [whatsNewDialogGroups, setWhatsNewDialogGroups] = useState<ChangelogGroup[]>([]);
  const [whatsNewDialogVersion, setWhatsNewDialogVersion] = useState<string | undefined>(undefined);

  // True only for existing users who upgraded - excludes new installs and already-current versions.
  const hasVersionChanged = !isNewInstall && lastSeenVersion !== currentVersion;

  // Trigger What's New dialog once lastSeenVersion loads from async storage.
  // hasVersionChanged is false for new installs (welcome handles those) and when already up to date.
  useEffect(() =>
  {
    if (!hasVersionChanged) return;
    const groups = getWhatsNewSince(lastSeenVersion);
    if (groups.length > 0)
    {
      setWhatsNewDialogGroups(groups);
      setWhatsNewDialogVersion(currentVersion);
      setShowWhatsNew(true);
    }
  }, [hasVersionChanged]);
  const [showMenu, setShowMenu] = useState(false);
  const [filterLiveTabs, setFilterLiveTabs] = useState(false);
  const [showAudioDialog, setShowAudioDialog] = useState(false);
  const [playingTabs, setPlayingTabs] = useState<chrome.tabs.Tab[]>([]);
  const [lastAudibleTabs, setLastAudibleTabs] = useState<chrome.tabs.Tab[]>([]);
  const [filterText, setFilterText] = useState('');
  const [savedFilters, setSavedFilters] = useChromeLocalStorage<string[]>(
    'sidebar-saved-filters',
    [],
    { parse: (v) => JSON.parse(v), serialize: (v) => JSON.stringify(v) }
  );
  const [recentFilters, setRecentFilters] = useChromeLocalStorage<string[]>(
    'sidebar-recent-filters',
    [],
    { parse: (v) => JSON.parse(v), serialize: (v) => JSON.stringify(v) }
  );
  const [toastMessage, setToastMessage] = useState('');
  const [toastVisible, setToastVisible] = useState(false);
  const [externalDropTarget, setExternalDropTarget] = useState<ExternalDropTarget | null>(null);
  const [spaceDropTargetId, setSpaceDropTargetId] = useState<string | null>(null);
  const [spaceToEdit, setSpaceToEdit] = useState<Space | null>(null);
  const [showSpaceEditDialog, setShowSpaceEditDialog] = useState(false);
  const [spaceToDelete, setSpaceToDelete] = useState<Space | null>(null);
  const [showSpaceDeleteDialog, setShowSpaceDeleteDialog] = useState(false);
  const bookmarkDropResolverRef = useRef<ResolveBookmarkDropTarget | null>(null);
  const newsHoverTimerRef = useRef<number | null>(null);
  // Clean up hover timer on unmount
  useEffect(() =>
  {
    return () =>
    {
      if (newsHoverTimerRef.current)
      {
        clearTimeout(newsHoverTimerRef.current);
      }
    };
  }, []);
  const buttonRef = useRef<HTMLButtonElement>(null!);
  const audioButtonRef = useRef<HTMLButtonElement>(null!);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const {
    pinnedSites,
    addPin,
    addPins,
    removePin,
    updatePin,
    resetFavicon,
    movePin,
    duplicatePin,
    replacePinnedSites,
    appendPinnedSites,
  } = usePinnedSites();
  const { bookmarks } = useBookmarks();
  // App sits outside SpacesProvider, so it has no context windowId; resolve
  // this window itself. useTabs only fetches and listens once it has one, and
  // the audio dialog reads this tabs list
  const [currentWindowId, setCurrentWindowId] = useState<number | undefined>(undefined);
  useEffect(() =>
  {
    chrome.windows.getCurrent((win) => setCurrentWindowId(win.id));
  }, []);
  const { tabs, refreshTabs } = useTabs(currentWindowId);
  const { hasUnreadNews, markNewsRead, openNews } = useNewsCheck();

  const handleApplySettings = (newSettings: SettingsValues) => {
    setFontSize(newSettings.fontSize);
    setHideOtherBookmarks(newSettings.hideOtherBookmarks);
    setTabGroupDisplayOrder(newSettings.tabGroupDisplayOrder);
    setPinnedIconSize(newSettings.pinnedIconSize);
    setBookmarkOpenMode(newSettings.bookmarkOpenMode);
    setSpacesEnabled(newSettings.useSpaces);
    setArcSingleClickOpensTab(newSettings.arcSingleClickOpensTab);
    setArcShowTabTitleWhenDrifted(newSettings.arcShowTabTitleWhenDrifted);
    setAudioQuickJump(newSettings.audioQuickJump);
    setUseSpaceColor(newSettings.useSpaceColor);
    setSpaceColorAlpha(newSettings.spaceColorAlpha);
    setFollowActiveTab(newSettings.followActiveTab);
    setShowSettings(false);
  };

  // Filter handlers
  const handleFilterTextChange = (text: string) => {
    setFilterText(text);
  };

  const handleSaveFilter = (text: string) => {
    if (text.trim() && !savedFilters.includes(text.trim())) {
      setSavedFilters([text.trim(), ...savedFilters]);
    }
  };

  const handleDeleteSavedFilter = (text: string) => {
    setSavedFilters(savedFilters.filter((f) => f !== text));
  };

  const handleApplyFilter = (text: string) => {
    setFilterText(text);
    // Add to recent filters (avoid duplicates, max 5)
    const trimmed = text.trim();
    if (trimmed) {
      const newRecent = [trimmed, ...recentFilters.filter((f) => f !== trimmed)].slice(0, 5);
      setRecentFilters(newRecent);
    }
  };

  // Update recent filter (called on blur/Enter from toolbar)
  // If existingEntry is provided, replace it; otherwise add new
  const handleUpdateRecent = useCallback((text: string, existingEntry?: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    // Remove existing entry if provided (we're updating it)
    // Also remove duplicates of the new text
    const filtered = recentFilters.filter((f) => f !== trimmed && f !== existingEntry);
    // Add new text at the top, max 5
    setRecentFilters([trimmed, ...filtered].slice(0, 5));
  }, [recentFilters]);

  // Undoable action state
  const [lastAction, setLastAction] = useState<UndoableAction | null>(null);

  // Toast helpers
  const showToast = useCallback((message: string) => {
    setLastAction(null);
    setToastMessage(message);
    setToastVisible(true);
  }, []);

  const hideToast = useCallback(() => {
    setToastVisible(false);
  }, []);

  // Execute an undoable action: run do(), show toast with undo button
  const performAction = useCallback(async (action: UndoableAction) => {
    try
    {
      await action.do();
      setLastAction(action);
      setToastMessage(action.description);
      setToastVisible(true);
    }
    catch (err)
    {
      setLastAction(null);
      const message = err instanceof Error ? err.message : 'Action failed';
      setToastMessage(message);
      setToastVisible(true);
    }
  }, []);

  // Undo the last action
  const handleUndo = useCallback(async () => {
    if (!lastAction) return;
    try
    {
      await lastAction.undo();
      setLastAction(null);
      setToastMessage('Restored');
      setToastVisible(true);
    }
    catch (err)
    {
      setLastAction(null);
      const message = err instanceof Error ? err.message : 'Undo failed';
      setToastMessage(message);
      setToastVisible(true);
    }
  }, [lastAction]);

  // Space handlers
  const handleCreateSpace = useCallback(() => {
    setSpaceToEdit(null);
    setShowSpaceEditDialog(true);
  }, []);

  const handleEditSpace = useCallback((space: Space) => {
    setSpaceToEdit(space);
    setShowSpaceEditDialog(true);
  }, []);

  const handleDeleteSpace = useCallback((space: Space) => {
    setSpaceToDelete(space);
    setShowSpaceDeleteDialog(true);
  }, []);

  // Audio quick-jump: activates the most recently playing tab (used when audioQuickJump setting is on)
  const handleJumpToAudioTab = useCallback(async () =>
  {
    try
    {
      // App() sits outside SpacesProvider, so there is no context windowId to
      // read - resolve this window inline instead.
      const { id: windowId } = await chrome.windows.getCurrent();
      if (windowId === undefined) return;

      const { playingTabIds, historyTabIds } = await lastAudibleTrackerProxy.getAudioTabLists(windowId);
      const targetTabId = playingTabIds[0] ?? historyTabIds[0];

      if (targetTabId !== undefined)
      {
        // Background switches space and broadcasts an explicit tab activation,
        // which scrolls the tab (or its bookmark row) into view - App() sits
        // outside the providers, so it cannot route the scroll itself
        await spaceTabManagerProxy.setActiveTabAndSpace(targetTabId);
      }
    }
    catch { /* ignore */ }
  }, []);

  // Audio dialog handler - query for playing and history tabs before opening
  const handleOpenAudioDialog = useCallback(async () => {
    try
    {
      // Same as handleJumpToAudioTab: no context windowId out here, so this
      // window is resolved inline.
      const { id: windowId } = await chrome.windows.getCurrent();
      if (windowId === undefined) return;

      const { playingTabIds, historyTabIds } = await lastAudibleTrackerProxy.getAudioTabLists(windowId);

      // Convert ID arrays to Sets for O(1) lookup
      const playingIdSet = new Set(playingTabIds);
      const historyIdSet = new Set(historyTabIds);
      const playing: chrome.tabs.Tab[] = [];
      const history: chrome.tabs.Tab[] = [];

      for (const tab of tabs)
      {
        if (tab.id !== undefined)
        {
          if (playingIdSet.has(tab.id)) playing.push(tab);
          if (historyIdSet.has(tab.id)) history.push(tab);
        }
      }
      history.sort((a, b) => historyTabIds.indexOf(a.id!) - historyTabIds.indexOf(b.id!));

      setPlayingTabs(playing);
      setLastAudibleTabs(history);
    }
    catch
    {
      setPlayingTabs([]);
      setLastAudibleTabs([]);
    }
    setShowAudioDialog(true);
  }, [tabs]);

  // DropdownMenu handles click-outside and escape key automatically

  // Refresh data when sidepanel becomes visible
  useEffect(() =>
  {
    const handleVisibilityChange = () =>
    {
      if (document.visibilityState === 'visible')
      {
        if (import.meta.env.DEV)
        {
          console.log('Sidepanel visible - refreshing data');
        }
        refreshTabs();
        refreshAllBookmarks();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [refreshTabs]);

  return (
    <FontSizeContext.Provider value={fontSize}>
      <BookmarkTabsProvider>
      <SpacesProvider>
      <SelectionProvider>
      <UnifiedDndProvider>
      <AppContainer useSpaceColor={useSpaceColor} spaceColorAlpha={spaceColorAlpha} fontSize={fontSize} followActiveTab={followActiveTab}>
      <SettingsDialog
        isOpen={showSettings}
        onClose={() => setShowSettings(false)}
        settings={{
          fontSize,
          hideOtherBookmarks,
          tabGroupDisplayOrder,
          pinnedIconSize,
          bookmarkOpenMode,
          useSpaces: spacesEnabled,
          arcSingleClickOpensTab,
          arcShowTabTitleWhenDrifted,
          audioQuickJump,
          useSpaceColor,
          spaceColorAlpha,
          followActiveTab,
        }}
        onApply={handleApplySettings}
      />

      <AboutDialog
        isOpen={showAbout}
        onClose={() => setShowAbout(false)}
        onShowWelcome={() => setShowWelcome(true)}
      />

      {import.meta.env.DEV && (
        <MemoryUsageDialog
          isOpen={showMemoryUsage}
          onClose={() => setShowMemoryUsage(false)}
          onRecordSidebarNow={recordSidebarMemoryNow}
        />
      )}

      <ExportDialogWrapper
        isOpen={showExport}
        onClose={() => setShowExport(false)}
        pinnedSites={pinnedSites}
        bookmarks={bookmarks}
      />

      <ImportDialogWrapper
        isOpen={showImport}
        onClose={() => setShowImport(false)}
        replacePinnedSites={replacePinnedSites}
        appendPinnedSites={appendPinnedSites}
      />

      <ArcImportDialogWrapper
        isOpen={showArcImport}
        onClose={() => setShowArcImport(false)}
        replacePinnedSites={replacePinnedSites}
        appendPinnedSites={appendPinnedSites}
      />

      <WelcomeDialog
        isOpen={isNewInstall || showWelcome}
        onClose={() => {
          setLastSeenVersion(currentVersion);
          setShowWelcome(false);
        }}
      />

      <WhatsNewDialog
        isOpen={showWhatsNew}
        groups={whatsNewDialogGroups}
        version={whatsNewDialogVersion}
        onClose={() => {
          setLastSeenVersion(currentVersion);
          setShowWhatsNew(false);
        }}
      />

      <DropdownMenu.Root
        open={showAudioDialog}
        onOpenChange={setShowAudioDialog}
        anchorRef={audioButtonRef}
      >
        <AudioTabsDropdown
          playingTabs={playingTabs}
          historyTabs={lastAudibleTabs}
        />
      </DropdownMenu.Root>

      {/* Toolbar */}
      <div ref={toolbarRef} className="relative">
        <Toolbar
          filterLiveTabsActive={filterLiveTabs}
          onFilterLiveTabsToggle={() =>
          {
            const newValue = !filterLiveTabs;
            setFilterLiveTabs(newValue);
          }}
          onAudioDialogOpen={handleOpenAudioDialog}
          onAudioTabJump={audioQuickJump ? handleJumpToAudioTab : undefined}
          onMenuToggle={() => setShowMenu(!showMenu)}
          menuButtonRef={buttonRef}
          audioButtonRef={audioButtonRef}
          filterText={filterText}
          onFilterTextChange={handleFilterTextChange}
          savedFilters={savedFilters}
          recentFilters={recentFilters}
          onSaveFilter={handleSaveFilter}
          onDeleteSavedFilter={handleDeleteSavedFilter}
          onApplyFilter={handleApplyFilter}
          onUpdateRecent={handleUpdateRecent}
          onShowToast={showToast}
          showFilterArea={showFilterArea}
          onToggleFilterArea={() => {
            const newShowFilterArea = !showFilterArea;
            setShowFilterArea(newShowFilterArea);
            if (!newShowFilterArea)
            {
              setFilterText('');
            }
          }}
          hasUnreadNews={hasUnreadNews}
        />

        {/* Settings popup menu */}
        <DropdownMenu.Root
          open={showMenu}
          onOpenChange={setShowMenu}
          anchorRef={buttonRef}
        >
          <DropdownMenu.Content align="end">
            {lastAction && (
              <>
                <DropdownMenu.Item onSelect={handleUndo}>
                  <Undo2 size={14} className="mr-2" />
                  Undo: {lastAction.description}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
              </>
            )}
            <DropdownMenu.Item onSelect={() => setShowSettings(true)}>
              <Settings size={14} className="mr-2" />
              Settings
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => setShowExport(true)}>
              <Upload size={14} className="mr-2" />
              Export...
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => {
              setShowImport(false);
              setTimeout(() => setShowImport(true), 0);
            }}>
              <Download size={14} className="mr-2" />
              Import...
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => {
              setShowArcImport(false);
              setTimeout(() => setShowArcImport(true), 0);
            }}>
              <Download size={14} className="mr-2" />
              Import from Arc Browser...
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => {
              setWhatsNewDialogGroups(getRecentWhatsNew(3));
              setWhatsNewDialogVersion(undefined);
              setShowWhatsNew(true);
            }}>
              <Sparkles size={14} className="mr-2" />
              What's New
            </DropdownMenu.Item>
            <DropdownMenu.Item
              onSelect={openNews}
              onMouseEnter={() =>
              {
                newsHoverTimerRef.current = window.setTimeout(markNewsRead, 1000);
              }}
              onMouseLeave={() =>
              {
                if (newsHoverTimerRef.current)
                {
                  clearTimeout(newsHoverTimerRef.current);
                  newsHoverTimerRef.current = null;
                }
              }}
            >
              <Newspaper size={14} className="mr-2" />
              News
              {/* Red dot for unread news */}
              {hasUnreadNews && (
                <span className="ml-1.5 w-2 h-2 bg-red-500 rounded-full inline-block" />
              )}
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => window.open('mailto:chrome-dev@monemone.org?subject=Sidebar Feedback')}>
              <Mail size={14} className="mr-2" />
              Email Us
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => window.open('https://github.com/sponsors/monehsieh', '_blank')}>
              <Heart size={14} className="mr-2" />
              Support Us
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => setShowAbout(true)}>
              <Info size={14} className="mr-2" />
              About
            </DropdownMenu.Item>
            {import.meta.env.DEV && (
              <>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => setShowTestRunner(true)}>
                  <span className="w-[14px] mr-2" />
                  Test Runner…
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setShowMemoryUsage(true)}>
                  <span className="w-[14px] mr-2" />
                  Memory Usage…
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => chrome.runtime.reload()}>
                  <RefreshCw size={14} className="mr-2" />
                  Reload Extension
                </DropdownMenu.Item>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Root>
      </div>

      {/* Pinned Sites */}
      <PinnedBar
        pinnedSites={pinnedSites}
        removePin={removePin}
        updatePin={updatePin}
        resetFavicon={resetFavicon}
        movePin={movePin}
        duplicatePin={duplicatePin}
        addPin={addPin}
        iconSize={pinnedIconSize}
        bookmarkOpenMode={bookmarkOpenMode}
        filterLiveTabs={showFilterArea && filterLiveTabs}
        filterText={filterText}
        onPerformAction={performAction}
      />

      {/* Space Title */}
      <SpaceTitleWrapper
        onEditSpace={handleEditSpace}
        onDeleteSpace={handleDeleteSpace}
        onPerformAction={performAction}
        tabCount={groupTabCount + liveBookmarkCount}
        showTabCount={showSpaceTabCount}
        onToggleTabCount={() => setShowSpaceTabCount(!showSpaceTabCount)}
      />

      {/* Content with 2-finger swipe navigation */}
      <SwipeableContainer
        onPin={addPin}
        onPinMultiple={addPins}
        hideOtherBookmarks={hideOtherBookmarks}
        externalDropTarget={externalDropTarget}
        bookmarkOpenMode={bookmarkOpenMode}
        arcSingleClickOpensTab={arcSingleClickOpensTab}
        arcShowTabTitleWhenDrifted={arcShowTabTitleWhenDrifted}
        onResolverReady={(fn) => { bookmarkDropResolverRef.current = fn; }}
        filterLiveTabs={showFilterArea && filterLiveTabs}
        filterText={filterText}
        tabGroupDisplayOrder={tabGroupDisplayOrder}
        onTabGroupDisplayOrderChange={setTabGroupDisplayOrder}
        useSpaces={spacesEnabled}
        onExternalDropTargetChange={setExternalDropTarget}
        resolveBookmarkDropTarget={() => bookmarkDropResolverRef.current}
        onShowToast={showToast}
        onPerformAction={performAction}
        onSpaceDropTargetChange={setSpaceDropTargetId}
        onSpaceTabCountChange={setGroupTabCount}
        onLiveBookmarkCountChange={setLiveBookmarkCount}
      />

      {/* Space Dialogs */}
      <SpaceDialogs
        showEditDialog={showSpaceEditDialog}
        spaceToEdit={spaceToEdit}
        onCloseEditDialog={() => setShowSpaceEditDialog(false)}
        showDeleteDialog={showSpaceDeleteDialog}
        spaceToDelete={spaceToDelete}
        onCloseDeleteDialog={() => setShowSpaceDeleteDialog(false)}
        onPerformAction={performAction}
      />

      {/* Space Bar - only shown when useSpaces is enabled */}
      {spacesEnabled && (
        <SpaceBar
          onCreateSpace={handleCreateSpace}
          onEditSpace={handleEditSpace}
          onDeleteSpace={handleDeleteSpace}
          dropTargetSpaceId={spaceDropTargetId}
          onPerformAction={performAction}
        />
      )}

      <Toast
        message={toastMessage}
        isVisible={toastVisible}
        onDismiss={hideToast}
        onUndo={lastAction ? handleUndo : undefined}
      />

      {/* Unified Drag Overlay for cross-component DnD */}
      <UnifiedDragOverlay pinnedIconSize={pinnedIconSize} yOffset={24} />

      {/* DEV Test Runner - docked at the bottom of the flex column (not a
          modal), last child so it renders below the space bar and
          everything else stays interactive while it's open */}
      {TestRunnerPanel && (
        <Suspense fallback={null}>
          <TestRunnerPanel
            isOpen={showTestRunner}
            onOpenChange={setShowTestRunner}
            pinnedSites={pinnedSites}
            addPin={addPin}
            removePin={removePin}
            updatePin={updatePin}
            resetFavicon={resetFavicon}
            movePin={movePin}
            duplicatePin={duplicatePin}
            replacePinnedSites={replacePinnedSites}
            appendPinnedSites={appendPinnedSites}
          />
        </Suspense>
      )}
      </AppContainer>
      </UnifiedDndProvider>
      </SelectionProvider>
      </SpacesProvider>
      </BookmarkTabsProvider>
    </FontSizeContext.Provider>
  );
}

export default App;
