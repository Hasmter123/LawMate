/**
 * 知识标准中心与异常待审队列仓储（IndexedDB v6）。
 *
 * 约定：
 * - 所有写入走 `writeAtomically()`；
 * - `upsertAuditQueueItems` 严格保证确定性主键 `${questionId}::${ruleCode}` 幂等，
 *   且当题目的 `questionContentHash` 未变更时，**绝不复活**已 `resolved` / `ignored` 的历史记录。
 */
import type { EntityTable } from 'dexie';

import { db, writeAtomically, type LawMateDB } from '@/db/db';
import type { AuditQueueItem, AuditQueueStatus, KnowledgeStandard, SubjectCode } from '@/schemas';

export async function listKnowledgeStandards(
  filter: { subjectId?: SubjectCode; topic?: string; packId?: string } = {},
  instance: LawMateDB = db,
): Promise<KnowledgeStandard[]> {
  let rows = await instance.knowledge_standards.toArray();
  if (filter.subjectId) rows = rows.filter((r) => r.subjectId === filter.subjectId);
  if (filter.topic) rows = rows.filter((r) => r.topic === filter.topic);
  if (filter.packId) rows = rows.filter((r) => r.packId === filter.packId);
  return rows.sort((a, b) => a.id.localeCompare(b.id));
}

export async function upsertKnowledgeStandards(
  standards: readonly KnowledgeStandard[],
  instance: LawMateDB = db,
): Promise<{ created: number; updated: number }> {
  if (standards.length === 0) return { created: 0, updated: 0 };

  let created = 0;
  let updated = 0;
  await writeAtomically(
    ['knowledge_standards'],
    async () => {
      for (const std of standards) {
        const existing = await instance.knowledge_standards.get(std.id);
        if (existing) {
          await instance.knowledge_standards.put({
            ...std,
            createdAt: existing.createdAt,
          });
          updated += 1;
        } else {
          await instance.knowledge_standards.put(std);
          created += 1;
        }
      }
    },
    instance,
  );
  return { created, updated };
}

/** 按 packId 删除整个标准包（用于安全回滚，不影响用户已派生的 SM-2 记忆卡）。 */
export async function deleteStandardPackById(
  packId: string,
  instance: LawMateDB = db,
): Promise<number> {
  let deleted = 0;
  await writeAtomically(
    ['knowledge_standards'],
    async () => {
      const ids = await instance.knowledge_standards
        .where('packId')
        .equals(packId)
        .primaryKeys();
      deleted = ids.length;
      if (ids.length > 0) {
        await instance.knowledge_standards.bulkDelete(ids);
      }
    },
    instance,
  );
  return deleted;
}

export interface UpsertAuditQueueResult {
  created: number;
  updated: number;
  preservedResolved: number;
  reopened: number;
}

/**
 * 在已有事务内执行确定性幂等写入待审队列（供 `upsertAuditQueueItems` 与 `importBank` 共用）。
 */
export async function upsertAuditQueueInTx(
  table: EntityTable<AuditQueueItem, 'id'>,
  items: readonly AuditQueueItem[],
): Promise<UpsertAuditQueueResult> {
  if (items.length === 0) {
    return { created: 0, updated: 0, preservedResolved: 0, reopened: 0 };
  }

  let created = 0;
  let updated = 0;
  let preservedResolved = 0;
  let reopened = 0;

  for (const incoming of items) {
    const existing = await table.get(incoming.id);
    if (!existing) {
      await table.put(incoming);
      created += 1;
      continue;
    }

    const isClosed = existing.status === 'resolved' || existing.status === 'ignored';
    const sameContent =
      existing.questionContentHash !== '' &&
      existing.questionContentHash === incoming.questionContentHash;

    if (isClosed && sameContent) {
      preservedResolved += 1;
      continue;
    }

    if (isClosed && !sameContent) {
      await table.put({
        ...incoming,
        status: 'open',
        createdAt: existing.createdAt,
        resolvedAt: null,
      });
      reopened += 1;
      continue;
    }

    await table.put({
      ...incoming,
      status: existing.status,
      aiReviewNote: existing.aiReviewNote ?? incoming.aiReviewNote,
      createdAt: existing.createdAt,
      resolvedAt: existing.resolvedAt,
    });
    updated += 1;
  }

  return { created, updated, preservedResolved, reopened };
}

/**
 * 确定性幂等写入待审队列：
 * - 新记录：直接写入；
 * - 已存在且 `status` 为 `resolved` / `ignored`：
 *   - 若 `questionContentHash` 未变 → 保留人工处理结论，不复活（`preservedResolved + 1`）；
 *   - 若 `questionContentHash` 已变（题目被编辑过） → 重新置为 `open`（`reopened + 1`）；
 * - 已存在且仍为 `open` / `ai_queued`：原位更新证据与时间戳，保留 `createdAt` 与已有 `aiReviewNote`。
 */
export async function upsertAuditQueueItems(
  items: readonly AuditQueueItem[],
  instance: LawMateDB = db,
): Promise<UpsertAuditQueueResult> {
  if (items.length === 0) {
    return { created: 0, updated: 0, preservedResolved: 0, reopened: 0 };
  }

  return writeAtomically(
    ['audit_queue'],
    async () => upsertAuditQueueInTx(instance.audit_queue, items),
    instance,
  );
}

export async function updateAuditQueueStatus(
  id: string,
  status: AuditQueueStatus,
  options: { aiReviewNote?: string; now?: number } = {},
  instance: LawMateDB = db,
): Promise<void> {
  const now = options.now ?? Date.now();
  await writeAtomically(
    ['audit_queue'],
    async () => {
      const existing = await instance.audit_queue.get(id);
      if (!existing) return;
      const isClosed = status === 'resolved' || status === 'ignored';
      await instance.audit_queue.put({
        ...existing,
        status,
        aiReviewNote: options.aiReviewNote ?? existing.aiReviewNote,
        updatedAt: now,
        resolvedAt: isClosed ? now : null,
      });
    },
    instance,
  );
}
