import {
  scoreQuestion,
  scoreExam,
  shuffleIndices,
  isExamQuestionType,
  EXAM_QUESTION_TYPES,
  type ExamOptionLike,
  type ExamQuestionLike,
} from './exam';

const single = (isCorrect: boolean, text = isCorrect ? 'درست' : 'غلط'): ExamOptionLike => ({
  text,
  isCorrect,
});

describe('isExamQuestionType', () => {
  it('accepts every supported type', () => {
    for (const type of EXAM_QUESTION_TYPES) {
      expect(isExamQuestionType(type)).toBe(true);
    }
  });

  it('rejects unknown values', () => {
    expect(isExamQuestionType('other')).toBe(false);
    expect(isExamQuestionType(undefined)).toBe(false);
    expect(isExamQuestionType(3)).toBe(false);
  });
});

describe('scoreQuestion — single choice', () => {
  it('awards full points for the correct option', () => {
    const options = [single(true), single(false)];
    expect(scoreQuestion('single', options, 25, { selected: [0] })).toBe(25);
  });

  it('awards nothing for a wrong option', () => {
    const options = [single(true), single(false)];
    expect(scoreQuestion('single', options, 25, { selected: [1] })).toBe(0);
  });

  it('awards nothing when nothing was selected', () => {
    expect(scoreQuestion('single', [single(true)], 25, { selected: [] })).toBe(0);
  });

  it('flags an out-of-range index as wrong instead of throwing', () => {
    expect(scoreQuestion('single', [single(true)], 25, { selected: [9] })).toBe(0);
  });
});

describe('scoreQuestion — multiple choice', () => {
  const options = [single(true, 'الف'), single(true, 'ب'), single(false, 'ج')];

  it('awards full points when every correct option is selected and no incorrect one', () => {
    expect(scoreQuestion('multiple', options, 20, { selected: [0, 1] })).toBe(20);
  });

  it('awards nothing when an incorrect option is also selected', () => {
    expect(scoreQuestion('multiple', options, 20, { selected: [0, 1, 2] })).toBe(0);
  });

  it('awards nothing when only some correct options are selected', () => {
    expect(scoreQuestion('multiple', options, 20, { selected: [0] })).toBe(0);
  });

  it('awards nothing for a question with no correct answer', () => {
    const none = [single(false), single(false)];
    expect(scoreQuestion('multiple', none, 20, { selected: [0] })).toBe(0);
  });
});

describe('scoreQuestion — true/false', () => {
  it('awards full points for the true statement', () => {
    const options = [single(true), single(false)];
    expect(scoreQuestion('true_false', options, 10, { selected: [0] })).toBe(10);
  });
});

describe('scoreQuestion — short text', () => {
  it('awards full points on an exact (case-insensitive) match', () => {
    expect(scoreQuestion('short_text', [], 15, { selected: [], text: '  پاسخ مرجع  ' }, 'پاسخ مرجع')).toBe(15);
  });

  it('awards nothing on a partial match', () => {
    expect(scoreQuestion('short_text', [], 15, { selected: [], text: 'پاسخ' }, 'پاسخ مرجع')).toBe(0);
  });

  it('awards nothing when the answer is empty', () => {
    expect(scoreQuestion('short_text', [], 15, { selected: [], text: '   ' }, 'پاسخ مرجع')).toBe(0);
  });

  it('awards nothing when the reference is missing (unanswerable is ungraded)', () => {
    expect(scoreQuestion('short_text', [], 15, { selected: [], text: 'پاسخ مرجع' }, '')).toBe(0);
  });
});

describe('scoreExam', () => {
  const questions: ExamQuestionLike[] = [
    { id: 1, type: 'single', score: 30, options: [single(true), single(false)] },
    { id: 2, type: 'single', score: 30, options: [single(false), single(true)] },
    { id: 3, type: 'true_false', score: 40, options: [single(false), single(true)] },
  ];

  it('totals the awarded points and computes the percentage', () => {
    const result = scoreExam(questions, [
      { selected: [0] },
      { selected: [] },
      { selected: [0] },
    ]);
    expect(result.total).toBe(100);
    expect(result.awarded).toBe(30);
    expect(result.percentage).toBe(30);
  });

  it('never exceeds the configured total', () => {
    const result = scoreExam(questions, [
      { selected: [0] },
      { selected: [1] },
      { selected: [1] },
    ]);
    expect(result.awarded).toBe(100);
    expect(result.total).toBe(100);
  });

  it('handles an empty exam', () => {
    expect(scoreExam([], [])).toEqual({ awarded: 0, total: 0, percentage: 0 });
  });

  it('clamps a negative stored score', () => {
    const negative: ExamQuestionLike[] = [{ id: 1, type: 'single', score: -5, options: [single(true)] }];
    expect(scoreExam(negative, [{ selected: [0] }]).awarded).toBe(0);
  });
});

describe('shuffleIndices', () => {
  it('returns a permutation of the range', () => {
    const order = shuffleIndices(42, 8);
    expect(order).toHaveLength(8);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('is deterministic for the same seed', () => {
    expect(shuffleIndices(7, 10)).toEqual(shuffleIndices(7, 10));
  });

  it('returns the identity for one question', () => {
    expect(shuffleIndices(1, 1)).toEqual([0]);
  });
});
