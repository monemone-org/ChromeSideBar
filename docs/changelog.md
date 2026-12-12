## Changelog

## 1.0.384

- New: the Space header shows how many tabs are open in the Space, e.g. "Work (8 tabs)", counting both its group's tabs and its open bookmark tabs; turn it off with "Show Tab Count" in the header's "..." menu
- Improved: clicking the search (magnifying glass) button now puts the cursor straight into the search box
- Improved: inactive spaces in the space bar show their emoji in black and white, so the active space stands out
- Improved: the line under the pinned bar is now visible on a coloured Space background
- Fixed: undoing a closed tab after renaming its space now puts the tab back in the renamed space's group, instead of a leftover group with the old name
- Fixed: lower memory and storage use in long sessions - data kept for closed windows and deleted spaces is now cleaned up
- Improved: sorting the Tabs list or closing many tabs at once no longer reloads the list after every tab

## 1.0.372

- Fixed: the icon picker in the Space create/edit dialog no longer stops loading icons after scrolling through a few screens (Iconify rate limit)
- Fixed: closing or moving bookmark tabs while the side panel is closed now updates their bookmark links correctly
- Fixed: renaming a space now renames its tab group in every window, not just the current one
- Fixed: a bookmark tab removed from its group with Chrome's "Remove from group", or moved into another space's group, is now unlinked from the bookmark and shows up as a regular tab
- Fixed: tabs reopened by undo or restored after a Chrome restart now unlink correctly when moved out of their space
- Fixed: deleting a bookmark (or a folder) in Chrome's bookmark manager while its tab is open now keeps the tab as a regular tab, instead of it disappearing from the sidebar
- Fixed: sorting the Tabs list by domain no longer ungroups and regroups tabs, so space groups and bookmark tabs stay intact
- Fixed: occasional "No group with id" error when adding a tab to a space
- New installs get a lighter default space colour tint

## 1.0.350

- New: pinned sites and bookmarks notice when their tab navigates away from the saved URL (Arc style)
  - A bookmark shows a "/" before its title; click the icon or the "/" to go back to the bookmarked URL
  - A pinned site that moves to another site shows that site's icon in its corner; double-click the pin to go back
  - New menu items "Back to Pinned/Bookmarked URL" and "Replace Pinned/Bookmarked URL with Current"
- New: "Show tab title after navigating away" setting (Settings > Behaviour, Arc style) - a bookmark whose tab has left the bookmarked URL shows the page's title instead of the bookmark's name
- Fixed: tab history navigation (including keyboard shortcuts) and audio quick-jump now always take you to the tab, even when "Follow active tab" is Off
- Fixed: "Show active tab" button now works when the active tab is in another space
- Fixed: moving a bookmark to another space's folder now moves its open tab into that space's group too
- Fixed: activating a pinned site's tab no longer switches space when the tab was dragged into a space's group
- Fixed: a tab's space now follows the Chrome group it is actually in, rather than an outdated record
- Fixed: spaces imported from Arc or from an older backup now show their bookmarks straight away, instead of "Folder not found" until Chrome was restarted
- Fixed: a deleted space no longer lingers in the Space Navigator
- Fixed: pin changes made at the same moment as a background icon update are no longer lost

## 1.0.326

- New: "Follow active tab" setting (Settings > Behaviour) - choose whether switching tabs follows the sidebar to the tab's space, scrolls it into view, or does nothing
- New: "Show active tab" toolbar button - jump to the currently active tab on demand

## 1.0.322

- New: Space Navigator (Cmd+Shift+S / Ctrl+Shift+S) - type to search spaces or use 0-9 keys to jump directly
- New: Space colour tints the sidebar background - set intensity in Space settings
- Settings dialog now has Appearance and Behaviour tabs for easier navigation
- Fixed: bookmark folders whose names contain '/' are now matched correctly when linked to a space
- Fixed: renaming a bookmark folder now automatically updates any spaces that link to it
- Fixed: arrow key navigation in Space Navigator scrolls the list to keep the selected item visible
- Fixed: settings menu is now scrollable when the list is long

## 1.0.313

- "Add to Bookmark" remembers the last chosen folder per space - re-opening the picker pre-selects where you last saved
- "Move Bookmark/Folder" picker now pre-selects the bookmark's current parent folder instead of always defaulting to Other Bookmarks
- Bookmark folder expand/collapse state is now persisted across Chrome restarts, per space

## 1.0.307

- "Support Us" menu item in settings dropdown, linking to the GitHub Sponsors page

## 1.0.306

- Audio button quick-jump mode: optional setting to make single click jump to the latest playing tab, with hold to show the full audio list
- Fixed stale tab titles and audible indicators after sidebar reopen
- Fixed auto-scroll not triggering during drag when only the "Tabs" label is visible

## 1.0.303

- Drop tabs onto the bookmark tree to associate them with bookmarks
- "Duplicate" command now uses the tab's current URL instead of the saved URL when the bookmark or pinned site has a live tab

## 1.0.301

- "Email Us" menu item in settings dropdown
- Fixed potential memory leak: stale state cleaned up when browser windows close
- Fixed audible tab indicator not clearing when tab association is removed
- Fixed potential race condition where background handlers could run before extension state was ready

## 1.0.294

- "What's New" and News content now loaded from GitHub Pages instead of GitHub raw URLs
- Persistent tab associations: bookmark and pinned site tab links now survive browser restarts and extension reloads
- "Close and Delete" option in bookmark context menu
- Undo support for closing tabs
- Cleaner search toolbar: filter buttons consolidated into the search bar

## 1.0.281

- Import from Arc Browser: import your pinned sites, spaces, and bookmarks from Arc's `StorableSidebar.json`
- Emoji icons: use any emoji as the icon for spaces and pinned sites
- Custom hex colors for spaces (no longer limited to Chrome's built-in color set)

## 1.0.277

- Option+click on bookmarks and pinned sites opens them in a new tab
- Reduced toast notification size for better readability

## 1.0.275

- Dropping bookmarks/pins with live tabs onto the tab list now moves the existing tab instead of opening a duplicate
- Fixed new tab not assigned to active Space's tab group when no existing group exists (Chrome bug 52949 workaround https://github.com/brave/brave-browser/issues/52949)

## 1.0.272

- Undo support: undo deleting bookmarks, closing tabs, and deleting pinned sites/spaces with a toast notification
- Jump-to-audio-tab keyboard shortcut (Cmd+Shift+A)
- Tab group display order setting with three options
- Fixed audio history tabs not sorted by recency

## 1.0.259

- Drop bookmarks onto the tab list to open them as new tabs
- Fixed shift-click multi-selection not working in some situations

## 1.0.255

- Rewrote drag and drop to support more scenarios: drag multiple items at once, drag tabs/bookmarks to spaces, drag tabs to pin bar, auto-expand folders on hover
- Fixed root folder matching in backup restore using folder IDs instead of names
- Fixed bookmark import/export to support mobile bookmarks

## 1.0.235

- Fixed bookmark folder matching failing on Windows due to case difference in "Other Bookmarks" vs "Other bookmarks"

## 1.0.234

- Arc-style Spaces:
  - Create isolated workspaces linking bookmark folders to Chrome tab groups
  - Switch spaces to show only relevant bookmarks and tabs
  - Customize with icons and colors
  - Drag to reorder spaces
  - Spaces included in import/export
- Audio tabs dropdown:
  - Click the audible filter to see tabs recently playing video/audio
- Multi-selection for tabs and bookmarks
- Space UI improvements:
  - Space color applied to sidebar title header
  - Space indicators shown on linked folders in folder picker
- Fixed used tab history being lost when Chrome suspends the background service worker
- Welcome dialog guides first-time users through key features

## 1.0.149

- Fixed duplicate entries in tab history navigation dropdown

## 1.0.146

- Advanced search syntax: support for `&&` (AND), `||` (OR), `!` (NOT), parentheses for grouping, and quoted strings for exact phrases
- Search bar toggle button in toolbar (search bar hidden by default)

## 1.0.140

- Tab history navigation:
  - Keyboard shortcuts: `Cmd+Shift+<` and `Cmd+Shift+>` to go back/forward
  - Toolbar buttons: Click to navigate, hold to show history dropdown with favicon and title
- Toolbar with filter options:
  - Live tabs filter: Show only bookmarks/pins with open tabs
  - Audible filter: Show only items playing audio
- Tab Search bar:
  - Search by title or URL with saved and recent filters
  - Toggle button in toolbar to show/hide the search bar (hidden by default)
- New context menu actions:
  - Move to New Window (tabs, pinned sites, bookmarks)
  - Close Tabs Before/After/Other Tabs (tabs only)
  - Expand All subfolders (bookmark folders)
- Tooltips on bookmark and tab rows showing title and URL

## 1.0.123

- Arc-style bookmarks now stay local to each window - opening a bookmark in one window won't affect another

## 1.0.116

- Improved Arc-style persistent tab handling: tabs are no longer placed in a special tab group. If session data is lost (e.g. extension reload), persistent tabs now appear as normal tabs instead of being hidden.
- Added "Add to Bookmarks" / "Move to Bookmarks" menu for tabs
- Dragging a tab to bookmarks now auto-associates it as a persistent tab (Arc style)
- Added delete button on bookmark rows
- Fixed context menu dismiss not blocking clicks on underlying elements

## 1.0.111

- Moved "+ New Tab" row to the bottom of the Tabs section
- Added duplicate option for bookmarks and pinned sites in context menu
- Tab groups can now be saved to any bookmark folder, not just "Other Bookmarks"


## 1.0.103

- Arc Style Bookmarks: Bookmarks act as persistent tabs, similar to Arc
- Tab Group Drag-Drop: Reorder groups, move tabs between groups
- Save Tab Group: Save a group as a bookmark folder
- Drag Tab Groups to Bookmarks: Drop a group onto bookmarks to save all tabs as a new folder
- Drag Tabs to Bookmarks: Drop tabs into bookmark folders to create bookmarks
- Full Import/Export: Backup everything as JSON
- Duplicate Tab: Right-click to duplicate tabs
