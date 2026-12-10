import type { AiDownloadFailure, LanguageFailure } from '@oriel/contract';
import { FILES_FAILURES, fileFailure, filesFailure } from './download-failure';

/** Every reason a download stops for, as the contract lists them. */
const REASONS = [
  'network',
  'refused',
  'gone',
  'mismatch',
  'space',
  'disk',
] as const satisfies readonly AiDownloadFailure[];

describe('filesFailure', () => {
  it('says each of the six reasons in the words of the plan', () => {
    const cases: readonly (readonly [LanguageFailure, string])[] = [
      ['network', 'The connection was lost.'],
      ['refused', 'The server would not give the files.'],
      ['gone', 'The server no longer offers the files.'],
      ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
      ['space', 'The disk has too little free space for the files.'],
      ['disk', 'The files could not be saved.'],
    ];
    for (const [reason, words] of cases) {
      expect(filesFailure(reason), reason).toBe(words);
    }
    expect(Object.keys(FILES_FAILURES).sort()).toEqual([...REASONS].sort());
  });

  it('says a refusal apart from a file that is gone, and both apart from a lost connection', () => {
    const said = new Set(REASONS.map(filesFailure));
    expect(said.size).toBe(REASONS.length);
  });
});

describe('fileFailure', () => {
  it("says each reason of a model's one file", () => {
    expect(fileFailure('network', 'huggingface.co')).toBe('The connection was lost.');
    expect(fileFailure('refused', 'huggingface.co')).toBe('The server would not give the file.');
    expect(fileFailure('mismatch', null)).toBe(
      'The file that arrived was not the right one, so it was deleted.',
    );
    expect(fileFailure('space', null)).toBe('The disk has too little free space for the file.');
    expect(fileFailure('disk', null)).toBe('The file could not be saved.');
  });

  it('names the site that no longer offers the file, where there is one', () => {
    expect(fileFailure('gone', 'huggingface.co')).toBe(
      'huggingface.co no longer offers this file.',
    );
    expect(fileFailure('gone', null)).toBe('The file is no longer offered.');
  });

  it('gives every reason words of its own', () => {
    const said = new Set(REASONS.map((reason) => fileFailure(reason, 'huggingface.co')));
    expect(said.size).toBe(REASONS.length);
  });
});
