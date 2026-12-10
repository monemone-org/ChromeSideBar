import React, { ReactNode, useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';
import * as ContextMenu from './menu/ContextMenu';
import { getIndentPadding } from '../utils/indent';

interface SectionHeaderProps
{
  label: string;
  icon?: ReactNode;
  menuContent: ReactNode;
  menuTitle?: string;
  fontSize?: number;  // Optional custom font size in px
  showMenuButton?: boolean;  // Show "..." button (default true). When false, use right-click for menu.
  textClassName?: string;  // Optional custom text color classes (overrides default gray)
  labelClassName?: string;  // Optional extra classes for the label span (e.g. font-bold)
  countText?: string;  // Optional count shown after the label in normal weight, e.g. "(8 tabs)"
  countTitle?: string;  // Tooltip for the count
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  label,
  icon,
  menuContent,
  menuTitle = 'Options',
  fontSize,
  showMenuButton = true,
  textClassName,
  labelClassName,
  countText,
  countTitle,
}) =>
{
  const menuJustClosedRef = useRef(false);

  // Handler for menu button mousedown - detect if menu is open before it closes
  const handleMenuButtonMouseDown = (
    _e: React.MouseEvent<HTMLButtonElement>,
    isMenuOpen: boolean
  ) =>
  {
    if (isMenuOpen)
    {
      menuJustClosedRef.current = true;
    }
  };

  // Handler for menu button click
  const handleMenuButtonClick = (
    e: React.MouseEvent<HTMLButtonElement>,
    openMenu: (x: number, y: number) => void
  ) =>
  {
    e.stopPropagation();
    // If menu was just closed by mousedown, don't reopen
    if (menuJustClosedRef.current)
    {
      menuJustClosedRef.current = false;
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    openMenu(rect.right, rect.bottom);
  };

  const defaultTextColor = 'text-gray-500 dark:text-gray-400';

  // The label, then the optional count. The label truncates and the count
  // keeps its width, so a long name never hides the count. Shared by both
  // layouts below.
  const labelContent = (
    <span className="flex-1 min-w-0 flex items-baseline">
      <span className={`truncate ${labelClassName ?? ''}`}>
        {label}
      </span>
      {countText && (
        <span data-tab-count className="ml-1.5 flex-shrink-0 font-normal" title={countTitle}>
          {countText}
        </span>
      )}
    </span>
  );

  const headerContent = (
    <div
      className={`group relative flex items-center py-1 rounded select-none outline-none border-2 border-transparent ${textClassName ?? defaultTextColor}`}
      style={{
        paddingLeft: `${getIndentPadding(0)}px`,
        paddingRight: '8px',
        ...(fontSize ? { fontSize: `${fontSize}px` } : {})
      }}
    >
      {icon && (
        <span className="flex-shrink-0 mr-1.5 flex items-center">
          {icon}
        </span>
      )}
      {labelContent}
    </div>
  );

  // When showMenuButton is false, use right-click (ContextMenu.Trigger)
  if (!showMenuButton)
  {
    return (
      <ContextMenu.Root>
        <ContextMenu.Trigger asChild>
          {headerContent}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content>
            {menuContent}
          </ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    );
  }

  // When showMenuButton is true, use button click
  return (
    <ContextMenu.Root>
      {({ open: openMenu, isOpen: isMenuOpen }) => (
        <>
          <div
            className={`group relative flex items-center py-1 rounded select-none outline-none border-2 border-transparent ${textClassName ?? defaultTextColor}`}
            style={{
              paddingLeft: `${getIndentPadding(0)}px`,
              paddingRight: '8px',
              ...(fontSize ? { fontSize: `${fontSize}px` } : {})
            }}
          >
            {icon && (
              <span className="flex-shrink-0 mr-1.5 flex items-center">
                {icon}
              </span>
            )}
            {labelContent}
            <button
              onMouseDown={(e) => handleMenuButtonMouseDown(e, isMenuOpen)}
              onClick={(e) => handleMenuButtonClick(e, openMenu)}
              className="p-1 rounded hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400"
              title={menuTitle}
              aria-label={menuTitle}
            >
              <MoreHorizontal size={Math.max(fontSize ?? 14, 14)} />
            </button>
          </div>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              {menuContent}
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </>
      )}
    </ContextMenu.Root>
  );
};
