import React, { useState, useCallback, useRef, useEffect, forwardRef, useMemo } from 'react';
import { useBookmarks, SortOption } from '../hooks/useBookmarks';
import { Space, useSpacesContext } from '../contexts/SpacesContext';
import { useBookmarkTabsContext } from '../contexts/BookmarkTabsContext';
import { SelectionItem } from '../contexts/SelectionContext';
import { useSelection } from '../hooks/useSelection';
import { FolderPickerDialog } from './FolderPickerDialog';
import { SpaceNavigatorDialog } from './SpaceNavigatorDialog';
import { useExternalLinkDrop } from '../hooks/useExternalLinkDrop';
import { getIndentPadding } from '../utils/indent';
import { scrollToBookmark, REVEAL_BOOKMARK_EVENT, RevealBookmarkDetail } from '../utils/scrollHelpers';
import { DropPosition, calculateDropPosition } from '../utils/dragDrop';
import { regroupAssociatedTab as regroupAssociatedTabUtil } from '../utils/tabOperations';
import { matchesFilter } from '../utils/searchParser';
import { DropIndicators } from './DropIndicators';
import { ExternalDropTarget, ResolveBookmarkDropTarget } from './TabList';
import { BookmarkOpenMode } from './SettingsDialog';
import { BookmarkEditModal } from './BookmarkEditModal';
import { BookmarkCreateFolderModal } from './BookmarkCreateFolderModal';
import * as ContextMenu from './menu/ContextMenu';
import { TreeRow } from './TreeRow';
import { useInView } from '../hooks/useInView';
import { SPEAKER_ICON_SIZE } from '../constants';
import {
  Globe,
  Trash,
  Pencil,
  FolderPlus,
  FilePlus,
  FolderOpen,
  FolderInput,
  ArrowDownAZ,
  Calendar,
  Pin,
  X,
  Volume2,
  Copy,
  ExternalLink,
  SquareArrowOutUpRight,
  SquareStack,
  ArrowRightFromLine,
  Link,
  RotateCcw,
  Replace
} from 'lucide-react';
import { getRandomGroupColor } from '../utils/groupColors';
import { spaceTabManagerProxy } from '../managers/proxies/spaceTabManagerProxy';
import { SpaceFolderIcon } from './SpaceFolderIcon';
import clsx from 'clsx';
import {
  useDraggable,
  useDroppable,
  DraggableAttributes,
} from '@dnd-kit/core';
import { SyntheticListenerMap } from '@dnd-kit/core/dist/hooks/utilities';
import { useUnifiedDnd, DropHandler } from '../contexts/UnifiedDndContext';
import { DragData, DragFormat, DragItem, DropData, createBookmarkDragData, createBookmarkDragItem, acceptsFormatsIf, getPrimaryItem, getItemsByFormat, hasFormat } from '../types/dragDrop';
import { getFaviconUrl } from '../utils/favicon';
import { SpaceLocalKeys } from '../utils/spaceLocalKeys';
import { saveTabGroupAsBookmarkFolder } from '../utils/bookmarkOperations';
import { useFindSpaceForFolder } from '../hooks/useFindSpaceForFolder';
import { UndoableAction } from '../actions/types';
import { DeleteBookmarkAction } from '../actions/deleteBookmarkAction';
import { CloseTabAction } from '../actions/closeTabAction';
import { HoverHint } from './HoverHint';
import { BOOKMARK_GO_BACK_HINT, buildDriftTooltip } from '../utils/driftTooltip';

// Standard Chrome bookmark folder IDs
const BOOKMARKS_BAR_ID = '1';
const OTHER_BOOKMARKS_ID = '2';
const MOBILE_BOOKMARKS_ID = '3';

// Storage key for persisting folder expand/collapse state across restarts (keyed by space only)
const getExpandedStateKey = (spaceId: string) =>
  SpaceLocalKeys.bookmarkExpandedState(spaceId);

// Marker shown between favicon and title when a bookmark's tab has navigated
// away from the saved URL (reads as "bookmark / current page", like Arc)
const BOOKMARK_DRIFT_MARKER = '/';

// Instant hover hint on a drifted bookmark's favicon and drift marker
const BOOKMARK_DRIFT_HINT = 'Click to go back to the bookmarked URL';
// Align the drift hint with the row's title so the cursor doesn't cover it
const getBookmarkRowTitle = (anchor: HTMLElement) =>
  anchor.closest('[data-bookmark-id]')?.querySelector('[data-tree-row-title]');

// Special folder IDs that cannot be edited/deleted
const SPECIAL_FOLDER_IDS = [BOOKMARKS_BAR_ID, OTHER_BOOKMARKS_ID, MOBILE_BOOKMARKS_ID];

// Helper: Check if targetId is a descendant of nodeId
const isDescendant = (
  nodeId: string,
  targetId: string,
  bookmarks: chrome.bookmarks.BookmarkTreeNode[]
): boolean => {
  const findNode = (nodes: chrome.bookmarks.BookmarkTreeNode[], id: string): chrome.bookmarks.BookmarkTreeNode | null => {
    for (const node of nodes) {
      if (node.id === id) return node;
      if (node.children) {
        const found = findNode(node.children, id);
        if (found) return found;
      }
    }
    return null;
  };

  const checkDescendants = (node: chrome.bookmarks.BookmarkTreeNode): boolean => {
    if (node.id === targetId) return true;
    if (node.children) {
      return node.children.some(child => checkDescendants(child));
    }
    return false;
  };

  const sourceNode = findNode(bookmarks, nodeId);
  return sourceNode ? checkDescendants(sourceNode) : false;
};


// --- Bookmark Row (Pure UI) ---
interface BookmarkRowProps {
  node: chrome.bookmarks.BookmarkTreeNode;
  depth: number;
  expandedState: Record<string, boolean>;
  toggleFolder: (id: string, expanded: boolean) => void;
  onRemove: (id: string) => void;
  onEdit: (node: chrome.bookmarks.BookmarkTreeNode) => void;
  onCreateFolder: (parentId: string) => void;
  onCreateBookmark: (parentId: string) => void;
  onSort: (folderId: string, sortBy: SortOption) => void;
  onDuplicate: (id: string) => void;
  onExpandAll?: (folderId: string) => void;
  onPin?: (url: string, title: string, faviconUrl?: string) => void;
  matchingSpace?: Space;  // Space that uses this folder as its bookmark folder
  globalDragActive?: boolean;  // True when any drag is in progress (disables hover borders)
  isMultiDrag?: boolean;
  activeId?: string | null;
  dropTargetId?: string | null;
  dropPosition?: DropPosition;
  // Bookmark opening behavior
  bookmarkOpenMode?: BookmarkOpenMode;
  arcSingleClickOpensTab?: boolean;
  arcShowTabTitleWhenDrifted?: boolean;
  isLoaded?: boolean;
  isAudible?: boolean;
  isActive?: boolean;
  isDrifted?: boolean;
  liveTitle?: string;
  isSelected?: boolean;
  checkIsLoaded?: (bookmarkId: string) => boolean;
  checkIsAudible?: (bookmarkId: string) => boolean;
  checkIsActive?: (bookmarkId: string) => boolean;
  checkIsDrifted?: (bookmarkId: string, savedUrl: string) => boolean;
  getLiveTitle?: (bookmarkId: string) => string | undefined;
  onOpenBookmark?: (bookmarkId: string, url: string) => void;
  onCloseBookmark?: (bookmarkId: string) => void;
  onResetBookmark?: (bookmarkId: string, savedUrl: string) => void;
  onReplaceBookmarkWithCurrent?: (bookmarkId: string, title: string) => void;
  onOpenAsTabGroup?: (folderId: string, folderName: string) => void;
  onOpenAllTabs?: (folderId: string) => void;
  onOpenAllTabsInNewWindow?: (folderId: string) => void;
  onMoveToSpace?: (bookmarkId: string, isFolder: boolean) => void;
  onMoveToTabs?: (bookmarkId: string) => void;
  onMoveBookmark?: (bookmarkId: string, isFolder: boolean) => void;
  getMatchingSpace?: (folderId: string) => Space | undefined;
  // External drop target (from tab drag)
  externalDropTarget?: ExternalDropTarget | null;
  // Selection handlers
  onSelectionClick?: (e: React.MouseEvent) => void;
  onSelectionContextMenu?: () => void;
  selectionCount?: number;
  // Selection helpers for recursive items
  checkIsSelected?: (id: string) => boolean;
  getSelectionItem?: (id: string, isFolder: boolean) => SelectionItem;
  onChildSelectionClick?: (item: SelectionItem, e: React.MouseEvent) => void;
  onChildSelectionContextMenu?: (item: SelectionItem) => void;
  // Multi-selection actions
  onOpenInNewTabs?: (url: string) => void;
  onOpenInNewWindow?: (url: string) => void;
  onMoveSelectedBookmarks?: () => void;
  onMoveSelectedToSpace?: () => void;
  hasSelectedBookmarks?: boolean;
  allSelectedAreLive?: boolean;
  onCloseSelectedBookmarks?: () => void;
  onCopyUrl?: (url: string) => void;
  onCopyUrls?: () => void;
  // Drag-drop attributes
  attributes?: DraggableAttributes;
  listeners?: SyntheticListenerMap;
  // Window ID for tab creation
  windowId?: number;
}

// Forward ref to attach to the main div
const BookmarkRow = forwardRef<HTMLDivElement, BookmarkRowProps>(({
  node,
  depth,
  expandedState,
  toggleFolder,
  onRemove,
  onEdit,
  onCreateFolder,
  onCreateBookmark,
  onSort,
  onDuplicate,
  onExpandAll,
  onPin,
  matchingSpace,
  globalDragActive,
  isMultiDrag,
  activeId,
  dropTargetId,
  dropPosition,
  bookmarkOpenMode = 'arc',
  arcSingleClickOpensTab = true,
  arcShowTabTitleWhenDrifted = true,
  isLoaded,
  isAudible,
  isActive,
  isDrifted,
  liveTitle,
  isSelected,
  onOpenBookmark,
  onCloseBookmark,
  onResetBookmark,
  onReplaceBookmarkWithCurrent,
  onOpenAsTabGroup,
  onOpenAllTabs,
  onOpenAllTabsInNewWindow,
  onMoveToSpace,
  onMoveToTabs,
  onMoveBookmark,
  externalDropTarget,
  onSelectionClick,
  onSelectionContextMenu,
  selectionCount,
  onOpenInNewTabs,
  onOpenInNewWindow,
  onMoveSelectedBookmarks,
  onMoveSelectedToSpace,
  hasSelectedBookmarks,
  allSelectedAreLive,
  onCloseSelectedBookmarks,
  onCopyUrl,
  onCopyUrls,
  attributes,
  listeners,
  windowId,
}, ref) => {
  const isFolder = !node.url;
  const dndId = `bookmark-${node.id}`;
  const isSpecialFolder = SPECIAL_FOLDER_IDS.includes(node.id);

  const isBeingDragged = isMultiDrag ? isSelected : activeId === node.id;
  const isDropTarget = dropTargetId === node.id;
  // Check for external drop target (tab → bookmark)
  const isExternalDropTarget = externalDropTarget?.bookmarkId === node.id;
  const effectiveDropPosition = isExternalDropTarget ? externalDropTarget.position : dropPosition;
  const showDropBefore = (isDropTarget || isExternalDropTarget) && effectiveDropPosition === 'before';
  const showDropAfter = (isDropTarget || isExternalDropTarget) && (effectiveDropPosition === 'after' || effectiveDropPosition === 'intoFirst');
  const showDropInto = (isDropTarget || isExternalDropTarget) && effectiveDropPosition === 'into' && isFolder;

  const insideFolder = depth > 0;
  const beforeIndentPx = showDropBefore && insideFolder ? getIndentPadding(depth) : undefined;
  // Calculate afterIndentPx based on position type
  let afterIndentPx: number | undefined;
  if (showDropAfter)
  {
    if (effectiveDropPosition === 'intoFirst')
    {
      // 'intoFirst' always indented (going inside folder at first position)
      afterIndentPx = getIndentPadding(depth + 1);
    }
    else if (insideFolder)
    {
      // Inside a folder: indent to current depth
      afterIndentPx = getIndentPadding(depth);
    }
    else
    {
      afterIndentPx = undefined;
    }
  }

  const handleRowClick = (e: React.MouseEvent) => {

    // Option+click: open bookmark in new tab
    if (e.altKey && node.url)
    {
      chrome.tabs.create({ url: node.url, active: false, windowId: windowId ?? undefined });
      return;
    }

    // Always update selection state on click
    onSelectionClick?.(e);

    // For modifier clicks (Ctrl/Cmd/Shift), only update selection, don't perform action
    if (e.metaKey || e.ctrlKey || e.shiftKey)
    {
      return;
    }

    // Plain click: perform action for bookmarks (folders only expand/collapse via chevron)
    // Arc mode: open/activate bookmark on single click if setting enabled
    if (node.url && bookmarkOpenMode === 'arc' && onOpenBookmark && arcSingleClickOpensTab)
    {
      onOpenBookmark(node.id, node.url);
      return;
    }

    // Non-Arc modes: open bookmark based on setting
    if (node.url && bookmarkOpenMode !== 'arc')
    {
      if (bookmarkOpenMode === 'activeTab')
      {
        // Replace current tab with bookmark
        chrome.tabs.update({ url: node.url });
      }
      else
      {
        // newTab: open in new active tab
        chrome.tabs.create({ url: node.url, active: true, windowId: windowId ?? undefined });
      }
    }
  };

  const handleResetClick = (e: React.MouseEvent) =>
  {
    e.stopPropagation();
    if (node.url && onResetBookmark)
    {
      onResetBookmark(node.id, node.url);
    }
  };

  const faviconImg = node.url ? (
    <img
      src={getFaviconUrl(node.url)}
      alt=""
      className="w-4 h-4"
      onError={(e) => {
        e.currentTarget.style.display = 'none';
        e.currentTarget.nextElementSibling?.classList.remove('hidden');
      }}
    />
  ) : null;

  // Hidden fallback globe
  const fallbackIcon = !isFolder && node.url && (
    <Globe size={16} className="hidden text-gray-500" />
  );

  const icon = isFolder ? (
    <SpaceFolderIcon space={matchingSpace} />
  ) : node.url ? (
    isDrifted && onResetBookmark ? (
      <HoverHint text={BOOKMARK_DRIFT_HINT} getAlignElement={getBookmarkRowTitle} className="flex items-center justify-center">
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={handleResetClick}
          className="flex items-center justify-center w-4 h-4 border-0 bg-transparent p-0 cursor-pointer"
          aria-label={BOOKMARK_DRIFT_HINT}
        >
          {faviconImg}
          {fallbackIcon}
        </button>
      </HoverHint>
    ) : (
      <>
        {faviconImg}
        {fallbackIcon}
      </>
    )
  ) : (
    <Globe size={16} className="text-gray-500" />
  );

  const combinedIcon = icon;

  // Drift marker sits in TreeRow indicators (between icon and title) so it
  // gets real gap + vertical centering instead of absolute overflow onto the title.
  // Clicking the marker goes back to the bookmarked URL, same as the favicon.
  const driftIndicator = !isFolder && isDrifted && onResetBookmark ? (
    <HoverHint text={BOOKMARK_DRIFT_HINT} getAlignElement={getBookmarkRowTitle} className="flex items-center">
      <button
        type="button"
        data-testid="bookmark-drift-marker"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={handleResetClick}
        className="border-0 bg-transparent p-0 ml-0.5 cursor-pointer [font-size:inherit] leading-none font-light text-gray-400 dark:text-gray-500 select-none"
        aria-label={BOOKMARK_DRIFT_HINT}
      >
        {BOOKMARK_DRIFT_MARKER}
      </button>
    </HoverHint>
  ) : undefined;

  const actions = (
    <div className="flex items-center">
      {/* Pin button - visible on hover */}
      {!isFolder && onPin && node.url && (
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onPin(node.url!, node.title, getFaviconUrl(node.url!)); }}
          className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-600 rounded bg-white dark:bg-gray-900 opacity-0 group-hover:opacity-100"
          title="Pin"
          aria-label="Pin bookmark"
        >
          <Pin size={14} className="text-gray-700 dark:text-gray-200" />
        </button>
      )}
      {/* Open button - visible on hover when bookmark is not loaded (Arc-style only) */}
      {!isFolder && bookmarkOpenMode === 'arc' && !isLoaded && onOpenBookmark && node.url && (
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (e.metaKey || e.ctrlKey)
            {
              // Cmd/Ctrl+click: open in new tab
              chrome.tabs.create({ url: node.url!, active: true, windowId });
            }
            else if (e.shiftKey)
            {
              // Shift+click: open in new window
              chrome.windows.create({ url: node.url! });
            }
            else
            {
              // Default: open via Arc-style handler
              onOpenBookmark(node.id, node.url!);
            }
          }}
          className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-600 rounded bg-white dark:bg-gray-900 opacity-0 group-hover:opacity-100"
          title="Open tab"
          aria-label="Open tab"
        >
          <SquareArrowOutUpRight size={14} className="text-gray-700 dark:text-gray-200" />
        </button>
      )}
      {/* Close button - always visible when tab is loaded (Arc-style only) */}
      {!isFolder && bookmarkOpenMode === 'arc' && isLoaded && onCloseBookmark && (
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onCloseBookmark(node.id); }}
          className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-600 rounded bg-white dark:bg-gray-900"
          title="Close tab"
          aria-label="Close tab"
        >
          <X size={14} className="text-gray-700 dark:text-gray-200" />
        </button>
      )}
    </div>
  );

  // Speaker indicator - at absolute left edge (Arc-style only)
  const leadingIndicator = !isFolder && bookmarkOpenMode === 'arc' && isAudible
    ? <Volume2 size={SPEAKER_ICON_SIZE} />
    : undefined;

  // Arc mode: once the tab leaves the bookmarked URL, show the tab's title instead of the bookmark name
  const showLiveTitle = bookmarkOpenMode === 'arc' && arcShowTabTitleWhenDrifted && isLoaded && isDrifted && !!liveTitle;

  return (
    <ContextMenu.Root>
      {({ isOpen }) => (
        <>
          <ContextMenu.Trigger asChild>
            <TreeRow
              ref={ref}
              depth={depth}
              title={showLiveTitle ? liveTitle : node.title}
              tooltip={
                node.url
                  ? buildDriftTooltip({
                    name: node.title,
                    savedUrl: node.url,
                    isDrifted: !!isDrifted,
                    liveTitle,
                    // The row already shows the tab's title when showLiveTitle is on
                    showNowLine: !showLiveTitle,
                    goBackHint: BOOKMARK_GO_BACK_HINT,
                  })
                  : undefined
              }
              icon={combinedIcon}
              indicators={driftIndicator}
              hasChildren={isFolder}
              isExpanded={expandedState[node.id]}
              onToggle={() => toggleFolder(node.id, !expandedState[node.id])}
              onClick={handleRowClick}
              onDoubleClick={() => {
                if (node.url && bookmarkOpenMode === 'arc' && onOpenBookmark) {
                  onOpenBookmark(node.id, node.url);
                }
              }}
              onContextMenu={() => onSelectionContextMenu?.()}
              isActive={bookmarkOpenMode === 'arc' && isActive}
              isSelected={isSelected}
              isHighlighted={!isSelected && isOpen}
              isDragging={isBeingDragged}
              disableHoverBorder={globalDragActive}
              dndAttributes={attributes}
              dndListeners={listeners}
              data-bookmark-id={node.id}
              data-is-folder={isFolder}
              data-depth={depth}
              data-dnd-id={dndId}
              className={clsx(
                showDropInto && "bg-blue-100 dark:bg-blue-900/50 ring-2 ring-blue-500",
                !isSpecialFolder && "touch-none"
              )}
              actions={actions}
              leadingIndicator={leadingIndicator}
            >
              <DropIndicators showBefore={showDropBefore} showAfter={showDropAfter} beforeIndentPx={beforeIndentPx} afterIndentPx={afterIndentPx} />
            </TreeRow>
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
          {selectionCount && selectionCount > 1 ? (
            // Multi-selection menu
            <>
              {hasSelectedBookmarks && onPin && (
                <ContextMenu.Item onSelect={() => onPin(node.url || '', node.title, node.url ? getFaviconUrl(node.url) : undefined)}>
                  <Pin size={14} className="mr-2" /> Pin to Sidebar
                </ContextMenu.Item>
              )}
              {hasSelectedBookmarks && onCopyUrls && (
                <ContextMenu.Item onSelect={onCopyUrls}>
                  <Link size={14} className="mr-2" /> Copy URLs
                </ContextMenu.Item>
              )}
              {hasSelectedBookmarks && (onPin || onCopyUrls) && (
                <ContextMenu.Separator />
              )}
              <ContextMenu.Item onSelect={() => onOpenInNewTabs?.(node.url || '')}>
                <ExternalLink size={14} className="mr-2" /> Open in New Tabs
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => onOpenInNewWindow?.(node.url || '')}>
                <ExternalLink size={14} className="mr-2" /> Open in New Window
              </ContextMenu.Item>
              <ContextMenu.Separator />
              {onMoveSelectedBookmarks && (
                <ContextMenu.Item onSelect={onMoveSelectedBookmarks}>
                  <FolderInput size={14} className="mr-2" /> Move Bookmarks...
                </ContextMenu.Item>
              )}
              {onMoveSelectedToSpace && (
                <ContextMenu.Item onSelect={onMoveSelectedToSpace}>
                  <SquareStack size={14} className="mr-2" /> Move Bookmarks to Space...
                </ContextMenu.Item>
              )}
              <ContextMenu.Separator />
              {allSelectedAreLive ? (
                <ContextMenu.Item onSelect={onCloseSelectedBookmarks}>
                  <X size={14} className="mr-2" /> Close {selectionCount} Bookmarks
                </ContextMenu.Item>
              ) : (
                <ContextMenu.Item danger onSelect={() => onRemove(node.id)}>
                  <Trash size={14} className="mr-2" /> Delete {selectionCount} Bookmarks
                </ContextMenu.Item>
              )}
            </>
          ) : (
            // Single-item menu
            <>
          {isFolder && (
            <>
              <ContextMenu.Item onSelect={() => onCreateFolder(node.id)}>
                <FolderPlus size={14} className="mr-2" /> New Folder
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => onCreateBookmark(node.id)}>
                <FilePlus size={14} className="mr-2" /> New Bookmark
              </ContextMenu.Item>
              {onExpandAll && (
                <ContextMenu.Item onSelect={() => onExpandAll(node.id)}>
                  <span className="w-[14px] mr-2" /> Expand All
                </ContextMenu.Item>
              )}
              <ContextMenu.Separator />
              <ContextMenu.Item onSelect={() => onSort(node.id, 'name')}>
                <ArrowDownAZ size={14} className="mr-2" /> Sort by Name
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => onSort(node.id, 'dateAdded')}>
                <Calendar size={14} className="mr-2" /> Sort by Date
              </ContextMenu.Item>
              <ContextMenu.Separator />
              {onOpenAllTabs && (
                <ContextMenu.Item onSelect={() => onOpenAllTabs(node.id)}>
                  <ExternalLink size={14} className="mr-2" /> Open All Tabs
                </ContextMenu.Item>
              )}
              {onOpenAllTabsInNewWindow && (
                <ContextMenu.Item onSelect={() => onOpenAllTabsInNewWindow(node.id)}>
                  <ExternalLink size={14} className="mr-2" /> Open All Tabs in New Window
                </ContextMenu.Item>
              )}
              {onOpenAsTabGroup && (
                <ContextMenu.Item onSelect={() => onOpenAsTabGroup(node.id, node.title)}>
                  <FolderOpen size={14} className="mr-2" /> Open as Tab Group
                </ContextMenu.Item>
              )}
              {(onOpenAsTabGroup || onOpenAllTabsInNewWindow) && (
                <ContextMenu.Separator />
              )}
              {onMoveBookmark && !isSpecialFolder && (
                <ContextMenu.Item onSelect={() => onMoveBookmark(node.id, true)}>
                  <FolderInput size={14} className="mr-2" /> Move Folder...
                </ContextMenu.Item>
              )}
              {onMoveToSpace && !isSpecialFolder && (
                <ContextMenu.Item onSelect={() => onMoveToSpace(node.id, true)}>
                  <SquareStack size={14} className="mr-2" /> Move Folder to Space...
                </ContextMenu.Item>
              )}
            </>
          )}
          {!isFolder && node.url && (
            <>
              {onPin && (
                <ContextMenu.Item onSelect={() => onPin(node.url!, node.title, getFaviconUrl(node.url!))}>
                  <Pin size={14} className="mr-2" /> Pin to Sidebar
                </ContextMenu.Item>
              )}
              <ContextMenu.Item onSelect={() => onDuplicate(node.id)}>
                <Copy size={14} className="mr-2" /> Duplicate
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => onCopyUrl?.(node.url!)}>
                <Link size={14} className="mr-2" /> Copy URL
              </ContextMenu.Item>
              <ContextMenu.Separator />
              <ContextMenu.Item onSelect={() => onOpenInNewTabs?.(node.url!)}>
                <ExternalLink size={14} className="mr-2" /> Open in New Tab
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => onOpenInNewWindow?.(node.url!)}>
                <ExternalLink size={14} className="mr-2" /> Open in New Window
              </ContextMenu.Item>
              <ContextMenu.Separator />
              {onMoveBookmark && (
                <ContextMenu.Item onSelect={() => onMoveBookmark(node.id, false)}>
                  <FolderInput size={14} className="mr-2" /> Move Bookmark...
                </ContextMenu.Item>
              )}
              {onMoveToSpace && (
                <ContextMenu.Item onSelect={() => onMoveToSpace(node.id, false)}>
                  <SquareStack size={14} className="mr-2" /> Move Bookmark to Space...
                </ContextMenu.Item>
              )}
              {isLoaded && onMoveToTabs && (
                <ContextMenu.Item onSelect={() => onMoveToTabs(node.id)}>
                  <ArrowRightFromLine size={14} className="mr-2" /> Move To Tabs
                </ContextMenu.Item>
              )}
            </>
          )}
          {!isSpecialFolder && (
            <>
              <ContextMenu.Separator />
              {/* Saved URL: go back to it or replace it (when drifted), or edit it */}
              {isLoaded && isDrifted && onResetBookmark && node.url && (
                <ContextMenu.Item onSelect={() => onResetBookmark(node.id, node.url!)}>
                  <RotateCcw size={14} className="mr-2" /> Back to Bookmarked URL
                </ContextMenu.Item>
              )}
              {isLoaded && isDrifted && onReplaceBookmarkWithCurrent && node.url && (
                <ContextMenu.Item onSelect={() => onReplaceBookmarkWithCurrent(node.id, node.title)}>
                  <Replace size={14} className="mr-2" /> Replace Bookmarked URL with Current
                </ContextMenu.Item>
              )}
              <ContextMenu.Item onSelect={() => onEdit(node)}>
                <Pencil size={14} className="mr-2" /> Edit...
              </ContextMenu.Item>
              <ContextMenu.Separator />
              {isLoaded && !isFolder && onCloseBookmark ? (
                <>
                  <ContextMenu.Item onSelect={() => onCloseBookmark(node.id)}>
                    <X size={14} className="mr-2" /> Close Tab
                  </ContextMenu.Item>
                  <ContextMenu.Item danger onSelect={() => onRemove(node.id)}>
                    <Trash size={14} className="mr-2" /> Close Tab and Delete
                  </ContextMenu.Item>
                </>
              ) : (
                <ContextMenu.Item danger onSelect={() => onRemove(node.id)}>
                  <Trash size={14} className="mr-2" /> Delete
                </ContextMenu.Item>
              )}
            </>
          )}
            </>
          )}
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </>
      )}
    </ContextMenu.Root>
  );
});
BookmarkRow.displayName = 'BookmarkRow';

// --- Draggable Wrapper ---
const DraggableBookmarkRow = forwardRef<HTMLDivElement, BookmarkRowProps>((props, ref) => {
  const isSpecialFolder = SPECIAL_FOLDER_IDS.includes(props.node.id);
  const isFolder = !props.node.url;
  const bookmarkId = `bookmark-${props.node.id}`;

  // Draggable setup with DragData
  const { attributes, listeners, setNodeRef: setDragRef } = useDraggable({
    id: bookmarkId,
    disabled: isSpecialFolder,
    data: createBookmarkDragData(
      props.node.id,
      isFolder,
      props.node.title,
      props.node.url,
      props.node.parentId,
      props.depth
    ),
  });

  // Droppable setup with DropData
  const nodeId = props.node.id;
  // Droppable - accepts BOOKMARK (move), TAB_GROUP (save as folder), URL (create bookmark)
  const { setNodeRef: setDropRef } = useDroppable({
    id: bookmarkId,
    data: {
      zone: 'bookmarkTree',
      targetId: nodeId,
      canAccept: acceptsFormatsIf(
        [DragFormat.BOOKMARK, DragFormat.TAB_GROUP, DragFormat.TAB, DragFormat.URL],
        (dragData, format) => {
          // Can't drop bookmark on itself
          const primaryItem = getPrimaryItem(dragData);
          if (format === DragFormat.BOOKMARK && primaryItem?.bookmark?.bookmarkId === nodeId)
          {
            return false;
          }
          return true;
        }
      ),
      isFolder,
      isExpanded: isFolder && !!props.expandedState[nodeId],
      depth: props.depth,
      parentId: props.node.parentId,
    } as DropData,
  });

  // Merge refs
  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      setDragRef(node);
      setDropRef(node);
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [setDragRef, setDropRef, ref]
  );

  return (
    <BookmarkRow
      ref={setRefs}
      {...props}
      attributes={attributes}
      listeners={listeners}
    />
  );
});
DraggableBookmarkRow.displayName = 'DraggableBookmarkRow';

// --- Static Wrapper ---
const StaticBookmarkRow = forwardRef<HTMLDivElement, BookmarkRowProps>((props, ref) => {
  return <BookmarkRow ref={ref} {...props} />;
});
StaticBookmarkRow.displayName = 'StaticBookmarkRow';

// --- Recursive Item ---
const BookmarkItem = (props: BookmarkRowProps) => {
  const {
    node,
    expandedState,
    depth = 0,
    checkIsLoaded,
    checkIsAudible,
    checkIsActive,
    checkIsDrifted,
    getLiveTitle,
    getMatchingSpace,
    checkIsSelected,
    getSelectionItem,
    onChildSelectionClick,
    onChildSelectionContextMenu,
    selectionCount
  } = props;
  const isFolder = !node.url;
  const { ref, isInView } = useInView<HTMLDivElement>();

  // Compute matchingSpace for folders
  const matchingSpace = isFolder && getMatchingSpace ? getMatchingSpace(node.id) : undefined;

  return (
    <>
      {isInView ? (
        <DraggableBookmarkRow ref={ref} {...props} matchingSpace={matchingSpace} />
      ) : (
        <StaticBookmarkRow ref={ref} {...props} matchingSpace={matchingSpace} />
      )}

      {isFolder && expandedState[node.id] && node.children && (
        <div>
          {node.children.map((child, childIndex) =>
          {
            const childIsFolder = !child.url;
            // Always create a selection item for child - use parent's getSelectionItem if available,
            // otherwise create a fallback with relative index
            const childSelectionItem: SelectionItem = getSelectionItem
              ? getSelectionItem(child.id, childIsFolder)
              : { id: child.id, type: childIsFolder ? 'folder' : 'bookmark', index: childIndex };
            return (
              <BookmarkItem
                key={child.id}
                {...props} // Pass through all handlers
                node={child}
                depth={depth + 1}
                isLoaded={checkIsLoaded ? checkIsLoaded(child.id) : false}
                isAudible={checkIsAudible ? checkIsAudible(child.id) : false}
                isActive={checkIsActive ? checkIsActive(child.id) : false}
                isDrifted={checkIsDrifted && child.url ? checkIsDrifted(child.id, child.url) : false}
                liveTitle={getLiveTitle ? getLiveTitle(child.id) : undefined}
                isSelected={checkIsSelected ? checkIsSelected(child.id) : false}
                onSelectionClick={onChildSelectionClick
                  ? (e) => onChildSelectionClick(childSelectionItem, e)
                  : undefined
                }
                onSelectionContextMenu={onChildSelectionContextMenu
                  ? () => onChildSelectionContextMenu(childSelectionItem)
                  : undefined
                }
                selectionCount={selectionCount}
              />
            );
          })}
        </div>
      )}
    </>
  );
};

interface BookmarkTreeProps {
  onPin?: (url: string, title: string, faviconUrl?: string) => void;
  onPinMultiple?: (pins: Array<{ url: string; title: string; faviconUrl?: string }>) => void;
  hideOtherBookmarks?: boolean;
  externalDropTarget?: ExternalDropTarget | null;
  bookmarkOpenMode?: BookmarkOpenMode;
  arcSingleClickOpensTab?: boolean;
  arcShowTabTitleWhenDrifted?: boolean;
  onResolverReady?: (resolver: ResolveBookmarkDropTarget) => void;
  filterLiveTabs?: boolean;
  filterText?: string;
  activeSpace?: Space | null;
  onShowToast?: (message: string) => void;
  onPerformAction?: (action: UndoableAction) => Promise<void>;
  useSpaces?: boolean;
  // Reports how many bookmarks in the Space's folder have a live tab, for the
  // Space header's tab count
  onLiveBookmarkCountChange?: (count: number) => void;
}

export const BookmarkTree = ({ onPin, onPinMultiple, hideOtherBookmarks = false, externalDropTarget, bookmarkOpenMode = 'arc', arcSingleClickOpensTab = true, arcShowTabTitleWhenDrifted = true, onResolverReady, filterLiveTabs = false, filterText = '', activeSpace, onShowToast, onPerformAction, useSpaces = true, onLiveBookmarkCountChange }: BookmarkTreeProps) => {
  const { bookmarks, updateBookmark, createFolder, createBookmark, sortBookmarks, moveBookmark, duplicateBookmark, findFolderBySegments, getAllBookmarksInFolder, getBookmarkSegments, getBookmark, error } = useBookmarks();
  const {
    openBookmarkTab,
    closeBookmarkTab,
    isBookmarkLoaded,
    isBookmarkAudible,
    isBookmarkActive,
    getBookmarkLiveTitle,
    getBookmarkLiveUrl,
    isBookmarkDrifted,
    resetBookmarkTab,
    deassociateBookmarkTab,
    getTabIdForBookmark,
    getItemKeyForTab,
    restoreItemAssociation,
    associateExistingTab,
  } = useBookmarkTabsContext();
  const { spaces, updateSpace, updateSpaceFolderPaths, windowId } = useSpacesContext();
  const findSpaceForFolder = useFindSpaceForFolder(getBookmarkSegments, spaces);

  // Re-group a bookmark's associated live tab (if any) to match its new folder's
  // Space - mirrors associateExistingTab, keeps "a bookmark tab always lives in
  // its bookmark's Space" true regardless of how the bookmark got there (created,
  // dragged in, or moved afterward). Shared with src/tests/inpanel/actions.ts so
  // the in-panel test runner exercises this exact implementation rather than a
  // separate copy that could silently drift from it.
  const regroupAssociatedTab = useCallback(
    (bookmarkId: string, targetFolderId: string) =>
      regroupAssociatedTabUtil(bookmarkId, targetFolderId, getTabIdForBookmark, windowId, findSpaceForFolder),
    [getTabIdForBookmark, windowId, findSpaceForFolder]
  );

  // Build lookup: folderId → Space (only when in "All" space)
  const folderIdToSpace = useMemo(() =>
  {
    if (activeSpace?.id !== 'all') return new Map<string, Space>();

    const map = new Map<string, Space>();
    spaces.forEach(space =>
    {
      const segments = space.bookmarkFolderSegments;
      if (segments && segments.length > 0)
      {
        const folder = findFolderBySegments(segments);
        if (folder)
        {
          map.set(folder.id, space);
        }
      }
    });
    return map;
  }, [activeSpace?.id, spaces, findFolderBySegments]);

  // Lookup function to get matching Space for a folder
  const getMatchingSpace = useCallback((folderId: string): Space | undefined =>
  {
    return folderIdToSpace.get(folderId);
  }, [folderIdToSpace]);

  // Open all bookmarks in folder as a tab group
  const handleOpenAsTabGroup = useCallback(async (
    folderId: string,
    folderName: string
  ) =>
  {
    const bookmarksList = await getAllBookmarksInFolder(folderId);

    if (bookmarksList.length === 0)
    {
      onShowToast?.('No bookmarks found in folder');
      return;
    }

    // SpaceTabManager opens every tab and puts them in the new folder group
    // as one job, so background's own grouping of each new tab cannot pull
    // one into the active space in between (see
    // docs/decisions/2026-11-23-new-tab-grouping-two-writers.md)
    const targetWindowId = windowId ?? (await chrome.windows.getCurrent()).id;
    if (targetWindowId === undefined) return;

    const { tabIds: createdTabIds } = await spaceTabManagerProxy.createTabs(
      targetWindowId,
      bookmarksList.map(bookmark => ({ url: bookmark.url })),
      { kind: 'group', newGroup: { title: folderName, color: getRandomGroupColor() } }
    );

    if (createdTabIds.length > 0)
    {
      // Activate the first tab in the group
      await chrome.tabs.update(createdTabIds[0], { active: true });
      onShowToast?.(`Opened ${createdTabIds.length} tabs as "${folderName}"`);
    }
  }, [getAllBookmarksInFolder, onShowToast, windowId]);

  // Open all bookmarks in folder as separate tabs (no grouping)
  const handleOpenAllTabs = useCallback(async (folderId: string) =>
  {
    const bookmarksList = await getAllBookmarksInFolder(folderId);
    if (bookmarksList.length === 0)
    {
      onShowToast?.('No bookmarks found in folder');
      return;
    }
    for (const bookmark of bookmarksList)
    {
      await chrome.tabs.create({ url: bookmark.url, active: false, windowId: windowId ?? undefined });
    }
    onShowToast?.(`Opened ${bookmarksList.length} tabs`);
  }, [getAllBookmarksInFolder, onShowToast, windowId]);

  // Open all bookmarks in a new window
  const handleOpenAllTabsInNewWindow = useCallback(async (folderId: string) =>
  {
    const bookmarksList = await getAllBookmarksInFolder(folderId);
    if (bookmarksList.length === 0)
    {
      onShowToast?.('No bookmarks found in folder');
      return;
    }
    const urls = bookmarksList.map(b => b.url).filter(Boolean) as string[];
    await chrome.windows.create({ url: urls });
    onShowToast?.(`Opened ${urls.length} tabs in new window`);
  }, [getAllBookmarksInFolder, onShowToast]);

  // Recursively filter bookmarks based on a predicate function
  const filterBookmarksRecursive = useCallback((
    nodes: chrome.bookmarks.BookmarkTreeNode[],
    predicate: (node: chrome.bookmarks.BookmarkTreeNode) => boolean
  ): chrome.bookmarks.BookmarkTreeNode[] =>
  {
    return nodes.reduce<chrome.bookmarks.BookmarkTreeNode[]>((acc, node) =>
    {
      const isFolder = !node.url;

      if (isFolder)
      {
        // For folders, recursively filter children
        const filteredChildren = node.children
          ? filterBookmarksRecursive(node.children, predicate)
          : [];
        // Only include folder if it has filtered children
        if (filteredChildren.length > 0)
        {
          acc.push({ ...node, children: filteredChildren });
        }
      }
      else
      {
        // For bookmarks, include only if predicate returns true
        if (predicate(node))
        {
          acc.push(node);
        }
      }
      return acc;
    }, []);
  }, []);

  // Filter out "Other Bookmarks" (id "2") if hidden
  let visibleBookmarks = hideOtherBookmarks
    ? bookmarks.filter(node => node.id !== '2')
    : bookmarks;

  // Space folder info - track if folder is found or missing
  const spaceHasFolder = activeSpace?.id !== 'all' && !!activeSpace?.bookmarkFolderPath;
  const spaceFolder = (spaceHasFolder && activeSpace?.bookmarkFolderSegments?.length)
    ? findFolderBySegments(activeSpace.bookmarkFolderSegments)
    : null;
  const isSpaceFolderMissing = spaceHasFolder && !spaceFolder;

  // The Space header's tab count, this tree's part of it: the bookmarks in the
  // Space's folder (subfolders included) that have a live tab, whether or not
  // the tab is in the Space's group. 0 without a Space folder, including
  // "All", where TabList already counts every tab in the window.
  const liveBookmarkCount = useMemo(() =>
  {
    if (!spaceFolder) return 0;
    let count = 0;
    const stack: chrome.bookmarks.BookmarkTreeNode[] = [spaceFolder];
    // Walk the folder's subtree, counting loaded bookmarks
    while (stack.length > 0)
    {
      const node = stack.pop()!;
      if (node.url && isBookmarkLoaded(node.id)) count++;
      if (node.children) stack.push(...node.children);
    }
    return count;
  }, [spaceFolder, isBookmarkLoaded]);

  useEffect(() =>
  {
    onLiveBookmarkCountChange?.(liveBookmarkCount);
  }, [liveBookmarkCount, onLiveBookmarkCountChange]);

  // Apply space filter if a space (not "all") is active
  // Show the space folder itself (not just children) so it's always a drop target
  if (spaceFolder)
  {
    visibleBookmarks = [spaceFolder];
  }

  // Apply all filters in a single pass
  const hasFilters = filterLiveTabs || filterText.trim();
  if (hasFilters)
  {
    visibleBookmarks = filterBookmarksRecursive(visibleBookmarks, (node) =>
    {
      if (filterLiveTabs && !isBookmarkLoaded(node.id)) return false;
      if (filterText.trim() && !matchesFilter(node.title, node.url ?? '', filterText)) return false;
      return true;
    });
  }

  const [expandedState, setExpandedState] = useState<Record<string, boolean>>({});
  const [expandedStateLoaded, setExpandedStateLoaded] = useState(false);
  const [editingNode, setEditingNode] = useState<chrome.bookmarks.BookmarkTreeNode | null>(null);

  // Wrap updateBookmark so folder renames also update any space bookmarkFolderPath + segments
  const handleSaveBookmark = useCallback(async (id: string, title: string, url?: string) =>
  {
    // Only folder renames (no url, title actually changed) need to update space paths
    if (url === undefined && editingNode && !editingNode.url && editingNode.title !== title)
    {
      const oldSegments = await getBookmarkSegments(id);
      updateBookmark(id, title, url);
      const newSegments = await getBookmarkSegments(id);
      // Find spaces whose folder exactly matches the renamed folder
      const pathUpdates = spaces
        .filter(s =>
        {
          const segs = s.bookmarkFolderSegments;
          return segs &&
            segs.length === oldSegments.length &&
            segs.every((seg, i) => seg === oldSegments[i]);
        })
        .map(s => ({
          id: s.id,
          bookmarkFolderPath: newSegments.join('/'),
          bookmarkFolderSegments: newSegments,
        }));
      updateSpaceFolderPaths(pathUpdates);
    }
    else
    {
      updateBookmark(id, title, url);
    }
  }, [updateBookmark, editingNode, spaces, getBookmarkSegments, updateSpaceFolderPaths]);

  // Overwrite a drifted bookmark's saved URL with its tab's current URL, keeping the title
  const handleReplaceBookmarkWithCurrent = useCallback((bookmarkId: string, title: string) =>
  {
    const liveUrl = getBookmarkLiveUrl(bookmarkId);
    if (!liveUrl) return;
    updateBookmark(bookmarkId, title, liveUrl);
  }, [getBookmarkLiveUrl, updateBookmark]);

  const [creatingFolderParentId, setCreatingFolderParentId] = useState<string | null>(null);
  const [creatingBookmarkParentId, setCreatingBookmarkParentId] = useState<string | null>(null);
  const [showSpaceFolderPicker, setShowSpaceFolderPicker] = useState(false);
  const [moveToSpaceDialog, setMoveToSpaceDialog] = useState<{
    isOpen: boolean;
    bookmarkId: string | null;
    isMulti: boolean;
    isFolder: boolean;
  }>({ isOpen: false, bookmarkId: null, isMulti: false, isFolder: false });
  const [moveBookmarkDialog, setMoveBookmarkDialog] = useState<{
    isOpen: boolean;
    bookmarkId: string | null;
    isFolder: boolean;
    parentFolderId: string | null;
  }>({ isOpen: false, bookmarkId: null, isFolder: false, parentFolderId: null });

  // Move multiple bookmarks dialog
  const [moveMultiBookmarkDialog, setMoveMultiBookmarkDialog] = useState({
    isOpen: false
  });

  // External link drop state (for web page link drops)
  const bookmarkContainerRef = useRef<HTMLDivElement>(null);
  const [webLinkDropTarget, setWebLinkDropTarget] = useState<ExternalDropTarget | null>(null);

  // Build flat list of visible bookmark items for selection range calculation
  const flatVisibleBookmarkItems = useMemo((): SelectionItem[] =>
  {
    const items: SelectionItem[] = [];
    let index = 0;

    const flattenNode = (node: chrome.bookmarks.BookmarkTreeNode, isExpanded: boolean) =>
    {
      const isFolder = !node.url;
      const isSpecialFolder = SPECIAL_FOLDER_IDS.includes(node.id);

      // Add non-special items to the list
      if (!isSpecialFolder)
      {
        items.push({
          id: node.id,
          type: isFolder ? 'folder' : 'bookmark',
          index: index++
        });
      }

      // Include children if folder is expanded (even for special folders)
      if (isFolder && isExpanded && node.children)
      {
        for (const child of node.children)
        {
          flattenNode(child, !!expandedState[child.id]);
        }
      }
    };

    for (const bookmark of visibleBookmarks)
    {
      flattenNode(bookmark, !!expandedState[bookmark.id]);
    }

    return items;
  }, [visibleBookmarks, expandedState]);

  // Get items in range for shift-click selection
  const getBookmarkItemsInRange = useCallback((startIndex: number, endIndex: number): SelectionItem[] =>
  {
    return flatVisibleBookmarkItems.filter(item => item.index >= startIndex && item.index <= endIndex);
  }, [flatVisibleBookmarkItems]);

  // Selection hook
  const {
    isSelected: isBookmarkSelected,
    handleClick: handleSelectionClick,
    handleContextMenu: handleSelectionContextMenu,
    selectionCount,
    getSelectedItems,
    clearSelection,
  } = useSelection({
    section: 'bookmarks',
    getItemsInRange: getBookmarkItemsInRange
  });

  // Load expanded state from local storage on mount and on space switch
  useEffect(() =>
  {
    const spaceId = activeSpace?.id || 'all';
    const storageKey = getExpandedStateKey(spaceId);
    chrome.storage.local.get(storageKey, (result) =>
    {
      if (result[storageKey])
      {
        setExpandedState(result[storageKey]);
      }
      setExpandedStateLoaded(true);
    });
  }, [activeSpace?.id]);

  // Save expanded state to local storage on change (debounced), persists across restarts
  useEffect(() =>
  {
    if (!expandedStateLoaded) return;

    const spaceId = activeSpace?.id || 'all';
    const timeoutId = setTimeout(() =>
    {
      const storageKey = getExpandedStateKey(spaceId);
      chrome.storage.local.set({ [storageKey]: expandedState });
    }, 300);

    return () => clearTimeout(timeoutId);
  }, [expandedState, expandedStateLoaded, activeSpace?.id]);

  // Auto-expand space folder when it changes (wait for loaded state)
  useEffect(() =>
  {
    if (!expandedStateLoaded || !spaceFolder) return;

    setExpandedState(prev =>
    {
      // Respect saved state (expanded or collapsed)
      if (spaceFolder.id in prev) return prev;
      // No saved state - auto-expand
      return { ...prev, [spaceFolder.id]: true };
    });
  }, [spaceFolder?.id, expandedStateLoaded]);

  // Expand ancestor folders of a bookmark so its row exists in the DOM.
  // Triggered by scrollToBookmark via REVEAL_BOOKMARK_EVENT whenever the row is
  // missing; the scroll's retry loop then finds the row once expansion renders.
  // Expansion is tied to scrolling (not tab activation) so the tree stays
  // untouched when the "Follow active tab" mode decides not to scroll.
  useEffect(() =>
  {
    const handleReveal = (event: Event) =>
    {
      const bookmarkId = (event as CustomEvent<RevealBookmarkDetail>).detail?.bookmarkId;
      if (!bookmarkId) return;

      // Walk up parentId chain to collect ancestor folder IDs, then expand
      (async () =>
      {
        const ancestorIds: string[] = [];
        let currentId: string | undefined = bookmarkId;

        while (currentId)
        {
          try
          {
            const results: chrome.bookmarks.BookmarkTreeNode[] = await chrome.bookmarks.get(currentId as string);
            const node = results[0];
            if (!node?.parentId || node.parentId === '0') break;
            currentId = node.parentId;
            ancestorIds.push(node.parentId);
          }
          catch
          {
            break;
          }
        }

        // Expand any collapsed ancestor folders
        if (ancestorIds.length > 0)
        {
          setExpandedState(prev =>
          {
            const allExpanded = ancestorIds.every(id => prev[id]);
            if (allExpanded) return prev;
            const next = { ...prev };
            for (const id of ancestorIds) { next[id] = true; }
            return next;
          });
        }
      })();
    };

    window.addEventListener(REVEAL_BOOKMARK_EVENT, handleReveal);
    return () => window.removeEventListener(REVEAL_BOOKMARK_EVENT, handleReveal);
  }, []);

  // Unified DnD context
  const {
    activeId: unifiedActiveId,
    activeDragData,
    overId,
    dropPosition,
    isMultiDrag,
    setAutoExpandTimer,
    clearAutoExpandTimer,
    registerDropHandler,
    unregisterDropHandler,
    registerDragItemsProvider,
    unregisterDragItemsProvider,
    setWasValidDrop,
    setMultiDragInfo,
  } = useUnifiedDnd();

  // Map unified activeId to local activeId (strip 'bookmark-' prefix if present)
  const activeId = useMemo(() =>
  {
    if (typeof unifiedActiveId === 'string' && unifiedActiveId.startsWith('bookmark-'))
    {
      return unifiedActiveId.replace('bookmark-', '');
    }
    return null;
  }, [unifiedActiveId]);

  // Map unified overId to dropTargetId (strip 'bookmark-' prefix if present)
  const dropTargetId = useMemo(() =>
  {
    if (typeof overId === 'string' && overId.startsWith('bookmark-'))
    {
      return overId.replace('bookmark-', '');
    }
    return null;
  }, [overId]);

  // Find a node by ID in the bookmark tree
  const findNode = useCallback((id: string): chrome.bookmarks.BookmarkTreeNode | null => {
    const search = (nodes: chrome.bookmarks.BookmarkTreeNode[]): chrome.bookmarks.BookmarkTreeNode | null => {
      for (const node of nodes) {
        if (node.id === id) return node;
        if (node.children) {
          const found = search(node.children);
          if (found) return found;
        }
      }
      return null;
    };
    return search(bookmarks);
  }, [bookmarks]);

  // Resolve bookmark drop target - shared logic for internal and external drops
  const resolveBookmarkDropTarget = useCallback((
    x: number,
    y: number,
    excludeId?: string
  ): ExternalDropTarget | null =>
  {
    // Find the bookmark element under the pointer
    const elements = document.elementsFromPoint(x, y);
    const targetElement = elements.find(el =>
      el.hasAttribute('data-bookmark-id') &&
      el.getAttribute('data-bookmark-id') !== excludeId
    ) as HTMLElement | undefined;

    if (!targetElement)
    {
      clearAutoExpandTimer();
      return null;
    }

    const bookmarkId = targetElement.getAttribute('data-bookmark-id');
    if (!bookmarkId)
    {
      clearAutoExpandTimer();
      return null;
    }

    const isFolder = targetElement.getAttribute('data-is-folder') === 'true';
    let position = calculateDropPosition(targetElement, x, y, isFolder);
    const isExpandedFolder = isFolder && !!expandedState[bookmarkId];

    // For expanded folders, 'after' (bottom 25%) becomes 'intoFirst' (insert at index 0)
    if (isExpandedFolder && position === 'after')
    {
      position = 'intoFirst';
    }

    // Handle auto-expand timer for folders in middle 50% zone
    if (isFolder && position === 'into')
    {
      setAutoExpandTimer(bookmarkId, () =>
      {
        setExpandedState(prev => prev[bookmarkId] ? prev : { ...prev, [bookmarkId]: true });
      });
    }
    else
    {
      clearAutoExpandTimer();
    }

    return { bookmarkId, position: position!, isFolder };
  }, [expandedState, setAutoExpandTimer, clearAutoExpandTimer]);

  // Provide the resolver function to parent
  useEffect(() =>
  {
    onResolverReady?.(resolveBookmarkDropTarget);
  }, [onResolverReady, resolveBookmarkDropTarget]);

  // Set up external link drop handling (web page links)
  useExternalLinkDrop({
    containerRef: bookmarkContainerRef,
    resolveBookmarkDropTarget,
    onDropTargetChange: setWebLinkDropTarget,
    getBookmark,
    expandedState,
    setExpandedState,
  });

  // Merge external drop targets: tab drops (from parent) OR web link drops (from this hook)
  const effectiveExternalDropTarget = externalDropTarget || webLinkDropTarget;

  // Sensors are now configured in UnifiedDndContext

  const toggleFolder = (id: string, expanded: boolean) => {
    setExpandedState(prev => ({ ...prev, [id]: expanded }));
  };

  // Expand all descendant folders under a given folder
  const handleExpandAll = useCallback((folderId: string) => {
    const collectFolderIds = (node: chrome.bookmarks.BookmarkTreeNode): string[] => {
      const ids: string[] = [];
      if (!node.url) {
        // It's a folder
        ids.push(node.id);
        if (node.children) {
          for (const child of node.children) {
            ids.push(...collectFolderIds(child));
          }
        }
      }
      return ids;
    };

    const folder = findNode(folderId);
    if (folder) {
      const folderIds = collectFolderIds(folder);
      setExpandedState(prev => {
        const newState = { ...prev };
        for (const id of folderIds) {
          newState[id] = true;
        }
        return newState;
      });
    }
  }, [findNode]);

  const handleCreateFolder = (parentId: string) => {
    setCreatingFolderParentId(parentId);
  };

  const handleCreateBookmark = (parentId: string) => {
    setCreatingBookmarkParentId(parentId);
  };

  // Handle folder selection for updating space's bookmark folder
  const handleSpaceFolderSelected = useCallback(async (folderId: string) =>
  {
    setShowSpaceFolderPicker(false);
    if (!activeSpace || activeSpace.id === 'all') return;

    const segments = await getBookmarkSegments(folderId);
    updateSpace(activeSpace.id, { bookmarkFolderPath: segments.join('/'), bookmarkFolderSegments: segments });
  }, [activeSpace, getBookmarkSegments, updateSpace]);

  // Open move to space dialog
  const openMoveToSpaceDialog = useCallback((bookmarkId: string, isFolder: boolean) =>
  {
    setMoveToSpaceDialog({ isOpen: true, bookmarkId, isMulti: false, isFolder });
  }, []);

  const openMoveSelectedToSpaceDialog = useCallback(() =>
  {
    setMoveToSpaceDialog({ isOpen: true, bookmarkId: null, isMulti: true, isFolder: false });
  }, []);

  const closeMoveToSpaceDialog = useCallback(() =>
  {
    setMoveToSpaceDialog({ isOpen: false, bookmarkId: null, isMulti: false, isFolder: false });
  }, []);

  // Open move bookmark dialog
  const openMoveBookmarkDialog = useCallback(async (bookmarkId: string, isFolder: boolean) =>
  {
    const node = await getBookmark(bookmarkId);
    setMoveBookmarkDialog({ isOpen: true, bookmarkId, isFolder, parentFolderId: node?.parentId ?? null });
  }, [getBookmark]);

  const closeMoveBookmarkDialog = useCallback(() =>
  {
    setMoveBookmarkDialog({ isOpen: false, bookmarkId: null, isFolder: false, parentFolderId: null });
  }, []);

  // Handle moving bookmark/folder to a selected folder
  const handleMoveBookmarkToFolder = useCallback(async (folderId: string) =>
  {
    if (moveBookmarkDialog.bookmarkId)
    {
      await moveBookmark(moveBookmarkDialog.bookmarkId, folderId, 'into');
      await regroupAssociatedTab(moveBookmarkDialog.bookmarkId, folderId);
    }
    closeMoveBookmarkDialog();
  }, [moveBookmarkDialog.bookmarkId, moveBookmark, closeMoveBookmarkDialog, regroupAssociatedTab]);

  // Delete selected bookmarks (or single bookmark if not in selection)
  const handleDeleteSelectedBookmarks = useCallback((clickedBookmarkId: string) =>
  {
    const selectedItems = getSelectedItems();
    const ids = selectedItems.length > 1
      ? selectedItems.map(item => item.id)
      : [clickedBookmarkId];

    const action = new DeleteBookmarkAction(ids, getTabIdForBookmark);

    if (onPerformAction)
    {
      onPerformAction(action);
    }
    else
    {
      // Fallback: execute without undo support
      action.do();
    }

    if (selectedItems.length > 1)
    {
      clearSelection();
    }
  }, [getSelectedItems, onPerformAction, clearSelection, getTabIdForBookmark]);

  // Pin selected bookmarks (or single if not multi-selected)
  const handlePinSelectedBookmarks = useCallback((
    clickedUrl: string,
    clickedTitle: string,
    clickedFaviconUrl?: string
  ) =>
  {
    if (!onPin) return;

    const selectedItems = getSelectedItems();
    if (selectedItems.length > 1 && onPinMultiple)
    {
      // Multiple selected - pin all bookmarks (not folders)
      const pins = selectedItems
        .filter(item => item.type === 'bookmark')
        .map(item => findNode(item.id))
        .filter((node): node is chrome.bookmarks.BookmarkTreeNode => !!node && !!node.url)
        .map(node => ({
          url: node.url!,
          title: node.title || node.url!,
          faviconUrl: getFaviconUrl(node.url!),
        }));
      onPinMultiple(pins);
      clearSelection();
    }
    else
    {
      onPin(clickedUrl, clickedTitle, clickedFaviconUrl);
    }
  }, [onPin, onPinMultiple, getSelectedItems, findNode, clearSelection]);

  // Collect all URLs from selected bookmarks and folders (including folder contents)
  const collectSelectedBookmarkUrls = useCallback(async (): Promise<string[]> =>
  {
    const selectedItems = getSelectedItems();
    const urls: string[] = [];

    for (const item of selectedItems)
    {
      if (item.type === 'bookmark')
      {
        const node = findNode(item.id);
        if (node?.url) urls.push(node.url);
      }
      else if (item.type === 'folder')
      {
        const folderBookmarks = await getAllBookmarksInFolder(item.id);
        urls.push(...folderBookmarks.map(b => b.url));
      }
    }

    return urls;
  }, [getSelectedItems, findNode, getAllBookmarksInFolder]);

  // Open selected bookmarks in new tabs (or single if not multi-selected)
  const handleOpenSelectedInNewTabs = useCallback(async (clickedUrl: string) =>
  {
    const selectedItems = getSelectedItems();
    if (selectedItems.length > 1)
    {
      // Multiple selected - open all bookmarks and folder contents
      const urls = await collectSelectedBookmarkUrls();

      urls.forEach(url =>
      {
        chrome.tabs.create({ url, windowId: windowId ?? undefined });
        // chrome.tabs.create({ url }, (tab) =>
        // {
        //   if (tab?.id) chrome.tabs.ungroup(tab.id);
        // });
      });
      clearSelection();
    }
    else
    {
      // Single bookmark
      chrome.tabs.create({ url: clickedUrl, windowId: windowId ?? undefined });
      // chrome.tabs.create({ url: clickedUrl }, (tab) =>
      // {
      //   //if (tab?.id) chrome.tabs.ungroup(tab.id);
      // });
    }
  }, [getSelectedItems, collectSelectedBookmarkUrls, clearSelection, windowId]);

  // Open selected bookmarks in new window (or single if not multi-selected)
  const handleOpenSelectedInNewWindow = useCallback(async (clickedUrl: string) =>
  {
    const selectedItems = getSelectedItems();
    if (selectedItems.length > 1)
    {
      // Multiple selected - open all bookmarks and folder contents in one new window
      const urls = await collectSelectedBookmarkUrls();

      if (urls.length > 0)
      {
        chrome.windows.create({ url: urls });
      }
      clearSelection();
    }
    else
    {
      // Single bookmark
      chrome.windows.create({ url: clickedUrl });
    }
  }, [getSelectedItems, collectSelectedBookmarkUrls, clearSelection]);

  // Open move dialog for selected bookmarks
  const openMoveSelectedBookmarksDialog = useCallback(() =>
  {
    setMoveMultiBookmarkDialog({ isOpen: true });
  }, []);

  // Handle moving selected bookmarks to a folder
  const handleMoveSelectedBookmarksToFolder = useCallback(async (folderId: string) =>
  {
    const selectedItems = getSelectedItems();

    // Filter out descendants of selected folders (they move with parent)
    const selectedFolderIds = selectedItems
      .filter(item => item.type === 'folder')
      .map(item => item.id);

    const itemsToMove = selectedItems.filter(item =>
    {
      // For both folders and bookmarks, check if any selected folder is an ancestor
      for (const selectedFolderId of selectedFolderIds)
      {
        if (selectedFolderId === item.id) continue;
        if (isDescendant(selectedFolderId, item.id, bookmarks))
        {
          return false;
        }
      }
      return true;
    });

    // Move items in order
    for (const item of itemsToMove)
    {
      await moveBookmark(item.id, folderId, 'into');
      if (item.type === 'bookmark')
      {
        await regroupAssociatedTab(item.id, folderId);
      }
    }

    clearSelection();
    setMoveMultiBookmarkDialog({ isOpen: false });
  }, [getSelectedItems, bookmarks, moveBookmark, clearSelection, regroupAssociatedTab]);

  // Handle moving bookmark to a space's folder
  // Returns error message if failed, undefined if successful
  const handleMoveBookmarkToSpace = useCallback(async (spaceId: string): Promise<string | void> =>
  {
    const space = spaces.find(s => s.id === spaceId);
    if (!space?.bookmarkFolderPath)
    {
      return `"${space?.name || 'Space'}" has no bookmark folder configured`;
    }

    const folder = findFolderBySegments(space.bookmarkFolderSegments ?? []);
    if (!folder)
    {
      return `Folder "${space.bookmarkFolderPath}" no longer exists`;
    }

    if (moveToSpaceDialog.isMulti)
    {
      await handleMoveSelectedBookmarksToFolder(folder.id);
      onShowToast?.(`Moved selection to ${space.name}`);
    }
    else
    {
      const bookmarkId = moveToSpaceDialog.bookmarkId;
      if (!bookmarkId) return 'No bookmark selected';

      try
      {
        await moveBookmark(bookmarkId, folder.id, 'into');
        await regroupAssociatedTab(bookmarkId, folder.id);
        onShowToast?.(`Moved to ${space.name}. New location: ${space.bookmarkFolderPath}`);
      }
      catch (err)
      {
        const message = err instanceof Error ? err.message : 'Unknown error';
        return `Failed to move bookmark: ${message}`;
      }
    }
  }, [moveToSpaceDialog.bookmarkId, moveToSpaceDialog.isMulti, spaces, findFolderBySegments,
    handleMoveSelectedBookmarksToFolder, moveBookmark, onShowToast, regroupAssociatedTab]);

  // Check if selection has any bookmarks (vs only folders)
  const hasSelectedBookmarks = useCallback((): boolean =>
  {
    const selectedItems = getSelectedItems();
    return selectedItems.some(item => item.type === 'bookmark');
  }, [getSelectedItems]);

  // Check if ALL selected items are "live" bookmarks (have open tabs)
  const areAllSelectedBookmarksLive = useCallback((): boolean =>
  {
    const selectedItems = getSelectedItems();
    if (selectedItems.length === 0) return false;

    // Only check bookmark items (not folders), and they must all be loaded
    const bookmarkItems = selectedItems.filter(item => item.type === 'bookmark');
    if (bookmarkItems.length === 0) return false;
    if (bookmarkItems.length !== selectedItems.length) return false; // Has folders

    return bookmarkItems.every(item => isBookmarkLoaded(item.id));
  }, [getSelectedItems, isBookmarkLoaded]);

  // Close a single bookmark's tab (undoable via CloseTabAction when onPerformAction is available)
  const handleCloseBookmarkTab = useCallback((bookmarkId: string) =>
  {
    const tabId = getTabIdForBookmark(bookmarkId);
    if (!tabId || !windowId)
    {
      closeBookmarkTab(bookmarkId); // fallback
      return;
    }
    const action = new CloseTabAction([tabId], windowId, getItemKeyForTab, restoreItemAssociation);
    if (onPerformAction)
    {
      onPerformAction(action);
    }
    else
    {
      action.do();
    }
  }, [getTabIdForBookmark, windowId, getItemKeyForTab, restoreItemAssociation, onPerformAction, closeBookmarkTab]);

  // Duplicate a bookmark, using the live tab's URL if the bookmark has an associated tab
  const handleDuplicateBookmark = useCallback(async (bookmarkId: string) =>
  {
    const tabId = getTabIdForBookmark(bookmarkId);
    if (tabId !== undefined)
    {
      const tab = await chrome.tabs.get(tabId);
      duplicateBookmark(bookmarkId, tab.url, tab.title);
    }
    else
    {
      duplicateBookmark(bookmarkId);
    }
  }, [getTabIdForBookmark, duplicateBookmark]);

  // Close tabs for all selected bookmarks (undoable as a single batch action)
  const handleCloseSelectedBookmarks = useCallback(() =>
  {
    const selectedItems = getSelectedItems();
    const tabIds: number[] = [];
    for (const item of selectedItems)
    {
      if (item.type === 'bookmark')
      {
        const tabId = getTabIdForBookmark(item.id);
        if (tabId) tabIds.push(tabId);
      }
    }
    if (tabIds.length > 0 && windowId)
    {
      const action = new CloseTabAction(tabIds, windowId, getItemKeyForTab, restoreItemAssociation);
      if (onPerformAction)
      {
        onPerformAction(action);
      }
      else
      {
        action.do();
      }
    }
    clearSelection();
  }, [getSelectedItems, getTabIdForBookmark, windowId, getItemKeyForTab, restoreItemAssociation, onPerformAction, clearSelection]);

  // Copy single URL to clipboard
  const handleCopyUrl = useCallback(async (url: string) =>
  {
    await navigator.clipboard.writeText(url);
  }, []);

  // Copy URLs of all selected bookmarks to clipboard
  const handleCopyUrls = useCallback(async () =>
  {
    const selectedItems = getSelectedItems();
    const urls: string[] = [];
    for (const item of selectedItems)
    {
      if (item.type === 'bookmark')
      {
        const node = findNode(item.id);
        if (node?.url) urls.push(node.url);
      }
    }
    if (urls.length > 0)
    {
      await navigator.clipboard.writeText(urls.join('\n'));
    }
  }, [getSelectedItems, findNode]);

  // Update multi-drag info when bookmark drag starts
  useEffect(() =>
  {
    if (activeDragData && hasFormat(activeDragData, DragFormat.BOOKMARK) && activeId)
    {
      if (isBookmarkSelected(activeId))
      {
        const selectedItems = getSelectedItems();
        setMultiDragInfo(selectedItems.length);
      }
      else
      {
        clearSelection();
        setMultiDragInfo(1);
      }
    }
  }, [activeDragData, activeId, isBookmarkSelected, getSelectedItems, clearSelection, setMultiDragInfo]);

  // Drop handler for bookmarkTree zone
  const handleBookmarkDrop: DropHandler = useCallback(async (
    dragData: DragData,
    dropData: DropData,
    position: DropPosition,
    acceptedFormat: DragFormat
  ) =>
  {
    if (!position || !dropData.targetId) return;

    try
    {
      const targetId = dropData.targetId;

      switch (acceptedFormat)
      {
        case DragFormat.BOOKMARK:
        {
          // Bookmark reordering
          const primaryItem = getPrimaryItem(dragData);
          if (!primaryItem?.bookmark) return;
          const sourceId = primaryItem.bookmark.bookmarkId;

          // Validation: Can't drop folder into its own descendants
          if (isDescendant(sourceId, targetId, bookmarks))
          {
            return;
          }

          // Can't move special folders
          if (SPECIAL_FOLDER_IDS.includes(sourceId))
          {
            return;
          }

          // Space boundary validation
          if (spaceFolder && targetId === spaceFolder.id && position === 'before')
          {
            return;
          }

          // Get items to move (handle multi-selection)
          const selectedItems = getSelectedItems();
          const selectedIds = new Set(selectedItems.map(item => item.id));
          const idsToMove = selectedIds.has(sourceId) && selectedIds.size >= 1
            ? Array.from(selectedIds)
            : [sourceId];

          // Get bookmark info for items to sort by index
          const bookmarkInfos = await Promise.all(
            idsToMove.map(async (id) =>
            {
              const results = await new Promise<chrome.bookmarks.BookmarkTreeNode[]>((resolve) =>
              {
                chrome.bookmarks.get(id, (res) => resolve(res || []));
              });
              return results[0] || null;
            })
          );

          // Filter out nulls and sort by index
          const validBookmarks = bookmarkInfos.filter((b): b is chrome.bookmarks.BookmarkTreeNode => b !== null);
          validBookmarks.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

          // Filter out descendants of selected folders
          const selectedFolderIds = validBookmarks
            .filter(b => !b.url)
            .map(b => b.id);

          const bookmarksToMove = validBookmarks.filter(bookmark =>
          {
            for (const folderId of selectedFolderIds)
            {
              if (folderId === bookmark.id) continue;
              if (isDescendant(folderId, bookmark.id, bookmarks))
              {
                return false;
              }
            }
            return true;
          });

          // Move items
          let lastMoved: chrome.bookmarks.BookmarkTreeNode | null = null;
          for (const bookmark of bookmarksToMove)
          {
            if (!lastMoved)
            {
              lastMoved = await moveBookmark(bookmark.id, targetId, position);
            }
            else
            {
              lastMoved = await moveBookmark(bookmark.id, lastMoved.id, 'after');
            }
          }

          // Auto-expand folder if dropping into it
          if ((position === 'into' || position === 'intoFirst') && !expandedState[targetId])
          {
            setExpandedState(prev => ({ ...prev, [targetId]: true }));
          }

          // Clear selection if more than 1 item was moved
          if (bookmarksToMove.length > 1)
          {
            clearSelection();
          }

          setWasValidDrop(true);
          break;
        }

        case DragFormat.TAB:
        case DragFormat.URL:
        {
          // Tab or URL dropped on bookmark tree - create bookmarks for all items
          const urlItems = getItemsByFormat(dragData, acceptedFormat);
          if (urlItems.length === 0) return;

          let parentId: string;
          let index: number | undefined;

          if (position === 'into' && dropData.isFolder)
          {
            parentId = targetId;
            const children = await new Promise<chrome.bookmarks.BookmarkTreeNode[]>((resolve) =>
            {
              chrome.bookmarks.getChildren(targetId, (res) => resolve(res || []));
            });
            index = children.length;
          }
          else if (position === 'intoFirst')
          {
            parentId = targetId;
            index = 0;
          }
          else
          {
            const targetBookmark = await getBookmark(targetId);
            if (targetBookmark?.parentId !== undefined && targetBookmark.index !== undefined)
            {
              parentId = targetBookmark.parentId;
              index = position === 'before' ? targetBookmark.index : targetBookmark.index + 1;
            }
            else
            {
              parentId = targetId;
            }
          }

          // Resolve which Space owns the drop target folder once - every item in
          // this loop shares the same parentId
          const targetSpace = await findSpaceForFolder(parentId);

          // Create bookmark for each item, incrementing index to maintain order
          // If dragged from a tab, associate the tab with the new bookmark
          for (const item of urlItems)
          {
            if (item.url)
            {
              const result = await createBookmark(parentId, item.url.title || item.url.url, item.url.url, index);
              if (result.node && item.tab?.tabId)
              {
                await associateExistingTab(item.tab.tabId, result.node.id, targetSpace?.id);
              }
              if (index !== undefined) index++;
            }
          }
          setWasValidDrop(true);
          break;
        }

        case DragFormat.TAB_GROUP:
        {
          // Tab group dropped - create folder with all group's tabs as bookmarks
          const primaryItem = getPrimaryItem(dragData);
          if (!primaryItem?.tabGroup) return;

          const groupId = primaryItem.tabGroup.groupId;
          const folderName = primaryItem.tabGroup.title || 'Unnamed Group';

          // Get tabs in the group
          const groupTabs = await chrome.tabs.query({ groupId });

          // Determine where to create the folder
          let parentId: string;
          let index: number | undefined;

          if (position === 'into' && dropData.isFolder)
          {
            parentId = targetId;
            const children = await new Promise<chrome.bookmarks.BookmarkTreeNode[]>((resolve) =>
            {
              chrome.bookmarks.getChildren(targetId, (res) => resolve(res || []));
            });
            index = children.length;
          }
          else if (position === 'intoFirst')
          {
            parentId = targetId;
            index = 0;
          }
          else
          {
            const targetBookmark = await getBookmark(targetId);
            if (targetBookmark?.parentId !== undefined && targetBookmark.index !== undefined)
            {
              parentId = targetBookmark.parentId;
              index = position === 'before' ? targetBookmark.index : targetBookmark.index + 1;
            }
            else
            {
              parentId = targetId;
            }
          }

          // Use shared utility to save tab group as bookmark folder
          const result = await saveTabGroupAsBookmarkFolder(parentId, folderName, groupTabs, index);
          if (result.success)
          {
            setWasValidDrop(true);
          }
          break;
        }
      }
    }
    catch (error)
    {
      console.error('Bookmark drop operation failed:', error);
    }
  }, [bookmarks, spaceFolder, getSelectedItems, moveBookmark, expandedState, setExpandedState,
    clearSelection, setWasValidDrop, getBookmark, createBookmark, associateExistingTab,
    findSpaceForFolder]);

  // Register drop handler
  useEffect(() =>
  {
    registerDropHandler('bookmarkTree', handleBookmarkDrop);
    return () => unregisterDropHandler('bookmarkTree');
  }, [registerDropHandler, unregisterDropHandler, handleBookmarkDrop]);

  // Helper to find a bookmark node by ID in the tree
  const findBookmarkById = useCallback((
    nodes: chrome.bookmarks.BookmarkTreeNode[],
    id: string
  ): chrome.bookmarks.BookmarkTreeNode | null =>
  {
    for (const node of nodes)
    {
      if (node.id === id) return node;
      if (node.children)
      {
        const found = findBookmarkById(node.children, id);
        if (found) return found;
      }
    }
    return null;
  }, []);

  // Drag items provider - builds multi-item DragData from selection
  const getDragItems = useCallback((draggedId: string | number): DragItem[] =>
  {
    const selectedItems = getSelectedItems();
    const draggedIdStr = String(draggedId).replace('bookmark-', '');

    // Check if dragged item is in selection
    const isInSelection = selectedItems.some(item => item.id === draggedIdStr);

    if (isInSelection && selectedItems.length > 1)
    {
      // Multi-drag: build DragItems for all selected
      return selectedItems
        .map(item =>
        {
          const node = findBookmarkById(bookmarks, item.id);
          if (node)
          {
            return createBookmarkDragItem(
              node.id,
              !node.url,  // isFolder
              node.title,
              node.url,
              node.parentId
            );
          }
          return null;
        })
        .filter((item): item is DragItem => item !== null);
    }

    // Single drag: return empty array to use fallback from useDraggable data
    return [];
  }, [getSelectedItems, bookmarks, findBookmarkById]);

  // Register drag items provider for bookmarkTree zone
  useEffect(() =>
  {
    registerDragItemsProvider('bookmarkTree', getDragItems);
    return () => unregisterDragItemsProvider('bookmarkTree');
  }, [registerDragItemsProvider, unregisterDragItemsProvider, getDragItems]);

  // Auto-expand collapsed folders when hovering over them during internal DnD
  useEffect(() =>
  {
    // Only handle bookmark IDs - don't interfere with other zones' timers
    const isBookmarkZoneId = typeof overId === 'string' && overId.startsWith('bookmark-');

    if (!overId || !dropPosition)
    {
      // Only clear timer if we were handling a bookmark zone ID (or no ID at all)
      if (!overId || isBookmarkZoneId)
      {
        clearAutoExpandTimer();
      }
      return;
    }

    // Ignore IDs from other zones
    if (!isBookmarkZoneId)
    {
      return;
    }

    // Check if hovering over a collapsed folder with 'into' position
    // overId format for bookmarks: "bookmark-{id}"
    const bookmarkId = overId.replace('bookmark-', '');
    const node = findNode(bookmarkId);

    // Check if it's a folder (has children array or no url)
    const isFolder = node && (node.children !== undefined || !node.url);
    const isExpanded = expandedState[bookmarkId];

    if (isFolder && !isExpanded && dropPosition === 'into')
    {
      setAutoExpandTimer(overId, () =>
      {
        setExpandedState(prev => prev[bookmarkId] ? prev : { ...prev, [bookmarkId]: true });
      });
      return;
    }

    clearAutoExpandTimer();
  }, [overId, dropPosition, expandedState, findNode, setAutoExpandTimer, clearAutoExpandTimer, setExpandedState]);

  const hasVisibleBookmarks = visibleBookmarks.length > 0;

  // Show message if space folder is missing
  if (isSpaceFolderMissing)
  {
    return (
      <>
        <div className="p-4 text-gray-500 dark:text-gray-400">
          <span>Folder "{activeSpace?.bookmarkFolderPath}" not found. </span>
          <button
            className="text-blue-500 hover:text-blue-600 dark:text-blue-400 dark:hover:text-blue-300 underline"
            onClick={() => setShowSpaceFolderPicker(true)}
          >
            Pick new folder
          </button>
        </div>
        <FolderPickerDialog
          isOpen={showSpaceFolderPicker}
          title="Select Bookmark Folder"
          onSelect={handleSpaceFolderSelected}
          onClose={() => setShowSpaceFolderPicker(false)}
        />
      </>
    );
  }

  return (
    <>
      <div ref={bookmarkContainerRef} data-dnd-zone="bookmarkTree">
        {visibleBookmarks.map((node) =>
        {
          const itemIndex = flatVisibleBookmarkItems.findIndex(i => i.id === node.id);
          const selectionItem: SelectionItem = {
            id: node.id,
            type: !node.url ? 'folder' : 'bookmark',
            index: itemIndex
          };
          return (
            <BookmarkItem
              key={node.id}
              node={node}
              depth={0}
              expandedState={expandedState}
              toggleFolder={toggleFolder}
              onRemove={handleDeleteSelectedBookmarks}
              onEdit={setEditingNode}
              onCreateFolder={handleCreateFolder}
              onCreateBookmark={handleCreateBookmark}
              onSort={sortBookmarks}
              onDuplicate={handleDuplicateBookmark}
              onExpandAll={handleExpandAll}
              onPin={handlePinSelectedBookmarks}
              globalDragActive={!!unifiedActiveId}
              isMultiDrag={isMultiDrag}
              activeId={activeId}
              dropTargetId={dropTargetId}
              dropPosition={dropPosition}
              bookmarkOpenMode={bookmarkOpenMode}
              arcSingleClickOpensTab={arcSingleClickOpensTab}
              arcShowTabTitleWhenDrifted={arcShowTabTitleWhenDrifted}
              isLoaded={isBookmarkLoaded(node.id)}
              isAudible={isBookmarkAudible(node.id)}
              isActive={isBookmarkActive(node.id)}
              isDrifted={node.url ? isBookmarkDrifted(node.id, node.url) : false}
              liveTitle={getBookmarkLiveTitle(node.id)}
              isSelected={isBookmarkSelected(node.id)}
              checkIsLoaded={isBookmarkLoaded}
              checkIsAudible={isBookmarkAudible}
              checkIsActive={isBookmarkActive}
              checkIsDrifted={isBookmarkDrifted}
              getLiveTitle={getBookmarkLiveTitle}
              onOpenBookmark={(bookmarkId, url) => openBookmarkTab(bookmarkId, url, activeSpace?.id)}
              onCloseBookmark={handleCloseBookmarkTab}
              onResetBookmark={(bookmarkId, savedUrl) => { void resetBookmarkTab(bookmarkId, savedUrl); }}
              onReplaceBookmarkWithCurrent={handleReplaceBookmarkWithCurrent}
              onOpenAsTabGroup={!useSpaces ? handleOpenAsTabGroup : undefined}
              onOpenAllTabs={handleOpenAllTabs}
              onOpenAllTabsInNewWindow={handleOpenAllTabsInNewWindow}
              onMoveToSpace={useSpaces ? openMoveToSpaceDialog : undefined}
              onMoveToTabs={deassociateBookmarkTab}
              onMoveBookmark={openMoveBookmarkDialog}
              getMatchingSpace={getMatchingSpace}
              externalDropTarget={effectiveExternalDropTarget}
              onSelectionClick={(e) => handleSelectionClick(selectionItem, e)}
              onSelectionContextMenu={() => handleSelectionContextMenu(selectionItem)}
              selectionCount={selectionCount}
              checkIsSelected={isBookmarkSelected}
              getSelectionItem={(id, isFolder) =>
              {
                const idx = flatVisibleBookmarkItems.findIndex(i => i.id === id);
                return { id, type: isFolder ? 'folder' : 'bookmark', index: idx };
              }}
              onChildSelectionClick={handleSelectionClick}
              onChildSelectionContextMenu={handleSelectionContextMenu}
              onOpenInNewTabs={handleOpenSelectedInNewTabs}
              onOpenInNewWindow={handleOpenSelectedInNewWindow}
              onMoveSelectedBookmarks={openMoveSelectedBookmarksDialog}
              onMoveSelectedToSpace={useSpaces ? openMoveSelectedToSpaceDialog : undefined}
              hasSelectedBookmarks={hasSelectedBookmarks()}
              allSelectedAreLive={areAllSelectedBookmarksLive()}
              onCloseSelectedBookmarks={handleCloseSelectedBookmarks}
              onCopyUrl={handleCopyUrl}
              onCopyUrls={handleCopyUrls}
              windowId={windowId ?? undefined}
            />
          );
        })}

        {/* Empty filter results message */}
        {hasFilters && !hasVisibleBookmarks && (
          <div className="p-4 text-gray-500 dark:text-gray-400 text-center">
            {filterText.trim()
              ? `No bookmarks match "${filterText}"`
              : 'No loaded tabs found'}
          </div>
        )}

      </div>

      {/* Error message */}
      {error && (
        <p className="text-red-500 text-sm px-2 py-1 text-center">{error}</p>
      )}

      {/* Separator - only show when there are visible bookmarks */}
      {hasVisibleBookmarks && (
        <div className="border-t border-gray-200 dark:border-gray-700 my-2" />
      )}

      <BookmarkEditModal
        isOpen={editingNode !== null || creatingBookmarkParentId !== null}
        node={editingNode}
        createInParentId={creatingBookmarkParentId}
        onSave={handleSaveBookmark}
        onCreate={async (parentId, title, url) => {
          const { node: newNode, error } = await createBookmark(parentId, title, url);
          if (error)
          {
            return error;  // Return error to modal for display
          }
          if (newNode)
          {
            // Auto-expand parent folder to show the new bookmark
            setExpandedState(prev => ({ ...prev, [parentId]: true }));
            // Scroll to the new bookmark after DOM updates
            scrollToBookmark(newNode.id);
          }
          return null;  // Success
        }}
        onClose={() => {
          setEditingNode(null);
          setCreatingBookmarkParentId(null);
        }}
      />

      <BookmarkCreateFolderModal
        isOpen={creatingFolderParentId !== null}
        parentId={creatingFolderParentId}
        onSave={(parentId, title) => {
          createFolder(parentId, title, (newNode) => {
            // Auto-expand parent folder to show the new folder
            setExpandedState(prev => ({ ...prev, [parentId]: true }));
            // Scroll to the new folder after DOM updates
            scrollToBookmark(newNode.id);
          });
        }}
        onClose={() => setCreatingFolderParentId(null)}
      />

      <SpaceNavigatorDialog
        isOpen={moveToSpaceDialog.isOpen}
        onClose={closeMoveToSpaceDialog}
        title={moveToSpaceDialog.isMulti
          ? "Move Bookmarks to Space"
          : moveToSpaceDialog.isFolder
            ? "Move Folder to Space"
            : "Move Bookmark to Space"}
        hideAllSpace
        excludeSpaceId={activeSpace?.id}
        requireBookmarkFolder
        onSelectSpace={handleMoveBookmarkToSpace}
        showCurrentIndicator={false}
      />

      <FolderPickerDialog
        isOpen={moveBookmarkDialog.isOpen}
        title={moveBookmarkDialog.isFolder ? "Move Folder to..." : "Move Bookmark to..."}
        onSelect={handleMoveBookmarkToFolder}
        onClose={closeMoveBookmarkDialog}
        defaultFolderId={moveBookmarkDialog.parentFolderId ?? undefined}
      />

      <FolderPickerDialog
        isOpen={moveMultiBookmarkDialog.isOpen}
        title="Move to..."
        onSelect={handleMoveSelectedBookmarksToFolder}
        onClose={() => setMoveMultiBookmarkDialog({ isOpen: false })}
      />

    </>
  );
};
