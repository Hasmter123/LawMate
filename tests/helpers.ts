/** 测试夹具：只在测试中使用，绝不作为"真实题库"进入应用。 */
export const LAW_MATE_TEST_HELPERS = {
  question(overrides: Partial<Record<string, unknown>> = {}) {
    const now = Date.now();
    return {
      id: 'q_test_0001',
      subjectId: 'criminal-law',
      type: 'single',
      stem: '【测试题】以下哪一项属于犯罪构成要件？',
      options: [
        { key: 'A', text: '犯罪客体' },
        { key: 'B', text: '犯罪动机' },
      ],
      answerKeys: ['A'],
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  },
};
