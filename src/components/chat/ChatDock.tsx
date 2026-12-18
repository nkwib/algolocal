import React, { useCallback, useEffect } from 'react';
import { ActionIcon, AppShell, Group, Modal, Text, Tooltip, useMantineTheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconLayoutSidebarRight,
  IconMessageCircle,
  IconPictureInPicture,
  IconRobot,
  IconX,
} from '@tabler/icons-react';
import { useTranslation } from '../../contexts/I18nContext';
import { useChatDock } from '../../hooks/useChatDock';

interface FloatingLook {
  fabSize: number;
  fabZIndex: number;
  modalSize: string;
  bodyClassName: string;
}

interface ChatDockProps {
  title: string;
  headerExtra?: React.ReactNode;
  /** 用户点开对话时回调（任一模式），切换模式不会再触发 */
  onOpen?: () => void;
  floating: FloatingLook;
  children: React.ReactNode;
}

/**
 * AI 对话的外壳：浮动按钮 + 弹窗，或 AppShell 右侧边栏。
 * 会话状态在调用方的 useChatStream 里，切换模式只是换个容器，对话和进行中的流都还在。
 */
export default function ChatDock({ title, headerExtra, onOpen, floating, children }: ChatDockProps) {
  const { t } = useTranslation();
  const theme = useMantineTheme();
  const dock = useChatDock();
  // 组件只在客户端渲染（dynamic ssr:false），可以首帧就读 matchMedia
  const wide = useMediaQuery(`(min-width: ${theme.breakpoints.md})`, undefined, {
    getInitialValueInEffect: false,
  });
  const docked = dock.mode === 'sidebar' && wide;
  const { setOpen, setDragging, setWidth } = dock;

  // 离开页面（或 drill 锁定把对话卸掉）就收起，下次进来仍然从收起开始
  useEffect(() => () => setOpen(false), [setOpen]);

  useEffect(() => {
    if (!dock.dragging) return;
    const handleMove = (e: MouseEvent) => setWidth(window.innerWidth - e.clientX);
    const handleUp = () => setDragging(false);
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [dock.dragging, setDragging, setWidth]);

  const handleResizeStart = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setDragging(true);
    },
    [setDragging]
  );

  const heading = (
    <Group gap="xs" wrap="nowrap" style={{ minWidth: 0 }}>
      <IconRobot size={22} style={{ flexShrink: 0 }} />
      <Text fw={600} truncate>
        {title}
      </Text>
      {headerExtra}
    </Group>
  );

  return (
    <>
      {!(docked && dock.open) && (
        <Tooltip label={title} position="left">
          <ActionIcon
            size={floating.fabSize}
            radius="xl"
            variant="filled"
            color="violet"
            aria-label={title}
            onClick={() => {
              setOpen(true);
              onOpen?.();
            }}
            style={{
              position: 'fixed',
              bottom: 24,
              right: 24,
              zIndex: floating.fabZIndex,
              boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
            }}
          >
            <IconMessageCircle size={floating.fabSize / 2} />
          </ActionIcon>
        </Tooltip>
      )}

      {docked ? (
        <AppShell.Aside inert={!dock.open} withBorder={false} style={{ flexDirection: 'row' }}>
          <div
            className="app-resizer"
            data-dragging={dock.dragging || undefined}
            onMouseDown={handleResizeStart}
            role="separator"
            aria-orientation="vertical"
            aria-label={t('aiChat.resize')}
          />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <Group
              justify="space-between"
              wrap="nowrap"
              px="sm"
              py={8}
              style={{ borderBottom: '1px solid var(--app-border)', flexShrink: 0 }}
            >
              {heading}
              <Group gap={4} wrap="nowrap">
                <Tooltip label={t('aiChat.floatWindow')}>
                  <ActionIcon variant="subtle" color="gray" aria-label={t('aiChat.floatWindow')} onClick={() => dock.setMode('floating')}>
                    <IconPictureInPicture size={18} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={t('aiChat.close')}>
                  <ActionIcon variant="subtle" color="gray" aria-label={t('aiChat.close')} onClick={() => setOpen(false)}>
                    <IconX size={18} />
                  </ActionIcon>
                </Tooltip>
              </Group>
            </Group>
            {children}
          </div>
        </AppShell.Aside>
      ) : (
        <Modal
          opened={dock.open}
          onClose={() => setOpen(false)}
          // 关闭时不销毁：保留会话，同时 hook 的 abort 只在真正卸载时触发
          keepMounted
          size={floating.modalSize}
          title={
            <Group justify="space-between" wrap="nowrap">
              {heading}
              {wide && (
                <Tooltip label={t('aiChat.dockSidebar')}>
                  <ActionIcon variant="subtle" color="gray" aria-label={t('aiChat.dockSidebar')} onClick={() => dock.setMode('sidebar')}>
                    <IconLayoutSidebarRight size={18} />
                  </ActionIcon>
                </Tooltip>
              )}
            </Group>
          }
          styles={{ title: { flex: 1, minWidth: 0 } }}
          classNames={{ body: floating.bodyClassName, content: 'compose-modal-content' }}
        >
          {children}
        </Modal>
      )}
    </>
  );
}
