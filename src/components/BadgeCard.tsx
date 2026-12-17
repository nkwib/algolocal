/**
 * Stats 页上的徽章卡片（v0）。
 *
 * 纯客户端：读 practice-attempt-events-v1，用 lib/badges 的确定性规则算认证结果。
 * 徽章不是积分：只展示「已经证明过什么」，没拿到的显示进度，不显示奖励。
 */
import { useMemo } from 'react';
import { Badge, Group, Paper, SimpleGrid, Text, ThemeIcon, Title } from '@mantine/core';
import { IconAward, IconLock } from '@tabler/icons-react';
import { useTranslation } from '../contexts/I18nContext';
import { usePracticeStatsVersion } from '../hooks/usePracticeStatsVersion';
import { computeBadges, type BadgeProblemLite } from '../lib/badges';
import { loadPracticeAttemptEvents } from '../lib/practiceStats';

export function BadgeCard({ problems }: { problems: BadgeProblemLite[] }) {
  const { t } = useTranslation();
  const version = usePracticeStatsVersion();

  const badges = useMemo(
    () => computeBadges(loadPracticeAttemptEvents(), problems),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, problems]
  );

  const earnedCount = badges.filter((badge) => badge.earned).length;

  return (
    <Paper withBorder p="md" radius="md" mb="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group justify="space-between" align="center" mb="xs">
        <Group gap={6}>
          <ThemeIcon size="sm" variant="light" color="yellow">
            <IconAward size={14} />
          </ThemeIcon>
          <Title order={5}>{t('badges.cardTitle')}</Title>
        </Group>
        <Badge variant="light" color="yellow" size="sm">
          {earnedCount} / {badges.length}
        </Badge>
      </Group>

      <SimpleGrid cols={{ base: 2, sm: 3 }} spacing={6}>
        {badges.map((badge) => (
          <Paper
            key={badge.id}
            withBorder
            p={6}
            radius="sm"
            style={{ opacity: badge.earned ? 1 : 0.72, background: 'var(--mantine-color-body)' }}
          >
            <Group gap={6} wrap="nowrap">
              <ThemeIcon
                size="sm"
                variant={badge.earned ? 'light' : 'default'}
                color={badge.earned ? 'yellow' : 'gray'}
              >
                {badge.earned ? <IconAward size={12} /> : <IconLock size={12} />}
              </ThemeIcon>
              <Text size="xs" fw={badge.earned ? 600 : 400} truncate>
                {t(`badges.${badge.id}.title`)}
              </Text>
            </Group>
            {!badge.earned && (
              <Text size="xs" c="dimmed" mt={4}>
                {t('badges.progress', { progress: badge.progress, target: badge.target })}
              </Text>
            )}
          </Paper>
        ))}
      </SimpleGrid>
    </Paper>
  );
}
