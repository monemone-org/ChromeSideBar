import { useCallback } from 'react';
import { Globe, Volume2 } from 'lucide-react';
import * as DropdownMenu from './menu/DropdownMenu';
import { useFontSize } from '../contexts/FontSizeContext';
import { spaceTabManagerProxy } from '../managers/proxies/spaceTabManagerProxy';

export interface AudioTabsDropdownProps
{
  playingTabs: chrome.tabs.Tab[];
  historyTabs?: chrome.tabs.Tab[];
}

export const AudioTabsDropdown = ({
  playingTabs,
  historyTabs
}: AudioTabsDropdownProps) =>
{
  const fontSize = useFontSize();

  const handleSelectTab = useCallback(async (tab: chrome.tabs.Tab) =>
  {
    if (tab.id === undefined) return;

    // Activates the tab and switches to its space in one call. This handles
    // tab activation, space lookup, space switching, and history. Background
    // broadcasts the window's new state to update SpacesContext (via
    // spaceTabManagerProxy's mirror), and an explicit tab
    // activation that scrolls the tab (or bookmark) into view
    try
    {
      await spaceTabManagerProxy.setActiveTabAndSpace(tab.id);
    }
    catch { /* The tab may have closed since the list was built */ }
  }, []);

  // Render a tab row as dropdown item
  const renderTabItem = (tab: chrome.tabs.Tab, showSpeakerIcon: boolean) =>
  {
    const icon = tab.favIconUrl ? (
      <img src={tab.favIconUrl} alt="" className="w-4 h-4 flex-shrink-0" />
    ) : (
      <Globe className="w-4 h-4 text-gray-400 flex-shrink-0" />
    );

    return (
      <DropdownMenu.Item
        key={tab.id}
        data-testid="audio-tab-row"
        data-tab-id={tab.id}
        data-playing={showSpeakerIcon}
        onSelect={() => handleSelectTab(tab)}
      >
        {icon}
        <span className="truncate flex-1 ml-2">{tab.title || tab.url}</span>
        {showSpeakerIcon && <Volume2 size={14} className="text-blue-500 flex-shrink-0 ml-2" />}
      </DropdownMenu.Item>
    );
  };

  // Determine what to render
  const hasPlayingTabs = playingTabs.length > 0;
  const hasHistoryTabs = historyTabs && historyTabs.length > 0;

  return (
    <DropdownMenu.Content data-testid="audio-tab-dropdown" className="min-w-48 max-w-72 max-h-64 overflow-y-auto">
      {hasPlayingTabs && (
        playingTabs.map((tab) => renderTabItem(tab, true))
      )}
      {hasHistoryTabs && (
        <>
          {hasPlayingTabs && <DropdownMenu.Separator />}
          <div
            className="px-3 py-1.5 font-medium text-gray-500 dark:text-gray-400"
            style={{ fontSize: fontSize - 1 }}
          >
            Recently played
          </div>
          {historyTabs!.map((tab) => renderTabItem(tab, false))}
        </>
      )}
      {!hasPlayingTabs && !hasHistoryTabs && (
        <div data-testid="audio-tab-empty" className="px-3 py-4 text-center text-gray-500 dark:text-gray-400">
          No audio playing
        </div>
      )}
    </DropdownMenu.Content>
  );
};
