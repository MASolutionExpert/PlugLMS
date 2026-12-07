import {
  scoreQuestion,
  scoreExam,
  shuffleIndices,
  isExamQuestionType,
  examDenominator,
  attemptDenominator,
  examPercentage,
  examScore,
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

describe('examDenominator', () => {
  it('uses the advertised maximum score', () => {
    expect(examDenominator(100)).toBe(100);
  });

  it('rejects a maximum score that cannot be used', () => {
    expect(examDenominator(0)).toBe(0);
    expect(examDenominator(-10)).toBe(0);
    expect(examDenominator(Number.NaN)).toBe(0);
  });

  it('truncates a fractional maximum score', () => {
    expect(examDenominator(12.7)).toBe(12);
  });
});

describe('attemptDenominator', () => {
  it('prefers the total recorded with the attempt', () => {
    expect(attemptDenominator(40, 100)).toBe(40);
  });

  it('falls back to the current maximum score of the exam', () => {
    expect(attemptDenominator(null, 100)).toBe(100);
    expect(attemptDenominator(undefined, 100)).toBe(100);
    expect(attemptDenominator(0, 100)).toBe(100);
  });

  it('is zero when neither source is usable', () => {
    expect(attemptDenominator(null, 0)).toBe(0);
  });
});

describe('examPercentage', () => {
  it('computes the percentage against the denominator', () => {
    expect(examPercentage(25, 100)).toBe(25);
    expect(examPercentage(1, 3)).toBe(33.33);
  });

  it('returns null when there is no score or no denominator', () => {
    expect(examPercentage(null, 100)).toBeNull();
    expect(examPercentage(undefined, 100)).toBeNull();
    expect(examPercentage(10, 0)).toBeNull();
  });
});

describe('examScore', () => {
  it('maps the raw result onto the scale of the exam', () => {
    expect(examScore({ maximumScore: 100, rawAwarded: 40, rawTotal: 50 })).toEqual({
      total: 100,
      awarded: 80,
      percentage: 80,
    });
  });

  it('caps the raw points at the raw total', () => {
    expect(examScore({ maximumScore: 100, rawAwarded: 70, rawTotal: 50 })).toEqual({
      total: 100,
      awarded: 100,
      percentage: 100,
    });
  });

  it('keeps the awarded points and the percentage consistent', () => {
    const score = examScore({ maximumScore: 20, rawAwarded: 7, rawTotal: 10 });
    expect(score.awarded).toBe(14);
    expect(score.percentage).toBe(70);
  });

  it('reports nothing when the exam has no usable maximum score', () => {
    expect(examScore({ maximumScore: 0, rawAwarded: 10, rawTotal: 10 })).toEqual({
      total: 0,
      awarded: 0,
      percentage: 0,
    });
  });

  it('reports zero when the raw total is zero', () => {
    expect(examScore({ maximumScore: 100, rawAwarded: 0, rawTotal: 0 })).toEqual({
      total: 100,
      awarded: 0,
      percentage: 0,
    });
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
