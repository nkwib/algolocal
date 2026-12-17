/**
 * Stats 页上的「题型强度」卡片。
 *
 * 读本地 attempt 事件，用 decayed-Beta 模型算每个 tag 当前还能想起的概率。
 * 这不是准确率：同样的通过率，隔了两个月没碰的强度一定更低。
 */
import { useMemo } from 'react';
import { Badge, Group, Paper, Progress, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconActivityHeartbeat } from '@tabler/icons-react';
import { useTranslation } from '../contexts/I18nContext';
import { usePracticeStatsVersion } from '../hooks/usePracticeStatsVersion';
import { computePatternMastery, type MasteryProblemLite } from '../lib/mastery/model';
import { loadPracticeAttemptEvents } from '../lib/practiceStats';

const MAX_ROWS = 6;

export function PatternStrengthCard({ problems }: { problems: MasteryProblemLite[] }) {
  const { t } = useTranslation();
  const version = usePracticeStatsVersion();

  const rows = useMemo(() => {
    const mastery = computePatternMastery(loadPracticeAttemptEvents(), problems, { nowMs: Date.now() });
    return mastery.filter((item) => item.evidence > 0).slice(0, MAX_ROWS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, problems]);

  const tagLabel = (tag: string): string => {
    const key = `tags.${tag}`;
    const translated = t(key);
    return translated !== key ? translated : tag;
  };

  return (
    <Paper withBorder p="md" radius="md" mb="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group gap={6} mb="xs">
        <ThemeIcon size="sm" variant="light" color="cyan">
          <IconActivityHeartbeat size={14} />
        </ThemeIcon>
        <Title order={5}>{t('mastery.cardTitle')}</Title>
      </Group>

      {rows.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t('mastery.empty')}
        </Text>
      ) : (
        <Stack gap={8}>
          {rows.map((row) => (
            <div key={row.tag}>
              <Group justify="space-between" gap={6} mb={2}>
                <Group gap={6}>
                  <Text size="xs" fw={500}>
                    {tagLabel(row.tag)}
                  </Text>
                  {row.mastered && (
                    <Badge size="xs" variant="light" color="teal">
                      {t('mastery.mastered')}
                    </Badge>
                  )}
                </Group>
                <Text size="xs" c="dimmed" ff="monospace">
                  {Math.round(row.pRecall * 100)}%
                </Text>
              </Group>
              <Progress
                value={row.pRecall * 100}
                size="sm"
                color={row.mastered ? 'teal' : 'cyan'}
                aria-label={`${tagLabel(row.tag)} ${Math.round(row.pRecall * 100)}%`}
              />
            </div>
          ))}
        </Stack>
      )}
    </Paper>
  );
}
