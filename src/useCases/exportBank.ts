import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

/** 导出：把库中的题目与来源还原成可再导入的题库 JSON。 */
import { QUESTION_BANK_SPEC, QUESTION_BANK_SPEC_VERSION, type QuestionBank } from '@/schemas';
import { db } from '@/db/db';

export interface ExportOptions {
  subjectId?: string;
  /** 只导出已审核的题（默认 false：导出全部，便于备份）。 */
  reviewedOnly?: boolean;
}

export async function exportBank(options: ExportOptions = {}): Promise<QuestionBank> {
  const all = options.subjectId
    ? await db.questions.where('subjectId').equals(options.subjectId).toArray()
    : await db.questions.toArray();

  const questions = all
    .filter((q) => (options.reviewedOnly ? q.reviewStatus === 'reviewed' : true))
    .sort((a, b) => a.id.localeCompare(b.id));

  const sourceIds = new Set(questions.flatMap((q) => q.sourceIds));
  const sourceRows = sourceIds.size > 0 ? await db.sources.bulkGet([...sourceIds]) : [];

  return {
    spec: QUESTION_BANK_SPEC,
    specVersion: QUESTION_BANK_SPEC_VERSION,
    meta: {
      title: options.subjectId ? `${options.subjectId} 题库导出` : 'LawMate 全量题库导出',
      exportedAt: new Date().toISOString(),
      generator: 'lawmate/0.1',
      note: `共 ${questions.length} 题`,
    },
    sources: sourceRows
      .filter((s): s is NonNullable<typeof s> => s !== undefined)
      .map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    questions: questions.map((q) => ({
      id: q.id,
      subjectId: q.subjectId,
      chapterId: q.chapterId,
      type: q.type,
      stem: q.stem,
      options: q.options,
      answerKeys: q.answerKeys,
      // 采分点必须随备份一起走，否则恢复后主观题变成"有题干没评分标准"。
      rubric: q.rubric,
      analysis: q.analysis,
      difficulty: q.difficulty,
      knowledgeIds: q.knowledgeIds,
      sourceIds: q.sourceIds,
      tags: q.tags,
      disputed: q.disputed,
      disputeType: q.disputeType ?? null,
      disputedNote: q.disputedNote,
      status: q.status,
      reviewStatus: q.reviewStatus,
      reviewedAt: q.reviewedAt,
      reviewedBy: q.reviewedBy,
      examProfile: q.examProfile,
      note: q.note,
    })),
  };
}

/** 浏览器下载 JSON 文件。 */
/**
 * 导出 JSON 文件。
 *
 * iOS 的 WKWebView / Safari 里 `<a download>` 对 blob URL 常常没反应（文件既不下也不提示），
 * 所以优先试 Web Share API：能分享文件就弹系统面板，用户可存进「文件」App。
 * 分享不可用（桌面浏览器、旧版安卓）再退回下载链接。
 */
export async function saveJson(
  data: unknown,
  fileName: string,
): Promise<'shared' | 'downloaded' | 'cancelled' | 'saved'> {
  const json = JSON.stringify(data, null, 2);

  /*
   * 原生壳（iOS / Android）里 `<a download>` 对 blob URL 基本无效：
   * WKWebView 不弹任何东西，Android WebView 也只静静地什么都不做。
   * 所以原生壳先写进 App 文档目录（真兜底），再调系统分享面板让用户存到「文件」。
   * 用户即使在分享面板上按取消，沙盒里那份也已经落盘了。
   */
  if (Capacitor.isNativePlatform()) {
    try {
      const path = `fayan-backups/${fileName}`;
      await Filesystem.writeFile({
        path,
        data: json,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      const { uri } = await Filesystem.getUri({ path, directory: Directory.Documents });
      try {
        await Share.share({ title: fileName, url: uri, dialogTitle: '保存备份到「文件」' });
        return 'shared';
      } catch {
        // 用户取消分享：沙盒里已有一份，按「已保存」处理
        return 'saved';
      }
    } catch (error) {
      console.warn('[backup] 沙盒写入失败，退回浏览器下载', error);
    }
  }

  const blob = new Blob([json], { type: 'application/json' });

  // 只在「能分享文件」时走分享路径，否则 navigator.share 只能分享文字，等于把 JSON 丢掉
  const file = new File([blob], fileName, { type: 'application/json' });
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };
  /*
   * 只在 iOS 上弹分享面板。安卓的 Chrome/WebView 也支持 share files，
   * 但那边 `<a download>` 本来就好用（能存进「下载」），多弹一层面板只是多一步。
   */
  const isIOS =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName });
      return 'shared';
    } catch (error) {
      // 用户主动取消分享不算失败，不该再弹下载
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // 其他错误继续走下载兜底
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return 'downloaded';
}

/** 兼容旧调用点：只要下载行为，不关心结果。 */
export function downloadJson(data: unknown, fileName: string): void {
  void saveJson(data, fileName);
}
