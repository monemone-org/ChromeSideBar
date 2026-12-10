import { Settings, Volume2, ChevronDown, X, Save, Clock, Bookmark, Trash2, RotateCcwSquare, RotateCwSquare, HelpCircle, Search } from 'lucide-react';
import React, { forwardRef, useState, useRef, useEffect, useCallback } from 'react';
import * as DropdownMenu from './menu/DropdownMenu';
import { useShowActiveTab } from '../hooks/useFollowActiveTab';
import { useSpacesContext } from '../contexts/SpacesContext';
import { tabHistoryManagerProxy } from '../managers/proxies/tabHistoryManagerProxy';
import { TabHistoryItem } from '../managers/shared/tabHistoryManagerApi';
import { TAB_HISTORY_HOLD_MS } from '../utils/tabHistoryHold';
import { AUDIO_BUTTON_HOLD_MS } from '../utils/audioButtonHold';

interface ToolbarProps
{
  filterLiveTabsActive: boolean;
  onFilterLiveTabsToggle: () => void;
  onAudioDialogOpen: () => void;
  // When defined, enables long-press mode: quick click jumps to the latest audio tab, hold opens the list
  onAudioTabJump?: () => void;
  onMenuToggle: () => void;
  menuButtonRef: React.RefObject<HTMLButtonElement>;
  audioButtonRef?: React.RefObject<HTMLButtonElement>;
  // Text filter props
  filterText: string;
  onFilterTextChange: (text: string) => void;
  savedFilters: string[];
  recentFilters: string[];
  onSaveFilter: (text: string) => void;
  onDeleteSavedFilter: (text: string) => void;
  onApplyFilter: (text: string) => void;
  onUpdateRecent?: (text: string, existingEntry?: string) => void;
  onShowToast?: (message: string) => void;
  showFilterArea?: boolean;
  onToggleFilterArea?: () => void;
  hasUnreadNews?: boolean;
}


// Custom icon for the "show active tab" button: indented tree rows with a
// gutter arrow pointing at the active child row. Same 24x24 stroke-2 rounded
// style as the lucide icons around it (design notes in docs/features/033).
const TreeGutterIcon = ({ size = 16 }: { size?: number }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M4 5h16" />
    <path d="M11 12h9" />
    <path d="M11 19h9" />
    <path d="M3 12h3" />
    <path d="m4.5 9.5 2.5 2.5-2.5 2.5" />
  </svg>
);

const DEBOUNCE_MS = 300;

export const Toolbar = forwardRef<HTMLButtonElement, ToolbarProps>(({
  filterLiveTabsActive,
  onFilterLiveTabsToggle,
  onAudioDialogOpen,
  onAudioTabJump,
  onMenuToggle,
  menuButtonRef,
  audioButtonRef,
  filterText,
  onFilterTextChange,
  savedFilters,
  recentFilters,
  onSaveFilter,
  onDeleteSavedFilter,
  onApplyFilter,
  onUpdateRecent,
  onShowToast,
  showFilterArea = false,
  onToggleFilterArea,
  hasUnreadNews = false,
}, _ref) =>
{
  const activeButtonClass = 'bg-blue-100 dark:bg-blue-900 text-blue-600 dark:text-blue-400 active:bg-blue-200 dark:active:bg-blue-800';
  const inactiveButtonClass = 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-100 hover:bg-gray-200 dark:hover:bg-gray-700 active:bg-gray-300 dark:active:bg-gray-500';

  // "Show active tab" button: switch to the active tab's space and scroll to it
  const showActiveTab = useShowActiveTab();

  // This sidebar's own window. Every tab-history call names it explicitly, so
  // background never has to guess which window the request came from.
  const { windowId } = useSpacesContext();

  // Tab history navigation shortcuts
  const [prevTabShortcut, setPrevTabShortcut] = useState<string>('');
  const [nextTabShortcut, setNextTabShortcut] = useState<string>('');

  // Tab history dropdown state. The row type is the manager's own
  // TabHistoryItem, so the dropdown and getHistoryDetails share one
  // declaration instead of two copies that can drift.
  const [historyDropdown, setHistoryDropdown] = useState<'prev' | 'next' | null>(null);
  const [historyBefore, setHistoryBefore] = useState<TabHistoryItem[]>([]);
  const [historyAfter, setHistoryAfter] = useState<TabHistoryItem[]>([]);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);

  // Long-press state for the audio button (used when onAudioTabJump is provided)
  const audioHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioIsLongPressRef = useRef(false);

  const handleAudioMouseDown = useCallback((e: React.MouseEvent) =>
  {
    if (e.button !== 0 || !onAudioTabJump) return;
    audioIsLongPressRef.current = false;
    audioHoldTimerRef.current = setTimeout(() =>
    {
      audioIsLongPressRef.current = true;
      onAudioDialogOpen();
    }, AUDIO_BUTTON_HOLD_MS);
  }, [onAudioDialogOpen, onAudioTabJump]);

  const handleAudioMouseUp = useCallback(() =>
  {
    if (!onAudioTabJump) return;
    if (audioHoldTimerRef.current)
    {
      clearTimeout(audioHoldTimerRef.current);
      audioHoldTimerRef.current = null;
    }
    if (!audioIsLongPressRef.current)
    {
      onAudioTabJump();
    }
  }, [onAudioTabJump]);

  const handleAudioMouseLeave = useCallback(() =>
  {
    if (audioHoldTimerRef.current)
    {
      clearTimeout(audioHoldTimerRef.current);
      audioHoldTimerRef.current = null;
    }
  }, []);

  useEffect(() =>
  {
    chrome.commands.getAll((commands) =>
    {
      for (const cmd of commands)
      {
        if (cmd.name === 'prev-used-tab' && cmd.shortcut)
        {
          setPrevTabShortcut(cmd.shortcut);
        }
        else if (cmd.name === 'next-used-tab' && cmd.shortcut)
        {
          setNextTabShortcut(cmd.shortcut);
        }
      }
    });
  }, []);

  // Tab history navigation handlers
  const handlePrevUsedTab = useCallback(() =>
  {
    if (windowId === null) return;
    tabHistoryManagerProxy.navigate(windowId, -1);
  }, [windowId]);

  const handleNextUsedTab = useCallback(() =>
  {
    if (windowId === null) return;
    tabHistoryManagerProxy.navigate(windowId, 1);
  }, [windowId]);

  // Fetch tab history for dropdown
  const fetchTabHistory = useCallback(async () =>
  {
    if (windowId === null) return;
    const details = await tabHistoryManagerProxy.getHistoryDetails(windowId);
    setHistoryBefore(details.before || []);
    setHistoryAfter(details.after || []);
  }, [windowId]);

  // Handle click-and-hold for history dropdown
  const handleHistoryMouseDown = useCallback((direction: 'prev' | 'next') =>
  {
    // If dropdown is already showing, dismiss it and don't start timer
    // (similar to Chrome's back/forward buttons behavior)
    if (historyDropdown !== null)
    {
      setHistoryDropdown(null);
      return;
    }

    // Clear any existing timer
    if (holdTimerRef.current)
    {
      clearTimeout(holdTimerRef.current);
    }

    // Start hold timer (TAB_HISTORY_HOLD_MS, 300ms, to show dropdown)
    holdTimerRef.current = setTimeout(() =>
    {
      fetchTabHistory();
      setHistoryDropdown(direction);
      holdTimerRef.current = null;
    }, TAB_HISTORY_HOLD_MS);
  }, [fetchTabHistory, historyDropdown]);

  const handleHistoryMouseUp = useCallback((direction: 'prev' | 'next') =>
  {
    // If timer is still running, it was a quick click - navigate
    if (holdTimerRef.current)
    {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
      if (direction === 'prev')
      {
        handlePrevUsedTab();
      }
      else
      {
        handleNextUsedTab();
      }
    }
    // If timer already fired or dropdown was just dismissed - don't navigate
  }, [handlePrevUsedTab, handleNextUsedTab]);

  const handleHistoryMouseLeave = useCallback(() =>
  {
    // Cancel hold timer if mouse leaves before it fires
    if (holdTimerRef.current)
    {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  // Navigate to specific history item
  const handleHistoryItemClick = useCallback((index: number) =>
  {
    if (windowId !== null)
    {
      tabHistoryManagerProxy.navigateToIndex(windowId, index);
    }
    setHistoryDropdown(null);
  }, [windowId]);

  // DropdownMenu handles click-outside and escape key automatically

  const [showDropdown, setShowDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const dropdownButtonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Syntax help popover state
  const [showSyntaxHelp, setShowSyntaxHelp] = useState(false);
  const syntaxHelpRef = useRef<HTMLDivElement>(null);
  const syntaxHelpButtonRef = useRef<HTMLButtonElement>(null);

  // Local input value for immediate display (debounced before filtering)
  const [inputValue, setInputValue] = useState(filterText);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track current session's recent entry (for updating instead of adding new)
  const [sessionRecentEntry, setSessionRecentEntry] = useState<string | null>(null);

  // Sync inputValue when filterText changes externally (e.g., from selecting a filter)
  useEffect(() =>
  {
    setInputValue(filterText);
  }, [filterText]);

  // Debounced filter change
  const handleInputChange = useCallback((value: string) =>
  {
    const oldValue = inputValue.trim();
    const newValue = value.trim();

    // Detect "select all and clear/replace" pattern:
    // If old value had meaningful content (3+ chars) and is being cleared or replaced
    const hadMeaningfulContent = oldValue.length >= 3;
    const isCleared = newValue.length === 0;
    const isReplacement = newValue.length > 0 &&
      newValue.length <= 2 &&
      !oldValue.toLowerCase().startsWith(newValue.toLowerCase());

    // If clearing or replacing meaningful content, save the old search first
    if (hadMeaningfulContent && (isCleared || isReplacement) && onUpdateRecent)
    {
      onUpdateRecent(oldValue, sessionRecentEntry ?? undefined);
      setSessionRecentEntry(null); // Start fresh session
    }

    setInputValue(value);

    // Clear existing timer
    if (debounceTimerRef.current)
    {
      clearTimeout(debounceTimerRef.current);
    }

    // If cleared completely, reset session and apply immediately
    if (newValue === '')
    {
      setSessionRecentEntry(null);
      onFilterTextChange('');
      return;
    }

    // Debounce the actual filter change
    debounceTimerRef.current = setTimeout(() =>
    {
      onFilterTextChange(value);
    }, DEBOUNCE_MS);
  }, [onFilterTextChange, inputValue, sessionRecentEntry, onUpdateRecent]);

  // Cleanup debounce timer on unmount
  useEffect(() =>
  {
    return () =>
    {
      if (debounceTimerRef.current)
      {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  // Commit current search to recent (on blur or Enter)
  const commitToRecent = useCallback(() =>
  {
    const trimmed = inputValue.trim();
    if (!trimmed || !onUpdateRecent) return;

    // Update existing entry or add new
    onUpdateRecent(trimmed, sessionRecentEntry ?? undefined);
    setSessionRecentEntry(trimmed);
  }, [inputValue, sessionRecentEntry, onUpdateRecent]);

  // Close dropdown when clicking outside or pressing Escape
  useEffect(() =>
  {
    const handleClickOutside = (e: MouseEvent) =>
    {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node) &&
        dropdownButtonRef.current &&
        !dropdownButtonRef.current.contains(e.target as Node)
      )
      {
        setShowDropdown(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) =>
    {
      if (e.key === 'Escape' && showDropdown)
      {
        e.preventDefault();
        setShowDropdown(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () =>
    {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showDropdown]);

  // Close syntax help popover when clicking outside or pressing Escape
  useEffect(() =>
  {
    if (!showSyntaxHelp) return;

    const handleClickOutside = (e: MouseEvent) =>
    {
      if (
        syntaxHelpRef.current &&
        !syntaxHelpRef.current.contains(e.target as Node) &&
        syntaxHelpButtonRef.current &&
        !syntaxHelpButtonRef.current.contains(e.target as Node)
      )
      {
        setShowSyntaxHelp(false);
      }
    };

    const handleEscape = (e: KeyboardEvent) =>
    {
      if (e.key === 'Escape')
      {
        e.preventDefault();
        setShowSyntaxHelp(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () =>
    {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [showSyntaxHelp]);

  const focusInputWithCursorAtEnd = useCallback(() =>
  {
    const input = inputRef.current;
    if (input)
    {
      input.focus();
      // Use setSelectionRange for controlled inputs to avoid fighting with React
      const len = input.value.length;
      input.setSelectionRange(len, len);
    }
  }, []);

  // Move the focus into the search text box when the search bar is shown
  // (the magnifying glass button), so you can type straight away. Only on a
  // change from hidden to shown: a sidebar that opens with the bar already
  // showing leaves the focus where it is.
  const prevShowFilterAreaRef = useRef(showFilterArea);
  useEffect(() =>
  {
    const wasShown = prevShowFilterAreaRef.current;
    prevShowFilterAreaRef.current = showFilterArea;
    if (showFilterArea && !wasShown)
    {
      focusInputWithCursorAtEnd();
    }
  }, [showFilterArea, focusInputWithCursorAtEnd]);

  // Listen for Chrome extension commands directly
  useEffect(() =>
  {
    const handleCommand = (command: string) =>
    {
      if (command === 'focus-filter-input')
      {
        focusInputWithCursorAtEnd();
      }
    };

    chrome.commands.onCommand.addListener(handleCommand);
    return () => chrome.commands.onCommand.removeListener(handleCommand);
  }, [focusInputWithCursorAtEnd]);

  // Handle input keydown for ArrowDown to open dropdown, Enter to commit
  const handleInputKeydown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) =>
  {
    if (e.key === 'ArrowDown')
    {
      e.preventDefault();
      setShowDropdown(true);
    }
    else if (e.key === 'Enter')
    {
      e.preventDefault();
      commitToRecent();
    }
  }, [commitToRecent]);

  // Handle input blur to commit to recent
  const handleInputBlur = useCallback(() =>
  {
    commitToRecent();
  }, [commitToRecent]);

  const handleSaveFilter = () =>
  {
    const trimmed = inputValue.trim();
    if (trimmed && !savedFilters.includes(trimmed))
    {
      onSaveFilter(trimmed);
      onShowToast?.(`"${trimmed}" filter saved`);
    }
  };

  const handleSelectFilter = (text: string) =>
  {
    // Commit current search to recent before switching (if any)
    commitToRecent();

    // Apply the selected filter and start a new session
    onApplyFilter(text);
    setSessionRecentEntry(text);
    setShowDropdown(false);
  };

  const handleClearFilter = () =>
  {
    // Clear debounce timer
    if (debounceTimerRef.current)
    {
      clearTimeout(debounceTimerRef.current);
    }
    setInputValue('');
    setSessionRecentEntry(null);
    onFilterTextChange('');
  };

  const canSave = inputValue.trim() && !savedFilters.includes(inputValue.trim());

  return (
    <div className="flex flex-col border-b border-gray-200 dark:border-gray-700">
      {/* Top row - Filter buttons and settings */}
      <div className="flex items-center justify-between px-2 py-1">
        {/* Left side - Tab history and Filter buttons */}
        <div className="flex items-center gap-1">
          {/* Tab history navigation - Previous */}
          <DropdownMenu.Root
            open={historyDropdown === 'prev'}
            onOpenChange={(open) => !open && setHistoryDropdown(null)}
            anchorRef={prevButtonRef}
          >
            <button
              ref={prevButtonRef}
              onMouseDown={() => handleHistoryMouseDown('prev')}
              onMouseUp={() => handleHistoryMouseUp('prev')}
              onMouseLeave={handleHistoryMouseLeave}
              title={`Previous used tab${prevTabShortcut ? ` (${prevTabShortcut})` : ''}\nHold for history`}
              className={`p-1.5 rounded transition-all duration-150 focus:outline-none ${
                historyDropdown === 'prev' ? activeButtonClass : inactiveButtonClass
              }`}
            >
              <RotateCcwSquare size={16} className="-rotate-90" />
            </button>

            {/* data-testid hooks: read by the in-panel test runner's C.2g (src/tests/inpanel) */}
            <DropdownMenu.Content className="min-w-48 max-w-72 max-h-64 overflow-y-auto" data-testid="tab-history-dropdown-prev">
              {historyBefore.length > 0 ? (
                historyBefore.map((item) => (
                  <DropdownMenu.Item
                    key={item.tabId}
                    onSelect={() => handleHistoryItemClick(item.index)}
                    data-testid="tab-history-row"
                  >
                    {item.favIconUrl ? (
                      <img src={item.favIconUrl} alt="" className="w-4 h-4 flex-shrink-0 mr-2" />
                    ) : (
                      <div className="w-4 h-4 flex-shrink-0 bg-gray-300 dark:bg-gray-600 rounded mr-2" data-testid="tab-history-favicon-fallback" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </DropdownMenu.Item>
                ))
              ) : (
                <div className="px-3 py-2 text-gray-500 dark:text-gray-400">
                  No previous tabs
                </div>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Root>

          {/* Tab history navigation - Next */}
          <DropdownMenu.Root
            open={historyDropdown === 'next'}
            onOpenChange={(open) => !open && setHistoryDropdown(null)}
            anchorRef={nextButtonRef}
          >
            <button
              ref={nextButtonRef}
              onMouseDown={() => handleHistoryMouseDown('next')}
              onMouseUp={() => handleHistoryMouseUp('next')}
              onMouseLeave={handleHistoryMouseLeave}
              title={`Next used tab${nextTabShortcut ? ` (${nextTabShortcut})` : ''}\nHold for history`}
              className={`p-1.5 rounded transition-all duration-150 focus:outline-none ${
                historyDropdown === 'next' ? activeButtonClass : inactiveButtonClass
              }`}
            >
              <RotateCwSquare size={16} className="rotate-90" />
            </button>

            {/* data-testid hooks: read by the in-panel test runner's C.2g (src/tests/inpanel) */}
            <DropdownMenu.Content className="min-w-48 max-w-72 max-h-64 overflow-y-auto" data-testid="tab-history-dropdown-next">
              {historyAfter.length > 0 ? (
                historyAfter.map((item) => (
                  <DropdownMenu.Item
                    key={item.tabId}
                    onSelect={() => handleHistoryItemClick(item.index)}
                    data-testid="tab-history-row"
                  >
                    {item.favIconUrl ? (
                      <img src={item.favIconUrl} alt="" className="w-4 h-4 flex-shrink-0 mr-2" />
                    ) : (
                      <div className="w-4 h-4 flex-shrink-0 bg-gray-300 dark:bg-gray-600 rounded mr-2" data-testid="tab-history-favicon-fallback" />
                    )}
                    <span className="truncate">{item.title}</span>
                  </DropdownMenu.Item>
                ))
              ) : (
                <div className="px-3 py-2 text-gray-500 dark:text-gray-400">
                  No next tabs
                </div>
              )}
            </DropdownMenu.Content>
          </DropdownMenu.Root>

          {/* Separator */}
          <div className="w-px h-4 bg-gray-300 dark:bg-gray-600 mx-0.5" />

          {/* Audio dialog button */}
          <button
            ref={audioButtonRef}
            onClick={onAudioTabJump ? undefined : onAudioDialogOpen}
            onMouseDown={onAudioTabJump ? handleAudioMouseDown : undefined}
            onMouseUp={onAudioTabJump ? handleAudioMouseUp : undefined}
            onMouseLeave={onAudioTabJump ? handleAudioMouseLeave : undefined}
            title={onAudioTabJump ? 'Click to jump to audio tab · Hold to show list' : 'Show tabs playing audio/video'}
            className={`p-1.5 rounded transition-all duration-150 focus:outline-none ${inactiveButtonClass}`}
          >
            <Volume2 size={16} />
          </button>

          {/* Scroll to active tab button */}
          <button
            onClick={showActiveTab}
            title="Show active tab"
            className={`p-1.5 rounded transition-all duration-150 focus:outline-none ${inactiveButtonClass}`}
          >
            <TreeGutterIcon size={16} />
          </button>

          {/* Separator */}
          <div className="w-px h-4 bg-gray-300 dark:bg-gray-600 mx-0.5" />

          {/* Toggle search bar button */}
          {onToggleFilterArea && (
            <button
              onClick={onToggleFilterArea}
              title={showFilterArea ? "Hide search bar" : "Show search bar"}
              className={`p-1.5 rounded transition-all duration-150 focus:outline-none ${
                showFilterArea ? activeButtonClass : inactiveButtonClass
              }`}
            >
              <Search size={16} />
            </button>
          )}

        </div>

        {/* Right side - Settings gear button */}
        <div className="relative">
          <button
            ref={menuButtonRef}
            onClick={onMenuToggle}
            title="Menu"
            className={`p-1.5 rounded transition-all duration-150 ${inactiveButtonClass}`}
          >
            <Settings size={16} />
          </button>
          {/* Red dot badge for unread news */}
          {hasUnreadNews && (
            <span className="absolute top-0.5 right-0.5 w-2 h-2 bg-red-500 rounded-full pointer-events-none" />
          )}
        </div>
      </div>

      {/* Bottom row - Text filter (conditionally rendered) */}
      {showFilterArea && (
        <>
        <div className="flex items-center gap-1 px-2 pb-1.5">
          <div className="relative flex-1 flex items-center">
            <input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={handleInputKeydown}
              onBlur={handleInputBlur}
              placeholder="Filter by title or URL..."
              className="w-full pl-2 pr-16 py-1 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500"
            />

            {/* Clear button - inside input on right */}
            {inputValue && (
              <button
                onClick={handleClearFilter}
                title="Clear filter"
                className="absolute right-8 p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
              >
                <X size={14} />
              </button>
            )}

            {/* Dropdown button - inside input on right */}
            <button
              ref={dropdownButtonRef}
              onClick={() => setShowDropdown(!showDropdown)}
              title="Saved Filters"
              className="absolute right-1 p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            >
              <ChevronDown size={16} />
            </button>

            {/* Dropdown menu */}
            {showDropdown && (
              <div
                ref={dropdownRef}
                className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 z-50 max-h-64 overflow-y-auto"
              >
                {/* Saved Filters Section */}
                {savedFilters.length > 0 && (
                  <>
                    <div className="px-3 py-1 font-medium text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Bookmark size={12} />
                      Saved Filters
                    </div>
                    {savedFilters.map((filter) => (
                      <div
                        key={`saved-${filter}`}
                        className="flex items-center justify-between px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer group"
                      >
                        <span
                          onClick={() => handleSelectFilter(filter)}
                          className="flex-1 text-gray-700 dark:text-gray-200 truncate"
                        >
                          {filter}
                        </span>
                        <button
                          onClick={(e) =>
                          {
                            e.stopPropagation();
                            onDeleteSavedFilter(filter);
                          }}
                          className="p-0.5 text-gray-400 hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Delete saved filter"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </>
                )}

                {/* Recent Filters Section */}
                {recentFilters.length > 0 && (
                  <>
                    {savedFilters.length > 0 && (
                      <div className="border-t border-gray-200 dark:border-gray-700 my-1" />
                    )}
                    <div className="px-3 py-1 font-medium text-gray-500 dark:text-gray-400 flex items-center gap-1">
                      <Clock size={12} />
                      Recent
                    </div>
                    {recentFilters.map((filter) => (
                      <div
                        key={`recent-${filter}`}
                        onClick={() => handleSelectFilter(filter)}
                        className="px-3 py-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 cursor-pointer"
                      >
                        <span className="text-gray-700 dark:text-gray-200 truncate block">
                          {filter}
                        </span>
                      </div>
                    ))}
                  </>
                )}

                {/* Empty state */}
                {savedFilters.length === 0 && recentFilters.length === 0 && (
                  <div className="px-3 py-2 text-gray-500 dark:text-gray-400 text-center">
                    No saved or recent filters
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Save button */}
          <button
            onClick={handleSaveFilter}
            disabled={!canSave}
            title={canSave ? "Save filter" : inputValue.trim() ? "Already saved" : "Enter filter text first"}
            className={`p-1.5 rounded transition-all duration-150 ${
              canSave
                ? 'text-blue-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/30'
                : 'text-gray-300 dark:text-gray-600'
            }`}
          >
            <Save size={16} />
          </button>

          {/* Syntax help button */}
          <div className="relative">
            <button
              ref={syntaxHelpButtonRef}
              onClick={() => setShowSyntaxHelp(!showSyntaxHelp)}
              title="Search syntax help"
              className="p-1.5 rounded transition-all duration-150 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
            >
              <HelpCircle size={16} />
            </button>

            {/* Syntax help popover */}
            {showSyntaxHelp && (
              <div
                ref={syntaxHelpRef}
                className="absolute right-0 top-full mt-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-2 px-3 z-50 w-56 text-sm"
              >
                <div className="font-medium text-gray-700 dark:text-gray-200 mb-2">Search Syntax</div>
                <div className="space-y-1 text-gray-600 dark:text-gray-400 text-xs">
                  <div className="flex justify-between"><span>space</span><span className="text-gray-500">implicit AND</span></div>
                  <div className="flex justify-between"><span>&&</span><span className="text-gray-500">AND</span></div>
                  <div className="flex justify-between"><span>||</span><span className="text-gray-500">OR</span></div>
                  <div className="flex justify-between"><span>!</span><span className="text-gray-500">NOT</span></div>
                  <div className="flex justify-between"><span>( )</span><span className="text-gray-500">grouping</span></div>
                  <div className="flex justify-between"><span>"..." '...'</span><span className="text-gray-500">exact phrase</span></div>
                </div>
                <div className="border-t border-gray-200 dark:border-gray-700 mt-2 pt-2">
                  <div className="text-gray-500 dark:text-gray-500 text-xs mb-1">Examples:</div>
                  <div className="space-y-0.5 text-gray-600 dark:text-gray-400 text-xs">
                    <div>youtube canada</div>
                    <div>youtube || instagram</div>
                    <div>react !tutorial</div>
                    <div>(a || b) && c</div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Open tabs only checkbox */}
        <label
          className="flex items-center gap-1.5 px-2 pb-1.5 cursor-pointer select-none"
          title="When checked, only shows bookmarks and pinned sites that are currently open in a tab"
        >
          <input
            type="checkbox"
            checked={filterLiveTabsActive}
            onChange={onFilterLiveTabsToggle}
            className="w-3.5 h-3.5 accent-blue-500"
          />
          <span className="text-xs text-gray-500 dark:text-gray-400">With open tabs</span>
        </label>
        </>
      )}
    </div>
  );
});

Toolbar.displayName = 'Toolbar';
