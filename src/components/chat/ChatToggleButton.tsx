import React from 'react';
import { Button } from '@mantine/core';
import { IconMessageCircle } from '@tabler/icons-react';
import { useChatDock } from '../../hooks/useChatDock';

interface ChatToggleButtonProps {
  label: string;
  /** 用户点开对话时回调（关上不触发），页面据此记录 AI 使用 */
  onOpen?: () => void;
}

/** 页头右上角的 AI 对话开关；对话本身（弹窗或侧栏）由 ChatDock 渲染 */
export default function ChatToggleButton({ label, onOpen }: ChatToggleButtonProps) {
  const dock = useChatDock();
  return (
    <Button
      size="xs"
      color="violet"
      variant={dock.open ? 'filled' : 'light'}
      leftSection={<IconMessageCircle size={14} />}
      aria-pressed={dock.open}
      onClick={() => {
        if (dock.open) {
          dock.setOpen(false);
          return;
        }
        dock.setOpen(true);
        onOpen?.();
      }}
    >
      {label}
    </Button>
  );
}
