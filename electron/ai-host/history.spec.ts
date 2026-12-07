import { describe, expect, it } from 'vitest';
import type { Turn } from './engine';
import { dropToQuestion, turnsToDrop } from './history';

const user = (text: string): Turn => ({ role: 'user', text });
const assistant = (text: string): Turn => ({ role: 'assistant', text });

describe('turnsToDrop', () => {
  it('drops nothing while everything fits', () => {
    expect(turnsToDrop([], 10, 100)).toBe(0);
    expect(turnsToDrop([30, 30], 40, 100)).toBe(0);
  });

  it('drops the oldest turns, and only as many as it takes', () => {
    expect(turnsToDrop([30, 30, 30], 40, 100)).toBe(1);
    expect(turnsToDrop([30, 30, 30], 40, 70)).toBe(2);
    expect(turnsToDrop([30, 30, 30], 40, 69)).toBe(3);
    expect(turnsToDrop([90, 1, 1], 10, 12)).toBe(1);
  });

  it('drops every old turn when only what must stay fits', () => {
    expect(turnsToDrop([30, 30], 100, 100)).toBe(2);
  });

  it('says so when what must stay is more than there is', () => {
    expect(turnsToDrop([30, 30], 101, 100)).toBeNull();
    expect(turnsToDrop([], 1, 0)).toBeNull();
  });
});

describe('dropToQuestion', () => {
  const turns = [
    user('one'),
    assistant('two'),
    assistant('three'),
    user('four'),
    assistant('five'),
  ];

  it('leaves a drop alone when a question comes next', () => {
    expect(dropToQuestion(turns, 0)).toBe(0);
    expect(dropToQuestion(turns, 3)).toBe(3);
  });

  it('drops the answers whose question has gone', () => {
    expect(dropToQuestion(turns, 1)).toBe(3);
    expect(dropToQuestion(turns, 2)).toBe(3);
    expect(dropToQuestion(turns, 4)).toBe(5);
  });

  it('never drops for the sake of it: a conversation may begin with an answer', () => {
    expect(dropToQuestion([assistant('Welcome.'), user('Hello')], 0)).toBe(0);
  });

  it('stays inside the turns there are', () => {
    expect(dropToQuestion(turns, 5)).toBe(5);
    expect(dropToQuestion(turns, 9)).toBe(5);
    expect(dropToQuestion(turns, -3)).toBe(0);
    expect(dropToQuestion([], 2)).toBe(0);
  });
});
