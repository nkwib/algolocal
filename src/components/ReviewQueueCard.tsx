/**
 * Stats 页上的「复习队列」卡片（v0）。
 *
 * 纯客户端：只读 practice-attempt-events-v1，用 lib/review/queue 的确定性规则
 * 算出到期题型。复习单位是 tag，打开的题是该 tag 下最久没碰过的那道：
 * 换一道同题型的题重做才有迁移价值，盯着同一道题重刷只是背答案。
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconRepeat } from '@tabler/icons-react';
import { useI18n, useTranslation } from '../contexts/I18nContext';
import { loadPracticeAttemptEvents, PRACTICE_STATS_UPDATED_EVENT } from '../lib/practiceStats';
import {
  buildReviewQueue,
  nextReviewAtMs,
  type ReviewProblemLite,
} from '../lib/review/queue';

const STORAGE_KEY = 'practice-attempt-events-v1';
const DAY_MS = 24 * 60 * 60 * 1000;

export function ReviewQueueCard({ problems }: { problems: ReviewProblemLite[] }) {
  const { t } = useTranslation();
  const { locale } = useI18n();
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((v) => v + 1);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) bump();
    };
    window.addEventListener(PRACTICE_STATS_UPDATED_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PRACTICE_STATS_UPDATED_EVENT, bump);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const problemById = useMemo(() => new Map(problems.map((p) => [p.id, p])), [problems]);

  const queue = useMemo(
    () => buildReviewQueue(loadPracticeAttemptEvents(), problems, { nowMs: Date.now() }),
    // version 变化时重算：练习页写完事件后通过事件通知刷新
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, problems]
  );

  const nextInDays = useMemo(() => {
    if (queue.length > 0) return null;
    const next = nextReviewAtMs(loadPracticeAttemptEvents(), problems, { nowMs: Date.now() });
    if (next === null) return null;
    return Math.max(1, Math.ceil((next - Date.now()) / DAY_MS));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, problems, queue.length]);

  const titleOf = (problemId: string): string => {
    const meta = problemById.get(problemId);
    if (!meta) return problemId;
    return meta.title[locale as 'en' | 'zh'] || meta.title.zh || problemId;
  };

  // 与列表页一致：有翻译就用翻译，没有就显示原始 tag
  const tagLabel = (tag: string): string => {
    const key = `tags.${tag}`;
    const translated = t(key);
    return translated !== key ? translated : tag;
  };

  return (
    <Paper withBorder p="md" radius="md" mb="md" style={{ background: 'var(--app-surface-muted)' }}>
      <Group justify="space-between" align="center" mb="xs">
        <Group gap={6}>
          <ThemeIcon size="sm" variant="light" color="indigo">
            <IconRepeat size={14} />
          </ThemeIcon>
          <Title order={5}>{t('review.cardTitle')}</Title>
        </Group>
        {queue.length > 0 && (
          <Badge variant="light" color="indigo" size="sm">
            {queue.length}
          </Badge>
        )}
      </Group>

      {queue.length === 0 ? (
        <Stack gap={2}>
          <Text size="sm" c="dimmed">
            {t('review.empty')}
          </Text>
          {nextInDays !== null && (
            <Text size="xs" c="dimmed">
              {t('review.nextInDays', { days: nextInDays })}
            </Text>
          )}
        </Stack>
      ) : (
        <Stack gap="xs">
          {queue.map((item) => (
            <Group key={item.problemId} justify="space-between" align="center" wrap="nowrap" gap="xs">
              <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
                {item.tags.map((tag) => (
                  <Badge key={tag} variant="light" color={item.lastAttemptPassed ? 'blue' : 'red'} size="sm">
                    {tagLabel(tag)}
                  </Badge>
                ))}
                <Text size="sm" truncate>
                  {titleOf(item.problemId)}
                </Text>
                {!item.lastAttemptPassed && (
                  <Badge variant="outline" color="red" size="xs">
                    {t('review.lastFailed')}
                  </Badge>
                )}
                <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                  {t('review.overdue', { days: item.overdueDays })}
                </Text>
              </Group>
              <Button
                component={Link}
                href={`/problems/${item.problemId}?cold=1`}
                size="xs"
                variant="light"
                color="indigo"
              >
                {t('review.solveButton')}
              </Button>
            </Group>
          ))}
          <Text size="xs" c="dimmed">
            {t('review.hint')}
          </Text>
        </Stack>
      )}
    </Paper>
  );
}
