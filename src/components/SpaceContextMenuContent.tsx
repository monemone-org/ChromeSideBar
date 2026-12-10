import React from 'react';
import * as ContextMenu from './menu/ContextMenu';
import { Pencil, X, Trash2, Check } from 'lucide-react';

interface SpaceContextMenuContentProps
{
  isAllSpace: boolean;
  onEdit?: () => void;
  onDelete?: () => void;
  onCloseAllTabs?: () => void;
  // "Show Tab Count" toggle - only shown when onToggleTabCount is passed (the
  // Space header's menu, where the count is drawn; not the space bar's)
  showTabCount?: boolean;
  onToggleTabCount?: () => void;
}

export const SpaceContextMenuContent: React.FC<SpaceContextMenuContentProps> = ({
  isAllSpace,
  onEdit,
  onDelete,
  onCloseAllTabs,
  showTabCount,
  onToggleTabCount,
}) =>
{
  // The toggle and its separator, with a check mark while the count is shown
  const tabCountItem = onToggleTabCount && (
    <>
      <ContextMenu.Item onSelect={onToggleTabCount}>
        {showTabCount
          ? <Check size={14} className="mr-2 flex-shrink-0" />
          : <span className="w-[14px] mr-2 flex-shrink-0" />}
        Show Tab Count
      </ContextMenu.Item>
      <ContextMenu.Separator />
    </>
  );

  if (isAllSpace)
  {
    return (
      <>
        {tabCountItem}
        <ContextMenu.Item onSelect={onCloseAllTabs}>
          <X size={14} className="mr-2 flex-shrink-0" /> Close All Tabs
        </ContextMenu.Item>
      </>
    );
  }

  return (
    <>
      {tabCountItem}
      <ContextMenu.Item onSelect={onEdit}>
        <Pencil size={14} className="mr-2 flex-shrink-0" /> Edit...
      </ContextMenu.Item>

      <ContextMenu.Separator />

      <ContextMenu.Item onSelect={onCloseAllTabs}>
        <X size={14} className="mr-2 flex-shrink-0" /> Close All Tabs In Space
      </ContextMenu.Item>

      <ContextMenu.Separator />

      <ContextMenu.Item danger onSelect={onDelete}>
        <Trash2 size={14} className="mr-2 flex-shrink-0" /> Delete
      </ContextMenu.Item>
    </>
  );
};
